-- M2-64 (#31) — a Correction revises a pending Changeset by re-extraction, and the version it
-- replaced is kept.
--
-- docs/adr/0006: "A reply is a Correction, and it revises the most recent pending card unless the
-- reader picks another … A revision is one fresh extraction from the original Source, every
-- Correction so far and the Tour's current records. Its result replaces the pending proposal."
-- ADR 0008 amends the last sentence: the version it replaced is KEPT, so a Correction that was a
-- misreading is undone in one step, decisions and all.
--
-- What the owner decided on #31 (2026-12-18), each of which is a rule below rather than a habit of
-- the screen:
--
--   - An item in the revision that exactly matches one in the version it replaces keeps that
--     item's approve or reject. Anything changed or new comes back undecided. `revise_changeset`.
--   - Only a card in your own Thread is corrected, so a Correction needs a Thread message of yours
--     on its Source. `correction_insert_own_thread`.
--   - A closed card is never revised: only a `proposed` Changeset is. `revise_changeset`.
--
-- THE SHAPE. A Correction is a row of its own, kept and traceable like the Source it amends
-- (CONTEXT.md), because a Thread message is deletable by its Person and the Correction behind a
-- written record must outlive that. A revision is a new `changeset` row on the same Source, naming
-- the Changeset it revises and the Correction that made it. The chain of `revises_id` from the live
-- version back to the original is "every Correction so far" — an undone revision drops out of it,
-- because the version it revised is live again and the chain is walked from there.
--
-- FUNCTIONS ARE SECURITY INVOKER, for `create_changeset`'s reason (`20260825120000`): who may write
-- a Changeset is already the policies' answer, and an invoker body authorizes by reading under RLS
-- and finding no row. It cannot call `private` helpers (AGENTS.md), so it does not.

-- The Correction ---------------------------------------------------------------------------------

create table public.correction (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organization (id) on delete cascade,
  tour_id          uuid not null,
  source_id        uuid not null,

  -- What the reader typed, verbatim. The same ceiling as a pasted Source
  -- (`MAX_SOURCE_CHARACTERS`), since the sorter can read a paste as a Correction.
  content          text not null,

  -- Who made it, best-effort as `source.created_by` is (M2-01): cleared if the Person goes.
  created_by       uuid,

  created_at       timestamptz not null default now(),

  constraint correction_tour_id_fkey
    foreign key (tour_id, organization_id)
    references public.tour (id, organization_id)
    on delete cascade,

  -- Gone with its Source, as the Source's Changesets are: a Correction restates the Source's
  -- content, and outliving it would keep a copy of what the delete was meant to remove.
  constraint correction_source_id_fkey
    foreign key (source_id, tour_id)
    references public.source (id, tour_id)
    on delete cascade,

  constraint correction_created_by_fkey
    foreign key (created_by, organization_id)
    references public.person (id, organization_id)
    on delete set null (created_by),

  constraint correction_content_length
    check (char_length(btrim(content)) between 1 and 40000),

  -- For the composite keys below: a revision's Correction is on the revision's own Source, and a
  -- Thread message's Correction is on the message's own Tour.
  constraint correction_id_source_id_key unique (id, source_id),
  constraint correction_id_tour_id_key unique (id, tour_id),
  constraint correction_id_organization_id_key unique (id, organization_id)
);

comment on table public.correction is
  'A reader''s message that revises a pending Changeset (CONTEXT.md, docs/adr/0006, M2-64). Kept '
  'as long as its Source, and traceable from the revision it made.';

create index correction_source_id_tour_id_idx on public.correction (source_id, tour_id);
create index correction_tour_id_organization_id_idx on public.correction (tour_id, organization_id);
create index correction_organization_id_idx on public.correction (organization_id);
create index correction_created_by_organization_id_idx
  on public.correction (created_by, organization_id)
  where created_by is not null;

revoke all on public.correction from anon, authenticated;
grant select, insert on public.correction to authenticated;

alter table public.correction enable row level security;

-- Read as its Source is read: tour admin, in full (ADR 0003).
create policy correction_select_admin on public.correction
  for select to authenticated
  using (private.can_admin_source(source_id));

-- Written by a tour admin, in their own name, about a Source in their own Thread. The last clause
-- is the owner's decision on #31: a second admin does not correct a Changeset from another admin's
-- Thread. `thread_message` is read under its own policy here, which admits the reader's rows only,
-- so "a message of mine on this Source" is the whole of the check.
create policy correction_insert_own_thread on public.correction
  for insert to authenticated
  with check (
    private.can_admin_source(source_id)
    and created_by = (select private.current_person_id())
    and exists (
      select 1
        from public.thread_message m
       where m.source_id = correction.source_id
         and m.person_id = (select private.current_person_id())
    )
  );

-- A revision -------------------------------------------------------------------------------------

alter table public.changeset
  add constraint changeset_id_source_id_key unique (id, source_id);

alter table public.changeset
  add column revises_id    uuid,
  add column correction_id uuid,

  -- The version this one replaced, on the same Source.
  add constraint changeset_revises_id_fkey
    foreign key (revises_id, source_id)
    references public.changeset (id, source_id)
    on delete cascade,

  -- The Correction that made it, on the same Source.
  add constraint changeset_correction_id_fkey
    foreign key (correction_id, source_id)
    references public.correction (id, source_id)
    on delete cascade,

  -- A revision names both, and an original names neither.
  add constraint changeset_revision_names_both
    check ((revises_id is null) = (correction_id is null)),

  -- Only a revision can be undone: undoing puts back the version it revised, and an original has
  -- none.
  add constraint changeset_undone_only_a_revision
    check (status <> 'undone' or revises_id is not null);

comment on column public.changeset.revises_id is
  'The Changeset this one replaced, when a Correction made it (M2-64). Null for an extraction.';
comment on column public.changeset.correction_id is
  'The Correction that made this revision (M2-64). Null for an extraction.';

-- One live revision of a version at a time. Two Corrections racing on one card would otherwise each
-- write a revision of it, and the card would show whichever was newer. An undone revision does not
-- count, so a version whose revision was taken back can be corrected again.
create unique index changeset_revises_id_live_key
  on public.changeset (revises_id)
  where revises_id is not null and status <> 'undone';

-- And one live revision per Correction, so a Correction cannot be spent twice (PR #87's review).
create unique index changeset_correction_id_live_key
  on public.changeset (correction_id)
  where correction_id is not null and status <> 'undone';

create index changeset_correction_id_source_id_idx
  on public.changeset (correction_id, source_id)
  where correction_id is not null;

-- The Thread message for a Correction ------------------------------------------------------------

alter table public.thread_message
  add column correction_id uuid,

  add constraint thread_message_correction_id_fkey
    foreign key (correction_id, tour_id)
    references public.correction (id, tour_id)
    on delete cascade,

  add constraint thread_message_correction_matches_kind
    check ((kind = 'correction') = (correction_id is not null)),

  add constraint thread_message_person_id_correction_id_key unique (person_id, correction_id);

create index thread_message_correction_id_tour_id_idx
  on public.thread_message (correction_id, tour_id)
  where correction_id is not null;

-- The same trigger shape as `private.thread_message_for_source` (M2-63), for the same reasons: one
-- statement, and a card only in the Thread of the Person whose name is on the row. The insert
-- policy above already requires that, so this condition is belt and braces for the service role.
create or replace function private.thread_message_for_correction()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.created_by is not null and new.created_by = private.current_person_id() then
    insert into public.thread_message (organization_id, tour_id, person_id, kind, correction_id)
    values (new.organization_id, new.tour_id, new.created_by, 'correction', new.id);
  end if;

  return null;
end;
$$;

comment on function private.thread_message_for_correction() is
  'Puts a Correction in the Thread of the Person who made it (M2-64). AFTER INSERT on correction.';

create trigger correction_thread_message
  after insert on public.correction
  for each row execute function private.thread_message_for_correction();

-- Writing a revision -----------------------------------------------------------------------------

create or replace function public.revise_changeset(
  p_changeset_id  uuid,
  p_correction_id uuid,
  p_items         jsonb,
  p_refused       jsonb default '[]'::jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_organization_id uuid;
  v_source_id       uuid;
  v_status          public.changeset_status;
  v_revision_id     uuid;
  v_rows            integer;
begin
  -- Read under RLS: `changeset_select_admin` decides, and a caller it does not admit gets the same
  -- answer as a Changeset that does not exist.
  select c.organization_id, c.source_id, c.status
    into v_organization_id, v_source_id, v_status
    from public.changeset c
   where c.id = p_changeset_id;

  if v_organization_id is null then
    raise exception 'No such changeset' using errcode = 'no_data_found';
  end if;

  -- A closed card is never revised (owner, #31).
  if v_status <> 'proposed' then
    raise exception 'This changeset is %, so a Correction cannot revise it', v_status
      using errcode = 'object_not_in_prerequisite_state';
  end if;

  if not exists (
    select 1 from public.correction r where r.id = p_correction_id and r.source_id = v_source_id
  ) then
    raise exception 'No such correction on this source' using errcode = 'no_data_found';
  end if;

  -- Only a Correction in the caller's own Thread revises anything (owner, #31). `thread_message` is
  -- read under `thread_message_select_own`, so a card for this Correction exists only for the
  -- Person who wrote it; this is how an invoker body asks "is it mine" without `private`.
  if not exists (
    select 1 from public.thread_message m where m.correction_id = p_correction_id
  ) then
    raise exception 'That correction is not in your thread' using errcode = 'insufficient_privilege';
  end if;

  if pg_catalog.jsonb_typeof(p_items) <> 'array' then
    raise exception 'Items must be a JSON array' using errcode = 'invalid_parameter_value';
  end if;

  if pg_catalog.jsonb_typeof(p_refused) <> 'array' then
    raise exception 'Refusals must be a JSON array' using errcode = 'invalid_parameter_value';
  end if;

  -- The version being replaced goes first, and only if it is still pending. A row lock, so a second
  -- revision of the same version waits here and then matches nothing. That is the refusal below
  -- rather than a second live revision, which the partial unique index would also refuse.
  update public.changeset
     set status = 'superseded', updated_at = now()
   where id = p_changeset_id
     and status = 'proposed';

  get diagnostics v_rows = row_count;

  if v_rows <> 1 then
    raise exception 'This changeset changed while it was being revised'
      using errcode = 'object_not_in_prerequisite_state';
  end if;

  insert into public.changeset (organization_id, source_id, refused, revises_id, correction_id)
  values (v_organization_id, v_source_id, p_refused, p_changeset_id, p_correction_id)
  returning id into v_revision_id;

  -- An item that exactly matches one in the version it replaces keeps that item's decision: the
  -- same target, the same operation, the same record, the same proposed values (`jsonb` equality
  -- ignores key order). Anything else comes back undecided, because a decision was about a value
  -- and this is a different one (owner, #31).
  --
  -- EXCEPT AN ITEM THAT NAMES ANOTHER ITEM. `item/<n>` in `proposed` is a reference to item n of
  -- the same Changeset (M2-04), so two equal values can name different records: a booking at
  -- `item/0` is at whichever hotel item 0 now creates. Such an item always comes back undecided.
  -- Found by PR #87's review, which reproduced an approved Show carried onto the wrong Day.
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, target_id, proposed, status)
  select v_organization_id,
         v_revision_id,
         (i ->> 'sort_order')::integer,
         (i ->> 'operation')::public.changeset_operation,
         (i ->> 'target')::public.changeset_target,
         (i ->> 'target_id')::uuid,
         i -> 'proposed',
         coalesce((
           select o.status
             from public.changeset_item o
            where o.changeset_id = p_changeset_id
              and o.target = (i ->> 'target')::public.changeset_target
              and o.operation = (i ->> 'operation')::public.changeset_operation
              and o.target_id is not distinct from (i ->> 'target_id')::uuid
              and o.proposed = i -> 'proposed'
              and not exists (
                select 1 from pg_catalog.jsonb_each_text(i -> 'proposed') e
                 where e.value ~ '^item/[0-9]+$'
              )
            order by o.sort_order
            limit 1
         ), 'proposed')
    from pg_catalog.jsonb_array_elements(p_items) i;

  return v_revision_id;
end;
$$;

comment on function public.revise_changeset(uuid, uuid, jsonb, jsonb) is
  'Replaces a pending Changeset with a revision a Correction made, keeping the old one as '
  'superseded and carrying decisions on exactly matching items (M2-64). Tour admins only, by RLS.';

revoke all on function public.revise_changeset(uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.revise_changeset(uuid, uuid, jsonb, jsonb) to authenticated;

-- Undoing one ------------------------------------------------------------------------------------

create or replace function public.undo_revision(p_changeset_id uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_revises_id    uuid;
  v_correction_id uuid;
  v_status        public.changeset_status;
  v_rows          integer;
begin
  select c.revises_id, c.correction_id, c.status
    into v_revises_id, v_correction_id, v_status
    from public.changeset c
   where c.id = p_changeset_id;

  if v_status is null then
    raise exception 'No such changeset' using errcode = 'no_data_found';
  end if;

  if v_revises_id is null then
    raise exception 'This changeset is not a revision, so there is nothing to undo'
      using errcode = 'object_not_in_prerequisite_state';
  end if;

  -- Undone by whoever made it, from their own Thread, as `revise_changeset` asks (owner, #31).
  if not exists (
    select 1 from public.thread_message m where m.correction_id = v_correction_id
  ) then
    raise exception 'That correction is not in your thread' using errcode = 'insufficient_privilege';
  end if;

  -- Only the live version is undone. An applied revision is written to the tour and stays written:
  -- undoing it is a new Changeset, not this.
  update public.changeset
     set status = 'undone', updated_at = now()
   where id = p_changeset_id
     and status = 'proposed';

  get diagnostics v_rows = row_count;

  if v_rows <> 1 then
    raise exception 'This changeset is %, so it cannot be undone', v_status
      using errcode = 'object_not_in_prerequisite_state';
  end if;

  update public.changeset
     set status = 'proposed', updated_at = now()
   where id = v_revises_id
     and status = 'superseded';

  get diagnostics v_rows = row_count;

  if v_rows <> 1 then
    raise exception 'The version this revised is not waiting to be put back'
      using errcode = 'object_not_in_prerequisite_state';
  end if;

  return v_revises_id;
end;
$$;

comment on function public.undo_revision(uuid) is
  'Takes back a pending revision and puts the version it replaced back, with its decisions '
  '(M2-64, ADR 0008). Tour admins only, by RLS.';

revoke all on function public.undo_revision(uuid) from public, anon;
grant execute on function public.undo_revision(uuid) to authenticated;

-- Deciding an item ------------------------------------------------------------------------------
-- An item is decided only while its Changeset is pending. Before this migration a closed one was
-- reachable only by a stale tab after an apply or a discard; a revision makes it the ordinary case,
-- since the version a reader has open is superseded the moment a Correction lands. Without this a
-- decision on a superseded version reports "saved", is invisible on the live one, and comes back
-- on an Undo. The app's writes count their rows, so a refused one says the changeset changed since
-- it was loaded (PR #87's review). `apply_changeset` stamps items while its Changeset is still
-- `proposed` and closes it last, so it is unaffected.

drop policy changeset_item_update_admin on public.changeset_item;

create policy changeset_item_update_admin on public.changeset_item
  for update to authenticated
  using (
    private.can_admin_changeset(changeset_id)
    and exists (
      select 1 from public.changeset c where c.id = changeset_id and c.status = 'proposed'
    )
  )
  with check (private.can_admin_changeset(changeset_id));
