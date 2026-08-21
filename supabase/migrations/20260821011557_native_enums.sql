-- Native enums for the closed sets (M1a-10).
--
-- `day_type`, `visibility`, `tour_person.access` and travel `mode` are closed sets that have been
-- living as CHECK constraints. The database enforced them correctly the whole time; the problem
-- was downstream. A CHECK is invisible to the Supabase type generator, so every one of these
-- arrived in TypeScript as plain `string`, and `src/lib/supabase/types.ts` had to restate each
-- set by hand to get a usable union back. Two lists of the same thing, in two languages, with
-- nothing keeping them in step — a migration adding a day type would leave the TypeScript union
-- describing a schema that no longer existed, and the compiler would agree with it.
--
-- As enums the generator emits the unions itself, and it emits the value lists too, so the
-- hand-maintained copies go away rather than moving somewhere else.
--
-- WHAT THIS COSTS. Adding a value to an enum later is easy (`alter type ... add value`), but that
-- statement cannot run in the same transaction that then uses the new value, so a migration that
-- adds a day type and backfills rows with it has to be two migrations. Renaming a value is fine;
-- removing one means recreating the type. That is an acceptable trade for a set that changes
-- about never — a tour day has been one of these five things for as long as touring has existed.

create type public.day_type as enum ('show', 'travel', 'off', 'press', 'rehearsal');
create type public.visibility as enum ('tour', 'staff');
create type public.tour_access as enum ('admin', 'member');
create type public.travel_mode as enum ('flight', 'drive', 'bus', 'train', 'ferry', 'other');

comment on type public.day_type is
  'What a Day is for. The palette hangs off this: show orange, travel blue, off green.';
comment on type public.visibility is
  'Whether a sensitive record appears to everyone on a Tour or only to its staff, which resolves to Tour admins. Applies to whole records, never to individual fields.';
comment on type public.tour_access is
  'What a Person may do on a Tour. Distinct from tour_person.role, which is a job title and carries no access.';

-- Clear the way ---------------------------------------------------------------------------------
-- A column cannot change type underneath a policy that reads it — Postgres refuses with "cannot
-- alter type of a column used in a policy definition" rather than silently rewriting the stored
-- expression. The two visibility policies and the two partial indexes that test `visibility` come
-- down here and go back up unchanged at the bottom, against the enum.

drop policy if exists accommodation_booking_select_visible on public.accommodation_booking;
drop policy if exists travel_select_visible on public.travel;

drop index if exists public.accommodation_booking_day_id_tour_visible_idx;
drop index if exists public.travel_day_id_tour_visible_idx;

-- Convert -----------------------------------------------------------------------------------------
-- Each column drops its default before the type change and picks it up again after, because a
-- `text` default cannot survive the column becoming an enum. The CHECK constraint goes at the same
-- time: the enum is the constraint now, and leaving both would mean two places to edit.

alter table public.day drop constraint day_day_type_check;
alter table public.day
  alter column day_type drop default,
  alter column day_type type public.day_type using day_type::public.day_type,
  alter column day_type set default 'show'::public.day_type;

alter table public.accommodation_booking drop constraint accommodation_booking_visibility_check;
alter table public.accommodation_booking
  alter column visibility drop default,
  alter column visibility type public.visibility using visibility::public.visibility,
  alter column visibility set default 'tour'::public.visibility;

alter table public.travel drop constraint travel_visibility_check;
alter table public.travel
  alter column visibility drop default,
  alter column visibility type public.visibility using visibility::public.visibility,
  alter column visibility set default 'tour'::public.visibility;

alter table public.travel drop constraint travel_mode_check;
alter table public.travel
  alter column mode drop default,
  alter column mode type public.travel_mode using mode::public.travel_mode,
  alter column mode set default 'flight'::public.travel_mode;

alter table public.tour_person drop constraint tour_person_access_check;
alter table public.tour_person
  alter column access drop default,
  alter column access type public.tour_access using access::public.tour_access,
  alter column access set default 'member'::public.tour_access;

-- Put it back -------------------------------------------------------------------------------------
-- Identical to what M1a-03 created, now comparing against the enum. `visibility = 'tour'` reads the
-- same and means the same; the literal is resolved to an enum value instead of a string.

create index accommodation_booking_day_id_tour_visible_idx
  on public.accommodation_booking (day_id)
  where visibility = 'tour';

create index travel_day_id_tour_visible_idx
  on public.travel (day_id)
  where visibility = 'tour';

create policy accommodation_booking_select_visible on public.accommodation_booking
  for select to authenticated
  using (
    private.can_admin_day(day_id)
    or (visibility = 'tour' and private.can_read_day(day_id))
  );

create policy travel_select_visible on public.travel
  for select to authenticated
  using (
    private.can_admin_day(day_id)
    or (visibility = 'tour' and private.can_read_day(day_id))
  );

-- The helper functions in `private` are untouched on purpose. `tp.access = 'admin'` inside
-- `is_tour_admin` still resolves — a bare literal takes the type of what it is compared against,
-- so it is now an enum value rather than text. Function bodies are re-parsed rather than stored
-- as dependencies, which is why they needed no drop-and-recreate dance.
