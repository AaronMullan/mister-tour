-- The dogfood tour (M1a-08), under fictional names.
--
-- Marisol Vance, Coast Road Solo 2026, 31 Aug – 7 Sep. The app was built against, and dogfooded
-- on, a real artist's West Coast run of exactly this shape: these dates, cities, routing and time
-- zone. The artist, the tour, the venues, the people and the hotels were replaced with fictional
-- ones before the repository was published, throughout its history and not only here, so "the
-- real tour" in comments and in docs/BACKLOG.md means that run under these names.
--
-- It is the routing as given rather than anything invented to fill a screen. It is also the
-- grounding context M2's extraction gets graded against (docs/adr/0003), and a plausible-looking
-- wrong record there is worse than an absent one — a model asked to reconcile an advance against a
-- fabricated address will happily agree with the fabrication.
--
-- The CLI applies this on `supabase db reset` and `supabase db start`, so a local stack always has
-- the dogfood tour in it. The deployed project has held it since M3-07 made mistertour.app the
-- public demo, and `scripts/demo-reset.sh --linked` is how it gets there: it empties the database
-- and loads this, the Day Sheet fixture and the demo's Share Links in one transaction.
--
-- WRITTEN AS THE OWNER, AND IT HAS TO BE. Nobody is an admin of an organization with no Tours, so
-- `private.is_org_admin()` is false for everyone and the first Tour and its first `tour_person`
-- row cannot be inserted through RLS at all. This is the bootstrap the policies imply, not a way
-- around them.
--
-- IDEMPOTENT BY FIXED ID. Every row carries a hardcoded uuid and every insert is
-- `on conflict do nothing`, so re-running changes nothing and — more to the point — does not
-- overwrite edits made while dogfooding. Correcting the seed itself therefore needs either a local
-- `db reset` or a deliberate update; that is the right way round for data someone is living in.

-- Organization ------------------------------------------------------------------------------------
-- Not a glossary term: `organization` is the multi-tenancy seam, not something anyone on a tour
-- says. The name below is a placeholder and safe to change.

insert into public.organization (id, name) values
  ('b1a5e000-0000-4000-8000-000000000001', 'Mister Tour')
on conflict (id) do nothing;

-- Act and Tour ------------------------------------------------------------------------------------

insert into public.act (id, organization_id, name) values
  ('b1a5e000-0000-4000-8000-000000000002', 'b1a5e000-0000-4000-8000-000000000001', 'Marisol Vance')
on conflict (id) do nothing;

insert into public.tour (id, organization_id, act_id, name, starts_on, ends_on) values
  (
    'b1a5e000-0000-4000-8000-000000000003',
    'b1a5e000-0000-4000-8000-000000000001',
    'b1a5e000-0000-4000-8000-000000000002',
    'Coast Road Solo 2026',
    date '2026-08-31',
    date '2026-09-07'
  )
on conflict (id) do nothing;

-- Venues ------------------------------------------------------------------------------------------
-- A Venue survives across Tours and accumulates local knowledge with each visit, so what goes in
-- here outlives this run and is worth getting right.
--
-- `address` and `capacity` are deliberately null rather than guessed. The five names and cities
-- came from the routing and are solid; street addresses would be recalled rather than sourced, and
-- a wrong one is the kind of error that is only discovered by a driver. They fill in from the
-- advance — which is the whole point of M2.
--
-- Two spellings differ from the routing, both confirmed rather than assumed: "Juniper Ridge Mem.
-- Library" is expanded to Memorial, and the Sterling and the Lantern are Theatre, not Theater. Worth the
-- fuss because a Venue outlives this tour — the next run inherits whatever is typed here, and so
-- does every advance M2 tries to match against it.

