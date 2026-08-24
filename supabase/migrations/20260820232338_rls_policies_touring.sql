-- RLS policies for the touring tables (M1a-02).
--
-- The rule, in one sentence: read for anyone on the Tour, write for Tour admins. Everything
-- below is that sentence applied to a particular table, plus the organization-level variant for
-- the records that outlive a Tour — Venue, Accommodation, Person.
--
-- Every policy is scoped `to authenticated`. Nothing here is readable by `anon`; the only anon
-- door into this data is a Share Link, and it is opened deliberately and narrowly in
-- 20260820203000_share_link_identity.sql.
--
-- The sensitive tables — Travel and Accommodation booking — are deliberately absent. They have
-- an extra per-record test and get their own migration (M1a-03).

-- Grants ---------------------------------------------------------------------------------------
-- Supabase's defaults hand `anon` and `authenticated` the full grant bag on every new table in
-- `public`, leaving RLS as the only thing standing between a logged-out request and the data.
-- (Still true of the deployed project, and no longer true of a local stack: Supabase CLI 2.115.0
-- leaves the `postgres` default privileges at `anon=Dxtm`. Read out of `pg_default_acl` on both in
-- M1d-08. It changes nothing here — production is the side that counts, and a revoke that is
-- already a no-op locally costs nothing.)
-- RLS is a good lock, but it should not be the only one: a policy written wrong is a data leak,
-- whereas a missing grant is an error message. Narrow the grants so the two failures have to
-- happen together (docs/adr/0002 — fail closed).

do $$
declare
  t text;
begin
  foreach t in array array[
    'organization', 'person', 'venue', 'accommodation', 'act', 'tour', 'day', 'event',
    'accommodation_booking', 'travel', 'tour_person', 'share_link'
  ]
  loop
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end;
$$;

-- Organization ---------------------------------------------------------------------------------
-- Readable to the people in it. No write policy at all: organizations are created by the service
-- role, and a table with RLS on and no policy for an action is closed to that action.

drop policy if exists organization_select_member on public.organization;
create policy organization_select_member on public.organization
  for select to authenticated
  using ((select private.is_org_member(id)));

-- Person ---------------------------------------------------------------------------------------
-- You can see yourself, and you can see the people you are actually on a Tour with. Two crews
-- working for the same management company are not each other's directory.
--
-- Writes are organization-admin rather than tour-admin because a Person is created before they
-- are put on anything — typed in as crew, or extracted from an advance — so there is no Tour to
-- test against at insert time.

drop policy if exists person_select_colleague on public.person;
create policy person_select_colleague on public.person
  for select to authenticated
  using (
    id = (select private.current_person_id())
    or (select private.shares_tour_with_person(id))
  );

drop policy if exists person_insert_org_admin on public.person;
create policy person_insert_org_admin on public.person
  for insert to authenticated
  with check ((select private.is_org_admin(organization_id)));

drop policy if exists person_update_org_admin on public.person;
create policy person_update_org_admin on public.person
  for update to authenticated
  using ((select private.is_org_admin(organization_id)))
  with check ((select private.is_org_admin(organization_id)));

drop policy if exists person_delete_org_admin on public.person;
create policy person_delete_org_admin on public.person
  for delete to authenticated
  using ((select private.is_org_admin(organization_id)));

-- Venue and Accommodation ----------------------------------------------------------------------
-- Places, not bookings. Both survive across Tours and accumulate local knowledge with each
-- visit, so they are organization-scoped and readable to everyone in the organization: the point
-- of keeping them is that the next tour benefits from the last one's notes.
--
-- Note what this does NOT expose. An Accommodation is a hotel that exists; an Accommodation
-- *booking* is which night the band is sleeping there, and that is the sensitive record. Reading
-- the Ace Hotel's address tells you nothing about who is in it (M1a-03).

drop policy if exists venue_select_org_member on public.venue;
create policy venue_select_org_member on public.venue
  for select to authenticated
  using ((select private.is_org_member(organization_id)));

drop policy if exists venue_insert_org_admin on public.venue;
create policy venue_insert_org_admin on public.venue
  for insert to authenticated
  with check ((select private.is_org_admin(organization_id)));

drop policy if exists venue_update_org_admin on public.venue;
create policy venue_update_org_admin on public.venue
  for update to authenticated
  using ((select private.is_org_admin(organization_id)))
  with check ((select private.is_org_admin(organization_id)));

drop policy if exists venue_delete_org_admin on public.venue;
create policy venue_delete_org_admin on public.venue
  for delete to authenticated
  using ((select private.is_org_admin(organization_id)));

drop policy if exists accommodation_select_org_member on public.accommodation;
create policy accommodation_select_org_member on public.accommodation
  for select to authenticated
  using ((select private.is_org_member(organization_id)));

drop policy if exists accommodation_insert_org_admin on public.accommodation;
create policy accommodation_insert_org_admin on public.accommodation
  for insert to authenticated
  with check ((select private.is_org_admin(organization_id)));

