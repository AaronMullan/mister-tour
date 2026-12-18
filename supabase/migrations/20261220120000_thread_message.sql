-- M2-63 (#30) — the Thread: one Person's running exchange with the app about one Tour.
--
-- docs/adr/0006 makes `/chat` a Thread of proposal cards, one per Person per Tour, kept as long as
-- the Tour, each message individually deletable. This migration is the storage for it and holds
-- one kind of message: a Source the Person dropped in, which the screen draws as the card for that
-- Source's Changeset. Corrections (M2-64, #31), questions and their answers (M2-68, #35) and the
-- clarifying question ADR 0008 adds (M2-81, #84) are later kinds, each added by the task that
-- writes it.
--
-- NO `thread` TABLE. A Thread is the pair (Person, Tour) and nothing else is known about it: it has
-- no name, no settings and no state of its own, and "which card a reply revises" is the reader's
-- choice on the screen (ADR 0008) rather than a stored fact. A parent row would be one more thing
-- to create on first use and race over, for no column. If a Thread ever earns a column, that is
-- the migration that adds the table.
--
-- A MESSAGE IS NOT THE SOURCE. Deleting a message takes the card out of the Thread and leaves the
-- Source and its Changesets where they are, still listed on `/sources`, which is where a Source is
-- deleted (owner's decision, 2026-12-17). The other direction cascades: a Source deleted there
-- takes its card with it, because a card for a Source that no longer exists has nothing to show.

create type public.thread_message_kind as enum ('source');

comment on type public.thread_message_kind is
  'What a Thread message is. One kind so far: a Source the Person dropped in, drawn as the card '
  'for its Changeset (M2-63). Corrections, questions and answers are added by M2-64, M2-68 and '
  'M2-81.';

-- A Source names its Tour, and a message about a Source must be on that same Tour or the card
-- would sit in the wrong Thread. A composite foreign key says so for every writer, where a policy
-- would say it only for `authenticated`. It needs a key on the parent to point at (AGENTS.md: the
-- `42830` that names itself).
alter table public.source
  add constraint source_id_tour_id_key unique (id, tour_id);

create table public.thread_message (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organization (id) on delete cascade,
  tour_id          uuid not null,
  person_id        uuid not null,

  kind             public.thread_message_kind not null,
  source_id        uuid,

  created_at       timestamptz not null default now(),

  -- Kept as long as the Tour (ADR 0006), and no longer than the Person.
  constraint thread_message_tour_id_fkey
    foreign key (tour_id, organization_id)
    references public.tour (id, organization_id)
    on delete cascade,

  constraint thread_message_person_id_fkey
    foreign key (person_id, organization_id)
    references public.person (id, organization_id)
    on delete cascade,

  -- On the Source's own Tour, and gone with the Source. The organization follows: the Source's Tour
  -- and this row's Tour are the same row, and both reach it through `(tour_id, organization_id)`.
  constraint thread_message_source_id_fkey
    foreign key (source_id, tour_id)
    references public.source (id, tour_id)
    on delete cascade,

  -- A Source message carries a Source and nothing else does. Written as an equality so the next
  -- kind has to decide which side of it it is on.
  constraint thread_message_source_matches_kind
    check ((kind = 'source') = (source_id is not null)),

  -- One card per Source per Thread.
  constraint thread_message_person_id_source_id_key unique (person_id, source_id)
);

comment on table public.thread_message is
  'One message in a Person''s Thread about a Tour (CONTEXT.md, docs/adr/0006). Read and deleted '
  'by that Person only. Deleting one removes it from the Thread and nothing else.';

-- The only read: one Person's Thread on one Tour, in order. The unique key above covers the cascade
-- from `person`; these cover the other three foreign keys and the organization convention.
create index thread_message_person_id_tour_id_created_at_idx
  on public.thread_message (person_id, tour_id, created_at);
create index thread_message_organization_id_idx on public.thread_message (organization_id);
create index thread_message_tour_id_organization_id_idx
  on public.thread_message (tour_id, organization_id);
create index thread_message_source_id_tour_id_idx
  on public.thread_message (source_id, tour_id)
  where source_id is not null;

-- Grants and policies ---------------------------------------------------------------------------
-- Nothing for `anon`, and only SELECT and DELETE for `authenticated`: the one writer is the trigger
-- below, so INSERT is not granted at all rather than granted and then policed (the shape
-- `day_view` has, for the same reason). `revoke all` is load-bearing on production, whose default
-- privileges hand both roles everything on a new table (AGENTS.md).

revoke all on public.thread_message from anon, authenticated;
grant select, delete on public.thread_message to authenticated;

alter table public.thread_message enable row level security;

-- Your own Thread and nobody else's — not another admin's on the same Tour, and not scoped to Tour
-- membership on top, which is `day_view`'s reasoning: a row about you stays yours. What a card
-- shows is still the Source and Changeset policies' answer, so a Person taken off a Tour keeps
-- their messages and reads nothing behind them.
create policy thread_message_select_own on public.thread_message
  for select to authenticated
  using (person_id = (select private.current_person_id()));

create policy thread_message_delete_own on public.thread_message
  for delete to authenticated
  using (person_id = (select private.current_person_id()));

-- Writing a card ------------------------------------------------------------------------------
-- A trigger on `source` rather than a second insert from the app, so a Source and its card are
-- one statement: there is no state in which a Source was written and its card was not, and no
-- round trip to make or forget.
--
-- Whose Thread: the Person who inserted the Source, and only when the row says they did. `created_by`
-- is a column the inserting client sends, and `source_insert_admin` checks the Tour and not that
-- column, so trusting it alone would let one admin put a card in a colleague's Thread. Requiring it
-- to equal `current_person_id()` means a Source written with somebody else's name on it, or by the
-- service role (which has no Person), gets no card. Every Source the app writes passes
-- `createdBy: who.personId` from the same session (`src/app/chat/actions.ts`).
--
-- `security definer` because `authenticated` holds no INSERT on `thread_message`.
-- `current_person_id()` reads the caller's JWT claims, which a definer function still sees.

create or replace function private.thread_message_for_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.created_by is not null and new.created_by = private.current_person_id() then
    insert into public.thread_message (organization_id, tour_id, person_id, kind, source_id)
    values (new.organization_id, new.tour_id, new.created_by, 'source', new.id);
  end if;

  return null;
end;
$$;

comment on function private.thread_message_for_source() is
  'Puts a Source in the Thread of the Person who dropped it in (M2-63). AFTER INSERT on source.';

create trigger source_thread_message
  after insert on public.source
  for each row execute function private.thread_message_for_source();

-- Sources dropped in before there was a Thread go in their creator's, so nothing already waiting
-- disappears from `/chat` when the screen becomes a Thread. Ordered by the Source's own time, which
-- is when the creator dropped it in.
insert into public.thread_message (organization_id, tour_id, person_id, kind, source_id, created_at)
select s.organization_id, s.tour_id, s.created_by, 'source', s.id, s.created_at
  from public.source s
 where s.created_by is not null;
