-- The Day Sheet artboard, loaded into a local stack (M1c-04) — and into PRODUCTION, which is the
-- public demo since M3-07.
--
-- NOT THE SEED, AND NEVER APPLIED BY ONE. `supabase/config.toml` lists `./seed.sql` and nothing
-- else, and CI does not run this file. But `scripts/demo-reset.sh` loads it into whatever database
-- it resets, and `--linked` is mistertour.app: **everything in this file is published**, to anyone
-- holding one of the README's Share Links. Put nothing here you would not put in the README. Run it
-- by hand when you want to look at a Day Sheet with something on it:
--
--   npm run db:fixture           # or the docker exec form in AGENTS.md, since psql is not local
--
-- WHY THIS EXISTS RATHER THAN MORE SEED. The real tour has no Events, no Travel, no Accommodation
-- bookings and no venue addresses, because the real routing has none and M1a-08 would not invent
-- any: the seed is the grounding context M2's extraction gets graded against, and a plausible
-- fabricated record there is worse than an absent one (docs/adr/0003). That is still true, and
-- nothing below goes anywhere near it. But it leaves the screen this task is about with an empty
-- body, and "the schedule renders correctly" is not a claim anybody can make by reading code.
--
-- So the content here is not invented for the purpose — every time, every name and the one phone
-- number are transcribed from `design/Main.dc.html`, `design/ShareLink.dc.html` and
-- `design/DayEditor.dc.html`, which means two things worth having. Applying this puts the built
-- screen and the approved screen side by side, so a difference between them is visible rather
-- than argued about. And nothing in it can be mistaken for the tour: the fiction is already
-- checked in one directory over, under `design/`, where it has been since M0-06.
--
-- One departure, and one thing that used to be one. `Main.dc.html`'s second phone number belongs
-- to Dana Whitfield, the venue's production contact, and this file used to say she was absent
-- because there was no table to put her in. M1c-07 built it — `venue_person` — so she is here now,
-- and the Day Sheet's VENUE block finally draws what the artboard draws. Leaving that sentence
-- standing would have been this repo's favourite bug: a comment asserting something the schema no
-- longer agrees with. The still-real departure is that the venue note joins `Main.dc.html`'s
-- sentence about the cold to `DayEditor.dc.html`'s about the dock, because the two artboards
-- each hold half of one venue's note and the record they describe has one field.
--
-- `supabase db reset` wipes all of it, which is the undo. Re-running is safe — every row it creates
-- is keyed on a fixed uuid in the `f1c7` range ("fict") so a stray fixture row is identifiable at a
-- glance, and every insert updates on conflict, so editing this file and re-running takes effect.
-- One row it does not create: it writes Rae Okafor's phone number onto the seed's Person
-- (`b1a5e000-…-0004`), which `supabase db reset` restores to having none.
--
-- WRITTEN AS THE OWNER, like the seed. Some of it is deliberately not writable by anyone: the
-- second Person below is created before they are on a Tour, and `person_insert_org_admin` is an
-- organization-admin check that a fixture running as nobody cannot pass.

\set org      '''b1a5e000-0000-4000-8000-000000000001'''
\set tour     '''b1a5e000-0000-4000-8000-000000000003'''
\set venue    '''b1a5e000-0000-4000-8000-000000000012'''
\set day_in   '''b1a5e000-0000-4000-8000-000000000021'''
\set day_show '''b1a5e000-0000-4000-8000-000000000023'''

begin;

-- The three people the screen needs -----------------------------------------------------------
--
-- Rae Okafor is the tour manager `design/ShareLink.dc.html` prints under the venue, with the
-- number it prints. She is the seed's Person — already the Tour's admin, which is what the Day
-- Sheet's contact block asks for: the schema has no "who to call" field and `tour_person.access` is
-- the only thing in it that means somebody is running this tour — so this file gives her the phone
-- number and nothing else. It used to create a second Rae Okafor beside her, and every sheet then
-- printed "tour manager Rae Okafor" twice; M3-07 found that on the public demo, which loads this
-- file. The delete at the foot of the file removes that second one from a database that has it.
--
-- The second is the whole reason this file has people in it at all. Visibility is per record and
-- per reader (docs/adr/0002), and one account cannot see that work — signed in as the seeded
-- admin, every record is visible and the staff-only branch never runs. So there is a member here,
-- and `supabase/tests/rls.sql` proving the policies is not a substitute for opening the screen as
-- both and seeing one hotel section and not the other.
--
--   npm run invite -- f1c70000-0000-4000-8000-000000000002 foh@example.test
--
-- then read the mail at http://127.0.0.1:54324. The seeded admin is the other half of the
-- comparison and is invited the way AGENTS.md already says.
--
-- The third is Dana Whitfield, the venue's production contact (M1c-07). She is on no Tour, which
-- is what makes her worth having here: `person_select_colleague` would hide her, and
-- `person_select_venue_contact` is the policy that does not. Open the Day Sheet and the VENUE
-- block prints her; drop that policy and the contact line disappears entirely — `venueContactsOf`
-- drops a link whose Person did not resolve, so the sheet is indistinguishable from a venue with
-- no contact recorded. Silent, which is the failure worth knowing about.
--
-- Pick the address with a little care. `supabase/tests/rls.sql` inserts five accounts of its own —
-- admin@, crew@, stranger@, outsider@ and invitee@ at example.test — and `auth.users` is unique on
-- email, so inviting yourself as any of those makes the suite fail at its fixtures rather than at
-- an assertion, on a database that is otherwise fine.