insert into public.venue (id, organization_id, name, city, country, timezone) values
  ('b1a5e000-0000-4000-8000-000000000011', 'b1a5e000-0000-4000-8000-000000000001',
   'Tidewater Music Hall',              'Ventura',     'US', 'America/Los_Angeles'),
  ('b1a5e000-0000-4000-8000-000000000012', 'b1a5e000-0000-4000-8000-000000000001',
   'Juniper Ridge Memorial Library',   'Big Sur',     'US', 'America/Los_Angeles'),
  ('b1a5e000-0000-4000-8000-000000000013', 'b1a5e000-0000-4000-8000-000000000001',
   'Alder Creek Estate Winery',        'Sonoma',      'US', 'America/Los_Angeles'),
  ('b1a5e000-0000-4000-8000-000000000014', 'b1a5e000-0000-4000-8000-000000000001',
   'Sterling Theatre',                   'Sacramento',  'US', 'America/Los_Angeles'),
  ('b1a5e000-0000-4000-8000-000000000015', 'b1a5e000-0000-4000-8000-000000000001',
   'Lantern Theatre',                     'Santa Cruz',  'US', 'America/Los_Angeles')
on conflict (id) do nothing;

-- Days --------------------------------------------------------------------------------------------
-- Eight consecutive Days, no gaps, which is what makes it a run rather than a list of shows.
--
-- The two travel Days and the off Day carry no city, on purpose. Both ends of the tour are still
-- undecided — "LAX or Burbank?" and "SJC or SFO" are in the routing as questions, and where the
-- party sleeps on the off day between Big Sur and Sonoma is not settled either. Writing a city
-- into those would be answering a question nobody has answered. The open question goes in `notes`
-- where a human can see it, and it is exactly the sort of thing M1c-03's unresolved chips are for.

insert into public.day (id, organization_id, tour_id, date, day_type, venue_id, city, country, timezone, notes) values
  ('b1a5e000-0000-4000-8000-000000000021', 'b1a5e000-0000-4000-8000-000000000001',
   'b1a5e000-0000-4000-8000-000000000003', date '2026-08-31', 'travel', null,
   null, 'US', 'America/Los_Angeles',
   'Travel in. Airport not decided — LAX or Burbank. Rental vehicle to arrange.'),

  ('b1a5e000-0000-4000-8000-000000000022', 'b1a5e000-0000-4000-8000-000000000001',
   'b1a5e000-0000-4000-8000-000000000003', date '2026-09-01', 'show',
   'b1a5e000-0000-4000-8000-000000000011', 'Ventura', 'US', 'America/Los_Angeles', null),

  ('b1a5e000-0000-4000-8000-000000000023', 'b1a5e000-0000-4000-8000-000000000001',
   'b1a5e000-0000-4000-8000-000000000003', date '2026-09-02', 'show',
   'b1a5e000-0000-4000-8000-000000000012', 'Big Sur', 'US', 'America/Los_Angeles', null),

  ('b1a5e000-0000-4000-8000-000000000024', 'b1a5e000-0000-4000-8000-000000000001',
   'b1a5e000-0000-4000-8000-000000000003', date '2026-09-03', 'off', null,
   null, 'US', 'America/Los_Angeles',
   'Off. Between Big Sur and Sonoma — where the party stays is not settled.'),

  ('b1a5e000-0000-4000-8000-000000000025', 'b1a5e000-0000-4000-8000-000000000001',
   'b1a5e000-0000-4000-8000-000000000003', date '2026-09-04', 'show',
   'b1a5e000-0000-4000-8000-000000000013', 'Sonoma', 'US', 'America/Los_Angeles', null),

  ('b1a5e000-0000-4000-8000-000000000026', 'b1a5e000-0000-4000-8000-000000000001',
   'b1a5e000-0000-4000-8000-000000000003', date '2026-09-05', 'show',
   'b1a5e000-0000-4000-8000-000000000014', 'Sacramento', 'US', 'America/Los_Angeles', null),

  ('b1a5e000-0000-4000-8000-000000000027', 'b1a5e000-0000-4000-8000-000000000001',
   'b1a5e000-0000-4000-8000-000000000003', date '2026-09-06', 'show',
   'b1a5e000-0000-4000-8000-000000000015', 'Santa Cruz', 'US', 'America/Los_Angeles', null),

  ('b1a5e000-0000-4000-8000-000000000028', 'b1a5e000-0000-4000-8000-000000000001',
   'b1a5e000-0000-4000-8000-000000000003', date '2026-09-07', 'travel', null,
   null, 'US', 'America/Los_Angeles',
   'Travel out. Airport not decided — SJC or SFO.')
