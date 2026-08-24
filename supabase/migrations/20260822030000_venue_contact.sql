-- M1c-07 — the venue contact that had no table, and the question a screen has to ask before it
-- draws a control.
--
-- `design/Main.dc.html` prints `PRODUCTION  Dana Whitfield · +1 831 555 0147` inside the VENUE
-- block, and until now nothing in the schema could hold it. M1c-04 declined to invent the
-- relationship and recorded the decision here; this is that decision.
--
-- WHY A JOIN TABLE AND NOT COLUMNS ON `venue`. Three columns — `contact_name`, `contact_phone`,
-- `contact_email` — are the cheap answer and they are wrong twice over. They are wrong the second
-- a room has two contacts, which is the ordinary case: a production manager and a box office and
-- a promoter's rep are three different people at one address, and three columns hold the first one
-- and silently overwrite it with the second. And they are wrong in the way docs/adr/0005 already
-- argued at length — a name and a number in a second table *is* a second contact record for a
-- human this system may already hold, and the failure mode is that somebody updates the number in
-- one of them and the Day Sheet disagrees with the directory. A Person is a Person whether or not
-- they ever sign in, and CONTEXT.md counts a promoter as one.
--
-- WHAT IT COSTS, STATED RATHER THAN DISCOVERED LATER. A venue contact is a Person, and a Person is
-- organization-scoped, so the same production manager at a room two different organizations both
-- play is two rows. ADR 0005 already accepts that and says why. It also means the contact is a
-- Person on no Tour, which is the reason for the second policy below.

create table public.venue_person (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organization (id) on delete cascade,
  venue_id uuid not null,
  person_id uuid not null,
  -- The label the Day Sheet prints — PRODUCTION, BOX OFFICE, PROMOTER. Free text, exactly as
  -- `tour_person.role` is: it is a job title and not a permission, and inventing an enum for it
  -- would be inventing the vocabulary of every room on the circuit.
  role text,
  notes text,
  source_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- M1a-09's pattern, and not decoration: the composite keys are what stop a Tour admin linking a
  -- Person from one organization to a Venue in another. The single-column form would let the row
  -- be well-formed and cross-tenant at the same time.
  constraint venue_person_venue_fkey foreign key (venue_id, organization_id)
    references public.venue (id, organization_id) on delete cascade,
  constraint venue_person_person_fkey foreign key (person_id, organization_id)
    references public.person (id, organization_id) on delete cascade,
  constraint venue_person_source_fkey foreign key (source_id, organization_id)
    references public.source (id, organization_id) on delete set null (source_id),

  constraint venue_person_id_organization_id_key unique (id, organization_id),
  -- One row per human per room. A second role for the same person at the same venue is an edit,
  -- not a second row — otherwise the sheet prints them twice.
  constraint venue_person_unique_per_venue unique (venue_id, person_id)
);

create index venue_person_venue_id_idx on public.venue_person (venue_id, organization_id);
create index venue_person_person_id_idx on public.venue_person (person_id, organization_id);
create index venue_person_organization_id_idx on public.venue_person (organization_id);
create index venue_person_source_id_organization_id_idx
  on public.venue_person (source_id, organization_id) where source_id is not null;

create trigger venue_person_set_updated_at
  before update on public.venue_person
  for each row execute function private.set_updated_at();

alter table public.venue_person enable row level security;

-- Grants first: RLS is the lock, but Supabase's defaults leave `anon` fully granted on a new
-- table — on the deployed project; a current local CLI grants less, see M1a-02 — so M1a-02
-- narrowed every one of them and a new table has to be narrowed with it.
revoke all on public.venue_person from anon, authenticated;
grant select, insert, update, delete on public.venue_person to authenticated;

-- Read and write mirror `venue` exactly, because this is venue-level knowledge and not a Tour's:
-- a Venue survives across Tours and accumulates local knowledge with each visit (CONTEXT.md), and
-- who to call at the room is precisely that knowledge.
create policy venue_person_select_org_member on public.venue_person
  for select to authenticated using ((select private.is_org_member(organization_id)));

-- NO SHARE LINK POLICY, AND NO GRANT TO `anon`. That was written first and then taken out, because
-- the suite caught what it would actually have produced.
--
-- `anon` has no grant on `public.person` (M1a-02 narrowed every one of them), so a Share Link
-- holder could have read the *link* row and not the human it points at — a PRODUCTION line with no
-- name on it, which is the exact failure `person_select_venue_contact` below exists to prevent.
-- Fixing that properly means granting `anon` select on `person`, and that is not a line to add
-- speculatively: a Share Link is the least-trusted population in the system, the URL can be
-- forwarded to anybody, and the payload is a working mobile number.
--
-- It is also not this task's call. `design/ShareLink.dc.html` is M1c-08's artboard and M1c-08 is the
-- task that knows what a logged-out outsider is meant to see. Recorded there rather than guessed at
-- here, and the fail-closed direction costs nothing today because nothing renders that view yet.

create policy venue_person_insert_org_admin on public.venue_person
  for insert to authenticated with check ((select private.is_org_admin(organization_id)));

create policy venue_person_update_org_admin on public.venue_person
  for update to authenticated using ((select private.is_org_admin(organization_id)))
  with check ((select private.is_org_admin(organization_id)));

