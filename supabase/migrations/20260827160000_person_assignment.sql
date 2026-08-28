-- M2-22 — a Travel record says how the party moves and could not say who is on it, and an
-- Accommodation booking could not say whose room 412 is.
--
-- Raised from use: "I tried adding a flight. It wasn't attached to any person." M2-22 measured the
-- live schema and found that every Person-bearing relation in `public` was `tour_person`,
-- `venue_person`, `person_invite` and `day_view` — so nothing was broken, the capability was never
-- built. This is the capability.
--
-- TWO JOIN TABLES, NOT ONE POLYMORPHIC ASSIGNMENT TABLE. M2-22 named both shapes and pointed at
-- `changeset_item.target_id` as this repo's worked example of what the second costs: a column that
-- names a row in one of several tables can carry no foreign key, so `apply_changeset` has to raise
-- its own `23503` by hand and a uuid the model got nearly right is accepted by the database and
-- discovered weeks later. The composite tenant guard M1a-09 put on every other join is the sharper
-- version of the same argument — `(travel_id, organization_id) references travel (id,
-- organization_id)` is what stops a row being well-formed and cross-tenant at once, and there is no
-- polymorphic form of it at all. Two tables is more DDL and strictly fewer things that can be wrong.
--
-- WHAT EACH ONE CARRIES BEYOND THE PAIR OF IDS, AND WHY IT IS NOT DECORATION. M2-22 states the two
-- questions the schema could not answer as "who is on AS 1129" and "whose room is 412" — so `room`
-- is half of the stated requirement rather than a field invented here. `seat` is its Travel twin and
-- is the one addition this migration makes on symmetry rather than on the entry: a party of six on
-- one flight with three seat assignments and three blanks is the ordinary state of a tour advance,
-- and the alternative is that it goes in `notes` where nothing can read it.
--
-- WHAT THIS DELIBERATELY DOES NOT DO, because M2-22 says it is a bigger decision than a migration.
-- `visibility` stays on the parent record and is not consulted per Person. A staff-only flight
-- carrying one crew member is readable by Tour admins and not by the crew member on it, exactly as
-- it was before this file existed. "May I see my own flight" is a third access level on
-- `tour_person` and a change to docs/adr/0002 — 20260820232411_rls_policies_sensitive.sql says so in
-- as many words — and answering it inside a feature migration would be deciding an ADR by
-- implication. It is recorded as its own backlog entry instead.

-- Both parents need something a composite foreign key can point at. M1a-09 gave `unique (id,
-- organization_id)` to the six tables that were parents at the time — `act`, `tour`, `day`, `venue`,
-- `accommodation` and `person` — and `travel` and `accommodation_booking` were leaves, so they never
-- got one. Redundant against the primary key and required by Postgres: without it the reference
-- below is refused with `42830 there is no unique constraint matching given keys`, which is how this
-- omission was found rather than reasoned about.
alter table public.travel
  add constraint travel_id_organization_id_key unique (id, organization_id);

alter table public.accommodation_booking
  add constraint accommodation_booking_id_organization_id_key unique (id, organization_id);

create table public.travel_person (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organization (id) on delete cascade,
  travel_id uuid not null,
  person_id uuid not null,
  -- Free text, like `tour_person.role` and `venue_person.role`, and for the same reason: "12A",
  -- "row 3", "middle bench" and "driver" are all things a real itinerary says and no enum covers.
  seat text,
  notes text,
  source_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint travel_person_travel_fkey foreign key (travel_id, organization_id)
    references public.travel (id, organization_id) on delete cascade,
  constraint travel_person_person_fkey foreign key (person_id, organization_id)
    references public.person (id, organization_id) on delete cascade,
  constraint travel_person_source_fkey foreign key (source_id, organization_id)
    references public.source (id, organization_id) on delete set null (source_id),

  constraint travel_person_id_organization_id_key unique (id, organization_id),
  -- One row per human per leg. A second seat for the same person on the same flight is an edit.
  constraint travel_person_unique_per_travel unique (travel_id, person_id)
);

create index travel_person_travel_id_idx on public.travel_person (travel_id, organization_id);
create index travel_person_person_id_idx on public.travel_person (person_id, organization_id);
create index travel_person_organization_id_idx on public.travel_person (organization_id);
create index travel_person_source_id_organization_id_idx
  on public.travel_person (source_id, organization_id) where source_id is not null;

