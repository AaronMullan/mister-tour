-- Lower bounds on the integer columns extraction can write (M2-52)
--
-- `public.apply_changeset` writes whatever an approved proposal holds, and until this migration
-- three of the five integer columns a proposal can carry had no floor: a model could propose a
-- `capacity` of 0 or a `room_count` of -2 and it would be stored. The Day editor's `counted` guard
-- (`src/app/day/[id]/edit/actions.ts`, M2-49) refuses a capacity under 1, but that is one writer's
-- rule and extraction is another writer.
--
-- **The other two already had one, and these follow them.** `event.day_offset` and
-- `travel.arrive_day_offset` carry an inline `check (… between 0 and 1)` from the core schema,
-- which Postgres names `<table>_<column>_check`. An unnamed `alter table … add check` would get the
-- same generated name (measured: `_t_x_check`), so naming these explicitly changes nothing; it
-- keeps the name grep-able from the comments that cite it.
--
-- **The bounds, and why each is where it is.**
--   - `venue.capacity >= 1` and `accommodation_booking.room_count >= 1`: a count of people or of
--     rooms. Zero would mean "no room", and nobody writes that down. It is the same floor `counted`
--     already enforces, so the editor and the database agree on 0.
--   - `event.sort_order >= 0`: a position. The column defaults to 0 and nothing in the app writes a
--     negative one.
-- Each column stays nullable where it was, and a CHECK passes a null, so "nobody has recorded the
-- capacity" is still a value. No upper bound: the type already has one, and a guess at where a
-- venue stops being plausible would refuse a real one (`counted`'s comment says so at more length).
--
-- **`changeset_item.sort_order` is not here on purpose.** Extraction does not propose that column.
-- `create_changeset` assigns it from the array index, and it is unique per Changeset.
--
-- **Measured before writing:** no existing row violates any of the three, on the local stack or on
-- production (read-only counts, 2026-12-08), so `add constraint` validates in place, with no
-- `not valid` and no data fix-up.

alter table public.venue
  add constraint venue_capacity_check check (capacity >= 1);

alter table public.accommodation_booking
  add constraint accommodation_booking_room_count_check check (room_count >= 1);

alter table public.event
  add constraint event_sort_order_check check (sort_order >= 0);