insert into public.person (id, organization_id, full_name, phone) values
  ('b1a5e000-0000-4000-8000-000000000004', :org, 'Rae Okafor',      '+1 503 555 0198'),
  ('f1c70000-0000-4000-8000-000000000002', :org, 'Casey Lindqvist', null),
  -- The venue's production contact (M1c-07). On no Tour, which is the whole point of her: she is
  -- the case `person_select_venue_contact` exists for, and without that policy this row resolves
  -- and her name does not, so the sheet drops the line rather than printing an empty one.
  ('f1c70000-0000-4000-8000-0000000000c1', :org, 'Dana Whitfield',  '+1 831 555 0147')
on conflict (id) do update
  set full_name = excluded.full_name, phone = excluded.phone;

-- Cleared first, because this row has two unique keys and only one can be the conflict arbiter.
-- `id` is fixed so a stray fixture row is identifiable at a glance (see the header), and
-- `venue_person_unique_per_venue` is what collides on a re-run. Conflict on the natural key and
-- editing this file to move Dana to another venue aborts on `venue_person_pkey`; conflict on `id`
-- and a row created for the same pair by any other means aborts on the natural key. Deleting both
-- shapes first is the only form that survives every edit the header invites.
delete from public.venue_person
 where id = 'f1c70000-0000-4000-8000-0000000000d1'
    or (venue_id, person_id) = (:venue, 'f1c70000-0000-4000-8000-0000000000c1');

insert into public.venue_person (id, organization_id, venue_id, person_id, role) values
  ('f1c70000-0000-4000-8000-0000000000d1', :org, :venue,
   'f1c70000-0000-4000-8000-0000000000c1', 'Production')
on conflict (venue_id, person_id) do update set role = excluded.role;

insert into public.tour_person (id, organization_id, tour_id, person_id, role, access) values
  ('f1c70000-0000-4000-8000-000000000012', :org, :tour,
   'f1c70000-0000-4000-8000-000000000002', 'front of house', 'member')
on conflict (id) do update
  set role = excluded.role, access = excluded.access;

-- The venue, filled in ------------------------------------------------------------------------
-- The address and the note are the artboard's. The seeded row has neither, on purpose — M1a-08
-- left `address` null rather than recalling one, and this is where a recalled one is harmless.

update public.venue
   set address = '12 Juniper Ridge Rd, Big Sur CA 93920',
       notes   = 'Outdoor stage under the redwoods. No dock — hand carry from the pull-in. '
                 || 'Gets cold fast after sundown; bring layers to the merch table.'
 where id = :venue;

-- The day's own note, which the sheet draws as the callout under the header.

update public.day
   set notes = 'No cell signal on Highway 1 past Ragged Point. Open this sheet before you leave '
               || 'Ventura and it stays readable.'
 where id = :day_show;

-- The schedule ---------------------------------------------------------------------------------
-- `design/Main.dc.html`, top to bottom. Two rows carry a `kind` and the other eight do not, which
-- is the ratio the column was shaped for (M1c-04): the set and the van call are emphasised, and
-- everything else is an ordinary row wearing the tour manager's own words.
--
-- The van call is 00:30 with `day_offset = 1`. It belongs to the Day of the show it followed and
-- renders as "+1" rather than moving to the 3rd, which is docs/adr/0001 in one row.

insert into public.event
  (id, organization_id, day_id, title, starts_at_local, day_offset, location, notes, sort_order, kind)
