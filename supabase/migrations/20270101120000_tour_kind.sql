-- A Tour has a kind, and the database holds a trip to it (M3-22, #131; ADR 0009).
--
-- A Tour is `touring` or `trip`, fixed when it is created. A trip has no Act, no Venue, no set or
-- van call, and its Days are only `travel` or `off`. ADR 0009 puts the guarantee here, in the
-- database, so every write path is held to it: the day editor, `apply_changeset`, a script.
--
-- What this file adds:
--   1. `tour.kind`, defaulting to `touring`, so every existing Tour is one, and refused if changed.
--   2. `tour.act_id` nullable, with a CHECK that it is null on a trip and set on a touring Tour.
--   3. A trigger on `day` refusing a touring-only day type or a Venue on a trip's Day, and filling
--      in the day type by kind when a write names none. The column default is dropped for that.
--   4. A trigger on `event` refusing a `kind` (set, van call) on a trip's Event.
--   5. A trigger on `changeset_item` refusing a `venue` or `venue_person` item on a trip's
--      Changeset, and one on `changeset` refusing a move onto a trip's Source while it holds one.
--      Those rows are organization-wide and carry no Tour, so nothing on the Day sees them.
--   6. `copy_organization` copying `kind`, and `tour.kind` granted to `anon`.
--
-- The lookup triggers are `security definer`. An invoker trigger would read the Tour under
-- the writer's RLS, and a Tour the writer cannot see would come back as no kind at all and be let
-- through, so the check would fail open. It also could not reach `private` (AGENTS.md).

-- 1 and 2: the kind, and the Act it decides --------------------------------------------------------

create type public.tour_kind as enum ('touring', 'trip');

alter table public.tour
  add column kind public.tour_kind not null default 'touring';

comment on column public.tour.kind is
  'touring or trip, fixed when the Tour is created. Decides which touring-only parts apply (ADR 0009).';

alter table public.tour alter column act_id drop not null;

alter table public.tour
  add constraint tour_act_matches_kind check ((kind = 'trip') = (act_id is null));

create or replace function private.keep_tour_kind()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind is distinct from old.kind then
    raise exception 'A Tour''s kind is fixed when it is created'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

comment on function private.keep_tour_kind() is
  'Refuses changing tour.kind, so every other rule of ADR 0009 checks against a fixed value.';

create trigger tour_keeps_kind
  before update of kind on public.tour
  for each row execute function private.keep_tour_kind();

-- 3: a trip's Days ----------------------------------------------------------------------------------

-- The default was `show`, which a trip refuses. One column default cannot suit both kinds, so the
-- trigger below supplies it. NOT NULL is checked after BEFORE ROW triggers, so a write that names
-- no day type still gets one. `apply_changeset` inserts only the keys a proposal carries, so this
-- is the path a proposed Day without a type takes.
alter table public.day alter column day_type drop default;

create or replace function private.day_fits_tour_kind()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind public.tour_kind;
begin
  select t.kind into v_kind from public.tour t where t.id = new.tour_id;

  if tg_op = 'INSERT' and new.day_type is null then
    new.day_type := case when v_kind = 'trip' then 'off' else 'show' end;
  end if;

  if v_kind is distinct from 'trip' then
    return new;
  end if;

  if new.day_type in ('show', 'press', 'rehearsal') then
    raise exception 'A trip''s Day is travel or off, not %', new.day_type
      using errcode = 'check_violation';
  end if;

  if new.venue_id is not null then
    raise exception 'A trip''s Day has no Venue'
      using errcode = 'check_violation';
  end if;

  -- A Day moved onto a trip brings its Events with it, and the Event trigger does not see a move.
  if tg_op = 'UPDATE' and new.tour_id is distinct from old.tour_id and exists (
    select 1 from public.event e where e.day_id = new.id and e.kind is not null
  ) then
    raise exception 'A trip''s Day has no set or van call'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

comment on function private.day_fits_tour_kind() is
  'Refuses a show, press or rehearsal Day, or a Venue, on a trip, and supplies a day type the '
  'Tour''s kind accepts when a write names none (ADR 0009).';

create trigger day_fits_tour_kind
  before insert or update on public.day
  for each row execute function private.day_fits_tour_kind();

-- 4: a trip's Events --------------------------------------------------------------------------------

create or replace function private.event_fits_tour_kind()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind is not null and exists (
    select 1
    from public.day d
    join public.tour t on t.id = d.tour_id
    where d.id = new.day_id and t.kind = 'trip'
  ) then
    raise exception 'A trip''s Event has no kind: the set and the van call are touring''s'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

comment on function private.event_fits_tour_kind() is
  'Refuses an Event with a kind (set, van call) on a trip''s Day (ADR 0009).';

create trigger event_fits_tour_kind
  before insert or update of kind, day_id on public.event
  for each row execute function private.event_fits_tour_kind();

-- 5: a trip's Changesets ----------------------------------------------------------------------------

-- At the item rather than at the Venue: a Venue row names no Tour, so only the Changeset it came
-- through says it was a trip's. Refusing the item when it is written catches it before anybody is
-- asked to approve it, and `apply_changeset` reads only items that exist.
create or replace function private.changeset_item_fits_tour_kind()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.target in ('venue', 'venue_person') and exists (
    select 1
    from public.changeset c
    join public.source s on s.id = c.source_id
    join public.tour t on t.id = s.tour_id
    where c.id = new.changeset_id and t.kind = 'trip'
  ) then
    raise exception 'A trip''s Changeset writes no %: a trip has no Venue', new.target
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

comment on function private.changeset_item_fits_tour_kind() is
  'Refuses a venue or venue_person item on a trip''s Changeset, since those rows carry no Tour '
  'for any other check to see (ADR 0009).';

create trigger changeset_item_fits_tour_kind
  before insert or update of target, changeset_id on public.changeset_item
  for each row execute function private.changeset_item_fits_tour_kind();

-- The same rule from the Changeset's side. `changeset.source_id` is updatable, so a Changeset holding
-- a Venue item could be moved onto a trip's Source after the item trigger above had passed it
-- (PR #139's review, reproduced: the item then read as a trip's `venue`).
create or replace function private.changeset_fits_tour_kind()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.source s
    join public.tour t on t.id = s.tour_id
    where s.id = new.source_id and t.kind = 'trip'
  ) and exists (
    select 1 from public.changeset_item ci
    where ci.changeset_id = new.id and ci.target in ('venue', 'venue_person')
  ) then
    raise exception 'A trip''s Changeset writes no Venue or Venue contact'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

comment on function private.changeset_fits_tour_kind() is
  'Refuses moving a Changeset that holds a venue or venue_person item onto a trip''s Source '
  '(ADR 0009).';

create trigger changeset_fits_tour_kind
  before update of source_id on public.changeset
  for each row execute function private.changeset_fits_tour_kind();

-- 6: the copy, and the Share Link ------------------------------------------------------------------

-- `kind` added to the Tour's line, and nothing else changed. A trip's null `act_id` copies as null,
-- because `private.sandbox_id` is `strict`.
create or replace function private.copy_organization(
  p_from    uuid,
  p_to      uuid,
  p_person  uuid,
  p_account uuid
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  insert into public.act (id, organization_id, name)
  select private.sandbox_id(p_to, a.id), p_to, a.name
  from public.act a where a.organization_id = p_from;

  insert into public.venue
    (id, organization_id, name, address, city, country, timezone, capacity, notes)
  select private.sandbox_id(p_to, v.id), p_to,
         v.name, v.address, v.city, v.country, v.timezone, v.capacity, v.notes
  from public.venue v where v.organization_id = p_from;

  insert into public.accommodation
    (id, organization_id, name, address, city, country, timezone, notes)
  select private.sandbox_id(p_to, a.id), p_to,
         a.name, a.address, a.city, a.country, a.timezone, a.notes
  from public.accommodation a where a.organization_id = p_from;

  insert into public.person
    (id, organization_id, auth_user_id, full_name, email, phone, notes)
  select private.sandbox_id(p_to, p.id), p_to,
         case when p.id = p_person then p_account end,
         p.full_name, p.email, p.phone, p.notes
  from public.person p where p.organization_id = p_from
  -- The linked Person first. Not load-bearing while every other copied Person has no account, as
  -- the template guarantees; it would be if a source organization ever had a second one, since the
  -- guard admits one account per Sandbox and this makes it the visitor's.
  order by p.id = p_person desc;

  insert into public.tour
    (id, organization_id, kind, act_id, name, starts_on, ends_on, archived_at, notes)
  select private.sandbox_id(p_to, t.id), p_to, t.kind, private.sandbox_id(p_to, t.act_id),
         t.name, t.starts_on, t.ends_on, t.archived_at, t.notes
  from public.tour t where t.organization_id = p_from;

  insert into public.day
    (id, organization_id, tour_id, date, day_type, leg, venue_id, city, country, timezone, notes)
  select private.sandbox_id(p_to, d.id), p_to, private.sandbox_id(p_to, d.tour_id),
         d.date, d.day_type, d.leg, private.sandbox_id(p_to, d.venue_id),
         d.city, d.country, d.timezone, d.notes
  from public.day d where d.organization_id = p_from;

  insert into public.event
    (id, organization_id, day_id, title, kind, starts_at_local, ends_at_local, day_offset,
     timezone, location, notes, sort_order)
  select private.sandbox_id(p_to, e.id), p_to, private.sandbox_id(p_to, e.day_id),
         e.title, e.kind, e.starts_at_local, e.ends_at_local, e.day_offset,
         e.timezone, e.location, e.notes, e.sort_order
  from public.event e where e.organization_id = p_from;

  insert into public.accommodation_booking
    (id, organization_id, day_id, accommodation_id, check_in_local, check_out_local,
     confirmation_code, room_count, notes, visibility)
  select private.sandbox_id(p_to, b.id), p_to, private.sandbox_id(p_to, b.day_id),
         private.sandbox_id(p_to, b.accommodation_id), b.check_in_local, b.check_out_local,
         b.confirmation_code, b.room_count, b.notes, b.visibility
  from public.accommodation_booking b where b.organization_id = p_from;

  insert into public.travel
    (id, organization_id, day_id, mode, reference, carrier, origin, destination,
     depart_at_local, depart_timezone, arrive_at_local, arrive_day_offset, arrive_timezone,
     notes, visibility)
  select private.sandbox_id(p_to, t.id), p_to, private.sandbox_id(p_to, t.day_id),
         t.mode, t.reference, t.carrier, t.origin, t.destination,
         t.depart_at_local, t.depart_timezone, t.arrive_at_local, t.arrive_day_offset,
         t.arrive_timezone, t.notes, t.visibility
  from public.travel t where t.organization_id = p_from;

  insert into public.tour_person (id, organization_id, tour_id, person_id, role, access)
  select private.sandbox_id(p_to, tp.id), p_to, private.sandbox_id(p_to, tp.tour_id),
         private.sandbox_id(p_to, tp.person_id), tp.role, tp.access
  from public.tour_person tp where tp.organization_id = p_from;

  insert into public.venue_person (id, organization_id, venue_id, person_id, role, notes)
  select private.sandbox_id(p_to, vp.id), p_to, private.sandbox_id(p_to, vp.venue_id),
         private.sandbox_id(p_to, vp.person_id), vp.role, vp.notes
  from public.venue_person vp where vp.organization_id = p_from;

  insert into public.travel_person (id, organization_id, travel_id, person_id, seat, notes)
  select private.sandbox_id(p_to, tp.id), p_to, private.sandbox_id(p_to, tp.travel_id),
         private.sandbox_id(p_to, tp.person_id), tp.seat, tp.notes
  from public.travel_person tp where tp.organization_id = p_from;

  insert into public.accommodation_booking_person
    (id, organization_id, accommodation_booking_id, person_id, room, notes)
  select private.sandbox_id(p_to, bp.id), p_to,
         private.sandbox_id(p_to, bp.accommodation_booking_id),
         private.sandbox_id(p_to, bp.person_id), bp.room, bp.notes
  from public.accommodation_booking_person bp where bp.organization_id = p_from;

end;
$$;

-- So a Share Link can say Trip (M3-23, #132). `anon` is granted on `tour` column by column, and a
-- select naming an ungranted column fails the whole request with 42501 (AGENTS.md).
grant select (kind) on public.tour to anon;
