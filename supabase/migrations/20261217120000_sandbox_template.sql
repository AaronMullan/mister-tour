-- Sandboxes are copied from a frozen template, not the live demo (M3-09, #9; ADR 0007).
--
-- `20261216130000_sandbox.sql` made `create_sandbox` copy the demo organization as it is now, which
-- hands every visitor whatever the presenter has approved into the demo since the last reset: a real
-- promoter's name and number from a pasted email, a note quoting it. ADR 0007 says the copy is the
-- demo "as the seed and fixture define them" and must not leak what the presenter pasted. PR #67's
-- review found it, the owner chose a frozen template over amending the ADR, and the fix was pushed
-- to that PR after it had merged, so it lands here, as a new migration: a merged migration version
-- is not re-applied when its file changes, so editing that file would fix nothing that had run it.
--
-- Nothing reached a visitor in the meantime. Anonymous sign-in is off on every stack, so no session
-- can satisfy `create_sandbox`'s first check.
--
-- What this file adds: `private.copy_organization`, the copy itself, moved out of `create_sandbox`;
-- the template organization and `private.refresh_sandbox_template`, which `seed.sql` and the Day
-- Sheet fixture each call at their end; `create_sandbox` again, copying the template;
-- and `guard_person_link` again, with one rule added: nobody is ever linked in the template.

/*
 * Copy one organization's rows in thirteen tables into another, which must already exist, and
 * return nothing. The engine of both the template and every Sandbox (ADR 0007).
 *
 * WHAT IT COPIES. All of `p_from`'s rows in: the Act, Tour, Days, Events, Venues and their contacts,
 * Accommodations and bookings, Travel, People, `tour_person`, and who is on which Travel and booking.
 * The whole organization and not "the Tour and what it reaches", because the organization is what
 * every foreign key here is closed over (M1a-09's composite keys), so a copy of all of it cannot point
 * outside itself. The demo's venue contact, on no Tour, is the row a reachability copy would drop.
 *
 * WHAT IT NEVER COPIES, as ADR 0007 requires. Sources, Changesets, Model calls, Share Links, invites
 * and `day_view` are not in the list. `auth_user_id` is not copied: the one Person given an account is
 * `p_person`, given `p_account`, and both are null when the template is made. Every `source_id` is
 * left null, since the Source it named is not copied.
 *
 * Ids are `private.sandbox_id(p_to, old id)`, so a row's copy is found again by computing it.
 *
 * A NEW COLUMN ON A COPIED TABLE IS NOT COPIED until it is added below. `supabase/tests/rls.sql`
 * holds the column list this function copies and fails when a table has one it does not name.
 */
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
    (id, organization_id, act_id, name, starts_on, ends_on, archived_at, notes)
  select private.sandbox_id(p_to, t.id), p_to, private.sandbox_id(p_to, t.act_id),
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

comment on function private.copy_organization(uuid, uuid, uuid, uuid) is
  'Copy an organization''s Tour data into another, with new ids and no account links except '
  'p_person''s (ADR 0007).';

revoke all on function private.copy_organization(uuid, uuid, uuid, uuid) from public;

/*
 * THE TEMPLATE a Sandbox is copied from, and why there is one (ADR 0007, PR #67's review).
 *
 * A Sandbox must not show what the presenter has pasted into the demo since M3-08: a promoter's real
 * name and number from an approved email, a note quoting it. So it is not copied from the live demo.
 * It is copied from this organization, which is the demo as `seed.sql` and the Day Sheet fixture left
 * it, taken at the moment they were loaded: `seed.sql` refreshes it at its end and the fixture does
 * again at its own, which is how `scripts/demo-reset.sh` gets it. Nothing else writes it. Nobody is
 * linked to anyone in it, which `guard_person_link` enforces for every role, so no session reads it
 * (ADR 0002) and the presenter cannot change it.
 *
 * Fixed id, so `create_sandbox` finds it and the demo reset's checks can name it. It is an ordinary
 * organization, not a Sandbox: it never expires and the hourly cleanup must leave it alone.
 *
 * Refreshing deletes the old template and copies the demo again. A Sandbox already made is not
 * touched, since it is a copy and not a reference.
 */
create or replace function private.sandbox_template_id()
returns uuid
language sql
immutable
set search_path = ''
as $$
  select 'b1a5e000-0000-4000-8000-0000000000f0'::uuid;
$$;

comment on function private.sandbox_template_id() is
  'The organization every Sandbox is copied from (ADR 0007).';

create or replace function private.refresh_sandbox_template()
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_demo_org constant uuid := 'b1a5e000-0000-4000-8000-000000000001';
  v_template uuid := private.sandbox_template_id();
begin
  if not exists (select 1 from public.organization o where o.id = c_demo_org) then
    raise exception 'There is no demo organization to make the template from'
      using errcode = 'no_data_found';
  end if;

  delete from public.organization where id = v_template;

  insert into public.organization (id, name)
  select v_template, o.name || ' (Sandbox template)'
  from public.organization o where o.id = c_demo_org;

  perform private.copy_organization(c_demo_org, v_template, null, null);
end;
$$;

comment on function private.refresh_sandbox_template() is
  'Rebuild the Sandbox template from the demo as it is now. Run by seed.sql and '
  'scripts/demo-reset.sh, straight after they load the demo (ADR 0007).';

revoke all on function private.refresh_sandbox_template() from public;

/*
 * Make a Sandbox for the signed-in anonymous account and return its Tour's id (ADR 0007).
 *
 * A copy of the template above, never of the live demo. The visitor becomes the copy of the demo's
 * tour manager, Rae Okafor, so they see the Tour as the presenter does. That Person is new, made in
 * this transaction in an organization made in this transaction, which is the narrow rule ADR 0007
 * adds to ADR 0005.
 *
 * ONE PER ACCOUNT. A second call from the same account returns the Sandbox it already has rather
 * than failing, so a double click or a retried request lands in the same place. The lock makes two
 * concurrent first calls queue rather than both copying, and `keep_sandbox_visitor` stops a visitor
 * deleting their Person to be given another.
 */
create or replace function public.create_sandbox()
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_demo_tour   constant uuid := 'b1a5e000-0000-4000-8000-000000000003';
  c_demo_person constant uuid := 'b1a5e000-0000-4000-8000-000000000004';
  v_template uuid := private.sandbox_template_id();
  v_tour     uuid := private.sandbox_id(v_template, c_demo_tour);
  v_person   uuid := private.sandbox_id(v_template, c_demo_person);
  v_account  uuid := (select auth.uid());
  v_org      uuid;
begin
  if v_account is null
     or not exists (select 1 from auth.users u where u.id = v_account and u.is_anonymous) then
    raise exception 'A Sandbox is for an anonymous visitor' using errcode = 'insufficient_privilege';
  end if;

  perform pg_advisory_xact_lock(9, hashtext(v_account::text));

  select p.organization_id into v_org
  from public.person p
  where p.auth_user_id = v_account;

  if found then
    if not private.is_sandbox(v_org) then
      -- Unreachable while `guard_person_link` holds; said rather than assumed.
      raise exception 'This account is not a visitor''s' using errcode = 'insufficient_privilege';
    end if;

    return private.sandbox_id(v_org, v_tour);
  end if;

  -- The template's Rae has to be its Tour's admin, or the visitor would arrive on a Tour they could
  -- not change.
  if not exists (
    select 1 from public.tour_person tp
    where tp.tour_id = v_tour and tp.person_id = v_person and tp.access = 'admin'
      and tp.organization_id = v_template
  ) then
    raise exception 'There is no demo Tour to copy' using errcode = 'no_data_found';
  end if;

  v_org := gen_random_uuid();

  insert into public.organization (id, name, sandbox_expires_at)
  values (v_org, 'Mister Tour', now() + interval '24 hours');

  perform private.copy_organization(v_template, v_org, v_person, v_account);

  return private.sandbox_id(v_org, v_tour);
end;
$$;

comment on function public.create_sandbox() is
  'Make a Sandbox for the signed-in anonymous account, a copy of the Sandbox template that expires '
  'in 24 hours, and return its Tour id. Returns the existing one on a second call (ADR 0007, M3-09).';

revoke all on function public.create_sandbox() from public, anon;
grant execute on function public.create_sandbox() to authenticated;

-- `guard_person_link`, as `20261216130000_sandbox.sql` left it, plus the template rule at its top.

create or replace function private.guard_person_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and new.auth_user_id is not distinct from old.auth_user_id
     and new.organization_id = old.organization_id then
    return new;
  end if;

  -- Nobody is ever linked in the Sandbox template, `postgres` and the secret key included. An account
  -- there would read and write what every future Sandbox is copied from (#75, from the review of
  -- #67's unmerged commits: a template Person's id handed to `npm run invite` would do it).
  if new.organization_id = private.sandbox_template_id() and new.auth_user_id is not null then
    raise exception 'Nobody is linked to a Person in the Sandbox template'
      using errcode = 'insufficient_privilege';
  end if;

  if private.is_sandbox(new.organization_id) then
    -- The one change allowed: `on delete set null` when the account itself is deleted, which is what
    -- the hourly cleanup does to an anonymous account older than 24 hours whether or not its Sandbox
    -- has expired yet. By the time the referential action runs, the `auth.users` row is gone. Without
    -- this, deleting such an account was refused (PR #67's review, reproduced).
    if tg_op = 'UPDATE' and new.auth_user_id is null
       and not exists (select 1 from auth.users u where u.id = old.auth_user_id) then
      return new;
    end if;

    if tg_op = 'UPDATE' then
      raise exception 'A Sandbox''s Person keeps the account it was made with'
        using errcode = 'insufficient_privilege';
    end if;

    if new.auth_user_id is not null and (
      not exists (select 1 from auth.users u where u.id = new.auth_user_id and u.is_anonymous)
      or exists (
        select 1 from public.person p
        where p.organization_id = new.organization_id and p.auth_user_id is not null
      )
    ) then
      raise exception 'A Sandbox has one account, the anonymous one it was made for'
        using errcode = 'insufficient_privilege';
    end if;

    return new;
  end if;

  if new.auth_user_id is not null
     and exists (select 1 from auth.users u where u.id = new.auth_user_id and u.is_anonymous) then
    raise exception 'An anonymous account is linked only to its own Sandbox'
      using errcode = 'insufficient_privilege';
  end if;

  return new;
end;
$$;

