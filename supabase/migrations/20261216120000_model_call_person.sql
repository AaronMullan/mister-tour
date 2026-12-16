-- A Model call names the Person who made it, and nobody writes one directly any more (M2-66, #33).
--
-- ADR 0006 makes `model_call` something a decision reads: every model call a Person makes counts
-- against one per-Person daily cap. `20260824230000_model_call.sql` said that is the moment its
-- session-client insert stops being safe, and this is that moment. Three things change here, and the
-- functions that replace the insert are in `20261216120001_model_call_cap.sql`, the next file. They
-- are two files because the functions name `started`, which this file adds to an enum, and a
-- migration cannot add an enum value and use it in the same transaction (AGENTS.md, `55P04`).
--
-- 1. **Who made the call.** The cap is per Person, and the row had no Person on it. Nullable, because
--    every row written before this has none and a guess is worse than a gap: those rows count against
--    nobody's cap, which is right, since nobody was capped when they were made.
--
-- 2. **More purposes.** ADR 0006 adds Corrections and questions to what a Person can spend a call on.
--    Neither exists yet. They are added now so the cap's function can authorize them (a question is
--    the first call a non-admin can make) and so the first row of each is not a backfill.
--
-- 3. **`started`, and the end of the insert grant.** See the next file. The short version: a call is
--    reserved before the gateway is asked, so the cap can be checked and the row written under one
--    lock, and the row is finished once afterwards.

alter type public.model_call_purpose add value if not exists 'correction';
alter type public.model_call_purpose add value if not exists 'question';

comment on type public.model_call_purpose is
  'What the model was asked to do: extract a Source, revise a Changeset from a Correction, or '
  'answer a question about the Tour (ADR 0006). Every purpose counts against the same per-Person '
  'daily cap (M2-66).';

-- Not the first value, so it sorts after the outcomes in any `order by status`. It is not an outcome:
-- it is the state of a row between `begin_model_call` and `finish_model_call`, and a row left in it
-- is a call whose process died before it could say how the call ended. That row still counts against
-- the cap, which is the point. The gateway may well have billed for it.
alter type public.model_call_status add value if not exists 'started';

-- The Person, paired with the organization the way M1a-09 pairs every reference here, so a row
-- cannot name a Person in another organization. `on delete set null (person_id)` and not cascade, for
-- the reason `tour_id` gives in the first migration: deleting a Person must not delete what their
-- calls cost. A Person who is gone has no cap left to enforce.
alter table public.model_call
  add column person_id uuid,
  add constraint model_call_person_id_fkey
    foreign key (person_id, organization_id)
    references public.person (id, organization_id)
    on delete set null (person_id);

comment on column public.model_call.person_id is
  'The Person whose session made the call, set by begin_model_call from the session and never sent '
  'by a client. Null on rows written before M2-66 and after the Person is deleted.';

-- The cap's question, and only that one: how many calls has this Person started in the last 24
-- hours.
create index model_call_person_id_created_at_idx
  on public.model_call (person_id, created_at desc)
  where person_id is not null;

-- The insert grant goes, along with the policy that policed it. `20260824230000_model_call.sql` said
-- that admin-forgeable rows were safe only while nothing read the table to decide anything. A forged
-- row could only push the forger toward their own cap, but the reason to close it is the other way
-- round. With the insert open, nothing ensures a call has a row at all, and a capped meter that the
-- caller writes is one the caller can leave out. Now the only writers are the two functions in the
-- next file, and the gateway is not called until the first of them has written a row.
drop policy if exists model_call_insert_tour_admin on public.model_call;
revoke insert on public.model_call from authenticated;

comment on table public.model_call is
  'One row per request to a model provider, written whether or not the request succeeded. A meter, '
  'not a bill: it records tokens and never money. Since M2-66 it is also what the per-Person daily '
  'cap counts, and it is written only by begin_model_call and finish_model_call.';
