-- Core schema for Mister Tour.
--
-- Terms here are the ones defined in CONTEXT.md; see docs/adr/0001 for why an Event
-- references its Day explicitly and stores local wall time rather than an instant, and
-- docs/adr/0005 for why a Person and their login are one record.
--
-- RLS is enabled on every table here but policies land in the next migration, so these
-- tables are deliberately inaccessible until then (fail closed, per docs/adr/0002).

create schema if not exists private;

create or replace function private.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- Organizations ------------------------------------------------------------------------
-- Single-tenant for now, but every table carries organization_id so multi-tenancy is a
-- migration rather than a rewrite.

create table organization (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- People -------------------------------------------------------------------------------
-- One record whether or not they ever sign in. Email is deliberately NOT unique: venues
-- and promoters share generic addresses between several people, so an account is matched
-- to a Person by invite, never by address (docs/adr/0005).

create table person (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organization (id) on delete cascade,
  auth_user_id     uuid references auth.users (id) on delete set null,
  full_name        text not null,
  email            text,
  phone            text,
  notes            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  -- One authentication account resolves to at most one Person per organization. The same
  -- human working for two organizations is two Person records, by design.
  constraint person_auth_user_unique_per_org unique (organization_id, auth_user_id)
);

create index person_organization_id_idx on person (organization_id);
create index person_auth_user_id_idx on person (auth_user_id) where auth_user_id is not null;

-- Places -------------------------------------------------------------------------------
-- Venues and Accommodations survive across Tours and accumulate local knowledge. Travel
-- does not, and lives on the Day instead.

create table venue (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organization (id) on delete cascade,
  name             text not null,
  address          text,
  city             text,
  country          text,
  timezone         text,
  capacity         integer,
  notes            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index venue_organization_id_idx on venue (organization_id);

create table accommodation (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organization (id) on delete cascade,
  name             text not null,
  address          text,
  city             text,
  country          text,
  timezone         text,
  notes            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index accommodation_organization_id_idx on accommodation (organization_id);

-- Touring structure ----------------------------------------------------------------------

create table act (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organization (id) on delete cascade,
  name             text not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index act_organization_id_idx on act (organization_id);

create table tour (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organization (id) on delete cascade,
  act_id           uuid not null references act (id) on delete restrict,
  name             text not null,
  starts_on        date,
  ends_on          date,
  archived_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint tour_dates_ordered check (ends_on is null or starts_on is null or ends_on >= starts_on)
);

create index tour_organization_id_idx on tour (organization_id);
create index tour_act_id_idx on tour (act_id);

-- A Day is a working day, not a calendar date: it runs from lobby call to bus call. The
-- date below names the Day; it does not bound it (docs/adr/0001).

create table day (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organization (id) on delete cascade,
  tour_id          uuid not null references tour (id) on delete cascade,
  date             date not null,
  day_type         text not null default 'show'
                     check (day_type in ('show', 'travel', 'off', 'press', 'rehearsal')),
  leg              text,
  venue_id         uuid references venue (id) on delete set null,
  city             text,
  country          text,
  -- Default zone for Events on this Day; individual Events may override it.
  timezone         text not null default 'UTC',
  notes            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint day_unique_per_tour unique (tour_id, date)
);

create index day_organization_id_idx on day (organization_id);
create index day_tour_id_date_idx on day (tour_id, date);
create index day_venue_id_idx on day (venue_id) where venue_id is not null;

-- An Event's Day is recorded, never calculated from its time. A 02:00 bus call after a
-- show carries day_offset = 1 and still belongs to the Day of the show (docs/adr/0001).
-- Times are local wall time at the place the Event happens, with that place's IANA zone.

create table event (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organization (id) on delete cascade,
  day_id           uuid not null references day (id) on delete cascade,
  title            text not null,
  starts_at_local  time,
  ends_at_local    time,
  day_offset       smallint not null default 0 check (day_offset between 0 and 1),
  timezone         text,
  location         text,
  notes            text,
  sort_order       integer not null default 0,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index event_organization_id_idx on event (organization_id);
create index event_day_id_order_idx on event (day_id, day_offset, starts_at_local, sort_order);

-- Sensitive records ----------------------------------------------------------------------
-- Visibility applies to whole records, never to individual fields: a record is either
-- shown or absent, with no redacted middle state (docs/adr/0002).

create table accommodation_booking (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references organization (id) on delete cascade,
  day_id             uuid not null references day (id) on delete cascade,
  accommodation_id   uuid not null references accommodation (id) on delete restrict,
  check_in_local     timestamp,
  check_out_local    timestamp,
  confirmation_code  text,
  room_count         integer,
  notes              text,
  visibility         text not null default 'tour' check (visibility in ('tour', 'staff')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index accommodation_booking_organization_id_idx on accommodation_booking (organization_id);
create index accommodation_booking_day_id_idx on accommodation_booking (day_id);
create index accommodation_booking_accommodation_id_idx on accommodation_booking (accommodation_id);

create table travel (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references organization (id) on delete cascade,
  day_id             uuid not null references day (id) on delete cascade,
  mode               text not null default 'flight'
                       check (mode in ('flight', 'drive', 'bus', 'train', 'ferry', 'other')),
  reference          text,
  carrier            text,
  origin             text,
  destination        text,
  depart_at_local    time,
  depart_timezone    text,
  arrive_at_local    time,
  arrive_day_offset  smallint not null default 0 check (arrive_day_offset between 0 and 1),
  arrive_timezone    text,
  notes              text,
  visibility         text not null default 'tour' check (visibility in ('tour', 'staff')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index travel_organization_id_idx on travel (organization_id);
create index travel_day_id_idx on travel (day_id);

-- Assignment -----------------------------------------------------------------------------
-- How a Person relates to a Tour. Role is a job title ("FOH", "tour manager"); access is
-- what they may do.

create table tour_person (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organization (id) on delete cascade,
  tour_id          uuid not null references tour (id) on delete cascade,
  person_id        uuid not null references person (id) on delete cascade,
  role             text,
  access           text not null default 'member' check (access in ('admin', 'member')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint tour_person_unique unique (tour_id, person_id)
);

create index tour_person_organization_id_idx on tour_person (organization_id);
create index tour_person_person_id_idx on tour_person (person_id);
create index tour_person_tour_id_idx on tour_person (tour_id);

-- Share Links ----------------------------------------------------------------------------
-- Read access to exactly one Day for someone who will never hold an account. The token is
-- stored hashed; the plaintext exists only in the URL.

create table share_link (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organization (id) on delete cascade,
  day_id           uuid not null references day (id) on delete cascade,
  token_hash       text not null unique,
  label            text,
  expires_at       timestamptz not null,
  revoked_at       timestamptz,
  created_by       uuid references person (id) on delete set null,
  created_at       timestamptz not null default now()
);

create index share_link_day_id_idx on share_link (day_id);
create index share_link_organization_id_idx on share_link (organization_id);

-- updated_at triggers ---------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array[
    'organization', 'person', 'venue', 'accommodation', 'act', 'tour',
    'day', 'event', 'accommodation_booking', 'travel', 'tour_person'
  ]
  loop
    execute format(
      'create trigger %I_set_updated_at before update on %I
         for each row execute function private.set_updated_at()',
      t, t
    );
  end loop;
end;
$$;

-- Fail closed ------------------------------------------------------------------------------
-- Enabled here, policies in the next migration. A table with RLS on and no policies is
-- inaccessible rather than public, which is the default we want.

do $$
declare
  t text;
begin
  foreach t in array array[
    'organization', 'person', 'venue', 'accommodation', 'act', 'tour', 'day', 'event',
    'accommodation_booking', 'travel', 'tour_person', 'share_link'
  ]
  loop
    execute format('alter table %I enable row level security', t);
  end loop;
end;
$$;
