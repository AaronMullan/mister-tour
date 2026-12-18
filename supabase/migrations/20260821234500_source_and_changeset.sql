-- Sources, Changesets, and where a record came from (M2-01).
--
-- docs/adr/0003 is the decision this schema exists to serve, and it makes three demands that are
-- not obvious from the table names. Extraction is ONE model call over one Source, so a Source is
-- the unit and a Changeset hangs off it. Nothing is written until a human approves it, and any
-- single item may be rejected (approved item by item until M2-65 made it a set, docs/adr/0006), so
-- a proposal has to be an addressable row with its own decision on it. And "every
-- written record retains a reference to its Source", so the tables extraction can write each gain
-- a `source_id`.
--
-- WHICH TABLES THAT LAST SENTENCE ACTUALLY MEANS, because "every table" is the wrong reading and a
-- `source_id` on a table extraction cannot write is dead structure. Seven: `day`, `event`,
-- `venue`, `accommodation`, `accommodation_booking`, `travel`, `person`. That is the grounding
-- context ADR 0003 lists — Days, Venues, Accommodations and People — plus the three things an
-- advance actually describes, and ADR 0003's own note that "creating a Day the Source implies is
-- itself a Changeset line".
--
-- WHAT IS DELIBERATELY NOT IN THAT LIST. `organization`, `act` and `tour` are not things an email
-- creates; a forwarded advance describes work on a Tour that already exists. `tour_person` is the
-- important one: adding somebody to a Tour is granting them access to it, and access is an admin
-- act linked to a Person by an invite and by nothing else (docs/adr/0005, M1c-02). A model that
-- can propose a `tour_person` row can propose reading the tour, and a tired admin approving
-- twenty items would not notice the twenty-first. `person_invite` and `share_link` are excluded
-- for the same reason. The `changeset_target` enum below is that list and only that list, so a
-- future table becoming extractable is a migration that has to add its `source_id` in the same
-- breath — the two cannot drift.
--
-- NO CONFIDENCE COLUMN, and that is ADR 0003 rather than an oversight: "confidence-gating the two
-- is deferred until we have a measured error rate rather than a guess at one." A column here
-- would be the guess.

-- Closed sets --------------------------------------------------------------------------------
-- Native enums, per M1a-10: a CHECK is invisible to the Supabase type generator and arrives in
-- TypeScript as plain `string`, which then has to be restated by hand in two places that nothing
-- keeps in step.

create type public.source_kind as enum ('text', 'image', 'pdf');

comment on type public.source_kind is
  'What a human dropped into the chat. The three are M2-07, M2-08 and M2-09; text lives in the '
  'row, image and pdf live in the private bucket M2-02 owns.';

create type public.changeset_status as enum ('proposed', 'applied', 'discarded');

comment on type public.changeset_status is
  'Where a Changeset got to. There is no failed state: an extraction call that does not return '
  'writes no Changeset, because a proposal nobody can review is not a thing to review.';

create type public.changeset_item_status as enum ('proposed', 'approved', 'rejected');

comment on type public.changeset_item_status is
  'The human''s decision on one proposed operation (M2-05). Whether it was then written is '
  'changeset_item.applied_at, which is a different fact.';

create type public.changeset_operation as enum ('create', 'update');

comment on type public.changeset_operation is
  'CONTEXT.md defines a Changeset as "the set of creations and edits". Deletion is absent on '
  'purpose: an email that stops mentioning the Tuesday hotel is not an instruction to delete it.';

create type public.changeset_target as enum (
  'day', 'event', 'venue', 'accommodation', 'accommodation_booking', 'travel', 'person'
);

comment on type public.changeset_target is
  'The tables extraction may write, named after the table so M2-06 can switch on the value. '
  'Every one of them carries a source_id column; nothing outside this list does. tour_person is '
  'excluded deliberately — granting access is an admin act, not an extraction (docs/adr/0005).';

-- Source ---------------------------------------------------------------------------------------
-- The raw thing a human dropped in, kept verbatim. A Source belongs to a Tour rather than to the
-- organization, because the extraction call that reads it is grounded in one Tour — its Days and
-- everything hanging off them — and there is no such thing as a Source with no Tour in scope. The
-- Venues, Accommodations and People in that context are organization-wide and outlive any one Tour,
-- which is why the Tour is what scopes a Source and not the other way round (M2-03).