create policy venue_person_delete_org_admin on public.venue_person
  for delete to authenticated using ((select private.is_org_admin(organization_id)));

-- THE POLICY WITHOUT WHICH THE WHOLE FEATURE RETURNS NULLS.
--
-- `person_select_colleague` (M1a-02) lets you read yourself and anybody who shares a Tour with
-- you. A venue's production manager shares no Tour with anyone — they are not on `tour_person`,
-- which is the point of them — so an embed through `venue_person` would resolve the join row and
-- then hand back `person: null`, and the contact would vanish from the Day Sheet without a trace
-- — `venueContactsOf` drops a link whose Person did not resolve, deliberately, so what a reader
-- sees is a venue with no contact rather than a labelled blank.
-- Found by reading the existing policy rather than by watching it happen, which is the only reason
-- it is not a bug in this migration.
--
-- WHAT IT ACTUALLY TESTS, because the first version of this comment claimed something narrower
-- than the predicate does and an adversarial review caught it. It asks "is this Person attached to
-- a venue in an organization you are a member of" — which is organization membership, the thing the
-- comment used to say it was not. It reads as venue-scoped only because `venue_select_org_member`
-- happens to use the same test, so "can read the venue" and "is in the organization" coincide
-- today. They are not the same sentence and this file should not have implied they were.
--
-- The consequence, stated rather than left to be found: attaching any Person to any venue in the
-- organization makes their whole row readable to every member of it — name, phone, email, notes.
-- That is the point for a production manager and a real widening for anybody else, because RLS is
-- row-level and there is no column filter here. An admin linking an existing crew member to a venue
-- publishes them to the organization. Whole-record, like every other visibility decision in this
-- schema (docs/adr/0002), and worth knowing before using this table for anything but the contact
-- it was built for.
--
-- Widening `person_select_colleague` instead would hand every reader the whole directory
-- unconditionally, which is what that policy exists to withhold. This is still narrower than that;
-- it is just not as narrow as it read.

create or replace function private.is_venue_contact(p_person_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.venue_person vp
    where vp.person_id = p_person_id
      -- Organization members only, matching `venue_person`'s own select policy. A Share Link
      -- holder reaches neither, deliberately — see the note above.
      and (select private.is_org_member(vp.organization_id))
  );
$$;

-- `security definer`, so the lookup does not re-enter `venue_person`'s own policies from inside a
-- policy on `person`. Everything it consults is either a column on the row or another `private`
-- definer function, so there is no path back to `person`'s policies and no recursion.
comment on function private.is_venue_contact(uuid) is
  'Is this Person attached to a Venue the caller may read? Used by person_select_venue_contact.';

create policy person_select_venue_contact on public.person
  for select to authenticated using ((select private.is_venue_contact(id)));

-- CAN THIS READER EDIT THIS DAY?
--
-- The day editor must not draw controls RLS will refuse (M1c-07), so a screen has to be able to
-- ask the question the policies ask. It could re-derive it — `tour_person` is readable to the
-- tour, and `is_tour_admin` is one `exists` over it — and that is precisely the drift this repo
-- keeps paying for: two copies of one rule, in two languages, and the one that goes stale is the
-- one nobody tests. So the app asks the database instead.
--
-- In `public` and `security definer` for the same reason `create_share_link` and the two invite
-- functions are (AGENTS.md): `private` grants no USAGE to `authenticated` and is not an exposed
-- PostgREST schema, so a function there cannot be called over the API at all. The rule itself
-- stays in `private` next to the policies; this only makes the existing answer reachable.
--
-- It answers `false` rather than raising for a Day that does not exist or that the caller cannot
-- see, which is the same shape the screen already needs: not permitted and not there are the same
-- answer, deliberately, so this cannot be used to ask which Day ids exist (M1c-04, M1c-08).

create or replace function public.can_admin_day(p_day_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.can_admin_day(p_day_id), false);
$$;

comment on function public.can_admin_day(uuid) is
  'May the caller write this Day? The same question event/day/booking policies ask, made callable.';

revoke all on function public.can_admin_day(uuid) from public;
grant execute on function public.can_admin_day(uuid) to authenticated;

-- A venue contact is extractable, so it is a changeset target (M2-01).
--
-- `venue_person` carries a `source_id` like the other seven, and `src/lib/supabase/types.ts` checks
-- the enum and the provenance columns against each other on every typecheck — which is how this
-- omission was caught rather than discovered by M2-06 at apply time. Adding the column without the
-- value would have been a record extraction can write and the review UI cannot show.
--
-- It belongs there on the merits, not just to satisfy the assertion: `PRODUCTION  Dana Whitfield ·
-- +1 831 555 0147` is a line out of a venue advance, which is the exact document M2 exists to read.
--
-- And it does not cross the line M2-01 drew. `tour_person` is deliberately *not* a target because
-- putting somebody on a Tour is granting access, and access is linked by an invite and nothing else
-- (docs/adr/0005). A venue contact grants nothing — it is a phone number for a room — so it is
-- knowledge rather than access, which is the side of that line extraction is allowed on.
--
-- `alter type … add value` may run inside a transaction as long as the new value is not *used* in
-- the same one (M1a-10 hit the other half of this rule). Nothing below uses it.
alter type public.changeset_target add value if not exists 'venue_person';