on conflict (id) do nothing;

-- The one Person, and the reason there is one ------------------------------------------------------
-- Without a `tour_person` row nobody is on this Tour, and every policy in M1a-02 keys off Tour
-- membership — so a seeded Tour with no members reads as an empty database to every signed-in
-- caller. This row is what makes the seed visible at all.
--
-- No email. ADR 0005 is explicit that an account is matched to a Person by invite and never by
-- address, so an email here would buy nothing and imply something false about how sign-in works.
-- The account link happens at first sign-in (M1c-02).

insert into public.person (id, organization_id, full_name) values
  ('b1a5e000-0000-4000-8000-000000000004', 'b1a5e000-0000-4000-8000-000000000001', 'Rae Okafor')
on conflict (id) do nothing;

insert into public.tour_person (id, organization_id, tour_id, person_id, role, access) values
  (
    'b1a5e000-0000-4000-8000-000000000005',
    'b1a5e000-0000-4000-8000-000000000001',
    'b1a5e000-0000-4000-8000-000000000003',
    'b1a5e000-0000-4000-8000-000000000004',
    'tour manager',
    'admin'
  )
on conflict (id) do nothing;

-- The Act, who is also a human on the Tour --------------------------------------------------------
-- `act` holds Marisol Vance as the thing being toured; this is the same person as a Person, which
-- is not a duplicate of it. CONTEXT.md keeps the two apart on purpose — an Act is what the Tour is
-- for and a Person is a human held once, whether or not they ever sign in (docs/adr/0005). No
-- email, for the reason the Person above has none.
--
-- `admin`, not `member`, and that is a real choice rather than a default. `visibility = 'staff'`
-- resolves to Tour admins (M1a-03), so a `member` does not see where the party sleeps or how it
-- flies. From M2-17 until M2-46 the extraction proposed `staff` on those records by default, which
-- would have left the artist unable to read his own bookings; M2-46 reversed that default to `tour`
-- exactly because making somebody an admin to let them read their own room does not scale past a
-- party this size. The elevation is left standing — it also grants Tour-wide write, which is right
-- for this Person on this Tour — but it is no longer the only thing making his bookings readable.
-- Role stays free text and carries no access.
-- Added to the deployed project in the same session, so local and production agree.

insert into public.person (id, organization_id, full_name) values
  ('b1a5e000-0000-4000-8000-000000000006', 'b1a5e000-0000-4000-8000-000000000001', 'Marisol Vance')
on conflict (id) do nothing;

insert into public.tour_person (id, organization_id, tour_id, person_id, role, access) values
  (
    'b1a5e000-0000-4000-8000-000000000007',
    'b1a5e000-0000-4000-8000-000000000001',
    'b1a5e000-0000-4000-8000-000000000003',
    'b1a5e000-0000-4000-8000-000000000006',
    'artist',
    'admin'
  )
on conflict (id) do nothing;

-- Deliberately not seeded --------------------------------------------------------------------------
-- No Events, no Travel, no Accommodation bookings. The routing has no set times, no load-ins, no
-- flights and no hotels in it, and those are exactly the records that must not be invented: a made
-- up confirmation code or a set time an hour out reads as plausible and gets discovered at the
-- venue (docs/adr/0003). They arrive from the advance.
--
-- The visibility split therefore has no seeded data to exercise. That is fine and not a gap:
-- supabase/tests/rls.sql builds its own fixtures for both sensitive tables and asserts every
-- population against them.

-- The Sandbox template (M3-09, ADR 0007) ------------------------------------------------------------
-- A visitor's Sandbox is copied from a frozen copy of the demo, never from the demo itself, so that
-- what the presenter approves into the demo does not reach strangers. Made here so a local stack and
-- CI have one; the Day Sheet fixture makes it again at its end. Rebuilt
-- every time this file runs, which is what "frozen at the last load" means.

select private.refresh_sandbox_template();