create table public.accommodation_booking_person (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organization (id) on delete cascade,
  accommodation_booking_id uuid not null,
  person_id uuid not null,
  -- "412", "Suite 2", "twin with Marco". Free text for the same reason `seat` is.
  room text,
  notes text,
  source_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint accommodation_booking_person_booking_fkey
    foreign key (accommodation_booking_id, organization_id)
    references public.accommodation_booking (id, organization_id) on delete cascade,
  constraint accommodation_booking_person_person_fkey foreign key (person_id, organization_id)
    references public.person (id, organization_id) on delete cascade,
  constraint accommodation_booking_person_source_fkey foreign key (source_id, organization_id)
    references public.source (id, organization_id) on delete set null (source_id),

  constraint accommodation_booking_person_id_organization_id_key unique (id, organization_id),
  constraint accommodation_booking_person_unique_per_booking
    unique (accommodation_booking_id, person_id)
);

create index accommodation_booking_person_booking_id_idx
  on public.accommodation_booking_person (accommodation_booking_id, organization_id);
create index accommodation_booking_person_person_id_idx
  on public.accommodation_booking_person (person_id, organization_id);
create index accommodation_booking_person_organization_id_idx
  on public.accommodation_booking_person (organization_id);
create index accommodation_booking_person_source_id_organization_id_idx
  on public.accommodation_booking_person (source_id, organization_id) where source_id is not null;

create trigger travel_person_set_updated_at
  before update on public.travel_person
  for each row execute function private.set_updated_at();

create trigger accommodation_booking_person_set_updated_at
  before update on public.accommodation_booking_person
  for each row execute function private.set_updated_at();

alter table public.travel_person enable row level security;
alter table public.accommodation_booking_person enable row level security;

-- Grants first. Supabase's defaults leave `anon` fully granted on a new table on the deployed
-- project — a current local CLI grants less, see M1a-02 — so a new table has to be narrowed with
-- the rest of them. No grant to `anon` and no Share Link policy: `travel` and
-- `accommodation_booking` reach a Share Link holder through no policy in any migration, so a table
-- hanging off them must not be the first thing that does.
revoke all on public.travel_person from anon, authenticated;
revoke all on public.accommodation_booking_person from anon, authenticated;
grant select, insert, update, delete on public.travel_person to authenticated;
grant select, insert, update, delete on public.accommodation_booking_person to authenticated;

