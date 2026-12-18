-- M2-64 (#31), slice 2 — a clarifying question in the Thread (docs/adr/0008).
--
-- When the sorter cannot tell whether a typed message is a new Source or a Correction to the card
-- named above the input, nothing is extracted until the reader says which. The message has not been
-- sent anywhere yet, so the question has to hold it: `content` is the reader's message, verbatim,
-- and `about_message_id` is the card whose Correction it might be. Answering takes the question out
-- of the Thread (the app deletes it) and acts on the message.
--
-- `typed_answers` counts the typed replies that matched none of the readings offered. Each one cost
-- a model call, so the screen stops matching them after `TYPED_ANSWERS_PER_QUESTION` in
-- `src/lib/tour/sort.ts` and offers only the buttons. It is a count the app keeps, not a rule the
-- database enforces: resetting it spends the resetter's own cap and nobody else's.
--
-- THE APP WRITES THESE, unlike the two kinds before it. A Source's card and a Correction's card are
-- written by triggers in the statement that writes the Source or the Correction; a question has no
-- row behind it, so the insert is the app's. Granted column by column, so the columns that make a
-- message a Source's or a Correction's card stay ungranted and the triggers stay their only writer.

alter table public.thread_message
  add column content          text,
  add column about_message_id uuid,
  add column typed_answers    smallint not null default 0,

  -- For the key below: a question is about a card in the same Person's Thread on the same Tour.
  add constraint thread_message_id_person_id_tour_id_key unique (id, person_id, tour_id),

  -- Gone with the card it is about: with that card removed there is nothing left to correct.
  add constraint thread_message_about_message_id_fkey
    foreign key (about_message_id, person_id, tour_id)
    references public.thread_message (id, person_id, tour_id)
    on delete cascade,

  add constraint thread_message_content_matches_kind
    check ((kind = 'clarification') = (content is not null)),

  add constraint thread_message_about_matches_kind
    check ((kind = 'clarification') = (about_message_id is not null)),

  -- The same ceiling as a pasted Source (`MAX_SOURCE_CHARACTERS`), since this holds one until it is
  -- answered.
  add constraint thread_message_content_length
    check (content is null or char_length(btrim(content)) between 1 and 40000),

  add constraint thread_message_typed_answers_not_negative
    check (typed_answers >= 0);

comment on column public.thread_message.content is
  'For a clarifying question: the reader''s message it is asking about, not yet sent (M2-64).';
comment on column public.thread_message.about_message_id is
  'For a clarifying question: the card the message might correct (M2-64).';
comment on column public.thread_message.typed_answers is
  'For a clarifying question: typed replies that matched no reading offered (M2-64).';

create index thread_message_about_message_id_idx
  on public.thread_message (about_message_id)
  where about_message_id is not null;

-- Grants and policies ---------------------------------------------------------------------------
-- Column grants, so `has_table_privilege(…, 'insert')` stays false and `rls.sql` says so.

grant insert (organization_id, tour_id, person_id, kind, content, about_message_id)
  on public.thread_message to authenticated;
grant update (typed_answers) on public.thread_message to authenticated;

-- A question goes in your own Thread only, and only on a Tour you administer, since only a tour
-- admin's message is sorted (ADR 0008). The card it is about is held to the same Person and Tour by
-- the foreign key above.
create policy thread_message_insert_clarification on public.thread_message
  for insert to authenticated
  with check (
    kind = 'clarification'
    and person_id = (select private.current_person_id())
    and private.is_tour_admin(tour_id)
  );

create policy thread_message_update_clarification on public.thread_message
  for update to authenticated
  using (kind = 'clarification' and person_id = (select private.current_person_id()))
  with check (kind = 'clarification' and person_id = (select private.current_person_id()));