create table public.source (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organization (id) on delete cascade,
  tour_id          uuid not null,

  kind             public.source_kind not null,

  -- A label for the review screen: the filename it arrived as, or a subject line. Never the
  -- content.
  label            text,

  -- Exactly one of these two carries the Source. Text lives in the row because it is the thing
  -- the model is handed and because a paste has no file; an image or a PDF lives in the private
  -- bucket and this is its object path (M2-02). The CHECK below is what keeps the pair honest.
  content          text,
  storage_path     text,
  mime_type        text,

  created_by       uuid,
  created_at       timestamptz not null default now(),

  -- Composite foreign keys, per M1a-09: the Tour a Source was dropped into and the Person who
  -- dropped it must both be in the Source's organization. Note these are named after the table
  -- and not the column, which is why PostgREST embeds read `tour(name)` and not `tour:tour_id(…)`.
  constraint source_tour_id_fkey
    foreign key (tour_id, organization_id)
    references public.tour (id, organization_id)
    on delete cascade,

  constraint source_created_by_fkey
    foreign key (created_by, organization_id)
    references public.person (id, organization_id)
    on delete set null (created_by),

  -- A text Source with nothing in it, or an image Source with no object behind it, is a Source
  -- that cannot be traced back to — which is the one thing this table exists to make possible.
  -- `btrim` rather than `<> ''` because a paste of three spaces is nothing too, and the whole
  -- point of the column is that a human can be shown what a record came out of.
  --
  -- The `is not null` is not redundant with it, and leaving it out is how the first draft of this
  -- shipped a hole the suite caught: `btrim(null) <> ''` is NULL, and a CHECK accepts NULL as
  -- readily as it accepts true. Written with only the btrim, a Source with no content at all —
  -- the exact case the constraint is named for — passes.
  constraint source_content_matches_kind check (
    case kind
      when 'text' then content is not null and btrim(content) <> '' and storage_path is null
      else storage_path is not null and btrim(storage_path) <> '' and content is null
    end
  ),

  -- Something a foreign key can point at. Redundant against the primary key; a composite
  -- reference needs it (M1a-09).
  constraint source_id_organization_id_key unique (id, organization_id)
);

comment on table public.source is
  'The raw thing a human dropped into the chat, kept verbatim and traceable from every record '
  'extracted out of it (CONTEXT.md, docs/adr/0003). Admin-only, individually deletable.';

comment on column public.source.storage_path is
  'Object path in the private Sources bucket for an image or a PDF, null for text. The bucket, '
  'the signed access and the per-Source delete are M2-02.';

-- NO updated_at AND NO UPDATE PATH, which is the point rather than an omission. A Source is kept
-- verbatim; a Source that can be edited is a Source that cannot be trusted as the thing the
-- records came from. There is no trigger, no update grant and no update policy below, and under
-- RLS a table with no policy for an action is closed to that action.

create index source_organization_id_idx on public.source (organization_id);

create index source_tour_id_organization_id_idx
  on public.source (tour_id, organization_id);

create index source_created_by_organization_id_idx
  on public.source (created_by, organization_id)
  where created_by is not null;

-- Changeset ------------------------------------------------------------------------------------
-- The set of creations and edits proposed from one Source, reviewed before anything is written.
-- The COMMENT below said "item by item" and was corrected in
-- `20261224120000_approve_and_apply.sql` (M2-65).
--
-- WHY NOT `unique (source_id)`. A Source may be extracted more than once — the prompt changes, a
-- call times out, M2-10's eval set replays the same email — and a Changeset that has been reviewed
-- or applied is a record of what a human decided, so re-running must produce a new row rather
-- than overwrite that one. Which Changeset is the live one is `status = 'proposed'` and the
-- newest `created_at`; that is a question for M2-05's query, not a constraint.

