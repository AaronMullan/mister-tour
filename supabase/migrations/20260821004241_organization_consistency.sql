-- Organization-consistency constraints (M1a-09).
--
-- Every table carries `organization_id` so that multi-tenancy is a migration rather than a
-- rewrite. Nothing until now made that column agree with the row's parent: a Tour admin could
-- insert a Day whose `tour_id` points at one organization and whose `organization_id` says
-- another. RLS does not catch this and was never going to — a policy decides who may write a row,
-- not whether the row means anything.
--
-- The damage is quiet and it is exactly the kind this schema is shaped to prevent. `organization_id`
-- is what a future multi-tenant world will filter on, and `private.is_org_member()` already keys
-- off it today. A Day filed under the wrong organization is invisible to the Tour it belongs to
-- and visible to an organization it does not.
--
-- COMPOSITE FOREIGN KEYS RATHER THAN TRIGGERS. Each parent gains a `unique (id, organization_id)`
-- — redundant against its primary key, but a foreign key needs a unique constraint to point at —
-- and each child's reference is widened to carry `organization_id` along with it. Postgres then
-- enforces the pairing itself, on insert and on update, on both sides, with no function to
-- maintain and nothing to forget. A trigger would have to be written eleven times and audited
-- eleven times.
--
-- The constraints keep their existing names. They are strictly stronger than what they replace,
-- and reusing the name keeps PostgREST's embedding hints stable.
--
-- WHY THE OLD SINGLE-COLUMN KEYS ARE DROPPED RATHER THAN KEPT ALONGSIDE. Two foreign keys between
-- the same pair of tables makes an embed ambiguous — PostgREST refuses `day?select=*,tour(*)` with
-- "more than one relationship was found" and demands a disambiguating hint on every call. The
-- composite key subsumes the old one entirely, so keeping both would buy nothing and cost that.

-- Parents: give each one something a composite key can reference ----------------------------------

alter table public.act
  add constraint act_id_organization_id_key unique (id, organization_id);

alter table public.tour
  add constraint tour_id_organization_id_key unique (id, organization_id);

alter table public.day
  add constraint day_id_organization_id_key unique (id, organization_id);

alter table public.venue
  add constraint venue_id_organization_id_key unique (id, organization_id);

alter table public.accommodation
  add constraint accommodation_id_organization_id_key unique (id, organization_id);

alter table public.person
  add constraint person_id_organization_id_key unique (id, organization_id);

-- Children: widen every reference to carry the organization ---------------------------------------
-- Delete behaviour is carried over unchanged from the core schema. Note `on delete set null
-- (column)`: without naming the column Postgres would try to null the whole key, including
-- `organization_id`, which is `not null` — so the delete would fail rather than the reference
-- clearing. That form needs Postgres 15 or later; this project is on 17.
--
-- Update behaviour is left at the default, `no action`. Moving a record between organizations is
-- therefore blocked rather than cascaded, which is the answer we want: with one tenant it cannot
-- come up, and with several it should be a considered operation and not a side effect.

-- A Tour and its Act.
alter table public.tour drop constraint tour_act_id_fkey;
alter table public.tour
  add constraint tour_act_id_fkey
  foreign key (act_id, organization_id)
  references public.act (id, organization_id)
  on delete restrict;

-- A Day, its Tour, and the Venue it plays.
alter table public.day drop constraint day_tour_id_fkey;
alter table public.day
  add constraint day_tour_id_fkey
  foreign key (tour_id, organization_id)
  references public.tour (id, organization_id)
  on delete cascade;

alter table public.day drop constraint day_venue_id_fkey;
alter table public.day
  add constraint day_venue_id_fkey
  foreign key (venue_id, organization_id)
  references public.venue (id, organization_id)
  on delete set null (venue_id);

-- An Event and its Day. The Day is recorded, never calculated (docs/adr/0001); this makes sure the
-- recorded one is at least in the right organization.
alter table public.event drop constraint event_day_id_fkey;
alter table public.event
  add constraint event_day_id_fkey
  foreign key (day_id, organization_id)
  references public.day (id, organization_id)
  on delete cascade;

