-- RLS policies for the sensitive tables (M1a-03).
--
-- Travel and Accommodation booking carry `visibility`, and this is the migration ADR 0002 was
-- written for: the failure mode it names is "a promoter quietly seeing which hotel the band is
-- sleeping in", and these two tables are where that happens.
--
-- Visibility applies to whole records, never to individual fields. A record is either returned or
-- absent — there is no redacted middle state to render, and nothing downstream has to know how to
-- draw one.
--
-- WHAT 'staff' RESOLVES TO. The glossary defines visibility as "everyone on a Tour, or only its
-- staff", but the schema has no staff flag: `tour_person.access` is 'admin' or 'member', and
-- `tour_person.role` is free text ("FOH", "tour manager") that nothing should key access off. So
-- `visibility = 'staff'` is read here as Tour admins only. That is the only line the current
-- schema can draw, and it matches the populations ADR 0002 lists — crew and Act members, Share
-- Link outsiders, admins. If the intent was ever "the working crew but not the artist", that is a
-- third access level on tour_person and a change to ADR 0002, not a change to these policies.
--
-- Share Link holders are absent from this file on purpose. They get no policy on either table, in
-- any migration, which under RLS means no rows — see 20260820203000_share_link_identity.sql.

-- Accommodation booking --------------------------------------------------------------------
-- Which night the touring party is sleeping where. The Accommodation itself — the hotel, its
-- address, the note about the loading dock — stays readable to the organization (M1a-02); it is
-- the booking that is sensitive, because the booking is the one that says who and when.

drop policy if exists accommodation_booking_select_visible on public.accommodation_booking;
create policy accommodation_booking_select_visible on public.accommodation_booking
  for select to authenticated
  using (
    private.can_admin_day(day_id)
    or (visibility = 'tour' and private.can_read_day(day_id))
  );

drop policy if exists accommodation_booking_insert_admin on public.accommodation_booking;
create policy accommodation_booking_insert_admin on public.accommodation_booking
  for insert to authenticated
  with check (private.can_admin_day(day_id));

drop policy if exists accommodation_booking_update_admin on public.accommodation_booking;
create policy accommodation_booking_update_admin on public.accommodation_booking
  for update to authenticated
  using (private.can_admin_day(day_id))
  with check (private.can_admin_day(day_id));

drop policy if exists accommodation_booking_delete_admin on public.accommodation_booking;
create policy accommodation_booking_delete_admin on public.accommodation_booking
  for delete to authenticated
  using (private.can_admin_day(day_id));

-- Travel -------------------------------------------------------------------------------------
-- Flights, drives, ferries, the overnight bus. Sensitive for the same reason and by the same
-- rule: a flight number and a confirmation code are enough to move someone's booking.

drop policy if exists travel_select_visible on public.travel;
create policy travel_select_visible on public.travel
  for select to authenticated
  using (
    private.can_admin_day(day_id)
    or (visibility = 'tour' and private.can_read_day(day_id))
  );

drop policy if exists travel_insert_admin on public.travel;
create policy travel_insert_admin on public.travel
  for insert to authenticated
  with check (private.can_admin_day(day_id));

drop policy if exists travel_update_admin on public.travel;
create policy travel_update_admin on public.travel
  for update to authenticated
  using (private.can_admin_day(day_id))
  with check (private.can_admin_day(day_id));

drop policy if exists travel_delete_admin on public.travel;
create policy travel_delete_admin on public.travel
  for delete to authenticated
  using (private.can_admin_day(day_id));

-- Writing a staff record is not a way to hide one from yourself: an admin can read every record
-- on their Tour whatever its visibility, so the update policies above need no visibility clause.
-- A member cannot write either table at all, so there is no path by which a member flips a record
-- from 'staff' to 'tour' to read it — the `using` clause hides the row from them first.

-- Partial indexes on the visibility split. Both selects filter on (day_id, visibility) and the
-- 'tour' half is what every non-admin read touches, so index that half rather than the column.

create index if not exists accommodation_booking_day_id_tour_visible_idx
  on public.accommodation_booking (day_id)
  where visibility = 'tour';

create index if not exists travel_day_id_tour_visible_idx
  on public.travel (day_id)
  where visibility = 'tour';