create table public.changeset (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organization (id) on delete cascade,
  source_id        uuid not null,

  status           public.changeset_status not null default 'proposed',

  applied_at       timestamptz,
  applied_by       uuid,

  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  -- Cascade, and this one is a decision rather than a default. A Changeset holds the Source's
  -- content restated as JSON — the confirmation code, the address, the phone number — so a
  -- Changeset outliving a deleted Source would keep a copy of exactly the thing the delete was
  -- meant to remove.
  constraint changeset_source_id_fkey
    foreign key (source_id, organization_id)
    references public.source (id, organization_id)
    on delete cascade,

  constraint changeset_applied_by_fkey
    foreign key (applied_by, organization_id)
    references public.person (id, organization_id)
    on delete set null (applied_by),

  -- `status` and `applied_at` say the same thing and must agree: an 'applied' Changeset with no
  -- time on it, or a time on one that never applied, is half a fact.
  --
  -- NOTE WHAT THIS DOES NOT DO, because the obvious reading of it is wrong. It does not pair the
  -- timestamp with the *actor* the way `person_invite_claimed_together` pairs `claimed_at` with
  -- `claimed_by` — `applied_by` may be null on an applied Changeset, and deliberately so:
  -- `on delete set null` clears it when the Person is removed, and the service role has no
  -- Person at all. "Who applied this" is therefore best-effort provenance and not a guarantee.
  -- Making it one would need a trigger firing on the transition rather than a CHECK, and that is
  -- only worth it if something ever has to answer the question authoritatively.
  constraint changeset_applied_together
    check ((status = 'applied') = (applied_at is not null)),

  constraint changeset_id_organization_id_key unique (id, organization_id)
);

comment on table public.changeset is
  'The set of creations and edits proposed from one Source, reviewed item by item before anything '
  'is written (CONTEXT.md, docs/adr/0003). Approving is M2-05; applying is M2-06.';

comment on column public.changeset.applied_by is
  'The Person who approved and applied. Nullable because deleting a Person must not delete the '
  'record of what was written, and because `on delete set null` is what M1a-09 does everywhere '
  'else a Person is referenced.';

create index changeset_organization_id_idx on public.changeset (organization_id);

create index changeset_source_id_organization_id_idx
  on public.changeset (source_id, organization_id);

create index changeset_applied_by_organization_id_idx
  on public.changeset (applied_by, organization_id)
  where applied_by is not null;

-- Changeset item -------------------------------------------------------------------------------
-- One proposed operation, and the row M2-05 approves or rejects. Per-item review is ADR 0003's
-- whole shape, so the item has to be a row with its own status rather than an entry in a blob on
-- the Changeset.