-- WHO MAY READ AN ASSIGNMENT: WHOEVER MAY READ THE RECORD IT HANGS OFF, ASKED RATHER THAN RESTATED.
--
-- The obvious implementation is a `private.can_read_travel` helper repeating
-- `travel_select_visible`'s predicate — `can_admin_day(day_id) or (visibility = 'tour' and
-- can_read_day(day_id))` — and that is a second copy of a visibility rule in a second place, which
-- is the drift this repo has paid for twice (AGENTS.md, and the header of
-- `src/app/day/[id]/edit/page.tsx`). The `exists` below names no rule at all. A policy expression is
-- evaluated with the caller's privileges, so a subquery against `public.travel` has `travel`'s own
-- SELECT policy applied to it: the row is visible here exactly when it is visible there, and a third
-- access level added to docs/adr/0002 later changes one file rather than three.
--
-- Measured rather than assumed, in a rolled-back transaction on the local stack, over a Tour with
-- one `tour`-visible Travel and one `staff` one, each carrying an assignment for the same crew
-- member: the admin counts **2 of 2** `travel_person` rows and the crew member counts **1 of 2** —
-- and **1 of 2** on `accommodation_booking_person`, whose parent is set up the same way. So the
-- visibility clause reaches this table without being written in it. The crew member's insert against
-- the visible leg was refused in the same run, which is the write half. The nesting works because
-- the inner policy is a stored policy expression, which is what lets it reach `private.can_admin_day`
-- under the `revoke usage on schema private from public` that would refuse a function body
-- (AGENTS.md). `rls.sql` carries the same assertion so it stays true.
--
-- WRITES CANNOT BE ASKED THE SAME WAY and so do name one atom. A SELECT policy is what a subquery
-- consults; there is no form of `exists` that asks "may I update this Travel". So the write policies
-- below call `private.can_admin_day` on the parent's Day, which is the same single call
-- `travel_insert_admin` and `accommodation_booking_insert_admin` make. That is an atom shared, not a
-- composite rule restated: what is not repeated anywhere is the `visibility` clause.

create policy travel_person_select_readable on public.travel_person
  for select to authenticated
  using (exists (select 1 from public.travel t where t.id = travel_id));

create policy travel_person_insert_admin on public.travel_person
  for insert to authenticated
  with check (
    exists (
      select 1 from public.travel t
       where t.id = travel_id and private.can_admin_day(t.day_id)
    )
  );

create policy travel_person_update_admin on public.travel_person
  for update to authenticated
  using (
    exists (
      select 1 from public.travel t
       where t.id = travel_id and private.can_admin_day(t.day_id)
    )
  )
  with check (
    exists (
      select 1 from public.travel t
       where t.id = travel_id and private.can_admin_day(t.day_id)
    )
  );

create policy travel_person_delete_admin on public.travel_person
  for delete to authenticated
  using (
    exists (
      select 1 from public.travel t
       where t.id = travel_id and private.can_admin_day(t.day_id)
    )
  );

create policy accommodation_booking_person_select_readable on public.accommodation_booking_person
  for select to authenticated
  using (
    exists (
      select 1 from public.accommodation_booking b where b.id = accommodation_booking_id
    )
  );

create policy accommodation_booking_person_insert_admin on public.accommodation_booking_person
  for insert to authenticated
  with check (
    exists (
      select 1 from public.accommodation_booking b
       where b.id = accommodation_booking_id and private.can_admin_day(b.day_id)
    )
  );

create policy accommodation_booking_person_update_admin on public.accommodation_booking_person
  for update to authenticated
  using (
    exists (
      select 1 from public.accommodation_booking b
       where b.id = accommodation_booking_id and private.can_admin_day(b.day_id)
    )
  )
  with check (
    exists (
      select 1 from public.accommodation_booking b
       where b.id = accommodation_booking_id and private.can_admin_day(b.day_id)
    )
  );

create policy accommodation_booking_person_delete_admin on public.accommodation_booking_person
  for delete to authenticated
  using (
    exists (
      select 1 from public.accommodation_booking b
       where b.id = accommodation_booking_id and private.can_admin_day(b.day_id)
    )
  );

-- THE PERSON ON THE OTHER END HAS TO RESOLVE, WHICH IS THE TRAP M1c-07 DOCUMENTED AND THIS ONE
-- ESCAPES RATHER THAN SOLVES.
--
-- `venue_person` needed `person_select_venue_contact` because a venue's production manager is on no
-- Tour, so `person_select_colleague` returned null and the contact vanished from the sheet without a
-- trace. Nothing equivalent is added here, and that is a claim about who gets assigned rather than
-- an oversight: the two screens that write these tables offer the Tour's own People, and every one
-- of those is a colleague of the reader by construction. A Person reachable to the reader only as a
-- venue contact resolves through that policy instead. What is left over is a Person the reader can
-- see through neither — which is unreachable from the UI and possible from a hand-built POST. The
-- Day Sheet drops such a row the way `venueContactsOf` already drops an unresolved venue contact;
-- the day editor draws it as an unnamed row instead, because that one carries a control for removing
-- it. `src/lib/tour/day-editor.ts` writes the split out. `rls.sql` asserts that no new `person` row
-- became readable through either table.

-- Extractable, so both are changeset targets (M2-01, docs/adr/0003) --------------------------------
--
-- An itinerary email is where "Sarah and Tom on AS 1129, seats 12A and 12B" is written down, which
-- is the exact document M2 exists to read, so the columns above are proposable and
-- `src/lib/tour/extract.ts` decides which.
--
-- IT DOES NOT CROSS THE LINE M2-01 DREW, and the line is worth restating because these two tables
-- look like `tour_person`, which is deliberately not a target. Putting somebody on a Tour is
-- granting access, and access is linked by an invite and nothing else (docs/adr/0005). Putting
-- somebody on a flight grants nothing at all — it does not widen what they may read, precisely
-- because this migration left `visibility` on the parent — so it is knowledge rather than access,
-- which is the side of that line extraction is allowed on.
--
-- Both carry `source_id`, so `_EveryProvenanceIsATarget` in `src/lib/supabase/types.ts` fails the
-- typecheck if either value is missing here, and `_EveryTargetIsProposable` in `extract.ts` fails
-- until somebody has decided which columns a Source may write. Adding the value without the column
-- or the column without the value is a state the database would accept and M2-06 would discover at
-- apply time.
--
-- `alter type … add value` may run inside a transaction as long as the new value is not *used* in
-- the same one (AGENTS.md, M1a-10, M2-15). Nothing below uses either.
alter type public.changeset_target add value if not exists 'travel_person';
alter type public.changeset_target add value if not exists 'accommodation_booking_person';