values
  ('f1c70000-0000-4000-8000-000000000101', :org, :day_show, 'Lobby call',  time '08:30', 0,
   'Seaward Beach Hotel', null, 10, null),
  ('f1c70000-0000-4000-8000-000000000102', :org, :day_show, 'Depart Ventura', time '09:00', 0,
   null, 'Hwy 1 north · 4h 15m · no fuel after Cambria', 20, null),
  ('f1c70000-0000-4000-8000-000000000103', :org, :day_show, 'Load in',     time '14:00', 0,
   null, 'Hand carry from the pull-in — no dock', 30, null),
  ('f1c70000-0000-4000-8000-000000000104', :org, :day_show, 'Soundcheck',  time '16:00', 0,
   null, null, 40, null),
  ('f1c70000-0000-4000-8000-000000000105', :org, :day_show, 'Catering',    time '18:00', 0,
   'Under the redwoods, behind the shop', null, 50, null),
  ('f1c70000-0000-4000-8000-000000000106', :org, :day_show, 'Doors',       time '19:00', 0,
   null, null, 60, null),
  ('f1c70000-0000-4000-8000-000000000107', :org, :day_show, 'Support',     time '20:00', 0,
   null, '30 min', 70, null),
  ('f1c70000-0000-4000-8000-000000000108', :org, :day_show, 'Set',         time '21:00', 0,
   null, '80 minutes · hard curfew 22:30', 80, 'set'),
  ('f1c70000-0000-4000-8000-000000000109', :org, :day_show, 'Load out',    time '22:30', 0,
   null, null, 90, null),
  ('f1c70000-0000-4000-8000-000000000110', :org, :day_show, 'Van call',    time '00:30', 1,
   null, null, 100, 'van_call')
on conflict (id) do update
  set title = excluded.title, starts_at_local = excluded.starts_at_local,
      day_offset = excluded.day_offset, location = excluded.location, notes = excluded.notes,
      sort_order = excluded.sort_order, kind = excluded.kind;

-- Where the party sleeps, and who may know -----------------------------------------------------
-- Two bookings with two visibilities, which is the only way to look at the thing this fixture
-- exists for. Signed in as an admin, THREE Days show a hotel from two rows: the Ventura stay
-- spans and so draws on the 31st and the 1st (M2-48). Signed in as Casey the 2nd does not, and
-- there is no gap where it was — a hidden record is absent, not redacted (docs/adr/0002).

insert into public.accommodation (id, organization_id, name, address, city, country, timezone) values
  ('f1c70000-0000-4000-8000-000000000201', :org, 'Riverbend Cottage Inn',
   '4 Riverbend Ln, Carmel', 'Carmel', 'US', 'America/Los_Angeles'),
  ('f1c70000-0000-4000-8000-000000000202', :org, 'Seaward Beach Hotel',
   '9 Driftline Rd, Ventura', 'Ventura', 'US', 'America/Los_Angeles')
on conflict (id) do update
  set name = excluded.name, address = excluded.address, city = excluded.city;

-- The Ventura stay SPANS two nights, and that is the point of it (M2-48). It is anchored on the
-- travel-in Day and covers the Ventura show Day as well, so this fixture exercises the covering
-- read that M2-45 shipped and M2-48 wired into the grounding context. Until this carried dates,
-- both fixture bookings fell back to their anchor and nothing here exercised a spanning stay at
-- all -- which is what let the grounding gap sit unnoticed. The shape mirrors the real tour's
-- Saltgrass booking, 31 Aug to 2 Sep across Ventura, which is the instance M2-45 was raised from.
insert into public.accommodation_booking
  (id, organization_id, day_id, accommodation_id, confirmation_code, room_count, notes, visibility,
   check_in_local, check_out_local)
values
  ('f1c70000-0000-4000-8000-000000000211', :org, :day_show,
   'f1c70000-0000-4000-8000-000000000201', '5512-KR', 6, 'Late arrival flagged', 'staff',
   null, null),
  ('f1c70000-0000-4000-8000-000000000212', :org, :day_in,
   'f1c70000-0000-4000-8000-000000000202', '8830-VB', 6, null, 'tour',
   timestamp '2026-08-31 15:00', timestamp '2026-09-02 11:00')
on conflict (id) do update
  set accommodation_id = excluded.accommodation_id,
      confirmation_code = excluded.confirmation_code, room_count = excluded.room_count,
      notes = excluded.notes, visibility = excluded.visibility,
      check_in_local = excluded.check_in_local, check_out_local = excluded.check_out_local;

-- Travel ----------------------------------------------------------------------------------------
-- No artboard draws a Travel record, so these are here to exercise the section rather than to
-- reproduce a picture — and there are three of them on one Day on purpose, because one of anything
-- hides the cases that go wrong. An adversarial review of M1c-04 found two bugs the single-record
-- version of this fixture could not have shown, and these three are shaped to catch both if they
-- come back:
--
--   * Three records, one heading. The first version of the screen drew a full TRAVEL rule per
--     record and stacked three identical headings.
--   * Mixed visibility, so the STAFF ONLY badge cannot sit on the rule and speak for all three. It
--     moves onto the flight it belongs to, and a member — who never receives that record — sees a
--     section with no badge rather than a gap where one was.
--   * A leg that crosses zones. `08:00 America/New_York` to `11:00 America/Los_Angeles` is six
--     hours and reads as three if the times print bare, which is exactly what they did.
--
-- The routing has none of this; the travel-in Day's own note says the airport is not decided. That
-- is the reason a file like this exists instead of a bigger seed.