create table public.changeset_item (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organization (id) on delete cascade,
  changeset_id     uuid not null,

  -- Presentation order, and the order M2-06 applies in. It matters: a booking that references a
  -- Day this same Changeset creates has to come after it, and the creating item's `applied_id` is
  -- what the later one resolves against.
  sort_order       integer not null default 0,

  operation        public.changeset_operation not null,
  target           public.changeset_target not null,

  -- The row being edited, for an update; null for a create. NO FOREIGN KEY, because the target
  -- table is a column value — this is the one polymorphic reference in the schema and it is the
  -- price of a single review queue over eight tables (seven when this was written; M1c-07 added
  -- `venue_person`, and this line named M2-02 until M2-02 shipped as the storage bucket it always
  -- was and the attribution stopped being plausible). The consequence M2-06 owns: a target may be
  -- deleted between proposal and apply, so applying an update matches no row. M2-06 decided that
  -- IS an error — `apply_changeset` raises and the whole transaction goes back, because silently
  -- closing a Changeset with an approved item that never landed is the one outcome nobody would go
  -- looking for. This line predicted the opposite and is corrected rather than removed, since the
  -- missing foreign key is still why the case exists.
  target_id        uuid,

  -- The proposed column values. For a create, the whole row; for an update, only what changes,
  -- so the review screen can render before-and-after by reading the target live rather than
  -- against a snapshot that may be hours stale.
  proposed         jsonb not null,

  status           public.changeset_item_status not null default 'proposed',

  -- What happened, once M2-06 ran. `applied_id` is the row written — the new id for a create, the
  -- target for an update — and it is the other half of provenance: `source_id` on the record says
  -- which email it came out of, this says which proposed line put it there.
  applied_at       timestamptz,
  applied_id       uuid,

  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint changeset_item_changeset_id_fkey
    foreign key (changeset_id, organization_id)
    references public.changeset (id, organization_id)
    on delete cascade,

  -- An update with nothing to update, and a create that names a row it is supposedly creating,
  -- are both nonsense that M2-06 would have to guess its way past.
  constraint changeset_item_target_id_matches_operation
    check ((operation = 'update') = (target_id is not null)),

  constraint changeset_item_applied_together
    check ((applied_at is null) = (applied_id is null)),

  -- Nothing gets written without approval. This is docs/adr/0003's central sentence as a CHECK,
  -- so a bug in M2-06 that applied the wrong half of the queue fails loudly at the database
  -- rather than quietly in the tour.
  constraint changeset_item_applied_only_when_approved
    check (applied_at is null or status = 'approved'),

  -- `not null` does not mean "an object": `'null'::jsonb`, `'[]'`, `'3'` and `'"text"'` are all
  -- non-null jsonb and all pass it. M2-06 iterates this as a column map, so without this the
  -- malformed case surfaces as a runtime failure while applying rather than a refusal at the
  -- moment the proposal is written.
  constraint changeset_item_proposed_is_object
    check (jsonb_typeof(proposed) = 'object'),

  /*
   * THE MODEL PROPOSES DOMAIN FIELDS. IT DOES NOT PROPOSE IDENTITY.
   *
   * The exclusion of `tour_person` from `changeset_target` (see the header) stops a Source
   * proposing that somebody be added to a Tour. It stops one column short of the stronger path,
   * and this constraint is the rest of it: `person` IS an extractable target — an advance names
   * the promoter and the production manager — and `person.auth_user_id` is the column that binds
   * an authentication account to a Person. ADR 0005 and M1c-02 are explicit that the binding is
   * made by an invite and by nothing else; an `update person set auth_user_id = …` reached
   * through an approved Changeset item is exactly that binding made by a forwarded email
   * instead. `email` is the same class, since it decides where the next invite is sent.
   *
   * The threat is prompt injection, not a dishonest admin — an admin could edit the column by
   * hand, and may, except in a Sandbox, whose admin is a stranger (M3-09,
   * `20261216130000_sandbox.sql`). What must not exist is a path from text somebody else wrote, through twenty
   * plausible lines, to a relinked account that the approver never read as one.
   *
   * The rest of the list is bookkeeping the system owns rather than the model: `id`,
   * `organization_id` (M1a-09's composite keys), `source_id` (M2-06 writes provenance itself,
   * and a proposal that sets it could point a record at somebody else's Source) and the two
   * timestamps.
   */
  constraint changeset_item_proposes_no_reserved_columns
    check (not (proposed ?| array[
      'id', 'organization_id', 'source_id', 'created_at', 'updated_at', 'auth_user_id'
    ])),

  -- Apply order has to be total, because it is load-bearing: an item whose `proposed` references
  -- a row an earlier item creates resolves against that item's `applied_id`, so a tie makes the
  -- forward reference resolve against nothing. M1c-04 turned down a unique index on `event.kind`
  -- because it would forbid a real thing (two sets in one day) to tidy up a caller; this is the
  -- other case — two items claiming the same position is not a real thing, and the ordering is a
  -- correctness property rather than a presentation one.
  constraint changeset_item_sort_order_unique unique (changeset_id, sort_order)
);

comment on table public.changeset_item is
  'One proposed creation or edit, approved or rejected on its own (docs/adr/0003). `proposed` is '
  'column values for `target`; how a value inside it names another item in the same Changeset is '
  'a JSON convention M2-04 and M2-06 settle between them, not schema.';

comment on column public.changeset_item.target_id is
  'The existing row an update edits. Not a foreign key: `target` decides the table. It is also '
  'where entity resolution lands — "link to existing Accommodation" is an item carrying an id, '
  '"create new" is an item without one (docs/adr/0003).';

create index changeset_item_organization_id_idx on public.changeset_item (organization_id);

-- One index rather than two. The composite foreign key wants (changeset_id, organization_id) and
-- the only read is "this Changeset's items, in order", which is that pair as equalities with
-- sort_order falling out sorted — the same shape as event_day_id_order_idx.
create index changeset_item_changeset_id_organization_id_sort_order_idx
  on public.changeset_item (changeset_id, organization_id, sort_order);