drop policy if exists accommodation_update_org_admin on public.accommodation;
create policy accommodation_update_org_admin on public.accommodation
  for update to authenticated
  using ((select private.is_org_admin(organization_id)))
  with check ((select private.is_org_admin(organization_id)));

drop policy if exists accommodation_delete_org_admin on public.accommodation;
create policy accommodation_delete_org_admin on public.accommodation
  for delete to authenticated
  using ((select private.is_org_admin(organization_id)));

-- Act ------------------------------------------------------------------------------------------
-- The performing entity. A name on a poster, not a secret.

drop policy if exists act_select_org_member on public.act;
create policy act_select_org_member on public.act
  for select to authenticated
  using ((select private.is_org_member(organization_id)));

drop policy if exists act_insert_org_admin on public.act;
create policy act_insert_org_admin on public.act
  for insert to authenticated
  with check ((select private.is_org_admin(organization_id)));

drop policy if exists act_update_org_admin on public.act;
create policy act_update_org_admin on public.act
  for update to authenticated
  using ((select private.is_org_admin(organization_id)))
  with check ((select private.is_org_admin(organization_id)));

drop policy if exists act_delete_org_admin on public.act;
create policy act_delete_org_admin on public.act
  for delete to authenticated
  using ((select private.is_org_admin(organization_id)));

-- Tour -----------------------------------------------------------------------------------------
-- Membership starts here: you can read a Tour because you are on it, and every table below
-- inherits that answer. A Tour you are not on does not exist as far as you are concerned.

drop policy if exists tour_select_member on public.tour;
create policy tour_select_member on public.tour
  for select to authenticated
  using ((select private.is_tour_member(id)));

drop policy if exists tour_insert_org_admin on public.tour;
create policy tour_insert_org_admin on public.tour
  for insert to authenticated
  with check ((select private.is_org_admin(organization_id)));

drop policy if exists tour_update_admin on public.tour;
create policy tour_update_admin on public.tour
  for update to authenticated
  using ((select private.is_tour_admin(id)))
  with check ((select private.is_tour_admin(id)));

drop policy if exists tour_delete_admin on public.tour;
create policy tour_delete_admin on public.tour
  for delete to authenticated
  using ((select private.is_tour_admin(id)));

-- Tour membership ------------------------------------------------------------------------------
-- Who is on the Tour is readable to the Tour: a day sheet with a tour manager's number on it is
-- the normal case, not a leak. Changing who is on it is an admin act.

drop policy if exists tour_person_select_member on public.tour_person;
create policy tour_person_select_member on public.tour_person
  for select to authenticated
  using ((select private.is_tour_member(tour_id)));

drop policy if exists tour_person_insert_admin on public.tour_person;
create policy tour_person_insert_admin on public.tour_person
  for insert to authenticated
  with check ((select private.is_tour_admin(tour_id)));

drop policy if exists tour_person_update_admin on public.tour_person;
create policy tour_person_update_admin on public.tour_person
  for update to authenticated
  using ((select private.is_tour_admin(tour_id)))
  with check ((select private.is_tour_admin(tour_id)));

drop policy if exists tour_person_delete_admin on public.tour_person;
create policy tour_person_delete_admin on public.tour_person
  for delete to authenticated
  using ((select private.is_tour_admin(tour_id)));

-- Day ------------------------------------------------------------------------------------------

drop policy if exists day_select_member on public.day;
create policy day_select_member on public.day
  for select to authenticated
  using ((select private.is_tour_member(tour_id)));

drop policy if exists day_insert_admin on public.day;
create policy day_insert_admin on public.day
  for insert to authenticated
  with check ((select private.is_tour_admin(tour_id)));

drop policy if exists day_update_admin on public.day;
create policy day_update_admin on public.day
  for update to authenticated
  using ((select private.is_tour_admin(tour_id)))
  with check ((select private.is_tour_admin(tour_id)));

drop policy if exists day_delete_admin on public.day;
create policy day_delete_admin on public.day
  for delete to authenticated
  using ((select private.is_tour_admin(tour_id)));

-- Event ----------------------------------------------------------------------------------------
-- An Event names its Day and never its Tour (docs/adr/0001), so access resolves through the Day.
-- The `with check` on update is the one that matters: without it a Tour admin could move an
-- Event onto a Day belonging to a Tour they do not administer.

drop policy if exists event_select_member on public.event;
create policy event_select_member on public.event
  for select to authenticated
  using (private.can_read_day(day_id));

drop policy if exists event_insert_admin on public.event;
create policy event_insert_admin on public.event
  for insert to authenticated
  with check (private.can_admin_day(day_id));

drop policy if exists event_update_admin on public.event;
create policy event_update_admin on public.event
  for update to authenticated
  using (private.can_admin_day(day_id))
  with check (private.can_admin_day(day_id));

drop policy if exists event_delete_admin on public.event;
create policy event_delete_admin on public.event
  for delete to authenticated
  using (private.can_admin_day(day_id));