insert into public.travel
  (id, organization_id, day_id, mode, reference, carrier, origin, destination,
   depart_at_local, depart_timezone, arrive_at_local, arrive_timezone, notes, visibility)
values
  ('f1c70000-0000-4000-8000-000000000301', :org, :day_in, 'flight', 'AS 1129', 'Alaska',
   'PDX', 'LAX', time '11:40', 'America/Los_Angeles', time '14:05', 'America/Los_Angeles',
   'Two guitars as gate check', 'staff'),
  ('f1c70000-0000-4000-8000-000000000302', :org, :day_in, 'drive', null, null,
   'LAX', 'Ventura', time '15:00', 'America/Los_Angeles', time '16:30', 'America/Los_Angeles',
   'Rental pickup at terminal 6', 'tour'),
  ('f1c70000-0000-4000-8000-000000000303', :org, :day_in, 'flight', 'AS 22', 'Alaska',
   'JFK', 'LAX', time '08:00', 'America/New_York', time '11:00', 'America/Los_Angeles',
   null, 'tour')
on conflict (id) do update
  set reference = excluded.reference, carrier = excluded.carrier, origin = excluded.origin,
      destination = excluded.destination, depart_at_local = excluded.depart_at_local,
      depart_timezone = excluded.depart_timezone, arrive_at_local = excluded.arrive_at_local,
      arrive_timezone = excluded.arrive_timezone, notes = excluded.notes,
      visibility = excluded.visibility;

-- Who is on what (M2-22) -------------------------------------------------------------------------
-- No artboard draws a per-person anything either, so these are here for the same reason the Travel
-- rows above are: to exercise the cases that go wrong rather than to reproduce a picture. Four
-- rows, shaped around three of them.
--
--   * An assignment on the `staff` flight and one on a `tour` leg. The assignment carries no
--     visibility of its own — it inherits the parent's through a policy that names no rule — so
--     signed in as Casey the AS 1129 line is absent entirely, not a flight with nobody on it.
--   * Two names on one record, so the list is a list. One of anything hides an ordering bug, which
--     is what the three Travel rows above were shaped for.
--   * A seat on one row and none on the next. The label is `Rae Okafor 12A` where there is one and
--     the bare name where there is not, and a row that printed a trailing separator would show.
--
-- The rooms are the other half of M2-22's complaint: `room_count` is 6 on both bookings and could
-- never say whose 412 is. Two names against six rooms is deliberate — an advance halfway through
-- looks exactly like that, and nothing reconciles the two numbers.
--
-- Cleared first for the reason the venue contact above is: two unique keys, only one arbiter, and
-- deleting both shapes is the only form that survives editing this file.

delete from public.travel_person where id in (
  'f1c70000-0000-4000-8000-0000000000f1', 'f1c70000-0000-4000-8000-0000000000f2',
  'f1c70000-0000-4000-8000-0000000000f3');
delete from public.accommodation_booking_person where id = 'f1c70000-0000-4000-8000-0000000000f4';

insert into public.travel_person (id, organization_id, travel_id, person_id, seat) values
  ('f1c70000-0000-4000-8000-0000000000f1', :org, 'f1c70000-0000-4000-8000-000000000301',
   'b1a5e000-0000-4000-8000-000000000004', '12A'),
  ('f1c70000-0000-4000-8000-0000000000f2', :org, 'f1c70000-0000-4000-8000-000000000301',
   'f1c70000-0000-4000-8000-000000000002', null),
  ('f1c70000-0000-4000-8000-0000000000f3', :org, 'f1c70000-0000-4000-8000-000000000302',
   'f1c70000-0000-4000-8000-000000000002', 'driver')
on conflict (travel_id, person_id) do update set seat = excluded.seat;

insert into public.accommodation_booking_person
  (id, organization_id, accommodation_booking_id, person_id, room) values
  ('f1c70000-0000-4000-8000-0000000000f4', :org, 'f1c70000-0000-4000-8000-000000000212',
   'b1a5e000-0000-4000-8000-000000000004', '412')
on conflict (accommodation_booking_id, person_id) do update set room = excluded.room;

-- The second Rae Okafor this file used to create (see the top). Last, because the rows above that
-- named her have just been rewritten to name the seed's Rae instead.
delete from public.tour_person where id = 'f1c70000-0000-4000-8000-000000000011';
delete from public.person where id = 'f1c70000-0000-4000-8000-000000000001';

-- The Sandbox template (M3-09, ADR 0007), rebuilt now that the demo has this file's rows in it.
-- `seed.sql` built one without them. Here rather than in `scripts/demo-reset.sh` so that loading the
-- fixture by hand (`npm run db:fixture`, or the docker form in AGENTS.md) leaves a local template
-- that matches the local demo too.
select private.refresh_sandbox_template();

commit;