-- updated_at -----------------------------------------------------------------------------------
-- `source` is absent on purpose; see above.

create trigger changeset_set_updated_at before update on public.changeset
  for each row execute function private.set_updated_at();

create trigger changeset_item_set_updated_at before update on public.changeset_item
  for each row execute function private.set_updated_at();

-- Resolving a Source to its Tour ---------------------------------------------------------------
-- The same shape as `private.day_tour_id` and `can_admin_day` (M1a-01): a Changeset never names
-- its Tour, so its policies would otherwise repeat the lookup. Each takes a per-row argument, so
-- each runs once per candidate row against a unique index — on tables holding one advance's worth
-- of rows.

create or replace function private.source_tour_id(p_source_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.tour_id from public.source s where s.id = p_source_id;
$$;

create or replace function private.can_admin_source(p_source_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_tour_admin(private.source_tour_id(p_source_id));
$$;

create or replace function private.changeset_tour_id(p_changeset_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.tour_id
  from public.changeset c
  join public.source s on s.id = c.source_id
  where c.id = p_changeset_id;
$$;

create or replace function private.can_admin_changeset(p_changeset_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_tour_admin(private.changeset_tour_id(p_changeset_id));
$$;

comment on function private.can_admin_source(uuid) is
  'True when the signed-in Person administers the Tour a Source was dropped into. Sources are '
  'admin-only in full — read included (docs/adr/0003).';

-- Grants and policies ---------------------------------------------------------------------------
-- Admin-only throughout, and that is ADR 0003 rather than caution: a Source is a forwarded email
-- in full, which routinely carries a deal memo, a phone number and a guarantee alongside the
-- load-in time. The Day Sheet is the filtered rendering; the Source is not.
--
-- Note that this is TOUR admin and not organization admin, unlike `person_invite`. An invite has
-- to be mintable for a Person who is on no Tour yet, so it had no Tour to test against; a Source
-- always has one, and an admin on Tour A has no business reading Tour B's advances.
--
-- `anon` gets no grant on these three tables, in this migration or any other. A Share Link holder
-- therefore sees no Source, no Changeset and no item — not by a condition that could be written
-- wrong, but by there being no policy to write it in (docs/adr/0002).
--
-- It does NOT follow that a Share Link holder sees nothing this migration adds. M1a-04 grants
-- `anon` table-level `select` on `day`, `event` and `venue`, and a table-level grant covers
-- columns added afterwards — so the `source_id` added to those three below is readable by a link
-- holder today. That is an opaque uuid with no readable row behind it, which is why it is left
-- rather than fixed with a column-level grant: narrowing a table grant to a column list means
-- every future column is silently unreadable until someone remembers to add it, and that trade is
-- much worse than an exposed uuid. Worth knowing before assuming this migration is invisible to
-- `anon`.

revoke all on public.source from anon, authenticated;
grant select, insert, delete on public.source to authenticated;

revoke all on public.changeset from anon, authenticated;
grant select, insert, update on public.changeset to authenticated;

revoke all on public.changeset_item from anon, authenticated;
grant select, insert, update on public.changeset_item to authenticated;

alter table public.source enable row level security;
alter table public.changeset enable row level security;
alter table public.changeset_item enable row level security;

-- Source. Delete is granted and Changesets cascade off it, which is ADR 0003's "individually
-- deletable" — one Source goes, its proposals go with it, and the records already written survive
-- with their provenance cleared. See the seven columns below for why that is the right nulling.
create policy source_select_admin on public.source
  for select to authenticated
  using (private.is_tour_admin(tour_id));

create policy source_insert_admin on public.source
  for insert to authenticated
  with check (private.is_tour_admin(tour_id));

create policy source_delete_admin on public.source
  for delete to authenticated
  using (private.is_tour_admin(tour_id));

-- Changeset. No delete: discarding sets `status`, so a Changeset somebody looked at and threw
-- away stays on the record, exactly as a revoked invite does. Deleting the Source is the way one
-- goes.
create policy changeset_select_admin on public.changeset
  for select to authenticated
  using (private.can_admin_source(source_id));

create policy changeset_insert_admin on public.changeset
  for insert to authenticated
  with check (private.can_admin_source(source_id));

-- The `with check` is the half that matters, as it is on `event`: without it an admin could move
-- a Changeset onto a Source belonging to a Tour they do not administer.
create policy changeset_update_admin on public.changeset
  for update to authenticated
  using (private.can_admin_source(source_id))
  with check (private.can_admin_source(source_id));

create policy changeset_item_select_admin on public.changeset_item
  for select to authenticated
  using (private.can_admin_changeset(changeset_id));

create policy changeset_item_insert_admin on public.changeset_item
  for insert to authenticated
  with check (private.can_admin_changeset(changeset_id));

create policy changeset_item_update_admin on public.changeset_item
  for update to authenticated
  using (private.can_admin_changeset(changeset_id))
  with check (private.can_admin_changeset(changeset_id));

-- Provenance ------------------------------------------------------------------------------------
-- "Every written record retains a reference to its Source, so any field can be traced back to the
-- email or image behind it" (docs/adr/0003). Seven columns, one per extractable table, matching
-- `changeset_target` value for value.
--
-- WHAT DELETING A SOURCE DOES, which is the decision in this block. `on delete set null` — never
-- cascade and never restrict.
--
--   cascade would mean deleting an email deletes the Days, the flights and the hotel bookings
--   that came out of it, weeks later, from a screen whose whole purpose is tidying up. The Source
--   is the evidence; the records are the tour.
--
--   restrict would mean a Source becomes undeletable the moment anything is approved out of it,
--   which is precisely the opposite of "Sources therefore persist, in private storage, admin-only,
--   and INDIVIDUALLY DELETABLE".
--
--   set null says the true thing: the record stands, and where it came from is no longer known,
--   because the thing it came from is gone. That is what deleting a Source means.
--
-- The column list on `set null` is not optional — without it Postgres nulls the whole composite
-- key including `organization_id`, which is `not null`, so the DELETE would fail rather than the
-- reference clearing (M1a-09 records the same trap for `day.venue_id`).
--
-- NULL IS THE ORDINARY VALUE HERE. Everything typed in by hand, everything in the seed, and every
-- record that outlived the Source it came from has no source_id. A screen reading this column has
-- to treat null as "a human put this here", not as missing data.
--
-- THIS MAKES TWO EMBEDS AMBIGUOUS, and it will cost M2-02 or M2-05 an hour otherwise. `source`
-- already references `person` (`created_by`); `person` now references `source` (`source_id`).
-- Two relationships between the same pair of tables is exactly what M1a-09 warns about, so
-- PostgREST refuses `source?select=id,person(full_name)` with PGRST201 and demands a hint —
-- `person!source_created_by_fkey(full_name)` for "who dropped this Source",
-- `person!person_source_id_fkey(...)` for "the People this Source created". Every other embed in
-- the app is unaffected; it is only this pair.
--
-- And note the asymmetry the composite key creates: `venue`, `accommodation` and `person` are
-- organization-scoped and outlive any Tour, so one of them can point at a Source on a Tour the
-- reader is not on. They get null back from the embed rather than an error, because `source` has
-- no policy for them — which is the fail-closed answer and needs no code.

do $$
declare
  t text;
begin
  foreach t in array array[
    'day', 'event', 'venue', 'accommodation', 'accommodation_booking', 'travel', 'person'
  ]
  loop
    execute format('alter table public.%I add column source_id uuid', t);

    execute format(
      'alter table public.%I add constraint %I
         foreign key (source_id, organization_id)
         references public.source (id, organization_id)
         on delete set null (source_id)',
      t, t || '_source_id_fkey'
    );

    -- Partial: a foreign key wants a covering index so deleting the parent does not scan the
    -- child, and deleting a Source is a thing the product does. Partial because the null case is
    -- the common one and there is no reason to store rows the key will never match.
    execute format(
      'create index %I on public.%I (source_id, organization_id) where source_id is not null',
      t || '_source_id_organization_id_idx', t
    );

    execute format(
      'comment on column public.%I.source_id is %L',
      t,
      'The Source this record was extracted from, or null when a human typed it in (docs/adr/0003). '
      'Cleared rather than cascaded when the Source is deleted: the record is the tour, the Source '
      'was only the evidence.'
    );
  end loop;
end;
$$;