-- The sensitive pair.
alter table public.accommodation_booking drop constraint accommodation_booking_day_id_fkey;
alter table public.accommodation_booking
  add constraint accommodation_booking_day_id_fkey
  foreign key (day_id, organization_id)
  references public.day (id, organization_id)
  on delete cascade;

alter table public.accommodation_booking drop constraint accommodation_booking_accommodation_id_fkey;
alter table public.accommodation_booking
  add constraint accommodation_booking_accommodation_id_fkey
  foreign key (accommodation_id, organization_id)
  references public.accommodation (id, organization_id)
  on delete restrict;

alter table public.travel drop constraint travel_day_id_fkey;
alter table public.travel
  add constraint travel_day_id_fkey
  foreign key (day_id, organization_id)
  references public.day (id, organization_id)
  on delete cascade;

-- Tour membership. Both ends matter: this is the table every RLS policy resolves through, so a
-- row pairing a Person from one organization with a Tour from another would hand that Person a
-- Tour they can read.
alter table public.tour_person drop constraint tour_person_tour_id_fkey;
alter table public.tour_person
  add constraint tour_person_tour_id_fkey
  foreign key (tour_id, organization_id)
  references public.tour (id, organization_id)
  on delete cascade;

alter table public.tour_person drop constraint tour_person_person_id_fkey;
alter table public.tour_person
  add constraint tour_person_person_id_fkey
  foreign key (person_id, organization_id)
  references public.person (id, organization_id)
  on delete cascade;

-- Share Links: the Day they open and the Person who minted them.
alter table public.share_link drop constraint share_link_day_id_fkey;
alter table public.share_link
  add constraint share_link_day_id_fkey
  foreign key (day_id, organization_id)
  references public.day (id, organization_id)
  on delete cascade;

alter table public.share_link drop constraint share_link_created_by_fkey;
alter table public.share_link
  add constraint share_link_created_by_fkey
  foreign key (created_by, organization_id)
  references public.person (id, organization_id)
  on delete set null (created_by);

-- Indexes for the widened keys --------------------------------------------------------------------
-- A foreign key wants an index on the referencing side so that deleting a parent does not scan the
-- child. The existing single-column indexes are prefixes of these rather than matches, so each
-- widened key gets one that fits it.
--
-- Nullable references get partial indexes: a Day with no Venue and a Share Link with no minter are
-- both ordinary, and there is no reason to store rows the key will never match.

create index if not exists tour_act_id_organization_id_idx
  on public.tour (act_id, organization_id);

create index if not exists day_tour_id_organization_id_idx
  on public.day (tour_id, organization_id);

create index if not exists day_venue_id_organization_id_idx
  on public.day (venue_id, organization_id)
  where venue_id is not null;

create index if not exists event_day_id_organization_id_idx
  on public.event (day_id, organization_id);

create index if not exists accommodation_booking_day_id_organization_id_idx
  on public.accommodation_booking (day_id, organization_id);

create index if not exists accommodation_booking_accommodation_id_organization_id_idx
  on public.accommodation_booking (accommodation_id, organization_id);

create index if not exists travel_day_id_organization_id_idx
  on public.travel (day_id, organization_id);

create index if not exists tour_person_tour_id_organization_id_idx
  on public.tour_person (tour_id, organization_id);

create index if not exists tour_person_person_id_organization_id_idx
  on public.tour_person (person_id, organization_id);

create index if not exists share_link_day_id_organization_id_idx
  on public.share_link (day_id, organization_id);

create index if not exists share_link_created_by_organization_id_idx
  on public.share_link (created_by, organization_id)
  where created_by is not null;

-- The single-column indexes these replace. Each is a strict prefix of a composite above, so it can
-- answer nothing the new one cannot, and every one of them is on a table that will hold a tour's
-- worth of rows rather than a warehouse's.
drop index if exists public.tour_act_id_idx;
drop index if exists public.day_venue_id_idx;
drop index if exists public.accommodation_booking_day_id_idx;
drop index if exists public.accommodation_booking_accommodation_id_idx;
drop index if exists public.travel_day_id_idx;
drop index if exists public.tour_person_tour_id_idx;
drop index if exists public.tour_person_person_id_idx;
drop index if exists public.share_link_day_id_idx;
drop index if exists public.share_link_created_by_idx;
