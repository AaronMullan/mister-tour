-- M2-84 (#109) — what an extraction left out because it could not say which Day.
--
-- Since M2-72 an email that says something happens "tomorrow" and states no date of its own has
-- that change left out of the proposal, so the Thread card said "Nothing to change" and an admin
-- could read that as "already on file". The model now names each such thing in `unplaced`, and the
-- Changeset keeps the list so the card and the review screen can say so. These are not proposals:
-- there is nothing to approve, and nothing in them is ever written to the Tour.
--
-- A COLUMN ON `changeset` AND NOT AN ENTRY IN `refused`. `refused` is what the model proposed and
-- resolution would not write, read by `refusalsOf` as such; this is what the model deliberately did
-- not propose. Mixing them would make every reader of `refused` tell the two apart.
--
-- TWENTY ENTRIES OF 300 CHARACTERS. `unplacedOf` in `src/lib/tour/extract.ts` cuts the list to
-- that before it gets here, the same way `MAX_QUOTE` meets `changeset_item_source_quote_length`.
--
-- THE TWO FUNCTIONS ARE DROPPED AND CREATED, NOT REPLACED. A new parameter is a new signature, and
-- `create or replace` with one would leave the old function beside it as an overload. Each body is
-- the one in `20261225120000_item_unsure_quote.sql` verbatim, plus `unplaced` in its insert. The new
-- parameter has a default, so code that does not pass it still resolves to the new function:
-- push this migration, then merge.

alter table public.changeset
  add column unplaced text[] not null default '{}'::text[],
  add constraint changeset_unplaced_size check (
    pg_catalog.cardinality(unplaced) <= 20
    and pg_catalog.length(pg_catalog.array_to_string(unplaced, '')) <= 6000
  );

comment on column public.changeset.unplaced is
  'What the Source says happens on a Day the extraction could not tell, and so left out of the '
  'items: one short phrase each (M2-84, #109). Shown to the admin, never written to the Tour.';

drop function public.create_changeset(uuid, jsonb, jsonb);
drop function public.revise_changeset(uuid, uuid, jsonb, jsonb);

create function public.create_changeset(
  p_source_id uuid,
  p_items     jsonb,
  p_refused   jsonb default '[]'::jsonb,
  p_unplaced  text[] default '{}'::text[]
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_organization_id uuid;
  v_changeset_id    uuid;
begin
  -- Read under RLS, so this is `source_select_admin` answering and not a check written here. A
  -- caller who may not read the Source gets no row, and the message says nothing about whether one
  -- exists — the same answer `/auth/sign-in` gives an address nobody invited.
  select s.organization_id
    into v_organization_id
    from public.source s
   where s.id = p_source_id;

  if v_organization_id is null then
    raise exception 'No such source' using errcode = 'no_data_found';
  end if;

  -- `jsonb_array_elements` raises on a non-array, but only after the Changeset row is inserted,
  -- which inside one transaction is harmless and outside a transaction is exactly the bug this
  -- function exists to remove. Refusing first says the true thing in a message a caller can act on.
  if pg_catalog.jsonb_typeof(p_items) <> 'array' then
    raise exception 'Items must be a JSON array' using errcode = 'invalid_parameter_value';
  end if;

  if pg_catalog.jsonb_typeof(p_refused) <> 'array' then
    raise exception 'Refusals must be a JSON array' using errcode = 'invalid_parameter_value';
  end if;

  insert into public.changeset (organization_id, source_id, refused, unplaced)
  values (v_organization_id, p_source_id, p_refused, coalesce(p_unplaced, '{}'::text[]))
  returning id into v_changeset_id;

  -- An item that does not say is unsure (see the header).
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, target_id, proposed,
     unsure, source_quote)
  select v_organization_id,
         v_changeset_id,
         (i ->> 'sort_order')::integer,
         (i ->> 'operation')::public.changeset_operation,
         (i ->> 'target')::public.changeset_target,
         (i ->> 'target_id')::uuid,
         i -> 'proposed',
         coalesce((i ->> 'unsure')::boolean, true),
         i ->> 'source_quote'
    from pg_catalog.jsonb_array_elements(p_items) i;

  return v_changeset_id;
end;
$$;

create function public.revise_changeset(
  p_changeset_id  uuid,
  p_correction_id uuid,
  p_items         jsonb,
  p_refused       jsonb default '[]'::jsonb,
  p_unplaced      text[] default '{}'::text[]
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

  -- Wait for any decision being written on the version being replaced, so the carry-over below
  -- reads it (PR #87's review, deferred here). A row lock on each item: an UPDATE of one that is
  -- in flight holds it, so this waits for that to commit, and the INSERT below is a new statement
  -- with a new snapshot that sees it. The other direction, a decision that starts while this holds
  -- the locks, is `changeset_item_decided_while_pending` below.
  perform 1 from public.changeset_item o where o.changeset_id = p_changeset_id for update;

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

  insert into public.changeset
    (organization_id, source_id, refused, unplaced, revises_id, correction_id)
  values (v_organization_id, v_source_id, p_refused, coalesce(p_unplaced, '{}'::text[]),
          p_changeset_id, p_correction_id)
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
  --
  -- `unsure` and `source_quote` are not compared (M2-65): a decision is about the values, and a
  -- carried one is somebody's own press on those same values, since the set is approved only by WRITE.
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, target_id, proposed, status,
     unsure, source_quote)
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
         ), 'proposed'),
         coalesce((i ->> 'unsure')::boolean, true),
         i ->> 'source_quote'
    from pg_catalog.jsonb_array_elements(p_items) i;

  return v_revision_id;
end;
$$;

comment on function public.create_changeset(uuid, jsonb, jsonb, text[]) is
  'Writes a proposed Changeset and all of its items in one transaction (M2-06). Tour admins only, '
  'by RLS rather than by a check in the body.';

revoke all on function public.create_changeset(uuid, jsonb, jsonb, text[]) from public, anon;
grant execute on function public.create_changeset(uuid, jsonb, jsonb, text[]) to authenticated;

comment on function public.revise_changeset(uuid, uuid, jsonb, jsonb, text[]) is
  'Replaces a pending Changeset with a revision a Correction made, keeping the old one as '
  'superseded and carrying decisions on exactly matching items (M2-64). Tour admins only, by RLS.';

revoke all on function public.revise_changeset(uuid, uuid, jsonb, jsonb, text[]) from public, anon;
grant execute on function public.revise_changeset(uuid, uuid, jsonb, jsonb, text[]) to authenticated;
