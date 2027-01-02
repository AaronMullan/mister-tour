-- RLS test suite (M1a-05).
--
-- One test per population per table, asserting row counts, plus the write attempts that ought to
-- be refused. Everything happens inside one transaction that ends in ROLLBACK, so the suite
-- leaves nothing behind and is safe to run against the real project.
--
-- Run it with either of:
--   psql "$SUPABASE_DB_URL" -f supabase/tests/rls.sql
--   the Supabase MCP execute_sql tool, pasting this file whole
--
-- The last SELECT is the report: one row per assertion, failures sorted to the top. `ok` false
-- anywhere means a policy is wrong. The suite counts only rows belonging to its own two throwaway
-- organizations, so seeded data (M1a-08) cannot move the numbers.
--
-- POPULATIONS
--   admin               a Person with tour_person.access = 'admin' on the fixture Tour
--   crew                a Person with tour_person.access = 'member' on it
--   stranger            a Person in the same organization who is not on the Tour at all
--   outsider            a Person in a different organization — the multi-tenant boundary
--   share_link          logged out, holding a live Share Link for Day 1
--   share_link_expired  logged out, holding a Share Link whose expires_at has passed
--   share_link_revoked  logged out, holding a Share Link with revoked_at set
--   anon                logged out with no token at all
--   visitor             an anonymous account with a Sandbox of its own (M3-09, ADR 0007)
--
-- `person_invite` (M1c-02) joins them as a thirteenth table, and the claim itself is exercised in
-- the write block: a valid token links an account to the Person it names, and an expired, revoked,
-- spent or wrong-account one links nothing.
--
-- `source`, `changeset` and `changeset_item` (M2-01) are the first tables
-- here that no member may read at all — a Source is a forwarded email in full, and ADR 0003 makes
-- it admin-only. Note the fixture's SECOND Tour, which exists solely so `admin` reads one Source
-- and not two: these policies are TOUR admin, not organization admin, and without a Tour the admin
-- is not on there is nothing to tell the two apart.
--
-- `model_call` (M2-11) is the first table here read by ORGANIZATION admin rather than tour admin,
-- and the fixture is built so the difference shows up as a number: the same admin reads one Source
-- and two model calls, because the second Tour in that organization is one they do not administer.
-- A meter is an invoice line and the organization pays; a Source is a forwarded email in full.
--
-- Two expectations are deliberate rather than accidental and worth reading twice. `stranger` sees
-- the organization's Venues and Accommodations: those are places, they survive across Tours, and
-- the point of keeping them is that the next tour benefits from the last one's notes. What
-- stranger does not see is any Tour, Day, Event, booking or Travel. And `share_link` sees exactly
-- one Day — not the Day after it, and not one booking or one Travel row on the Day it does see.
--
-- `visitor` (M3-09) is measured differently from everyone else, because what it reads is a copy of
-- the demo and the demo is not the same database to database: CI has `seed.sql` and not the Day
-- Sheet fixture, production has both. So the measure loop counts, for `visitor`, every organization
-- EXCEPT their own Sandbox (the two fixture organizations, the demo, the Sandbox template and a
-- second visitor's Sandbox) and expects zero everywhere. What they read of their own is asserted in
-- the Sandbox block near the end, against counts taken from the template at run time. Every other
-- population counts the demo, the template and both Sandboxes too, so a policy that let a named
-- account into one would move a number above. THE SUITE NEEDS THE DEMO: it rebuilds the Sandbox
-- template from it, so a database without `seed.sql` fails at the fixtures.

begin;

-- Fixtures -------------------------------------------------------------------------------------

create temporary table _fx (k text primary key, v uuid) on commit drop;
create temporary table _tok (k text primary key, v text) on commit drop;

do $$
declare
  org_a uuid := gen_random_uuid();
  org_b uuid := gen_random_uuid();
  au_admin uuid := gen_random_uuid();
  au_crew uuid := gen_random_uuid();
  au_stranger uuid := gen_random_uuid();
  au_outsider uuid := gen_random_uuid();
  au_invitee uuid := gen_random_uuid();
  p_admin uuid; p_crew uuid; p_contact uuid; p_stranger uuid; p_outsider uuid; p_invitee uuid;
  v_act uuid; v_tour uuid; v_tour_other uuid; v_venue1 uuid; v_venue2 uuid; v_accom uuid;
  v_day1 uuid; v_day2 uuid;
  v_source uuid; v_source_other uuid; v_changeset uuid;
  tok_valid text := 'test-token-valid-' || gen_random_uuid();
  tok_expired text := 'test-token-expired-' || gen_random_uuid();
  tok_revoked text := 'test-token-revoked-' || gen_random_uuid();
  inv_live text := 'test-invite-live-' || gen_random_uuid();
  inv_expired text := 'test-invite-expired-' || gen_random_uuid();
  inv_revoked text := 'test-invite-revoked-' || gen_random_uuid();
begin
  insert into _fx values ('org_a', org_a), ('org_b', org_b);

  insert into auth.users (id, email) values
    (au_admin,    'admin@example.test'),
    (au_crew,     'crew@example.test'),
    (au_stranger, 'stranger@example.test'),
    (au_outsider, 'outsider@example.test'),
    -- An account with no Person at all, which is what everyone looks like before they claim.
    (au_invitee,  'invitee@example.test');

  insert into public.organization (id, name) values
    (org_a, 'Fixture Org A'), (org_b, 'Fixture Org B');

  insert into public.person (organization_id, auth_user_id, full_name)
  values (org_a, au_admin, 'Fixture Admin') returning id into p_admin;
  insert into public.person (organization_id, auth_user_id, full_name)
  values (org_a, au_crew, 'Fixture Crew') returning id into p_crew;
  insert into public.person (organization_id, auth_user_id, full_name)
  values (org_a, au_stranger, 'Fixture Stranger') returning id into p_stranger;
  insert into public.person (organization_id, auth_user_id, full_name)
  values (org_b, au_outsider, 'Fixture Outsider') returning id into p_outsider;

  -- Nobody's account yet, and not on the Tour: an invite links an account to a Person and grants
  -- nothing by itself, so this row is what the claim assertions below aim at.
  insert into public.person (organization_id, full_name, email)
  values (org_a, 'Fixture Invitee', 'invitee@example.test') returning id into p_invitee;

  insert into public.act (organization_id, name)
  values (org_a, 'Fixture Act') returning id into v_act;

  insert into public.tour (organization_id, act_id, name, starts_on, ends_on)
  values (org_a, v_act, 'Fixture Tour', date '2026-08-31', date '2026-09-01')
  returning id into v_tour;

  -- A second Tour in the same organization that nobody in this suite is on. It exists so the
  -- Source counts below can tell tour-admin apart from org-admin: `admin` administers a Tour in
  -- org_a, so an org-scoped policy would hand them this Tour's Source as well.
  insert into public.tour (organization_id, act_id, name)
  values (org_a, v_act, 'Fixture Tour Nobody Is On') returning id into v_tour_other;

  insert into public.venue (organization_id, name, city)
  values (org_a, 'Fixture Venue One', 'Portland') returning id into v_venue1;
  insert into public.venue (organization_id, name, city)
  values (org_a, 'Fixture Venue Two', 'Seattle') returning id into v_venue2;

  insert into public.accommodation (organization_id, name, city)
  values (org_a, 'Fixture Accommodation', 'Portland') returning id into v_accom;

  insert into public.day (organization_id, tour_id, date, day_type, venue_id, city, timezone)
  values (org_a, v_tour, date '2026-08-31', 'show', v_venue1, 'Portland', 'America/Los_Angeles')
  returning id into v_day1;
  insert into public.day (organization_id, tour_id, date, day_type, venue_id, city, timezone)
  values (org_a, v_tour, date '2026-09-01', 'show', v_venue2, 'Seattle', 'America/Los_Angeles')
  returning id into v_day2;

  insert into public.event (organization_id, day_id, title, starts_at_local) values
    (org_a, v_day1, 'Load-in',  time '14:00'),
    (org_a, v_day1, 'Set time', time '21:00'),
    (org_a, v_day2, 'Doors',    time '19:00');

  insert into public.accommodation_booking
    (organization_id, day_id, accommodation_id, visibility, confirmation_code) values
    (org_a, v_day1, v_accom, 'tour',  'FIXTURE-TOUR'),
    (org_a, v_day1, v_accom, 'staff', 'FIXTURE-STAFF');

  insert into public.travel (organization_id, day_id, mode, visibility, reference) values
    (org_a, v_day1, 'drive',  'tour',  'FIXTURE-VAN'),
    (org_a, v_day1, 'flight', 'staff', 'FIXTURE-FLIGHT');

  insert into public.tour_person (organization_id, tour_id, person_id, role, access) values
    (org_a, v_tour, p_admin, 'tour manager', 'admin'),
    (org_a, v_tour, p_crew,  'FOH',          'member');

  /*
   * Who is on what (M2-22). One assignment on each side of the visibility split, on both tables,
   * and always the same Person — the crew member, who is a colleague of everybody here.
   *
   * **That is what makes the counts below discriminating.** An assignment has no `visibility` of
   * its own; it inherits the parent's, through a policy that names no rule (see
   * `20260827160000_person_assignment.sql`). So `crew` reading 1 of 2 on each table is the whole
   * claim, and a policy that forgot the parent would read 2.
   *
   * **And the `person` counts are what assert the other half.** `travel_person` deliberately adds
   * no policy to `person`, unlike `venue_person`, which had to — so putting somebody on a flight
   * must not make a new row readable to anybody. The `person` expectations are unchanged by these
   * four rows, which is that assertion: they moved by one when `person_select_venue_contact`
   * landed, and they do not move here.
   */
  insert into public.travel_person (organization_id, travel_id, person_id, seat)
  select org_a, t.id, p_crew, case when t.visibility = 'staff' then '12A' else 'front' end
    from public.travel t where t.day_id = v_day1;

  insert into public.accommodation_booking_person
    (organization_id, accommodation_booking_id, person_id, room)
  select org_a, b.id, p_crew, case when b.visibility = 'staff' then '9' else '412' end
    from public.accommodation_booking b where b.day_id = v_day1;

  -- A venue contact (M1c-07), and deliberately on no Tour — that is what distinguishes them from
  -- everybody else here. `person_select_colleague` lets you read yourself and anyone who shares a
  -- Tour with you, so without `person_select_venue_contact` this row is unreadable to every
  -- population below and the Day Sheet silently drops the contact line. The `person`
  -- counts above moved by one when that policy landed, which is the assertion that says it works.
  insert into public.person (organization_id, full_name, phone)
  values (org_a, 'Fixture Production', '+1 555 0100') returning id into p_contact;

  insert into public.venue_person (organization_id, venue_id, person_id, role)
  values (org_a, v_venue1, p_contact, 'Production');

  insert into public.share_link (organization_id, day_id, token_hash, label, expires_at, revoked_at)
  values
    (org_a, v_day1, private.hash_share_token(tok_valid),   'live',    now() + interval '7 days', null),
    (org_a, v_day1, private.hash_share_token(tok_expired), 'expired', now() - interval '1 day',  null),
    (org_a, v_day1, private.hash_share_token(tok_revoked), 'revoked', now() + interval '7 days', now());

  -- Three invites for one Person, in the three states the claim has to tell apart.
  insert into public.person_invite
    (organization_id, person_id, email, token_hash, expires_at, revoked_at, created_by)
  values
    (org_a, p_invitee, 'invitee@example.test', private.hash_invite_token(inv_live),
     now() + interval '7 days', null, p_admin),
    (org_a, p_invitee, 'invitee@example.test', private.hash_invite_token(inv_expired),
     now() - interval '1 day', null, p_admin),
    (org_a, p_invitee, 'invitee@example.test', private.hash_invite_token(inv_revoked),
     now() + interval '7 days', now(), p_admin);

  -- Ingestion (M2-01). One Source on the Tour everyone is on, one on the Tour nobody is on, and
  -- one Changeset of two items — a Day the advance implies and an edit to an Event that exists.
  insert into public.source (organization_id, tour_id, kind, label, content, created_by)
  values (org_a, v_tour, 'text', 'Fwd: advance', 'Doors 19:00, set 21:00. Hotel is the Ace.', p_admin)
  returning id into v_source;

  insert into public.source (organization_id, tour_id, kind, label, content)
  values (org_a, v_tour_other, 'text', 'Fwd: someone else''s advance', 'Not your tour.')
  returning id into v_source_other;

  insert into public.changeset (organization_id, source_id)
  values (org_a, v_source) returning id into v_changeset;

  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, target_id, proposed)
  values
    (org_a, v_changeset, 0, 'create', 'day',   null,
     jsonb_build_object('date', '2026-09-02', 'day_type', 'show')),
    (org_a, v_changeset, 1, 'update', 'event',
     (select id from public.event where day_id = v_day1 and title = 'Set time'),
     jsonb_build_object('starts_at_local', '21:30'));

  -- What the calls cost (M2-11). Two rows in the same organization, one on each Tour — and the
  -- second is the whole assertion. `model_call` is read by organization admin where `source` is
  -- read by tour admin, so this admin reads ONE Source and TWO model calls, and the pair of
  -- expected counts below is the only place that decision is written as a number.
  insert into public.model_call
    (organization_id, tour_id, source_id, changeset_id, purpose, status, model,
     input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, total_tokens, latency_ms)
  values
    (org_a, v_tour, v_source, v_changeset, 'extraction', 'ok', 'anthropic/claude-opus-5',
     4200, 0, 0, 900, 5100, 7400),
    -- A failed call on the other Tour: no Changeset, and the tokens were spent anyway. This is the
    -- row shape that only exists because the meter is not on `changeset`.
    (org_a, v_tour_other, v_source_other, null, 'extraction', 'truncated',
     'anthropic/claude-opus-5', 3800, 0, 0, 16000, 19800, 41000);

  -- Changed-since-last-viewed (M1c-09). Two rows on the same Day, one each for admin and crew,
  -- which is what makes the expected count of 1 an assertion rather than a coincidence: a policy
  -- scoped to the Day, or to the Tour, would read 2 here and hand each of them the other's reading
  -- history.
  insert into public.day_view (organization_id, person_id, day_id, viewed_at)
  values
    (org_a, p_admin, v_day1, now() - interval '1 hour'),
    (org_a, p_crew,  v_day1, now() - interval '1 hour');

  -- The Thread (M2-63). The same Source in two Threads, admin's and crew's, and the second is the
  -- whole assertion, as `day_view`'s pair is: a policy scoped to the Tour, or to the Source, would
  -- read 2 for each of them. Written here as the owner because the trigger that writes a card in
  -- the product only fires for the Person inserting the Source, and this fixture's Source was
  -- inserted with no session at all; the trigger itself is exercised in the write block.
  insert into public.thread_message (organization_id, tour_id, person_id, kind, source_id) values
    (org_a, v_tour, p_admin, 'source', v_source),
    (org_a, v_tour, p_crew,  'source', v_source)
  -- Not a conflict today, since the trigger writes no card for an insert with no session. It is
  -- here so that a trigger which trusted `created_by` alone fails at the case aimed at it below
  -- rather than at this fixture.
  on conflict (person_id, source_id) do nothing;

  -- A Correction to the fixture Source (M2-64), admin's. Read as the Source is read, so the counts
  -- below are the Source's: one for admin and none for anybody else. Written as the owner, so the
  -- trigger writes no card for it and `thread_message` stays one each.
  insert into public.correction (organization_id, tour_id, source_id, content, created_by)
  values (org_a, v_tour, v_source, 'No, doors at 19:30.', p_admin);

  insert into _fx values
    ('source', v_source), ('source_other', v_source_other), ('changeset', v_changeset),
    ('tour_other', v_tour_other),
    ('au_admin', au_admin), ('au_crew', au_crew), ('au_invitee', au_invitee),
    ('p_invitee', p_invitee), ('p_outsider', p_outsider),
    ('au_stranger', au_stranger), ('au_outsider', au_outsider),
    ('p_admin', p_admin), ('p_crew', p_crew),
    ('act', v_act), ('tour', v_tour), ('day1', v_day1), ('day2', v_day2),
    ('venue1', v_venue1), ('venue2', v_venue2), ('accom', v_accom);

  insert into _tok values
    ('valid', tok_valid), ('expired', tok_expired), ('revoked', tok_revoked),
    ('invite_live', inv_live), ('invite_expired', inv_expired), ('invite_revoked', inv_revoked);
end;
$$;

-- Sandboxes (M3-09) ------------------------------------------------------------------------------
-- Made the way a visitor makes one, through `create_sandbox` as the anonymous account, and not
-- written as `postgres`, so the measure loop reads what the function really produced. Three
-- anonymous accounts: two with a Sandbox each, and `lurker`, who signed in and made none, which is
-- every visit's state for the moment between the two calls and what a stray account looks like.
-- Anonymous accounts carry no email, as Supabase's do.

do $$
declare
  au_visitor  uuid := gen_random_uuid();
  au_visitor2 uuid := gen_random_uuid();
  au_lurker   uuid := gen_random_uuid();
  au_presenter uuid := gen_random_uuid();
  t1 uuid;
  t2 uuid;
begin
  insert into auth.users (id, is_anonymous) values
    (au_visitor, true), (au_visitor2, true), (au_lurker, true);

  -- A named account on one of the demo's People, the way the presenter account is on production, so
  -- that "a Sandbox's accounts" below can fail in CI, whose demo has nobody signed in. Marisol Vance,
  -- the seed's other admin, and not Rae Okafor: Rae's copy is the visitor's own. No address, so it
  -- cannot collide with one somebody invited (see AGENTS.md on the addresses this suite owns).
  -- Then the template is rebuilt, as `seed.sql` and the demo reset do, so it is built from a demo
  -- that has a link in it.
  insert into auth.users (id, is_anonymous) values (au_presenter, false);
  update public.person set auth_user_id = au_presenter
   where id = 'b1a5e000-0000-4000-8000-000000000006' and auth_user_id is null;
  perform private.refresh_sandbox_template();

  -- And then the presenter approves something into the demo, which is what a Sandbox must not show
  -- (ADR 0007). Asserted in the Sandbox block below.
  update public.day set notes = 'PRESENTER-EDIT'
   where id = (select id from public.day
               where organization_id = 'b1a5e000-0000-4000-8000-000000000001'
               order by date limit 1);

  perform set_config('request.jwt.claims', json_build_object(
    'sub', au_visitor, 'role', 'authenticated', 'is_anonymous', true)::text, true);
  set local role authenticated;
  t1 := public.create_sandbox();
  execute 'set local role none';

  perform set_config('request.jwt.claims', json_build_object(
    'sub', au_visitor2, 'role', 'authenticated', 'is_anonymous', true)::text, true);
  set local role authenticated;
  t2 := public.create_sandbox();
  execute 'set local role none';
  perform set_config('request.jwt.claims', '', true);

  insert into _fx values
    ('au_visitor', au_visitor), ('au_visitor2', au_visitor2), ('au_lurker', au_lurker),
    ('sandbox_tour', t1), ('sandbox2_tour', t2),
    ('sandbox', (select organization_id from public.tour where id = t1)),
    ('sandbox2', (select organization_id from public.tour where id = t2)),
    ('demo', 'b1a5e000-0000-4000-8000-000000000001'),
    ('template', private.sandbox_template_id());
end;
$$;

-- Expected read counts ---------------------------------------------------------------------------

create temporary table _expected (population text, subject text, expected bigint) on commit drop;

insert into _expected (population, subject, expected) values
  -- admin: everything on the Tour, staff visibility included
  ('admin', 'organization', 1), ('admin', 'person', 3), ('admin', 'venue', 2),
  ('admin', 'accommodation', 1), ('admin', 'act', 1), ('admin', 'tour', 1),
  ('admin', 'day', 2), ('admin', 'event', 3), ('admin', 'accommodation_booking', 2),
  ('admin', 'travel', 2), ('admin', 'tour_person', 2), ('admin', 'share_link', 3),
  ('admin', 'person_invite', 3),
  -- One Source, not two: the other one is on a Tour in the same organization that this admin does
  -- not administer, and these policies are tour-admin (M2-01).
  ('admin', 'source', 1), ('admin', 'changeset', 1), ('admin', 'changeset_item', 2),
  ('admin', 'venue_person', 1),
  -- Both sides of the split on each table (M2-22): an admin reads every record on their Tour
  -- whatever its visibility, so they read every assignment hanging off one.
  ('admin', 'travel_person', 2), ('admin', 'accommodation_booking_person', 2),
  -- Two, against the 1 for `source` three lines up, and the difference is the decision rather than
  -- an oversight: spend is the organization's question and content is the Tour's (M2-11). Narrowing
  -- this policy to the Tour would read 1 here and this line is what would catch it.
  ('admin', 'model_call', 2),
  -- One of the two `day_view` rows on this Day: their own. Two would mean a Person can read what
  -- their colleagues have and have not looked at (M1c-09).
  ('admin', 'day_view', 1),
  -- Their own card and not crew's, on the same Source (M2-63).
  ('admin', 'thread_message', 1),
  -- The fixture Source's Correction, which only a tour admin reads (M2-64).
  ('admin', 'correction', 1),

  -- crew: the same Tour, minus the two records marked visibility = 'staff', minus the links
  ('crew', 'organization', 1), ('crew', 'person', 3), ('crew', 'venue', 2),
  ('crew', 'accommodation', 1), ('crew', 'act', 1), ('crew', 'tour', 1),
  ('crew', 'day', 2), ('crew', 'event', 3), ('crew', 'accommodation_booking', 1),
  ('crew', 'travel', 1), ('crew', 'tour_person', 2), ('crew', 'share_link', 0),
  ('crew', 'person_invite', 0),
  -- The zeroes ADR 0003 asks for. Crew are on the Tour and read the Day Sheet; the email the Day
  -- Sheet was extracted from carries the guarantee, the promoter's mobile and the deal memo.
  ('crew', 'source', 0), ('crew', 'changeset', 0), ('crew', 'changeset_item', 0),
  ('crew', 'venue_person', 1), ('crew', 'day_view', 1),
  -- One: their own. The card points at a Source crew cannot read, which is the fixture's shortcut
  -- rather than a state the app makes, and `source` above stays 0 over it.
  ('crew', 'thread_message', 1),
  ('crew', 'correction', 0),
  -- One of two on each, and this pair is the point of M2-22's policy: the assignment on the
  -- `staff` leg is invisible because the leg is, without either policy naming `visibility`.
  ('crew', 'travel_person', 1), ('crew', 'accommodation_booking_person', 1),
  -- Crew are on the Tour and administer none of it, so `is_org_admin` is false for them and the
  -- bill is not theirs to read.
  ('crew', 'model_call', 0),

  -- stranger: in the organization, so the place library; on no Tour, so no Tour
  ('stranger', 'organization', 1), ('stranger', 'person', 2), ('stranger', 'venue', 2),
  ('stranger', 'accommodation', 1), ('stranger', 'act', 1), ('stranger', 'tour', 0),
  ('stranger', 'day', 0), ('stranger', 'event', 0), ('stranger', 'accommodation_booking', 0),
  ('stranger', 'travel', 0), ('stranger', 'tour_person', 0), ('stranger', 'share_link', 0),
  ('stranger', 'person_invite', 0),
  ('stranger', 'source', 0), ('stranger', 'changeset', 0), ('stranger', 'changeset_item', 0),
  ('stranger', 'venue_person', 1), ('stranger', 'day_view', 0), ('stranger', 'thread_message', 0),
  ('stranger', 'correction', 0),
  ('stranger', 'travel_person', 0), ('stranger', 'accommodation_booking_person', 0),
  -- In the organization and on no Tour, which is exactly the case `is_org_admin` answers false for:
  -- it tests administering at least one Tour there, not membership of the organization.
  ('stranger', 'model_call', 0),

  -- outsider: another organization entirely. Sees their own org row and themselves, nothing of A
  ('outsider', 'organization', 1), ('outsider', 'person', 1), ('outsider', 'venue', 0),
  ('outsider', 'accommodation', 0), ('outsider', 'act', 0), ('outsider', 'tour', 0),
  ('outsider', 'day', 0), ('outsider', 'event', 0), ('outsider', 'accommodation_booking', 0),
  ('outsider', 'travel', 0), ('outsider', 'tour_person', 0), ('outsider', 'share_link', 0),
  ('outsider', 'person_invite', 0),
  ('outsider', 'source', 0), ('outsider', 'changeset', 0), ('outsider', 'changeset_item', 0),
  ('outsider', 'venue_person', 0), ('outsider', 'day_view', 0), ('outsider', 'thread_message', 0),
  ('outsider', 'correction', 0),
  ('outsider', 'travel_person', 0), ('outsider', 'accommodation_booking_person', 0),
  ('outsider', 'model_call', 0),

  -- share_link: one Day, its Events, its Venue, and the Tour and Act names for the header.
  -- The zeroes on accommodation_booking and travel are ADR 0002's whole reason for existing.
  ('share_link', 'organization', 0), ('share_link', 'venue', 1),
  ('share_link', 'accommodation', 0), ('share_link', 'act', 1), ('share_link', 'tour', 1),
  ('share_link', 'day', 1), ('share_link', 'event', 2), ('share_link', 'accommodation_booking', 0),
  ('share_link', 'travel', 0), ('share_link', 'share_link', 0),
  ('share_link', 'person_invite', 0),
  -- One apiece, and these two were zero until M1c-08. `design/ShareLink.dc.html` prints
  -- `TOUR MGR · Rae Okafor · +1 503 555 0198` under the venue address, so a holder reads the Tour's
  -- **admins** and the humans they point at — one admin on the fixture Tour, so one row each. The
  -- member row is what the `1` is really asserting: `crew` is on this Tour with `access = 'member'`
  -- and `tour_person` holds two rows for it, so a policy scoped to the Tour and not to `admin` would
  -- read 2 here and hand a promoter the whole crew list with their mobile numbers.
  ('share_link', 'tour_person', 1), ('share_link', 'person', 1),
  -- Zero because `anon` has no privilege on any of the three, so the refusal happens before a
  -- policy is consulted (M2-01). The harness records that as note = 'no grant', but the note is
  -- printed and never compared — a later `grant select ... to anon` would flip it to 'read' and
  -- leave the count at 0, so the suite would stay green over exactly the change that matters.
  -- The write block asserts the grant itself; these three only pin the row count.
  ('share_link', 'source', 0), ('share_link', 'changeset', 0), ('share_link', 'changeset_item', 0),
  ('share_link', 'model_call', 0),
  -- Zero, and as of M1c-08 that is an answer rather than a question deferred. M1c-07 left it open
  -- because `anon` had no grant on `person`, so a holder given `venue_person` would have read the
  -- link row and not the human on it. Granting `person` fixed that half — the two rows above — and
  -- `venue_person` stayed shut anyway, because `design/ShareLink.dc.html` draws no PRODUCTION line.
  -- The contact it draws is the **Tour's** manager, not the room's. So a promoter still cannot read
  -- who runs the venue, and this zero is now the artboard's decision rather than a side effect.
  ('share_link', 'venue_person', 0), ('share_link', 'day_view', 0),
  ('share_link', 'thread_message', 0), ('share_link', 'correction', 0),
  -- Zero for the reason the two rows above it are zero, one step further out: a holder reads no
  -- Travel and no booking at all, so who is on one is not a question they can reach. `anon` holds
  -- no grant on either table either, which the catalog assertion below is what actually pins.
  ('share_link', 'travel_person', 0), ('share_link', 'accommodation_booking_person', 0);

-- Expired, revoked and tokenless all see nothing anywhere. So does a visitor, of everything the
-- loop counts for them, which is every organization but their own Sandbox (see the header).
insert into _expected (population, subject, expected)
select p, s, 0
from unnest(array['share_link_expired', 'share_link_revoked', 'anon', 'visitor']) p
cross join unnest(array[
  'organization', 'person', 'venue', 'accommodation', 'act', 'tour', 'day', 'event',
  'accommodation_booking', 'travel', 'tour_person', 'share_link', 'person_invite', 'source',
  'changeset', 'changeset_item', 'venue_person', 'travel_person',
  'accommodation_booking_person', 'day_view', 'model_call', 'thread_message', 'correction'
]) s;

-- Measure --------------------------------------------------------------------------------------

create temporary table _actual (population text, subject text, actual bigint, note text)
  on commit drop;

do $$
declare
  -- The demo and both Sandboxes as well as the two fixture organizations, so that a named account
  -- reading into either would move a number. `visitor` counts all of these but their own.
  all_orgs uuid[] := array(select v from _fx
                           where k in ('org_a', 'org_b', 'demo', 'template', 'sandbox', 'sandbox2'));
  orgs uuid[];
  tables text[] := array[
    'organization', 'person', 'venue', 'accommodation', 'act', 'tour', 'day', 'event',
    'accommodation_booking', 'travel', 'tour_person', 'share_link', 'person_invite',
    'source', 'changeset', 'changeset_item', 'venue_person', 'travel_person',
    'accommodation_booking_person', 'day_view', 'model_call', 'thread_message', 'correction'
  ];
  pops text[] := array[
    'admin', 'crew', 'stranger', 'outsider',
    'share_link', 'share_link_expired', 'share_link_revoked', 'anon', 'visitor'
  ];
  pop text;
  tbl text;
  col text;
  db_role text;
  claims text;
  headers text;
  n bigint;
  note text;
  collected jsonb;
begin
  foreach pop in array pops loop
    -- Identity for this population. Set as postgres, before dropping into the restricted role.
    execute 'set local role none';

    db_role := case when pop like 'share_link%' or pop = 'anon' then 'anon' else 'authenticated' end;

    claims := case pop
      when 'admin'    then json_build_object('sub', (select v from _fx where k = 'au_admin'),    'role', 'authenticated')::text
      when 'crew'     then json_build_object('sub', (select v from _fx where k = 'au_crew'),     'role', 'authenticated')::text
      when 'stranger' then json_build_object('sub', (select v from _fx where k = 'au_stranger'), 'role', 'authenticated')::text
      when 'outsider' then json_build_object('sub', (select v from _fx where k = 'au_outsider'), 'role', 'authenticated')::text
      when 'visitor'  then json_build_object('sub', (select v from _fx where k = 'au_visitor'),  'role', 'authenticated', 'is_anonymous', true)::text
      else '' end;

    orgs := case when pop = 'visitor'
                 then array_remove(all_orgs, (select v from _fx where k = 'sandbox'))
                 else all_orgs end;

    -- Exactly the shape PostgREST puts in request.headers, so the suite exercises the real path.
    headers := case pop
      when 'share_link'         then json_build_object('x-share-token', (select v from _tok where k = 'valid'))::text
      when 'share_link_expired' then json_build_object('x-share-token', (select v from _tok where k = 'expired'))::text
      when 'share_link_revoked' then json_build_object('x-share-token', (select v from _tok where k = 'revoked'))::text
      else '' end;

    perform set_config('request.jwt.claims', claims, true);
    perform set_config('request.headers', headers, true);
    execute format('set local role %I', db_role);

    collected := '[]'::jsonb;
    foreach tbl in array tables loop
      col := case when tbl = 'organization' then 'id' else 'organization_id' end;
      begin
        execute format('select count(*) from public.%I t where t.%I = any($1)', tbl, col)
          into n using orgs;
        note := 'read';
      exception when insufficient_privilege then
        -- No grant at all is a stronger no than an empty result. Record it as zero and say why.
        n := 0;
        note := 'no grant';
      end;
      collected := collected || jsonb_build_object('subject', tbl, 'actual', n, 'note', note);
    end loop;

    execute 'set local role none';
    insert into _actual (population, subject, actual, note)
    select pop, e ->> 'subject', (e ->> 'actual')::bigint, e ->> 'note'
    from jsonb_array_elements(collected) e;
  end loop;


  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
end;
$$;

-- Write attempts, and the two other things worth pinning down -------------------------------------

create temporary table _writes (subject text, expected text, actual text) on commit drop;

do $$
declare
  day1 uuid := (select v from _fx where k = 'day1');
  org_a uuid := (select v from _fx where k = 'org_a');
  tour uuid := (select v from _fx where k = 'tour');
  p_stranger uuid;
  p_invitee uuid := (select v from _fx where k = 'p_invitee');
  p_outsider uuid := (select v from _fx where k = 'p_outsider');
  au_invitee uuid := (select v from _fx where k = 'au_invitee');
  v_source uuid := (select v from _fx where k = 'source');
  v_source_other uuid := (select v from _fx where k = 'source_other');
  v_changeset uuid := (select v from _fx where k = 'changeset');
  tour_other uuid := (select v from _fx where k = 'tour_other');
  minted_token text;
  claimed uuid;
  -- Read out of the temp tables here, before any `set local role`: a restricted role has no grant
  -- on a temporary table, so a subquery against _tok inside the claim would fail on the grant
  -- rather than on the policy under test.
  --
  -- **That rule was written here and broken two hundred lines below it, and M2-49 measured the
  -- cost.** `crew adds a Venue contact` read `(select v from _fx where k = 'venue1')` inside its
  -- own `set local role authenticated`, and a temp-table denial raises `42501
  -- insufficient_privilege` — the very condition its exception handler catches. So the INSERT was
  -- never attempted and the assertion reported `refused` whatever `venue_person_insert_org_admin`
  -- said. Mutated to prove it rather than reasoned about: re-pointing that one statement's JWT at
  -- the **admin**, who the policy admits, still reported `refused`. With the id read into a
  -- variable here the INSERT is attempted, so the crew are refused by the policy rather than by the
  -- temp table. It does not report `inserted` for the admin, which this comment claimed until PR
  -- #103's review ran it: the fixture already links that Person to venue1, so an admitted INSERT
  -- raises `23505` on `venue_person_unique_per_venue`, uncaught, and the suite aborts. Red either
  -- way, by abort rather than as a named row. The two Venue ids are therefore declared alongside
  -- the tokens above, for exactly the same reason they are.
  inv_live text := (select v from _tok where k = 'invite_live');
  inv_expired text := (select v from _tok where k = 'invite_expired');
  inv_revoked text := (select v from _tok where k = 'invite_revoked');
  -- Hashed here too: `private` grants no USAGE to `authenticated`, so a policy test that reached
  -- for the hash mid-statement would fail on the schema rather than on the policy.
  inv_revoked_hash text := private.hash_invite_token((select v from _tok where k = 'invite_revoked'));
  crew_hash text := private.hash_invite_token('crew tried this');
  v_venue1 uuid := (select v from _fx where k = 'venue1');
  v_venue2 uuid := (select v from _fx where k = 'venue2');
  p_contact_id uuid := (select id from public.person
                         where organization_id = (select v from _fx where k = 'org_a')
                           and full_name = 'Fixture Production');
  -- Read here, before any `set local role`, for the reason the comment above gives: `private` grants
  -- `authenticated` no USAGE (M2-66).
  p_admin_id uuid := (select v from _fx where k = 'p_admin');
  call_cap int := private.model_call_daily_cap();
  call_id uuid;
  call_used int;
  call_frees text;
  affected int;
  outcome text;
  marked boolean;
  marked_missing boolean;
  n bigint;
begin
  select id into p_stranger from public.person
   where organization_id = org_a and full_name = 'Fixture Stranger';

  -- Crew cannot write ---------------------------------------------------------------------------
  execute 'set local role none';
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select v from _fx where k = 'au_crew'), 'role', 'authenticated')::text, true);
  set local role authenticated;

  begin
    insert into public.event (organization_id, day_id, title) values (org_a, day1, 'Crew tried this');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew inserts an Event', 'refused', outcome);

  set local role authenticated;
  update public.day set notes = 'crew tried this' where id = day1;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('crew updates a Day', '0 rows', affected || ' rows');

  -- ...and the Tour's own note, which is the same shape one level up and had no assertion at all
  -- until M2-23 gave `tour` a column the app writes. `tour_update_admin` is the policy; a member
  -- reads the row and matches none of it, which is the silent-refusal asymmetry `tour-actions.ts`
  -- counts rows for. The admin half is asserted below, because a refusal nobody can pass is a
  -- refusal that proves nothing.
  set local role authenticated;
  update public.tour as t set notes = 'crew tried this' where t.id = tour;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('crew updates the Tour note', '0 rows', affected || ' rows');

  set local role authenticated;
  delete from public.event where day_id = day1;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('crew deletes Events', '0 rows', affected || ' rows');

  -- A member cannot reach a staff record even to change its visibility.
  set local role authenticated;
  update public.travel set visibility = 'tour' where day_id = day1 and visibility = 'staff';
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('crew unhides a staff Travel', '0 rows', affected || ' rows');

  /*
   * THE VENUE ITSELF, WHICH NOTHING HERE ASSERTED UNTIL M2-49.
   *
   * `venue_insert_org_admin`, `_update_org_admin` and `_delete_org_admin` have been on the table
   * since M1a-02, and every venue-side write assertion below was on `venue_person` — so "the rule is
   * already in the database" leaned on a rule this suite never ran. M2-49 is the first screen that
   * writes the table, and the guard it draws the control behind (`public.can_admin_day`) is a
   * strictly narrower question than the policy's `private.is_org_admin`, so what makes that safe is
   * the pair here rather than the argument in the comment.
   *
   * Both shapes, as with the contact below: an INSERT raises and an UPDATE quietly matches nothing.
   * The DELETE is asserted too, because a Venue outlives the Tour and the interesting refusal is a
   * member removing a record the whole organization depends on.
   */
  set local role authenticated;
  update public.venue set address = 'crew tried this' where id = v_venue1;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('crew edits a Venue', '0 rows', affected || ' rows');

  set local role authenticated;
  begin
    insert into public.venue (organization_id, name, city)
      values (org_a, 'Crew tried this', 'Nowhere');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew adds a Venue', 'refused', outcome);

  set local role authenticated;
  delete from public.venue where id = v_venue2;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('crew deletes a Venue', '0 rows', affected || ' rows');

  -- Venue contacts are venue-level knowledge, so they take `venue`'s write rule — organization
  -- admin — rather than the Tour-admin rule the Day-scoped tables take (M1c-07). A member is
  -- neither, and both shapes of refusal are asserted because they are not the same: an INSERT
  -- raises, and an UPDATE quietly matches nothing. The day editor is built around that asymmetry.
  set local role authenticated;
  begin
    insert into public.venue_person (organization_id, venue_id, person_id, role)
      values (org_a, v_venue1, p_contact_id, 'Crew tried this');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew adds a Venue contact', 'refused', outcome);

  set local role authenticated;
  update public.venue_person set role = 'crew tried this' where person_id = p_contact_id;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('crew edits a Venue contact', '0 rows', affected || ' rows');

  /*
   * WHO IS ON A LEG IS AN ADMIN ACT, AND A MEMBER'S REFUSAL IS BOTH SHAPES (M2-22).
   *
   * The insert raises and the update matches nothing, which is the asymmetry every writing screen
   * in this app is built around, so both are asserted rather than one standing in for the other.
   *
   * The read half is the counts above; this is the write half, and the interesting case is the
   * crew member editing an assignment **that names them** on a leg they can see. It is still
   * refused: an assignment says who is on a flight and grants nothing, so being on it is not a way
   * to write it. That is the sentence the migration's "may I see my own flight" note defers, kept
   * unambiguous in the direction that is settled.
   */
  set local role authenticated;
  begin
    insert into public.travel_person (organization_id, travel_id, person_id)
      select org_a, t.id, p_stranger from public.travel t
       where t.day_id = day1 and t.visibility = 'tour';
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew puts somebody on a Travel', 'refused', outcome);

  set local role authenticated;
  update public.travel_person set seat = 'crew tried this';
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('crew edits their own Travel seat', '0 rows', affected || ' rows');

  set local role authenticated;
  delete from public.accommodation_booking_person;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('crew empties a booking''s rooms', '0 rows', affected || ' rows');

  -- Crew cannot mint a Share Link.
  set local role authenticated;
  begin
    perform public.create_share_link(day1, 'crew tried this');
    outcome := 'minted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew mints a Share Link', 'refused', outcome);

  -- Nor an invite: minting one is organization-admin, because a Person exists before they are put
  -- on any Tour and there is no Tour to test against (M1c-02).
  set local role authenticated;
  begin
    perform public.create_person_invite(p_invitee);
    outcome := 'minted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew mints an invite', 'refused', outcome);

  -- ...nor by writing the row directly, which is the door the minting function does not use.
  set local role authenticated;
  begin
    insert into public.person_invite (organization_id, person_id, email, token_hash, expires_at)
    values (org_a, p_invitee, 'crew@example.test',
            crew_hash, now() + interval '1 day');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew writes an invite row', 'refused', outcome);

  -- Revoking is an update, and crew cannot see the row to make one.
  set local role authenticated;
  update public.person_invite set revoked_at = now()
   where organization_id = org_a and revoked_at is null;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('crew revokes an invite', '0 rows', affected || ' rows');

  -- Ingestion is admin-only end to end (M2-01, docs/adr/0003) --------------------------------
  -- Crew hold the same table grants as an admin, so every refusal below is the policy and not the
  -- privilege. Dropping an advance into the chat is a write, and approving one of its lines is
  -- the write that puts it in the tour.

  set local role authenticated;
  begin
    insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, tour, 'text', 'Crew pasted this');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew drops a Source', 'refused', outcome);

  set local role authenticated;
  delete from public.source where id = v_source;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('crew deletes a Source', '0 rows', affected || ' rows');

  -- The one that matters most: approval is what makes a proposal real.
  set local role authenticated;
  update public.changeset_item set status = 'approved' where changeset_id = v_changeset;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('crew approves a Changeset item', '0 rows', affected || ' rows');

  set local role authenticated;
  begin
    insert into public.changeset (organization_id, source_id) values (org_a, v_source);
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew opens a Changeset', 'refused', outcome);

  -- Nobody holds `insert` on `model_call` since M2-66, so this is the grant refusing. Until then it
  -- was the policy, with crew holding the grant as they hold it on `source` (M2-11).
  set local role authenticated;
  begin
    insert into public.model_call
      (organization_id, tour_id, purpose, status, model)
    values (org_a, tour, 'extraction', 'ok', 'anthropic/claude-opus-5');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew records a model call', 'refused', outcome);

  -- The cap's own door (M2-66). Extraction is admin-only, as Sources are, so crew cannot spend a call
  -- on one, even on a Source they name correctly. A question is the purpose crew may spend on, and
  -- both halves are here so that a function refusing everybody fails the second.
  set local role authenticated;
  begin
    perform public.begin_model_call(tour, 'extraction', 'anthropic/claude-opus-5', v_source);
    outcome := 'reserved';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew reserves an extraction', 'refused', outcome);

  -- Sorting is admin-only as well (M2-81): only an admin's message has more than one reading, and
  -- anybody else's is a question (ADR 0008).
  set local role authenticated;
  begin
    perform public.begin_model_call(tour, 'sort', 'anthropic/claude-haiku-5.5');
    outcome := 'reserved';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew reserves a sort', 'refused', outcome);

  set local role authenticated;
  begin
    perform public.begin_model_call(tour, 'question', 'anthropic/claude-opus-5');
    outcome := 'reserved';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew reserves a question on their Tour', 'reserved', outcome);

  set local role authenticated;
  begin
    perform public.begin_model_call(tour_other, 'question', 'anthropic/claude-opus-5');
    outcome := 'reserved';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew reserves a question on a Tour they are not on', 'refused', outcome);

  -- The private schema is not reachable by a signed-in caller, only by the policies.
  set local role authenticated;
  begin
    perform private.current_person_id();
    outcome := 'callable';
  exception when others then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew calls a private helper', 'refused', outcome);

  -- Stranger cannot add themselves to the Tour ---------------------------------------------------
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select v from _fx where k = 'au_stranger'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    insert into public.tour_person (organization_id, tour_id, person_id, access)
    values (org_a, tour, p_stranger, 'admin');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('stranger joins the Tour', 'refused', outcome);

  -- Anon cannot write at all ---------------------------------------------------------------------
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers',
    json_build_object('x-share-token', (select v from _tok where k = 'valid'))::text, true);
  set local role anon;
  begin
    insert into public.event (organization_id, day_id, title) values (org_a, day1, 'Anon tried this');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('share link holder inserts an Event', 'refused', outcome);

  -- Admin can write, and can mint a link that then works -------------------------------------------
  perform set_config('request.headers', '', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select v from _fx where k = 'au_admin'), 'role', 'authenticated')::text, true);
  set local role authenticated;

  begin
    insert into public.event (organization_id, day_id, title) values (org_a, day1, 'Admin added this');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin inserts an Event', 'inserted', outcome);

  -- ...and can do the whole ingestion round trip on their own Tour (M2-01).
  set local role authenticated;
  begin
    insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, tour, 'text', 'Admin pasted this');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin drops a Source', 'inserted', outcome);

  -- The meter (M2-11, rewritten by M2-66). The direct insert is what `extractChangeset` did until
  -- M2-66 and is now refused to everybody. The way in is `begin_model_call`, and the way out is
  -- `finish_model_call`, once.
  set local role authenticated;
  begin
    insert into public.model_call
      (organization_id, tour_id, purpose, status, model, input_tokens, output_tokens)
    values (org_a, tour, 'extraction', 'ok', 'anthropic/claude-opus-5', 100, 20);
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin records a model call directly', 'refused', outcome);

  set local role authenticated;
  call_id := public.begin_model_call(tour, 'extraction', 'anthropic/claude-opus-5', v_source);
  execute 'set local role none';
  insert into _writes
  select 'admin reserves an extraction, as themselves', p_admin_id::text || ' started',
         coalesce((select m.person_id::text || ' ' || m.status
                   from public.model_call m where m.id = call_id), '(no row)');

  -- A Source has to be on the Tour the call is charged to. `v_source_other` is on `tour_other`, in
  -- the same organization, so only the function's check refuses it; the foreign keys would not.
  set local role authenticated;
  begin
    perform public.begin_model_call(tour, 'extraction', 'anthropic/claude-opus-5', v_source_other);
    outcome := 'reserved';
  exception when no_data_found then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin reserves a call against another Tour''s Source', 'refused', outcome);

  -- A sort (M2-81, ADR 0008) runs before any Source exists, so it names none and is admitted
  -- without one; the crew half below is what makes it admin-only rather than open to anybody.
  set local role authenticated;
  begin
    perform public.begin_model_call(tour, 'sort', 'anthropic/claude-haiku-5.5');
    outcome := 'reserved';
  exception when others then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin reserves a sort with no Source', 'reserved', outcome);

  -- Crew cannot finish the admin's call. The same refusal as a finished or missing id, so this is
  -- not an oracle for which ids exist.
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select v from _fx where k = 'au_crew'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.finish_model_call(call_id, 'ok', 10);
    outcome := 'finished';
  exception when no_data_found then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew finishes the admin''s call', 'refused', outcome);
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select v from _fx where k = 'au_admin'), 'role', 'authenticated')::text, true);

  set local role authenticated;
  perform public.finish_model_call(call_id, 'truncated', 41000,
    p_input_tokens => 3800, p_output_tokens => 16000);
  execute 'set local role none';
  insert into _writes
  select 'admin finishes their call', 'truncated 16000 41000',
         (select m.status || ' ' || m.output_tokens || ' ' || m.latency_ms
          from public.model_call m where m.id = call_id);

  -- Once. A second finish is the rewrite of a meter M2-11 refuses, arriving through the one door
  -- that can write.
  set local role authenticated;
  begin
    perform public.finish_model_call(call_id, 'ok', 10, p_output_tokens => 0);
    outcome := 'finished';
  exception when no_data_found then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin finishes a call twice', 'refused', outcome);

  /*
   * THE CAP (M2-66). Filled to one short, then two reservations: the first is admitted and the
   * second refused with `PT429`. Two rows are written as `postgres` to make the test discriminate:
   *
   *   - one 25 hours old. If the window were ignored it would count, and the FIRST reservation
   *     would be refused rather than the second.
   *   - the oldest row inside the window at a known time, so `detail` can be checked to be that time
   *     plus 24 hours. That is the "when can I go again" the screen shows.
   *
   * The rows are the admin's, so the count is made from what is already there (the reservation
   * above), not assumed to start at zero.
   */
  insert into public.model_call (organization_id, tour_id, person_id, purpose, status, model, created_at)
  values (org_a, tour, p_admin_id, 'extraction', 'ok', 'fixture', now() - interval '25 hours'),
         (org_a, tour, p_admin_id, 'extraction', 'ok', 'fixture', now() - interval '23 hours');

  select count(*) into call_used from public.model_call
   where person_id = p_admin_id and created_at > now() - interval '24 hours';

  insert into public.model_call (organization_id, tour_id, person_id, purpose, status, model, created_at)
  select org_a, tour, p_admin_id, 'question', 'ok', 'fixture', now() - interval '1 hour'
  from generate_series(1, call_cap - call_used - 1);

  set local role authenticated;
  begin
    perform public.begin_model_call(tour, 'question', 'anthropic/claude-opus-5');
    outcome := 'reserved';
  exception when sqlstate 'PT429' then outcome := 'capped';
  end;
  execute 'set local role none';
  insert into _writes values ('admin reserves the last call under the cap', 'reserved', outcome);

  set local role authenticated;
  begin
    perform public.begin_model_call(tour, 'question', 'anthropic/claude-opus-5');
    outcome := 'reserved';
  exception when sqlstate 'PT429' then
    get stacked diagnostics call_frees = pg_exception_detail;
    outcome := 'capped';
  end;
  execute 'set local role none';
  insert into _writes values ('admin reserves one call past the cap', 'capped', outcome);
  insert into _writes values (
    'the cap says when the oldest counted call ages out',
    to_json(now() - interval '23 hours' + interval '24 hours') #>> '{}',
    coalesce(call_frees, '(no detail)'));

  -- The fixture's own calls go, so nothing after this reads a Person at the cap.
  delete from public.model_call where person_id = p_admin_id and model = 'fixture';

  set local role authenticated;
  begin
    update public.model_call set output_tokens = 0 where organization_id = org_a;
    outcome := 'updated';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin rewrites a model call', 'refused', outcome);

  set local role authenticated;
  begin
    delete from public.model_call where organization_id = org_a;
    outcome := 'deleted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin deletes a model call', 'refused', outcome);

  set local role authenticated;
  update public.changeset_item set status = 'approved' where changeset_id = v_changeset;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('admin approves Changeset items', '2 rows', affected || ' rows');

  -- ...but not on a Tour in their own organization that they do not administer. `is_org_admin` is
  -- true for this caller, so an organization-scoped policy would pass every one of these.
  set local role authenticated;
  begin
    insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, tour_other, 'text', 'Admin reached across');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin drops a Source on another Tour', 'refused', outcome);

  set local role authenticated;
  begin
    insert into public.changeset (organization_id, source_id) values (org_a, v_source_other);
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin opens a Changeset on another Tour''s Source', 'refused', outcome);

  set local role authenticated;
  delete from public.source where id = v_source_other;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('admin deletes another Tour''s Source', '0 rows', affected || ' rows');
  -- And the admin can, which is what makes the two refusals above mean something rather than
  -- describing a table nobody may write at all.
  --
  -- The Venue first (M2-49), which is the record the contact hangs off and the one the day editor
  -- writes four columns of. `is_org_admin` is organization-wide, so this reaches both fixture
  -- Venues. What the two rows do NOT show is that the rule is wider than "Venues my Tour plays":
  -- both fixture Venues are on Days of this admin's own Tour, so that narrower rule would also
  -- answer 2. Telling them apart needs a Venue on no Day of the Tour, which the fixture lacks.
  set local role authenticated;
  update public.venue set address = 'Admin wrote this' where organization_id = org_a;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('admin edits every Venue in the org', '2 rows', affected || ' rows');

  set local role authenticated;
  update public.venue_person set role = 'Production manager' where person_id = p_contact_id;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('admin edits a Venue contact', '1 rows', affected || ' rows');

  /*
   * The admin half of M2-22, because a refusal nobody can pass is a refusal that proves nothing —
   * the same argument the Tour-note assertions above make. Four rows exist, two per table, and the
   * admin reaches all of them whatever the parent's visibility.
   */
  set local role authenticated;
  update public.travel_person set seat = 'admin set this';
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('admin edits every Travel seat', '2 rows', affected || ' rows');

  set local role authenticated;
  update public.accommodation_booking_person set room = 'admin set this';
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('admin edits every room', '2 rows', affected || ' rows');

  -- `public.can_admin_day` is the question the day editor asks before it draws a control, so the
  -- two answers it must give are asserted here rather than trusted. It is a `security definer`
  -- wrapper in `public` because `private` is not callable over PostgREST (AGENTS.md).
  set local role authenticated;
  select count(*) into n from (select public.can_admin_day(day1) as ok) x where x.ok;
  execute 'set local role none';
  insert into _writes values ('can_admin_day says yes to the admin', '1 rows', n || ' rows');

  execute 'set local role none';
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select v from _fx where k = 'au_crew'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from (select public.can_admin_day(day1) as ok) x where x.ok;
  execute 'set local role none';
  insert into _writes values ('can_admin_day says no to a member', '0 rows', n || ' rows');

  -- A Day that does not exist answers false rather than raising, which is what lets the editor
  -- treat "not permitted" and "not there" as one 404 (M1c-04).
  set local role authenticated;
  select count(*) into n
    from (select public.can_admin_day('00000000-0000-4000-8000-000000000000'::uuid) as ok) x
   where x.ok;
  execute 'set local role none';
  insert into _writes values ('can_admin_day on a missing Day', '0 rows', n || ' rows');

  -- `public.can_admin_tour` is the same question one level up, and the one the paste box asks
  -- before it draws a textarea (M2-07). Still the crew member here, which is the answer that
  -- matters: a member of the tour reads every Day on it and may drop a Source into none of them.
  set local role authenticated;
  select count(*) into n from (select public.can_admin_tour(tour) as ok) x where x.ok;
  execute 'set local role none';
  insert into _writes values ('can_admin_tour says no to a member', '0 rows', n || ' rows');

  -- Put the admin's identity back for whatever follows.
  execute 'set local role none';
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select v from _fx where k = 'au_admin'), 'role', 'authenticated')::text, true);

  set local role authenticated;
  select count(*) into n from (select public.can_admin_tour(tour) as ok) x where x.ok;
  execute 'set local role none';
  insert into _writes values ('can_admin_tour says yes to the admin', '1 rows', n || ' rows');

  /*
   * The other Tour in the same organization, which nobody is on. Without this the assertion above
   * passes for an implementation that answered "is this reader an admin anywhere" — and the whole
   * point of asking per Tour is that `source_insert_admin` does.
   */
  set local role authenticated;
  select count(*) into n from (select public.can_admin_tour(tour_other) as ok) x where x.ok;
  execute 'set local role none';
  insert into _writes values (
    'can_admin_tour says no on another Tour in the organization', '0 rows', n || ' rows');

  -- False rather than an error on a Tour that is not there, exactly as `can_admin_day` answers for
  -- a missing Day: the screen treats "not permitted" and "not there" as one state.
  set local role authenticated;
  select count(*) into n
    from (select public.can_admin_tour('00000000-0000-4000-8000-000000000000'::uuid) as ok) x
   where x.ok;
  execute 'set local role none';
  insert into _writes values ('can_admin_tour on a missing Tour', '0 rows', n || ' rows');

  set local role authenticated;
  select share_token into minted_token from public.create_share_link(day1, 'minted by the suite');
  execute 'set local role none';
  insert into _writes values (
    'admin mints a Share Link',
    'minted',
    case when minted_token is null then 'no token' else 'minted' end
  );

  -- ...and the minted token opens exactly the one Day.
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', json_build_object('x-share-token', minted_token)::text, true);
  set local role anon;
  select count(*) into n from public.day d where d.organization_id = org_a;
  execute 'set local role none';
  insert into _writes values ('minted token opens Days', '1 rows', n || ' rows');

  -- A wrong token opens nothing, so the lookup is not doing something odd with nulls.
  perform set_config('request.headers',
    json_build_object('x-share-token', 'definitely-not-a-real-token')::text, true);
  set local role anon;
  select count(*) into n from public.day d where d.organization_id = org_a;
  execute 'set local role none';
  insert into _writes values ('wrong token opens Days', '0 rows', n || ' rows');

  -- Admin can mint an invite, and cannot mint one for somebody else's organization.
  perform set_config('request.headers', '', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select v from _fx where k = 'au_admin'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.create_person_invite(p_invitee);
    outcome := 'minted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin mints an invite', 'minted', outcome);

  set local role authenticated;
  begin
    perform public.create_person_invite(p_outsider);
    outcome := 'minted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin mints an invite for another org', 'refused', outcome);

  -- An admin can revoke, which is the only edit this table takes.
  set local role authenticated;
  update public.person_invite set revoked_at = now()
   where organization_id = org_a and token_hash = inv_revoked_hash;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('admin revokes an invite', '1 rows', affected || ' rows');

  -- The claim ------------------------------------------------------------------------------------
  -- Every refusal below has to come back as null rather than as an exception: the callback turns
  -- null into /auth/no-access, and an exception into a 500 for someone who is already signed in.

  perform set_config('request.jwt.claims',
    json_build_object('sub', au_invitee, 'role', 'authenticated')::text, true);

  set local role authenticated;
  select public.claim_person_invite(inv_expired) into claimed;
  execute 'set local role none';
  insert into _writes values (
    'expired invite claims nothing', 'null',
    case when claimed is null then 'null' else 'a Person' end);

  set local role authenticated;
  select public.claim_person_invite(inv_revoked) into claimed;
  execute 'set local role none';
  insert into _writes values (
    'revoked invite claims nothing', 'null',
    case when claimed is null then 'null' else 'a Person' end);

  set local role authenticated;
  select public.claim_person_invite('definitely-not-a-real-invite') into claimed;
  execute 'set local role none';
  insert into _writes values (
    'unknown invite claims nothing', 'null',
    case when claimed is null then 'null' else 'a Person' end);

  -- An account that already holds a Person in this organization cannot take a second one. This is
  -- ADR 0005's own example — two Persons at one venue sharing an `info@` — and without the guard
  -- the unique key raises instead of returning.
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select v from _fx where k = 'au_stranger'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    select public.claim_person_invite(inv_live) into claimed;
    outcome := case when claimed is null then 'null' else 'a Person' end;
  exception when others then outcome := 'raised (' || sqlstate || ')';
  end;
  execute 'set local role none';
  insert into _writes values ('an account already on a Person claims a second', 'null', outcome);

  -- ...and the live one, by an account with no Person, links it.
  perform set_config('request.jwt.claims',
    json_build_object('sub', au_invitee, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select public.claim_person_invite(inv_live) into claimed;
  execute 'set local role none';
  insert into _writes values (
    'live invite links the account', 'the invited Person',
    case when claimed = p_invitee then 'the invited Person' else coalesce(claimed::text, 'null') end);

  select count(*) into n from public.person
   where id = p_invitee and auth_user_id = au_invitee;
  insert into _writes values ('the Person now carries the account', '1 rows', n || ' rows');

  -- Re-opening the same link signs the same account in again rather than failing.
  set local role authenticated;
  select public.claim_person_invite(inv_live) into claimed;
  execute 'set local role none';
  insert into _writes values (
    'spent invite, same account', 'the invited Person',
    case when claimed = p_invitee then 'the invited Person' else coalesce(claimed::text, 'null') end);

  -- ...but not somebody else's account.
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select v from _fx where k = 'au_outsider'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  select public.claim_person_invite(inv_live) into claimed;
  execute 'set local role none';
  insert into _writes values (
    'spent invite, another account', 'null',
    case when claimed is null then 'null' else 'a Person' end);

  /*
   * A logged-out caller cannot reach either invite function: neither is granted to `anon`, so the
   * refusal happens before any argument is looked at.
   *
   * Asserted against the catalog rather than by calling them, which is not squeamishness. On the
   * Postgres image the local stack and CI both run, a function EXECUTE denial raised under
   * `set local role` segfaults the backend — reproducible with `public.create_share_link` too, so
   * it predates any of this and is not ours to fix. It does not happen through PostgREST, where an
   * ungranted RPC is an ordinary 401, and that is the only door `anon` has. `has_function_privilege`
   * asserts the same fact without stepping on the mine.
   */
  perform set_config('request.jwt.claims', '', true);
  insert into _writes values (
    'anon may execute the claim', 'no',
    case when has_function_privilege('anon', 'public.claim_person_invite(text)', 'execute')
         then 'yes' else 'no' end);
  insert into _writes values (
    'anon may execute the minter', 'no',
    case when has_function_privilege('anon', 'public.create_person_invite(uuid, text, interval)', 'execute')
         then 'yes' else 'no' end);

  /*
   * `anon` holds no privilege on the three ingestion tables (M2-01). Asserted against the catalog
   * rather than measured as an empty read, because those two look identical in a row count and
   * only one of them is the property being claimed: a Share Link holder must not be able to name
   * these tables at all. Same reasoning as the function-privilege assertions above, and the same
   * reason it is not done by trying the select under `set local role`.
   */
  insert into _writes
  select 'anon may select public.' || t, 'no',
         case when has_table_privilege('anon', 'public.' || t, 'select') then 'yes' else 'no' end
  from unnest(array['source', 'changeset', 'changeset_item', 'venue_person', 'model_call',
                    'travel_person', 'accommodation_booking_person', 'thread_message',
                    'correction']) t;

  /*
   * THE COLUMN LIST, ASSERTED (M1c-08). The seven tables `anon` can reach are granted column by
   * column rather than whole — `20260823120000_share_link_surface.sql` says why at length — and a
   * row count cannot see the difference. `day.notes` is on a row the holder is *allowed*, so the
   * policy admits it and the only thing withholding the tour manager's working note is which columns
   * were granted. Widen one by accident and every count above stays exactly right.
   *
   * Which is the shape of assertion this repo keeps learning it needs: `rls.sql` has asserted a
   * member's refused UPDATE since M1a-05 and that did not stop the day editor nearly shipping
   * `if (error)`, because the assertion was not where the mistake was being made. This one is.
   *
   * Both directions, because only asserting the noes would go green on a migration that granted
   * nothing at all and broke the screen instead.
   */
  insert into _writes
  select 'anon may select ' || tbl || '.' || col, 'no',
         case when has_column_privilege('anon', ('public.' || tbl)::regclass, col, 'select')
              then 'yes' else 'no' end
  from (values
    -- The tour manager's own working note, and the room's accumulated advance knowledge.
    ('day', 'notes'), ('venue', 'notes'),
    -- Free text about a human, and the account that is them. `email` is the address an admin was
    -- written to; `auth_user_id` is the link docs/adr/0005 exists to protect.
    ('person', 'email'), ('person', 'notes'), ('person', 'auth_user_id'),
    -- Provenance: which forwarded email a row was extracted from is the tour's business (M2-01).
    ('day', 'source_id'), ('event', 'source_id'), ('venue', 'source_id'),
    -- The shape of the whole routing, from a link to one Day of it.
    ('tour', 'starts_on'), ('tour', 'ends_on'),
    -- What is true of the whole run, which a promoter holding a link to one Day is not owed
    -- (M2-23). `anon` holds a column-level grant on `tour`, so the column arrived shut; this is
    -- what makes that a fact rather than a sentence in the migration.
    ('tour', 'notes'),
    -- Commercially somebody else's, and drawn by no artboard.
    ('venue', 'capacity'),
    -- `act` and `tour_person` had no shut column at all until a review pointed out what that
    -- meant: the five other tables are protected from a blanket `grant select on … to anon` only
    -- because each has one, so those two would have gone green over exactly that.
    ('act', 'created_at'), ('act', 'updated_at'),
    ('tour_person', 'created_at'), ('tour_person', 'updated_at'),
    -- Whole tables, restated as columns, so the same mechanism covers them. A table-level `no`
    -- lives in the block above; this catches a *column* grant on one of them.
    ('travel', 'reference'), ('accommodation_booking', 'confirmation_code'),
    ('share_link', 'token_hash'), ('venue_person', 'role'),
    -- M2-22's two, for the same reason: the table-level `no` is in the block above and this is
    -- what catches a column grant on one of them. A seat number names who is travelling.
    ('travel_person', 'seat'), ('accommodation_booking_person', 'room')
  ) as withheld(tbl, col);

  insert into _writes
  select 'anon may select ' || tbl || '.' || col, 'yes',
         case when has_column_privilege('anon', ('public.' || tbl)::regclass, col, 'select')
              then 'yes' else 'no' end
  --
  -- **EVERY column `SHARE_SHEET_COLUMNS` names, plus every key PostgREST needs to resolve its
  -- embeds** — not a sample. A review counted the first version of this list at 24 of the ~44 the
  -- select actually needs, which is the wrong half of a fail-closed design to leave unasserted:
  -- drop `event.location` in a later migration and every row count here stays green while the
  -- promoter's sheet is a 42501. The list below is derived from that select, so the two move
  -- together or CI says so.
  from (values
    ('day', 'id'), ('day', 'date'), ('day', 'day_type'), ('day', 'leg'), ('day', 'city'),
    ('day', 'timezone'), ('day', 'updated_at'),
    ('venue', 'id'), ('venue', 'name'), ('venue', 'city'), ('venue', 'address'),
    ('venue', 'updated_at'),
    ('event', 'id'), ('event', 'title'), ('event', 'starts_at_local'), ('event', 'day_offset'),
    ('event', 'timezone'), ('event', 'location'), ('event', 'sort_order'), ('event', 'kind'),
    ('event', 'updated_at'),
    -- `event.notes` is granted where `day.notes` is not, and the difference is the artboard: the
    -- detail under a schedule row *is* the schedule. See the migration for what that ships along
    -- with it, which is more than the one example that comment used to give.
    ('event', 'notes'),
    ('tour', 'id'), ('tour', 'name'), ('act', 'id'), ('act', 'name'),
    -- Not in the share sheet's select yet: M3-23 (#132) reads it to say Trip, and it is granted
    -- ahead of that so adding it to the select is not a 42501 (M3-22).
    ('tour', 'kind'),
    ('tour_person', 'id'), ('tour_person', 'role'), ('tour_person', 'access'),
    ('person', 'id'), ('person', 'full_name'), ('person', 'phone'),
    -- Drawn nowhere and load-bearing everywhere: the composite half of every foreign key M1a-09
    -- rewrote, plus the join columns the embeds walk. Ungranted, the whole sheet is a 42501, which
    -- is how `day.organization_id` was found missing in the first place.
    ('day', 'organization_id'), ('day', 'tour_id'), ('day', 'venue_id'),
    ('venue', 'organization_id'),
    ('event', 'organization_id'), ('event', 'day_id'),
    ('tour', 'organization_id'), ('tour', 'act_id'),
    ('act', 'organization_id'),
    ('tour_person', 'organization_id'), ('tour_person', 'tour_id'), ('tour_person', 'person_id'),
    ('person', 'organization_id')
  ) as granted(tbl, col);

  /*
   * And the expiry the header prints, which is the only thing a holder may learn about their own
   * link row — `anon` has no select on `share_link` and must never have one, because the lookup
   * lives inside a `security definer` function precisely so a token cannot enumerate tokens.
   */
  insert into _writes values (
    'anon may execute the expiry', 'yes',
    case when has_function_privilege('anon', 'public.share_link_expires_at()', 'execute')
         then 'yes' else 'no' end);
  insert into _writes values (
    'anon may select public.share_link', 'no',
    case when has_table_privilege('anon', 'public.share_link', 'select') then 'yes' else 'no' end);

  /*
   * M1c-09 — `day_view` has exactly one writer, and it is not the caller.
   *
   * `mark_day_viewed` is `security definer` so it can write a row `authenticated` holds no grant
   * for, which makes the grants the fence and the function the only gate in it. The table
   * privileges are the half that would go quietly wrong: a later migration adding `grant insert`
   * to make some other screen easier leaves every row count in this suite green while turning
   * "when did you last read this" into a field anybody can set to anything.
   */
  insert into _writes
  select 'authenticated may ' || priv || ' public.day_view', expected,
         case when has_table_privilege('authenticated', 'public.day_view', priv)
              then 'yes' else 'no' end
  from (values ('select', 'yes'), ('insert', 'no'), ('update', 'no'), ('delete', 'no'))
    as g(priv, expected);

  insert into _writes values (
    'anon may select public.day_view', 'no',
    case when has_table_privilege('anon', 'public.day_view', 'select') then 'yes' else 'no' end);

  -- The same shape for `model_call` (M2-11), and the same reason: the attempts above prove what
  -- happens to a caller, and these prove what the table is. `insert` is `no` since M2-66: a call is
  -- written by `begin_model_call` and nothing else, so a grant put back would let a caller spend a
  -- call the cap never counted, and every row count here would stay green.
  insert into _writes
  select 'authenticated may ' || priv || ' public.model_call', expected,
         case when has_table_privilege('authenticated', 'public.model_call', priv)
              then 'yes' else 'no' end
  from (values ('select', 'yes'), ('insert', 'no'), ('update', 'no'), ('delete', 'no'))
    as g(priv, expected);

  /*
   * `service_role` is the one role in this schema whose grants were never written down, and that
   * is how it went missing: a Supabase CLI upgrade narrowed the `postgres` default privileges in
   * `public` and `npm run invite` — the only local sign-in path — started answering
   * `permission denied for table person`. `anon` and `authenticated` were untouched by the same
   * change because M1a-02 declares them. `20260824220000_service_role_grants.sql` declares this
   * one; these two assertions are what stop it drifting back, and they are deliberately over
   * **every** table and function rather than a sample, because the failure mode is one object
   * being missed rather than the rule being wrong.
   *
   * Counted, not role-switched. A function EXECUTE denial raised under `set local role` segfaults
   * this Postgres image (AGENTS.md), and `has_*_privilege` answers the same question safely.
   */
  /*
   * The population is pinned into the answer, not just the failures. `count(*) filter (…)` over an
   * empty relation is `0`, which the harness records as a pass — so an assertion reporting only
   * "0 missing" cannot tell "every table is granted" from "no tables were looked at". A review
   * demonstrated it by pointing the same query at a schema that does not exist. Naming the table
   * count makes the population part of what is asserted, and naming the offenders makes a CI
   * failure say which object rather than how many.
   *
   * `c.oid` rather than `('public.' || tablename)::regclass`: the cast raises `42602 invalid name
   * syntax` on any table whose name needs quoting, and under CI's `ON_ERROR_STOP=1` that ends the
   * step with no report at all. Everything here is snake_case, so this is cheap insurance rather
   * than a live bug — and it makes this match the function assertion below, which already uses oid.
   */
  insert into _writes
  select 'public tables granting service_role DML', '23 of 23',
         count(*) filter (where granted)::text || ' of ' || count(*)::text
         || coalesce(', missing: ' || string_agg(c.relname, ', ') filter (where not granted), '')
  from (
    select c.oid, c.relname,
           has_table_privilege('service_role', c.oid, 'select')
       and has_table_privilege('service_role', c.oid, 'insert')
       and has_table_privilege('service_role', c.oid, 'update')
       and has_table_privilege('service_role', c.oid, 'delete') as granted
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
  ) c;

  insert into _writes
  select 'public routines granting service_role execute', '18 of 18',
         count(*) filter (where granted)::text || ' of ' || count(*)::text
         || coalesce(', missing: ' || string_agg(proname, ', ') filter (where not granted), '')
  from (
    select p.proname, has_function_privilege('service_role', p.oid, 'execute') as granted
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
  ) p;

  /*
   * Which functions `anon` may execute, as a closed list rather than a spot check. Exactly one:
   * `share_link_expires_at`, which a Share Link holder reads their own expiry through (M1c-08).
   *
   * **This assertion is a floor and not a proof, and saying so is the point.** It passes on a
   * local stack whether or not the revoke is there, because the local default ACL for functions in
   * `public` is `{postgres=X/postgres}` — `anon` never had the grant to lose. The deployed project
   * grants `anon` execute on every new function by default, which is how
   * `20260822030000_venue_contact.sql` left `public.can_admin_day` reachable logged-out for two
   * days: it revoked `from public`, and `anon` holds its own grant rather than one through
   * `PUBLIC`. So this catches somebody adding an explicit `grant execute … to anon`, and it cannot
   * catch somebody forgetting a revoke. The structural fix is parked in docs/BACKLOG.md.
   */
  insert into _writes
  select 'anon may execute exactly one public function', 'share_link_expires_at',
         coalesce(string_agg(p.proname, ',' order by p.proname), '(none)')
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute');

  /*
   * The before-user-created auth hook (M3-09, `20261219120000_before_user_created.sql`). Only the
   * auth server calls it, so `supabase_auth_admin` may and no session role may. Its answers are
   * asserted here and its wiring by `npm run probe:auth-hooks`, which needs a running auth server.
   * The last two cases are the fail-closed half: a missing or non-boolean `is_anonymous` is refused.
   * Each refusal case was seen to fail with the function changed to admit everybody, and the
   * string case with the comparison loosened to `->>`.
   */
  insert into _writes
  select 'supabase_auth_admin may execute before_user_created', 'yes',
         case when has_function_privilege('supabase_auth_admin', 'public.before_user_created(jsonb)', 'execute')
              then 'yes' else 'no' end;
  insert into _writes
  select 'authenticated may execute before_user_created', 'no',
         case when has_function_privilege('authenticated', 'public.before_user_created(jsonb)', 'execute')
              then 'yes' else 'no' end;
  insert into _writes
  select 'before_user_created: ' || label, expected,
         coalesce(public.before_user_created(ev) -> 'error' ->> 'http_code', 'admitted')
  from (values
    ('an anonymous account', 'admitted', '{"user":{"is_anonymous":true,"email":""}}'::jsonb),
    ('an account with an address', '403', '{"user":{"is_anonymous":false,"email":"x@example.test"}}'::jsonb),
    ('no is_anonymous', '403', '{"user":{"email":"x@example.test"}}'::jsonb),
    ('is_anonymous as a string', '403', '{"user":{"is_anonymous":"true"}}'::jsonb)
  ) cases(label, expected, ev);

  -- M2-66's two, both directions, for the reason `can_admin_tour` gives below.
  insert into _writes
  select 'authenticated may execute ' || f, 'yes',
         case when has_function_privilege('authenticated', f, 'execute') then 'yes' else 'no' end
  from unnest(array[
    'public.begin_model_call(uuid, public.model_call_purpose, text, uuid)',
    'public.finish_model_call(uuid, public.model_call_status, integer, uuid, integer, integer, integer, integer, integer, integer)'
  ]) f;

  insert into _writes values (
    'authenticated may execute mark_day_viewed', 'yes',
    case when has_function_privilege('authenticated', 'public.mark_day_viewed(uuid, timestamptz)', 'execute')
         then 'yes' else 'no' end);
  insert into _writes values (
    'anon may execute mark_day_viewed', 'no',
    case when has_function_privilege('anon', 'public.mark_day_viewed(uuid, timestamptz)', 'execute')
         then 'yes' else 'no' end);

  /*
   * `can_admin_tour` (M2-07), both directions. The `anon` half is the one that cannot fail here
   * and is written anyway: the local default ACL for functions never gave `anon` the grant, so
   * this passes whether or not the migration's `revoke … from anon` is present. On the deployed
   * project it is the only thing standing between a new `security definer` function and a
   * logged-out caller, which is the two days `can_admin_day` spent open.
   */
  insert into _writes values (
    'authenticated may execute can_admin_tour', 'yes',
    case when has_function_privilege('authenticated', 'public.can_admin_tour(uuid)', 'execute')
         then 'yes' else 'no' end);
  insert into _writes values (
    'anon may execute can_admin_tour', 'no',
    case when has_function_privilege('anon', 'public.can_admin_tour(uuid)', 'execute')
         then 'yes' else 'no' end);

  -- ...and the gate itself. All three arms, because a review pointed out that the sentence which
  -- used to sit here asserted a parity the test never measured: a member stamps the Day, a Person
  -- on no Tour gets `false`, and a Day id that does not exist gets `false` too. The last two have
  -- to be indistinguishable — otherwise this is an oracle for which Day ids are real, on the ids
  -- M1c-08 hands to promoters — and asserting only one of them proves nothing about the pair.
  execute 'set local role none';
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select v from _fx where k = 'au_crew'), 'role', 'authenticated')::text,
    true);
  set local role authenticated;
  select public.mark_day_viewed(day1) into marked;
  execute 'set local role none';
  insert into _writes values ('crew marks a Day on their Tour', 'true', marked::text);

  perform set_config('request.jwt.claims',
    json_build_object('sub', (select v from _fx where k = 'au_stranger'), 'role', 'authenticated')::text,
    true);
  set local role authenticated;
  select public.mark_day_viewed(day1) into marked;
  select public.mark_day_viewed(gen_random_uuid()) into marked_missing;
  execute 'set local role none';
  insert into _writes values ('stranger marks a Day on a Tour they are not on', 'false', marked::text);
  insert into _writes values ('stranger marks a Day id that does not exist', 'false', marked_missing::text);

  -- And that the refusal wrote nothing. Counted here, as the owner, rather than under the
  -- stranger's own role: `day_view_select_own` would hide a stranger's row from every other
  -- reader, so a count taken as somebody else cannot tell "refused" from "written and invisible".
  select count(*) into affected
    from public.day_view where person_id = (select id from public.person
                                             where auth_user_id = (select v from _fx where k = 'au_stranger'));
  insert into _writes values ('a refused mark writes no row', '0 rows', affected || ' rows');

  perform set_config('request.jwt.claims',
    json_build_object('sub', (select v from _fx where k = 'au_crew'), 'role', 'authenticated')::text,
    true);
  set local role authenticated;
  select count(*) into affected from public.day_view where day_id = day1;
  execute 'set local role none';
  insert into _writes values (
    'crew still reads one day_view row after both calls', '1 rows', affected || ' rows');

  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
end;
$$;

-- The Thread (M2-63) ------------------------------------------------------------------------------
-- A Source's card has one writer, the trigger on `source`, and a reader deletes only their own. The
-- app writes one kind itself since M2-64, a clarifying question, asserted in its own block below.
-- The counts in the measure loop say who reads what; these say who writes what, and each one is
-- aimed at a way the migration could be wrong: a trigger that trusted `created_by` alone, a delete
-- policy scoped to the Tour, a grant put back, and a delete that reached the Source.

do $$
declare
  org_a     uuid := (select v from _fx where k = 'org_a');
  tour      uuid := (select v from _fx where k = 'tour');
  p_admin   uuid := (select v from _fx where k = 'p_admin');
  p_crew    uuid := (select v from _fx where k = 'p_crew');
  src       uuid := (select v from _fx where k = 'source');
  admin_claims text := json_build_object(
    'sub', (select v from _fx where k = 'au_admin'), 'role', 'authenticated')::text;
  crew_claims text := json_build_object(
    'sub', (select v from _fx where k = 'au_crew'), 'role', 'authenticated')::text;
  own_src   uuid;
  named_src uuid;
  n bigint;
  affected bigint;
begin
  -- The table's grants, both directions: a table-wide `grant insert` would let a caller put anything
  -- in anybody's Thread and leave every count above green. M2-64's INSERT is column by column, so
  -- this stays `no`, and the columns are asserted with the clarifying question.
  insert into _writes
  select 'authenticated may ' || priv || ' public.thread_message', expected,
         case when has_table_privilege('authenticated', 'public.thread_message', priv)
              then 'yes' else 'no' end
  from (values ('select', 'yes'), ('insert', 'no'), ('update', 'no'), ('delete', 'yes'))
    as g(priv, expected);

  -- An admin drops a Source in as themselves: it is in their Thread.
  perform set_config('request.jwt.claims', admin_claims, true);
  set local role authenticated;
  own_src := gen_random_uuid();
  insert into public.source (id, organization_id, tour_id, kind, content, created_by)
  values (own_src, org_a, tour, 'text', 'Push the set to 21:15.', p_admin);
  execute 'set local role none';

  select count(*) into n from public.thread_message
   where source_id = own_src and person_id = p_admin;
  insert into _writes values ('a Source dropped in is a card in its creator''s Thread', '1', n::text);

  -- The same admin writes a Source with crew's name on it. `source_insert_admin` does not check
  -- `created_by`, so a trigger that trusted the column would put a card in crew's Thread.
  set local role authenticated;
  named_src := gen_random_uuid();
  insert into public.source (id, organization_id, tour_id, kind, content, created_by)
  values (named_src, org_a, tour, 'text', 'Not crew''s doing.', p_crew);
  execute 'set local role none';

  select count(*) into n from public.thread_message where source_id = named_src;
  insert into _writes values (
    'a Source written in another Person''s name makes no card', '0', n::text);

  -- Crew deletes a message on the same Tour and the same Source that is not theirs. This holds by
  -- two policies, not one: a DELETE only reaches rows SELECT admits, so with the select policy as
  -- it is, a delete policy scoped to the Tour still deletes nothing here. Measured by mutation: the
  -- delete policy alone widened to `is_tour_member(tour_id)` left this green; both policies widened
  -- turned it red, with the two `thread_message` counts above.
  perform set_config('request.jwt.claims', crew_claims, true);
  set local role authenticated;
  delete from public.thread_message where person_id = p_admin and source_id = src;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('crew deletes admin''s card', '0 rows', affected || ' rows');

  -- The admin deletes their own card. The card goes and the Source stays.
  perform set_config('request.jwt.claims', admin_claims, true);
  set local role authenticated;
  delete from public.thread_message where source_id = own_src;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('admin deletes their own card', '1 rows', affected || ' rows');

  select count(*) into n from public.source where id = own_src;
  insert into _writes values ('deleting a card keeps its Source', '1', n::text);

  -- The other direction: a Source deleted takes its card. A Source of its own, because the fixture
  -- Source is what the Changeset assertions below apply.
  set local role authenticated;
  own_src := gen_random_uuid();
  insert into public.source (id, organization_id, tour_id, kind, content, created_by)
  values (own_src, org_a, tour, 'text', 'Doors at 19:30.', p_admin);
  execute 'set local role none';
  select count(*) into n from public.thread_message where source_id = own_src;
  insert into _writes values ('a second Source dropped in is a second card', '1', n::text);

  set local role authenticated;
  delete from public.source where id = own_src;
  execute 'set local role none';
  select count(*) into n from public.thread_message where source_id = own_src;
  insert into _writes values ('deleting a Source deletes its card', '0', n::text);

  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- Clarifying questions (M2-64, slice 2) ---------------------------------------------------------
-- The one kind of Thread message the app writes itself (ADR 0008): a tour admin's own, about a card
-- in their own Thread. Granted column by column, so the columns that make a message a Source's or a
-- Correction's card stay the triggers' alone. Each case below was made to fail by mutation: the
-- `is_tour_admin` clause removed from the insert policy turned the crew case to `inserted`; the
-- `person_id` clause removed turned the admin-writes-into-crew's case to `inserted`. The update
-- policy widened to `true` left crew's update at `0 rows`, because an UPDATE only reaches rows the
-- select policy admits, as the delete case in the block above says; so that row asserts the pair.

do $$
declare
  org_a     uuid := (select v from _fx where k = 'org_a');
  tour      uuid := (select v from _fx where k = 'tour');
  p_admin   uuid := (select v from _fx where k = 'p_admin');
  p_crew    uuid := (select v from _fx where k = 'p_crew');
  src       uuid := (select v from _fx where k = 'source');
  admin_claims text := json_build_object(
    'sub', (select v from _fx where k = 'au_admin'), 'role', 'authenticated')::text;
  crew_claims text := json_build_object(
    'sub', (select v from _fx where k = 'au_crew'), 'role', 'authenticated')::text;
  admin_card uuid;
  crew_card  uuid;
  asked      uuid;
  outcome    text;
  affected   bigint;
begin
  insert into _writes
  select 'authenticated may ' || priv || ' thread_message.' || col, expected,
         case when has_column_privilege('authenticated', 'public.thread_message', col, priv)
              then 'yes' else 'no' end
  from (values ('insert', 'content', 'yes'), ('insert', 'about_message_id', 'yes'),
               ('insert', 'source_id', 'no'), ('insert', 'correction_id', 'no'),
               ('insert', 'typed_answers', 'no'), ('update', 'typed_answers', 'yes'),
               ('update', 'content', 'no'), ('update', 'person_id', 'no'))
    as g(priv, col, expected);

  -- The fixture's card each: crew cannot drop a Source in, and a card of their own is what lets the
  -- admin clause be the only thing refusing them below.
  select id into admin_card from public.thread_message where person_id = p_admin and source_id = src;
  select id into crew_card from public.thread_message where person_id = p_crew and source_id = src;

  perform set_config('request.jwt.claims', admin_claims, true);
  set local role authenticated;
  begin
    insert into public.thread_message (organization_id, tour_id, person_id, kind, content, about_message_id)
    values (org_a, tour, p_admin, 'clarification', 'make it 6pm', admin_card)
    returning id into asked;
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin asks about their own card', 'inserted', outcome);

  -- Into crew's Thread, about crew's card: the Person on the row is not the writer.
  set local role authenticated;
  begin
    insert into public.thread_message (organization_id, tour_id, person_id, kind, content, about_message_id)
    values (org_a, tour, p_crew, 'clarification', 'make it 6pm', crew_card);
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin puts a question in crew''s Thread', 'refused', outcome);

  -- About somebody else's card, in their own name: the composite key refuses it.
  set local role authenticated;
  begin
    insert into public.thread_message (organization_id, tour_id, person_id, kind, content, about_message_id)
    values (org_a, tour, p_admin, 'clarification', 'make it 6pm', crew_card);
    outcome := 'inserted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin asks about crew''s card', 'refused', outcome);

  -- Crew, about their own card: not a tour admin, so nothing of theirs is sorted.
  perform set_config('request.jwt.claims', crew_claims, true);
  set local role authenticated;
  begin
    insert into public.thread_message (organization_id, tour_id, person_id, kind, content, about_message_id)
    values (org_a, tour, p_crew, 'clarification', 'make it 6pm', crew_card);
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew asks about their own card', 'refused', outcome);

  set local role authenticated;
  update public.thread_message set typed_answers = 1 where id = asked;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('crew counts an answer to admin''s question', '0 rows', affected || ' rows');

  perform set_config('request.jwt.claims', admin_claims, true);
  set local role authenticated;
  update public.thread_message set typed_answers = 1 where id = asked;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('admin counts an answer to their own question', '1 rows', affected || ' rows');

  -- Removing the card a question is about takes the question with it. A Source of its own, because
  -- the fixture's card is what the Corrections below are written against.
  set local role authenticated;
  insert into public.source (id, organization_id, tour_id, kind, content, created_by)
  values (gen_random_uuid(), org_a, tour, 'text', 'Bus call 10:00.', p_admin)
  returning id into src;
  execute 'set local role none';
  select id into admin_card from public.thread_message where source_id = src;
  set local role authenticated;
  insert into public.thread_message (organization_id, tour_id, person_id, kind, content, about_message_id)
  values (org_a, tour, p_admin, 'clarification', 'bus at 11', admin_card)
  returning id into asked;
  delete from public.thread_message where id = admin_card;
  delete from public.source where id = src;
  execute 'set local role none';
  select count(*) into affected from public.thread_message where id = asked;
  insert into _writes values ('removing a card removes the question about it', '0', affected::text);
  delete from public.thread_message where kind = 'clarification' and person_id = p_admin;

  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- Questions about the Tour (M2-68) -------------------------------------------------------------
-- Anybody on the Tour may ask, into their own Thread only (ADR 0006). The question and its answer
-- are one row the asker's session writes once the answer is in, so the columns it carries are
-- granted for INSERT and nothing about it for UPDATE. Each refusal below was made to fail by
-- mutation, on the local stack with `alter policy` and put back: the `is_tour_member` clause
-- removed turned the stranger's case to `inserted`; the `person_id` clause removed turned the
-- crew-writes-into-admin's case to `inserted`.

do $$
declare
  org_a     uuid := (select v from _fx where k = 'org_a');
  tour      uuid := (select v from _fx where k = 'tour');
  p_admin   uuid := (select v from _fx where k = 'p_admin');
  p_crew    uuid := (select v from _fx where k = 'p_crew');
  p_stranger uuid := (select id from public.person where full_name = 'Fixture Stranger');
  crew_claims text := json_build_object(
    'sub', (select v from _fx where k = 'au_crew'), 'role', 'authenticated')::text;
  stranger_claims text := json_build_object(
    'sub', (select v from _fx where k = 'au_stranger'), 'role', 'authenticated')::text;
  outcome   text;
  affected  bigint;
begin
  insert into _writes
  select 'authenticated may ' || priv || ' thread_message.' || col, expected,
         case when has_column_privilege('authenticated', 'public.thread_message', col, priv)
              then 'yes' else 'no' end
  from (values ('insert', 'answer', 'yes'), ('insert', 'answered_as', 'yes'),
               ('insert', 'cites', 'yes'), ('update', 'answer', 'no'),
               ('update', 'answered_as', 'no'), ('update', 'cites', 'no'))
    as g(priv, col, expected);

  -- Crew, on the Tour and not its admin: the person this is built for.
  perform set_config('request.jwt.claims', crew_claims, true);
  set local role authenticated;
  begin
    insert into public.thread_message
      (organization_id, tour_id, person_id, kind, content, answer, answered_as, cites)
    values (org_a, tour, p_crew, 'question', 'soundcheck?', 'At 16:00.', 'answer', '[]');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew asks about their Tour', 'inserted', outcome);

  -- Into the admin's Thread: the Person on the row is not the writer.
  set local role authenticated;
  begin
    insert into public.thread_message
      (organization_id, tour_id, person_id, kind, content, answer, answered_as, cites)
    values (org_a, tour, p_admin, 'question', 'soundcheck?', 'At 16:00.', 'answer', '[]');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew puts a question in admin''s Thread', 'refused', outcome);

  -- Crew's own question, and the answer changed afterwards: nothing is granted for that.
  set local role authenticated;
  begin
    update public.thread_message set answer = 'At 15:00.'
     where person_id = p_crew and kind = 'question';
    get diagnostics affected = row_count;
    outcome := affected || ' rows';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew rewrites an answer they were given', 'refused', outcome);

  -- In the organization and on no Tour: not somebody who may ask about this one.
  perform set_config('request.jwt.claims', stranger_claims, true);
  set local role authenticated;
  begin
    insert into public.thread_message
      (organization_id, tour_id, person_id, kind, content, answer, answered_as, cites)
    values (org_a, tour, p_stranger, 'question', 'soundcheck?', 'At 16:00.', 'answer', '[]');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('a Person on no Tour asks about it', 'refused', outcome);

  delete from public.thread_message where kind = 'question';
  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- Corrections (M2-64) ----------------------------------------------------------------------------
-- A Correction is written by a tour admin, in their own name, about a Source in their own Thread
-- (owner's decision on #31). Each case is aimed at one clause of `correction_insert_own_thread`:
-- another admin's Thread, another Person's name, a member who is not an admin. And the two functions
-- a revision is made with are callable by `authenticated` and not by `anon`.

do $$
declare
  org_a     uuid := (select v from _fx where k = 'org_a');
  tour      uuid := (select v from _fx where k = 'tour');
  p_admin   uuid := (select v from _fx where k = 'p_admin');
  p_crew    uuid := (select v from _fx where k = 'p_crew');
  src       uuid := (select v from _fx where k = 'source');
  admin_claims text := json_build_object(
    'sub', (select v from _fx where k = 'au_admin'), 'role', 'authenticated')::text;
  crew_claims text := json_build_object(
    'sub', (select v from _fx where k = 'au_crew'), 'role', 'authenticated')::text;
  own_src   uuid;
  own_corr  uuid;
  own_corr2 uuid;
  cs        uuid;
  rev       uuid;
  outcome   text;
  n bigint;
  affected  bigint;
begin
  insert into _writes
  select 'authenticated may ' || priv || ' public.correction', expected,
         case when has_table_privilege('authenticated', 'public.correction', priv)
              then 'yes' else 'no' end
  from (values ('select', 'yes'), ('insert', 'yes'), ('update', 'no'), ('delete', 'no'))
    as g(priv, expected);

  insert into _writes
  select r.who || ' may execute ' || r.fn, r.expected,
         case when has_function_privilege(r.who, 'public.' || r.fn, 'execute') then 'yes' else 'no' end
  from (values
    ('authenticated', 'revise_changeset(uuid, uuid, jsonb, jsonb, text[])', 'yes'),
    ('authenticated', 'undo_revision(uuid)', 'yes'),
    ('anon', 'revise_changeset(uuid, uuid, jsonb, jsonb, text[])', 'no'),
    ('anon', 'undo_revision(uuid)', 'no')
  ) as r(who, fn, expected);

  -- The admin's own Source, so it is in their Thread: the Correction lands, and is a card there.
  perform set_config('request.jwt.claims', admin_claims, true);
  set local role authenticated;
  own_src := gen_random_uuid();
  insert into public.source (id, organization_id, tour_id, kind, content, created_by)
  values (own_src, org_a, tour, 'text', 'Set at 21:00.', p_admin);
  begin
    insert into public.correction (organization_id, tour_id, source_id, content, created_by)
    values (org_a, tour, own_src, 'no, 21:15', p_admin)
    returning id into own_corr;
    outcome := 'accepted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin corrects a Source in their own Thread', 'accepted', outcome);

  select count(*) into n from public.thread_message m
    join public.correction c on c.id = m.correction_id
   where c.source_id = own_src and m.person_id = p_admin and m.kind = 'correction';
  insert into _writes values ('a Correction is a card in its writer''s Thread', '1', n::text);

  -- A pending version on that Source, revised by the admin from their own Correction.
  insert into public.changeset (organization_id, source_id) values (org_a, own_src)
    returning id into cs;
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, proposed)
  values (org_a, cs, 0, 'create', 'event', jsonb_build_object('title', 'Set'));

  set local role authenticated;
  rev := public.revise_changeset(cs, own_corr, '[]'::jsonb);

  -- A stale tab deciding an item on the version just replaced matches nothing, so the screen says
  -- the changeset changed rather than "saved" (PR #87's review).
  update public.changeset_item set status = 'approved' where changeset_id = cs;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values (
    'admin decides an item on a superseded version', '0 rows', affected || ' rows');

  -- With a Correction's card gone from their Thread, which is the state another admin is always
  -- in, an admin can neither revise with it nor undo what it made (owner, #31; PR #87's review).
  -- A fresh Correction for the revise case, so the one-live-revision-per-Correction index cannot
  -- be what refuses it. Any other error is recorded rather than raised, so a mutation shows up as
  -- this row and not as a crash further down.
  perform set_config('request.jwt.claims', admin_claims, true);
  set local role authenticated;
  insert into public.correction (organization_id, tour_id, source_id, content, created_by)
  values (org_a, tour, own_src, 'no, 21:30', p_admin)
  returning id into own_corr2;
  execute 'set local role none';
  delete from public.thread_message where correction_id in (own_corr, own_corr2);

  set local role authenticated;
  begin
    perform public.revise_changeset(rev, own_corr2, '[]'::jsonb);
    outcome := 'accepted';
  exception
    when insufficient_privilege then outcome := 'refused';
    when others then outcome := 'other: ' || sqlstate;
  end;
  execute 'set local role none';
  insert into _writes values (
    'revising with a Correction that is not in your Thread', 'refused', outcome);

  set local role authenticated;
  begin
    perform public.undo_revision(rev);
    outcome := 'accepted';
  exception
    when insufficient_privilege then outcome := 'refused';
    when others then outcome := 'other: ' || sqlstate;
  end;
  execute 'set local role none';
  insert into _writes values (
    'undoing a revision whose Correction is not in your Thread', 'refused', outcome);

  -- The same admin, in crew's name.
  set local role authenticated;
  begin
    insert into public.correction (organization_id, tour_id, source_id, content, created_by)
    values (org_a, tour, own_src, 'not mine to say', p_crew);
    outcome := 'accepted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin writes a Correction in crew''s name', 'refused', outcome);

  -- A Source the admin administers and that is not in their Thread: deleting their card on it
  -- leaves the Source, which another admin could have dropped in, out of their Thread.
  delete from public.thread_message where person_id = p_admin and source_id = own_src;
  set local role authenticated;
  begin
    insert into public.correction (organization_id, tour_id, source_id, content, created_by)
    values (org_a, tour, own_src, 'no, 21:30', p_admin);
    outcome := 'accepted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values (
    'admin corrects a Source that is not in their Thread', 'refused', outcome);

  -- Crew has a card on the fixture Source and is not an admin of the Tour.
  perform set_config('request.jwt.claims', crew_claims, true);
  set local role authenticated;
  begin
    insert into public.correction (organization_id, tour_id, source_id, content, created_by)
    values (org_a, tour, src, 'doors at 20:00', p_crew);
    outcome := 'accepted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew corrects a Source in their Thread', 'refused', outcome);

  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- Writing and applying a Changeset over the API ---------------------------------------------------
-- `public.create_changeset` and `public.apply_changeset` (M2-06) were the first two functions in
-- this repo that are `security invoker`, and that is what these assertions are about. M2-64's
-- `revise_changeset` and `undo_revision` are the other two, and the Corrections block above has
-- their grants. Every other function in `public` is `security definer` and carries its own rule;
-- these carry none,
-- because who may write a Day, a Venue or a Person is already settled per table by the policies
-- M1a-02 and M1a-03 wrote. So the question here is not "does the body check" — there is no check to
-- read — but "does RLS still answer", which is only true if nothing about the function bypasses it.
--
-- `constraints.sql` asks the other half: what apply refuses on its own terms, as the table owner
-- with RLS out of the way.

do $$
declare
  org_a uuid := (select v from _fx where k = 'org_a');
  tour uuid := (select v from _fx where k = 'tour');
  tour_other uuid := (select v from _fx where k = 'tour_other');
  p_admin uuid := (select v from _fx where k = 'p_admin');
  v_source_other uuid := (select v from _fx where k = 'source_other');
  src uuid;
  cs uuid;
  made uuid;
  written integer;
  affected integer;
  outcome text;
  set_src uuid;
  set_cs uuid;
  set_item uuid;
begin
  insert into public.source (organization_id, tour_id, kind, content)
  values (org_a, tour, 'text', 'Advance for the apply assertions') returning id into src;

  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;

  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, proposed, status)
  values (org_a, cs, 0, 'create', 'day',
          jsonb_build_object('date', '2026-09-21', 'day_type', 'off',
                             'city', 'Applied By The Suite',
                             'timezone', 'America/Los_Angeles'),
          'approved');

  -- The grants first. Both have to be callable over PostgREST by a signed-in reader and by nobody
  -- else; the closed list further up asserts that `anon` may execute exactly one public function,
  -- which is the other direction of the same fact and fails if a `revoke` is ever forgotten.
  insert into _writes values (
    'authenticated may execute apply_changeset', 'yes',
    case when has_function_privilege('authenticated', 'public.apply_changeset(uuid)', 'execute')
         then 'yes' else 'no' end);
  insert into _writes values (
    'authenticated may execute create_changeset', 'yes',
    case when has_function_privilege(
           'authenticated', 'public.create_changeset(uuid, jsonb, jsonb, text[])', 'execute')
         then 'yes' else 'no' end);
  insert into _writes values (
    'anon may execute apply_changeset', 'no',
    case when has_function_privilege('anon', 'public.apply_changeset(uuid)', 'execute')
         then 'yes' else 'no' end);
  insert into _writes values (
    'authenticated may execute approve_and_apply_changeset', 'yes',
    case when has_function_privilege(
           'authenticated', 'public.approve_and_apply_changeset(uuid, uuid[])', 'execute')
         then 'yes' else 'no' end);
  insert into _writes values (
    'anon may execute approve_and_apply_changeset', 'no',
    case when has_function_privilege(
           'anon', 'public.approve_and_apply_changeset(uuid, uuid[])', 'execute')
         then 'yes' else 'no' end);

  /*
   * APPROVING AS A SET GOES THROUGH RLS TOO (M2-65). `approve_and_apply_changeset` approves the
   * items it is handed and then applies, and both statements run as the caller. A crew member's
   * approval matches no row under `changeset_item_update_admin`, the apply then finds no Changeset,
   * and the item is still undecided afterwards. The admin's call, further down, writes it.
   */
  insert into public.source (organization_id, tour_id, kind, content)
  values (org_a, tour, 'text', 'Advance approved as a set') returning id into set_src;
  insert into public.changeset (organization_id, source_id)
  values (org_a, set_src) returning id into set_cs;
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, proposed, status)
  values (org_a, set_cs, 0, 'create', 'venue',
          jsonb_build_object('name', 'Approved As A Set By The Suite'), 'proposed')
  returning id into set_item;

  perform set_config('request.jwt.claims',
    json_build_object('sub', (select v from _fx where k = 'au_crew'), 'role', 'authenticated')::text,
    true);
  set local role authenticated;
  begin
    perform public.approve_and_apply_changeset(set_cs, array[set_item]);
    outcome := 'applied';
  exception when no_data_found then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew approves a Changeset as a set', 'refused', outcome);

  insert into _writes
  select 'a refused set approval leaves the item undecided', 'proposed', ci.status::text
  from public.changeset_item ci where ci.id = set_item;

  perform set_config('request.jwt.claims',
    json_build_object('sub', (select v from _fx where k = 'au_admin'), 'role', 'authenticated')::text,
    true);
  set local role authenticated;
  select public.approve_and_apply_changeset(set_cs, array[set_item]) into written;
  execute 'set local role none';
  insert into _writes values
    ('admin approves a Changeset as a set', '1 written', written || ' written');

  /*
   * A crew member holds `execute` and gets nowhere, which is the assertion. `apply_changeset`
   * reads the Changeset under RLS and `changeset_select_admin` hands them no row, so they are told
   * there is no such Changeset — the same answer a Changeset id that does not exist gets, because
   * a distinguishable refusal is an oracle for which Changesets are real.
   */
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select v from _fx where k = 'au_crew'), 'role', 'authenticated')::text,
    true);
  set local role authenticated;
  begin
    perform public.apply_changeset(cs);
    outcome := 'applied';
  exception when no_data_found then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew applies a Changeset', 'refused', outcome);

  set local role authenticated;
  begin
    perform public.create_changeset(src, '[]'::jsonb);
    outcome := 'opened';
  exception when no_data_found then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew opens a Changeset through the function', 'refused', outcome);

  select count(*) into affected
    from public.day where organization_id = org_a and city = 'Applied By The Suite';
  insert into _writes values ('a refused apply writes no Day', '0 rows', affected || ' rows');

  select count(*) into affected from public.changeset_item
   where changeset_id = cs and applied_at is not null;
  insert into _writes values ('a refused apply stamps no item', '0 rows', affected || ' rows');

  -- The admin can, which is what makes those four refusals mean something rather than describing a
  -- function nobody may call.
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select v from _fx where k = 'au_admin'), 'role', 'authenticated')::text,
    true);

  -- The other half of the Tour-note pair above (M2-23), taken here because this is where the admin
  -- claim is already set.
  set local role authenticated;
  update public.tour as t set notes = 'admin wrote this' where t.id = tour;
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('admin updates the Tour note', '1 rows', affected || ' rows');

  set local role authenticated;
  select count(*) into written from public.apply_changeset(cs);
  execute 'set local role none';
  insert into _writes values ('admin applies a Changeset', '1 written', written || ' written');

  insert into _writes
  select 'an applied Changeset records who applied it', p_admin::text,
         coalesce(c.applied_by::text, 'null')
  from public.changeset c where c.id = cs;

  select count(*) into affected
    from public.day where organization_id = org_a and city = 'Applied By The Suite'
     and tour_id = tour and source_id = src;
  insert into _writes values (
    'an applied create lands on the Source''s Tour with its provenance', '1 rows', affected || ' rows');

  -- And an admin still cannot open a Changeset on a Tour in their own organization that they do
  -- not administer. `is_org_admin` is true for this caller, so an organization-scoped rule inside
  -- the function would pass this.
  set local role authenticated;
  begin
    perform public.create_changeset(v_source_other, '[]'::jsonb);
    outcome := 'opened';
  exception when no_data_found then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values (
    'admin opens a Changeset on another Tour''s Source', 'refused', outcome);

  -- ...and can on their own, items and all.
  set local role authenticated;
  select public.create_changeset(
           src,
           jsonb_build_array(jsonb_build_object(
             'unsure', false, 'sort_order', 0, 'operation', 'create', 'target', 'venue',
             'target_id', null, 'proposed', jsonb_build_object('name', 'Opened By The Suite'))),
           jsonb_build_array(jsonb_build_object(
             'index', 2, 'target', 'day', 'operation', 'create', 'reason', 'no date'))
         ) into made;
  execute 'set local role none';

  insert into _writes
  select 'a Changeset opened through the function carries its items and refusals',
         '1 item · 1 refusal',
         (select count(*) from public.changeset_item where changeset_id = made) || ' item · ' ||
         jsonb_array_length(c.refused) || ' refusal'
  from public.changeset c where c.id = made;

  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
end;
$$;

-- The private Sources bucket (M2-02) ---------------------------------------------------------------
--
-- The first assertions in this suite about a table outside `public`, and the first that cannot be
-- read as a row count in the measure loop above: `storage.objects` has no `organization_id` and no
-- `tour_id`, so it cannot be filtered the way every table up there is. All it has is a text path,
-- and the whole design of `20260826120000_source_storage.sql` is that the path IS the claim — the
-- first segment names the Tour, and the policies resolve it and ask `private.is_tour_admin`, which
-- is the identical question `source_select_admin` asks of the row.
--
-- **The delete assertions need `storage.allow_delete_query` and would otherwise assert nothing.**
-- `storage.protect_delete` is a BEFORE STATEMENT trigger on `storage.objects` that raises
-- `42501 Direct deletion from storage tables is not allowed` unless that setting is 'true' — and it
-- fires before any policy is consulted. So a `delete` here without it is refused for everybody, and
-- an assertion that "crew may not delete" would go green against a policy that let the whole world
-- through. Measured: with the setting on, the admin's delete removes the row and crew's removes
-- nothing, which is the pair that means something.
--
-- Two objects, one on each Tour, exactly as the two Sources above are — so `admin` reading 1 rather
-- than 2 is what distinguishes tour-admin from organization-admin here too.

do $$
declare
  tour uuid := (select v from _fx where k = 'tour');
  tour_other uuid := (select v from _fx where k = 'tour_other');
  au_admin uuid := (select v from _fx where k = 'au_admin');
  au_crew uuid := (select v from _fx where k = 'au_crew');
  au_stranger uuid := (select v from _fx where k = 'au_stranger');
  au_outsider uuid := (select v from _fx where k = 'au_outsider');
  pop text;
  who uuid;
  n bigint;
  affected int;
  outcome text;
begin
  -- Written as postgres, which holds `bypassrls` — on the local stack and on the deployed project
  -- alike, both read out of `pg_roles` — so these two rows exist regardless of the policies under
  -- test. There is no file behind them and there does not need to be: what is being asserted is who
  -- may see the row.
  --
  -- **Not "superuser", which is what this said until a review measured it.** `rolsuper` is FALSE for
  -- `postgres` on the local stack as well as on production; it is `rolbypassrls` doing the work
  -- here, plus the grants `postgres` inherits as a member of `authenticated`, `anon` and
  -- `service_role`. The false half mattered because it was the stated reason the fixture works, and
  -- CI runs the same image.
  insert into storage.objects (bucket_id, name) values
    ('source', tour::text || '/fixture-on-your-tour'),
    ('source', tour_other::text || '/fixture-on-another-tour');

  -- A public bucket serves every object to anybody who guesses the path with no policy consulted
  -- at all, so every assertion below would be true and meaningless. This is the one that makes
  -- them mean something.
  insert into _writes
  select 'the Sources bucket is private', 'private',
         case when public then 'PUBLIC' else 'private' end
  from storage.buckets where id = 'source';

  /*
   * What the bucket takes, asserted against a literal — and the direction of it is the point
   * (M2-08).
   *
   * `SOURCE_MIME_TYPES` in `src/lib/tour/upload.ts` is the same list stated in TypeScript, and
   * `npm run probe:storage` asserts that the bucket accepts every type named there by uploading one
   * of each. What that probe cannot assert is the other direction — a bucket *widened* past the
   * list — because a session client cannot read `storage.buckets`, and it does not run in CI at all
   * (it needs a claimed account). This is that half, and it does run on every pull request.
   *
   * It matters because the list is not merely what a bucket happens to hold. JPEG, PNG, GIF and
   * WebP are the four formats the extraction model can read as images and `application/pdf` is the
   * one it reads as a document (M2-09), so a sixth added in a migration is a Source that uploads,
   * stores, and can never be extracted — the failure arriving as a failed model call rather than as
   * a refusal at the door. Changing this list is changing what the app can read, so it fails here
   * first.
   *
   * The size limit is the bucket's own ceiling on what a direct POST may push in, and is
   * deliberately larger than **both** of the app's ceilings — `MAX_IMAGE_BYTES` and `MAX_PDF_BYTES`,
   * which are two numbers because the model bounds an image per image in base64 and a PDF by the
   * whole request. Those live in TypeScript and are the model's; this one is storage's. Asserted so
   * that a migration lowering it below what the app offers to send cannot land quietly.
   */
  insert into _writes
  select 'the Sources bucket''s content types',
         'application/pdf,image/gif,image/jpeg,image/png,image/webp',
         coalesce(
           (select string_agg(m, ',' order by m) from unnest(allowed_mime_types) as m),
           '(any)')
  from storage.buckets where id = 'source';

  insert into _writes
  select 'the Sources bucket''s size limit', '10485760', coalesce(file_size_limit::text, '(none)')
  from storage.buckets where id = 'source';

  -- Reads, by population. The admin sees the object on the Tour they administer and not the one
  -- on the Tour nobody is on; everybody else sees neither.
  foreach pop in array array['admin', 'crew', 'stranger', 'outsider', 'anon'] loop
    who := case pop
      when 'admin'    then au_admin
      when 'crew'     then au_crew
      when 'stranger' then au_stranger
      when 'outsider' then au_outsider
      else null end;

    execute 'set local role none';
    perform set_config('request.jwt.claims',
      case when who is null then ''
           else json_build_object('sub', who, 'role', 'authenticated')::text end, true);
    execute format('set local role %I', case when who is null then 'anon' else 'authenticated' end);

    select count(*) into n from storage.objects
     where bucket_id = 'source'
       and (name like tour::text || '/%' or name like tour_other::text || '/%');

    execute 'set local role none';
    insert into _writes values (
      pop || ' reads Source objects',
      case when pop = 'admin' then '1 rows' else '0 rows' end,
      n || ' rows');
  end loop;

  -- Writes. Crew hold the same table grant on `storage.objects` that an admin does —
  -- `supabase_storage_admin` gives `anon` and `authenticated` full DML on it and neither grant is
  -- ours to revoke — so every refusal here is the policy and not the privilege.
  perform set_config('request.jwt.claims',
    json_build_object('sub', au_crew, 'role', 'authenticated')::text, true);

  set local role authenticated;
  begin
    insert into storage.objects (bucket_id, name) values ('source', tour::text || '/crew-tried-this');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('crew uploads a Source object', 'refused', outcome);

  perform set_config('storage.allow_delete_query', 'true', true);
  set local role authenticated;
  delete from storage.objects where bucket_id = 'source' and name = tour::text || '/fixture-on-your-tour';
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('crew deletes a Source object', '0 rows', affected || ' rows');

  perform set_config('request.jwt.claims',
    json_build_object('sub', au_admin, 'role', 'authenticated')::text, true);

  set local role authenticated;
  begin
    insert into storage.objects (bucket_id, name) values ('source', tour::text || '/admin-uploaded-this');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin uploads a Source object', 'inserted', outcome);

  -- The same admin, on a Tour in their own organization that they do not administer. `is_org_admin`
  -- is true for this caller, so an organization-scoped rule would pass this.
  set local role authenticated;
  begin
    insert into storage.objects (bucket_id, name)
    values ('source', tour_other::text || '/admin-reached-across');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('admin uploads onto another Tour', 'refused', outcome);

  -- A path whose first segment is not a uuid at all. `private.source_object_tour` answers null and
  -- `private.is_tour_admin(null)` is false, so this is refused rather than raising `22P02` — which
  -- is the difference between a fail-closed policy and one that fails a legitimate reader's whole
  -- SELECT because somebody else's object has an odd name.
  set local role authenticated;
  begin
    insert into storage.objects (bucket_id, name) values ('source', 'not-a-uuid/anywhere');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
    when others then outcome := sqlstate;
  end;
  execute 'set local role none';
  insert into _writes values ('a path naming no Tour', 'refused', outcome);

  /*
   * THE SAME TOUR, UPPERCASED — the assertion a review earned, and it fails against the pattern
   * this shipped with. `private.source_object_tour` matched `[0-9a-fA-F]` in its first draft while
   * `source_storage_path_names_its_tour` is a plain `starts_with` against `tour_id::text`, which
   * Postgres renders lowercase — so an uppercase path was admitted to the bucket by the policy and
   * then refused a `source` row by the CHECK, leaving a readable object nothing could ever point
   * at. Both ends are lowercase-only now and this is what holds them there.
   */
  set local role authenticated;
  begin
    insert into storage.objects (bucket_id, name) values ('source', upper(tour::text) || '/shouted');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
    when others then outcome := sqlstate;
  end;
  execute 'set local role none';
  insert into _writes values ('the same Tour in upper case', 'refused', outcome);

  -- And the admin can delete their own, which is what makes crew's zero above an assertion about a
  -- policy rather than about a table nobody may delete from.
  perform set_config('storage.allow_delete_query', 'true', true);
  set local role authenticated;
  delete from storage.objects where bucket_id = 'source' and name = tour::text || '/fixture-on-your-tour';
  get diagnostics affected = row_count;
  execute 'set local role none';
  insert into _writes values ('admin deletes a Source object', '1 rows', affected || ' rows');

  /*
   * The closed list, asserted against the catalog. `storage.objects` carries policies for every
   * bucket a project serves, and this app owns exactly three of them — all `to authenticated`, none
   * `for update`, because a Source is kept verbatim and one that can be overwritten is not evidence
   * (M2-01). A fourth policy naming this bucket, or any of these three widened to `anon` or to
   * `public`, is the change this catches and no row count would.
   */
  insert into _writes
  select 'policies on the Sources bucket', 'delete:authenticated,insert:authenticated,select:authenticated',
         coalesce(string_agg(lower(cmd) || ':' || array_to_string(roles, '+'), ',' order by cmd), '(none)')
  from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname like 'source_objects_%';

  insert into _writes
  select 'policies on storage.objects naming other buckets', '0',
         count(*)::text
  from pg_policies
  where schemaname = 'storage' and tablename = 'objects' and policyname not like 'source_objects_%';

  perform set_config('request.jwt.claims', '', true);
  perform set_config('storage.allow_delete_query', 'false', true);
end;
$$;

-- Sandboxes (M3-09, ADR 0007) ----------------------------------------------------------------------
-- What a visitor reads of their own Sandbox, what `create_sandbox` copied and did not, the things an
-- organization admin may do that a visitor may not, and the global cap. The reads of everything else
-- are the `visitor` zeroes in the measure loop.
--
-- Copy counts are taken from the demo at run time, not written down, for the reason the header
-- gives: the demo differs between CI, a local stack and production.

do $$
declare
  demo        uuid := (select v from _fx where k = 'demo');
  template    uuid := (select v from _fx where k = 'template');
  sandbox     uuid := (select v from _fx where k = 'sandbox');
  sb_tour     uuid := (select v from _fx where k = 'sandbox_tour');
  sandbox2    uuid := (select v from _fx where k = 'sandbox2');
  sb2_tour    uuid := (select v from _fx where k = 'sandbox2_tour');
  au_visitor  uuid := (select v from _fx where k = 'au_visitor');
  au_lurker   uuid := (select v from _fx where k = 'au_lurker');
  au_visitor2 uuid := (select v from _fx where k = 'au_visitor2');
  au_admin    uuid := (select v from _fx where k = 'au_admin');
  org_a       uuid := (select v from _fx where k = 'org_a');
  p_crew      uuid := (select v from _fx where k = 'p_crew');
  tour        uuid := (select v from _fx where k = 'tour');
  visitor_claims text := json_build_object(
    'sub', au_visitor, 'role', 'authenticated', 'is_anonymous', true)::text;
  copied text[] := array[
    'act', 'tour', 'day', 'event', 'venue', 'venue_person', 'accommodation',
    'accommodation_booking', 'accommodation_booking_person', 'travel', 'travel_person',
    'person', 'tour_person'
  ];
  not_copied text[] := array[
    'source', 'changeset', 'changeset_item', 'model_call', 'share_link', 'person_invite', 'day_view',
    'thread_message', 'correction'
  ];
  tbl text;
  n_demo bigint;
  n_sandbox bigint;
  n bigint;
  outcome text;
  sb_day uuid;
  sb_person uuid;
  p_claimable uuid;
  inv_token text := 'test-invite-anon-' || gen_random_uuid();
  ledger_cap int := private.sandbox_model_call_daily_cap();
  ledger_used int;
  ledger_oldest timestamptz;
  ledger_frees text;
  ledger_message text;
  call_id uuid;
begin
  -- The copy ---------------------------------------------------------------------------------------
  -- Every row of the thirteen tables, and none of the seven. Counted as `postgres`, so this is what
  -- the function wrote and not what a policy lets anybody see.
  foreach tbl in array copied loop
    execute format('select count(*) from public.%I where organization_id = $1', tbl)
      into n_demo using template;
    execute format('select count(*) from public.%I where organization_id = $1', tbl)
      into n_sandbox using sandbox;
    insert into _writes values ('a Sandbox copies the template''s ' || tbl, n_demo::text, n_sandbox::text);
  end loop;

  foreach tbl in array not_copied loop
    execute format('select count(*) from public.%I where organization_id = $1', tbl)
      into n_sandbox using sandbox;
    insert into _writes values ('a Sandbox copies no ' || tbl, '0', n_sandbox::text);
  end loop;

  -- The template has at least one of what matters, or the equalities above prove nothing, and it
  -- has what the demo had when it was built. `seed.sql` alone gives a Tour, Days and two People.
  select count(*) into n from public.day where organization_id = template;
  insert into _writes values ('the template a Sandbox is copied from has Days', 'yes',
                              case when n > 0 then 'yes' else 'no' end);
  select count(*) into n_demo from public.day where organization_id = demo;
  insert into _writes values ('the template has the demo''s Days', n_demo::text, n::text);

  -- What the presenter approved into the demo after the template was built is not in a Sandbox.
  select count(*) into n from public.day where organization_id = sandbox and notes = 'PRESENTER-EDIT';
  insert into _writes values ('a presenter''s edit to the demo reaches a Sandbox', '0', n::text);

  -- Nobody is linked to anybody in the template, so no session reads it.
  select count(*) into n from public.person where organization_id = template and auth_user_id is not null;
  insert into _writes values ('the template''s accounts', '0', n::text);

  -- And nobody can be, not even as `postgres`, which is what `npm run invite` amounts to when handed
  -- a template Person's id. An account there would write what every later Sandbox is copied from.
  begin
    update public.person set auth_user_id = au_admin
     where id = (select p.id from public.person p where p.organization_id = template
                 order by p.id limit 1);
    get diagnostics n = row_count;
    outcome := n || ' linked';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  insert into _writes values ('an account is linked in the template', 'refused', outcome);

  -- One account in the Sandbox, the visitor's, on the copy of the demo's tour manager. The
  -- presenter's link is not copied, whether or not this database has one.
  insert into _writes
  select 'a Sandbox''s accounts', au_visitor::text,
         coalesce(string_agg(p.auth_user_id::text, ', '), '(none)')
  from public.person p where p.organization_id = sandbox and p.auth_user_id is not null;

  insert into _writes
  select 'a Sandbox''s visitor is its Tour''s admin', 'admin', coalesce(min(tp.access::text), '(none)')
  from public.tour_person tp
  join public.person p on p.id = tp.person_id
  where tp.tour_id = sb_tour and p.auth_user_id = au_visitor;

  insert into _writes
  select 'a Sandbox expires in a day', 'yes',
         case when o.sandbox_expires_at between now() + interval '23 hours 59 minutes'
                                            and now() + interval '24 hours'
              then 'yes' else coalesce(o.sandbox_expires_at::text, '(null)') end
  from public.organization o where o.id = sandbox;

  -- What the visitor reads of their own: all of it, since they are its admin. The measure loop's
  -- zeroes are the other half.
  perform set_config('request.jwt.claims', visitor_claims, true);
  set local role authenticated;
  select count(*) into n from public.day where organization_id = sandbox;
  execute 'set local role none';
  select count(*) into n_sandbox from public.day where organization_id = sandbox;
  insert into _writes values ('a visitor reads their Sandbox''s Days', n_sandbox::text, n::text);

  -- Making one -------------------------------------------------------------------------------------

  perform set_config('request.jwt.claims', visitor_claims, true);
  set local role authenticated;
  outcome := case when public.create_sandbox() = sb_tour then 'the same one' else 'another' end;
  execute 'set local role none';
  insert into _writes values ('a visitor asks for a second Sandbox', 'the same one', outcome);

  -- A named account never gets one: a Sandbox links an account to a Person without an invite, and
  -- ADR 0007 allows that for an anonymous account only.
  perform set_config('request.jwt.claims', json_build_object(
    'sub', au_admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.create_sandbox();
    outcome := 'made';
  exception when insufficient_privilege then
    -- 42501 is also what a broken trigger raises (`permission denied for schema private`), so the
    -- message decides whether this was the rule refusing or the rule failing (PR #67's review).
    outcome := case when sqlerrm like 'permission denied%' then 'error: ' || sqlerrm else 'refused' end;
  end;
  execute 'set local role none';
  insert into _writes values ('a named account asks for a Sandbox', 'refused', outcome);

  insert into _writes values ('anon may run create_sandbox', 'false',
    has_function_privilege('anon', 'public.create_sandbox()', 'execute')::text);

  -- What an admin may do and a visitor may not ------------------------------------------------------
  -- Each of these succeeds for `admin` on their own Tour, which the blocks above assert. Here the
  -- caller is the admin of their own Sandbox, so the only thing refusing is the Sandbox rule.

  select d.id into sb_day from public.day d where d.tour_id = sb_tour order by d.date limit 1;
  select p.id into sb_person from public.person p
   where p.organization_id = sandbox and p.auth_user_id is null order by p.id limit 1;

  perform set_config('request.jwt.claims', visitor_claims, true);

  set local role authenticated;
  begin
    perform public.create_share_link(sb_day, 'visitor tried this');
    outcome := 'minted';
  exception when insufficient_privilege then
    -- 42501 is also what a broken trigger raises (`permission denied for schema private`), so the
    -- message decides whether this was the rule refusing or the rule failing (PR #67's review).
    outcome := case when sqlerrm like 'permission denied%' then 'error: ' || sqlerrm else 'refused' end;
  end;
  execute 'set local role none';
  insert into _writes values ('a visitor mints a Share Link', 'refused', outcome);

  -- The door `create_share_link` does not use: `share_link_insert_admin` admits a Tour admin's own
  -- insert, with a hash of a token they chose.
  set local role authenticated;
  begin
    insert into public.share_link (organization_id, day_id, token_hash, expires_at)
    values (sandbox, sb_day, encode(sha256('chosen'::bytea), 'hex'), now() + interval '1 day');
    outcome := 'inserted';
  exception when insufficient_privilege then
    -- 42501 is also what a broken trigger raises (`permission denied for schema private`), so the
    -- message decides whether this was the rule refusing or the rule failing (PR #67's review).
    outcome := case when sqlerrm like 'permission denied%' then 'error: ' || sqlerrm else 'refused' end;
  end;
  execute 'set local role none';
  insert into _writes values ('a visitor writes a Share Link row', 'refused', outcome);

  set local role authenticated;
  begin
    perform public.create_person_invite(sb_person, 'somebody@example.test');
    outcome := 'minted';
  exception when insufficient_privilege then
    -- 42501 is also what a broken trigger raises (`permission denied for schema private`), so the
    -- message decides whether this was the rule refusing or the rule failing (PR #67's review).
    outcome := case when sqlerrm like 'permission denied%' then 'error: ' || sqlerrm else 'refused' end;
  end;
  execute 'set local role none';
  insert into _writes values ('a visitor mints an invite', 'refused', outcome);

  set local role authenticated;
  begin
    insert into public.person_invite (organization_id, person_id, email, token_hash, expires_at)
    values (sandbox, sb_person, 'somebody@example.test',
            encode(sha256('chosen-invite'::bytea), 'hex'), now() + interval '1 day');
    outcome := 'inserted';
  exception when insufficient_privilege then
    -- 42501 is also what a broken trigger raises (`permission denied for schema private`), so the
    -- message decides whether this was the rule refusing or the rule failing (PR #67's review).
    outcome := case when sqlerrm like 'permission denied%' then 'error: ' || sqlerrm else 'refused' end;
  end;
  execute 'set local role none';
  insert into _writes values ('a visitor writes an invite row', 'refused', outcome);

  -- Linking accounts. `lurker` is anonymous and has no Person, so a rule that only asked "is it
  -- anonymous?" would let each of these through. What refuses them is that the Sandbox already has
  -- its one account, and that a link, once made, does not change.
  set local role authenticated;
  begin
    update public.person set auth_user_id = au_lurker where id = sb_person;
    get diagnostics n = row_count;
    outcome := n || ' linked';
  exception when insufficient_privilege then
    -- 42501 is also what a broken trigger raises (`permission denied for schema private`), so the
    -- message decides whether this was the rule refusing or the rule failing (PR #67's review).
    outcome := case when sqlerrm like 'permission denied%' then 'error: ' || sqlerrm else 'refused' end;
  end;
  execute 'set local role none';
  insert into _writes values ('a visitor links another account in their Sandbox', 'refused', outcome);

  set local role authenticated;
  begin
    -- The second visitor's account, not lurker's: should the update above have linked lurker, this
    -- would fail on the unique key instead and say nothing about the rule.
    insert into public.person (organization_id, full_name, auth_user_id)
    values (sandbox, 'Planted', au_visitor2);
    outcome := 'inserted';
  exception when insufficient_privilege then
    -- 42501 is also what a broken trigger raises (`permission denied for schema private`), so the
    -- message decides whether this was the rule refusing or the rule failing (PR #67's review).
    outcome := case when sqlerrm like 'permission denied%' then 'error: ' || sqlerrm else 'refused' end;
  end;
  execute 'set local role none';
  insert into _writes values ('a visitor adds a Person with an account', 'refused', outcome);

  -- A Person with no account, made by a visitor, is ordinary data and still allowed.
  set local role authenticated;
  begin
    insert into public.person (organization_id, full_name) values (sandbox, 'Added by a visitor');
    outcome := 'inserted';
  exception when insufficient_privilege then
    -- 42501 is also what a broken trigger raises (`permission denied for schema private`), so the
    -- message decides whether this was the rule refusing or the rule failing (PR #67's review).
    outcome := case when sqlerrm like 'permission denied%' then 'error: ' || sqlerrm else 'refused' end;
  end;
  execute 'set local role none';
  insert into _writes values ('a visitor adds a Person with no account', 'inserted', outcome);

  -- Outside a Sandbox an anonymous account is never linked: not by a real organization's admin
  -- writing the column, which `person_update_org_admin` otherwise allows...
  perform set_config('request.jwt.claims', json_build_object(
    'sub', au_admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    update public.person set auth_user_id = au_lurker where id = p_crew;
    get diagnostics n = row_count;
    outcome := n || ' linked';
  exception when insufficient_privilege then
    -- 42501 is also what a broken trigger raises (`permission denied for schema private`), so the
    -- message decides whether this was the rule refusing or the rule failing (PR #67's review).
    outcome := case when sqlerrm like 'permission denied%' then 'error: ' || sqlerrm else 'refused' end;
  end;
  execute 'set local role none';
  insert into _writes values ('an admin links an anonymous account to a Person', 'refused', outcome);

  -- ...and not by an invite. A live invite for a Person nobody holds, so that without the rule the
  -- claim would link and return the Person. Written as `postgres`; the claim is the second
  -- visitor's, not lurker's, so it does not depend on the case above having refused: had that linked
  -- lurker into org_a, the claim would answer null for holding a Person there already.
  insert into public.person (organization_id, full_name, email)
  values (org_a, 'Fixture Claimable', 'claimable@example.test') returning id into p_claimable;
  insert into public.person_invite (organization_id, person_id, email, token_hash, expires_at)
  values (org_a, p_claimable, 'claimable@example.test', private.hash_invite_token(inv_token),
          now() + interval '1 day');

  perform set_config('request.jwt.claims', json_build_object(
    'sub', au_visitor2, 'role', 'authenticated', 'is_anonymous', true)::text, true);
  set local role authenticated;
  begin
    outcome := coalesce(
      case when public.claim_person_invite(inv_token) = p_claimable then 'linked' end, 'null');
  exception when insufficient_privilege then
    -- 42501 is also what a broken trigger raises (`permission denied for schema private`), so the
    -- message decides whether this was the rule refusing or the rule failing (PR #67's review).
    outcome := case when sqlerrm like 'permission denied%' then 'error: ' || sqlerrm else 'refused' end;
  end;
  execute 'set local role none';
  insert into _writes values ('an anonymous account claims an invite', 'refused', outcome);

  -- A visitor's own cap is half an invited Person's (#31, owner 2026-12-18), so it takes two of them
  -- to use the Sandboxes' day. Read as `postgres` under each session, since `private` is not
  -- reachable as `authenticated`. Mutated to answer 60 for everybody: the visitor's row went red.
  perform set_config('request.jwt.claims', visitor_claims, true);
  insert into _writes values ('a Sandbox visitor''s own daily cap', '30',
                              private.model_call_daily_cap()::text);
  perform set_config('request.jwt.claims', json_build_object(
    'sub', au_admin, 'role', 'authenticated')::text, true);
  insert into _writes values ('an invited Person''s daily cap', '60',
                              private.model_call_daily_cap()::text);

  -- The global cap ---------------------------------------------------------------------------------
  -- Filled to one short across all Sandboxes, counting what is already there, since on production
  -- real visitors' rows are. One row 25 hours old, which would make the FIRST reservation fail if the
  -- window were ignored. Written as `postgres`, as `private` is not reachable otherwise.
  insert into private.sandbox_model_call (id, created_at)
  values (gen_random_uuid(), now() - interval '25 hours');

  select count(*) into ledger_used from private.sandbox_model_call
   where created_at > now() - interval '24 hours';

  insert into private.sandbox_model_call (id, created_at)
  select gen_random_uuid(), now() - interval '1 hour'
  from generate_series(1, ledger_cap - ledger_used - 1);

  perform set_config('request.jwt.claims', visitor_claims, true);
  set local role authenticated;
  begin
    call_id := public.begin_model_call(sb_tour, 'question', 'anthropic/claude-opus-5');
    outcome := 'reserved';
  exception
    when sqlstate 'PT429' then outcome := 'capped';
    -- Any other refusal is reported rather than ending the suite: a mutation of a rule above (an
    -- unlinked visitor is no Person) otherwise stops the run here and hides which case it broke.
    when others then outcome := 'error: ' || sqlerrm;
  end;
  execute 'set local role none';
  insert into _writes values ('a visitor reserves the Sandboxes'' last call', 'reserved', outcome);

  select case when count(*) = 1 then 'counted' else 'not counted' end into outcome
  from private.sandbox_model_call where id = call_id;
  insert into _writes values ('a Sandbox''s call is counted globally', 'counted', outcome);

  select min(created_at) into ledger_oldest from private.sandbox_model_call
   where created_at > now() - interval '24 hours';

  set local role authenticated;
  begin
    perform public.begin_model_call(sb_tour, 'question', 'anthropic/claude-opus-5');
    outcome := 'reserved';
  exception when sqlstate 'PT429' then
    get stacked diagnostics ledger_frees = pg_exception_detail, ledger_message = message_text;
    outcome := 'capped';
  when others then outcome := 'error: ' || sqlerrm;
  end;
  execute 'set local role none';
  insert into _writes values ('a visitor reserves past the Sandboxes'' cap', 'capped', outcome);
  -- The message is the contract `src/lib/tour/model-call.ts` reads to tell this cap from the
  -- visitor's own, so it is asserted word for word.
  insert into _writes values ('the Sandboxes'' cap says which cap',
                              'Sandbox model call cap reached', coalesce(ledger_message, '(none)'));
  insert into _writes values ('the Sandboxes'' cap says when the oldest call ages out',
                              to_json(ledger_oldest + interval '24 hours') #>> '{}',
                              coalesce(ledger_frees, '(no detail)'));

  -- The cap is the Sandboxes', not everybody's: a real organization's admin is not counted in it or
  -- stopped by it.
  perform set_config('request.jwt.claims', json_build_object(
    'sub', au_admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    call_id := public.begin_model_call(tour, 'question', 'anthropic/claude-opus-5');
    outcome := 'reserved';
  exception
    when sqlstate 'PT429' then outcome := 'capped';
    -- Any other refusal is reported rather than ending the suite: a mutation of a rule above (an
    -- unlinked visitor is no Person) otherwise stops the run here and hides which case it broke.
    when others then outcome := 'error: ' || sqlerrm;
  end;
  execute 'set local role none';
  insert into _writes values ('an admin reserves while the Sandboxes are capped', 'reserved', outcome);

  select case when count(*) = 0 then 'not counted' else 'counted' end into outcome
  from private.sandbox_model_call where id = call_id;
  insert into _writes values ('a real organization''s call is not counted globally', 'not counted', outcome);

  -- Last of the link cases, because if it were let through the visitor would be nobody and every
  -- case after it would fail for that reason instead of its own.
  perform set_config('request.jwt.claims', visitor_claims, true);
  set local role authenticated;
  begin
    update public.person set auth_user_id = null where auth_user_id = au_visitor;
    get diagnostics n = row_count;
    outcome := n || ' unlinked';
  exception when insufficient_privilege then
    -- 42501 is also what a broken trigger raises (`permission denied for schema private`), so the
    -- message decides whether this was the rule refusing or the rule failing (PR #67's review).
    outcome := case when sqlerrm like 'permission denied%' then 'error: ' || sqlerrm else 'refused' end;
  end;
  execute 'set local role none';
  insert into _writes values ('a visitor unlinks their own account', 'refused', outcome);

  -- Nor do they delete themselves, which would let `create_sandbox` make them another Sandbox with a
  -- fresh Person and a fresh per-Person cap (PR #67's review).
  set local role authenticated;
  begin
    delete from public.person where auth_user_id = au_visitor;
    get diagnostics n = row_count;
    outcome := n || ' deleted';
  exception when insufficient_privilege then
    outcome := case when sqlerrm like 'permission denied%' then 'error: ' || sqlerrm else 'refused' end;
  end;
  execute 'set local role none';
  insert into _writes values ('a visitor deletes their own Person', 'refused', outcome);

  -- The hourly cleanup deletes anonymous accounts older than 24 hours whether or not their Sandbox
  -- has expired, and `on delete set null` is an update the link guard has to let through.
  perform set_config('request.jwt.claims', '', true);
  begin
    delete from auth.users where id = au_visitor;
    get diagnostics n = row_count;
    outcome := n || ' deleted';
  exception when others then outcome := 'error: ' || sqlerrm;
  end;
  insert into _writes values ('the cleanup deletes a live Sandbox''s account', '1 deleted', outcome);

  -- Deleting a Sandbox, which the hourly cleanup will do, takes its `model_call` rows and leaves the
  -- global count where it was. That is the whole reason the count is not taken from `model_call`.
  select count(*) into ledger_used from private.sandbox_model_call
   where created_at > now() - interval '24 hours';
  delete from public.organization where id = sandbox;

  -- The hourly cleanup (`20261218120000_sandbox_cleanup.sql`) ----------------------------------------
  -- The second Sandbox, which still has its visitor linked, taken through the cleanup's path: it
  -- takes a file while live, takes none once expired, is listed with its file, is not deleted while
  -- the file is there, and is deleted once it is gone. Uploads are `insert`s into `storage.objects`
  -- as the visitor, the way the policy tests above make them.
  perform set_config('request.jwt.claims', json_build_object(
    'sub', au_visitor2, 'role', 'authenticated', 'is_anonymous', true)::text, true);
  set local role authenticated;
  begin
    insert into storage.objects (bucket_id, name)
    values ('source', sb2_tour::text || '/while-live');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('a visitor uploads to their live Sandbox', 'inserted', outcome);

  -- Not expired yet, so neither listed nor deletable.
  select count(*) into n from public.expired_sandboxes() e where e.organization_id = sandbox2;
  insert into _writes values ('a live Sandbox is not listed as expired', '0', n::text);
  begin
    perform public.delete_expired_sandbox(sandbox2);
    outcome := 'deleted';
  exception when insufficient_privilege then outcome := 'refused: ' || sqlerrm;
  end;
  insert into _writes values ('the cleanup deletes a live Sandbox',
                              'refused: This Sandbox has not expired', outcome);

  -- Nor is a real organization, expired or not, which is what the job must never touch.
  begin
    perform public.delete_expired_sandbox(demo);
    outcome := 'deleted';
  exception when insufficient_privilege then outcome := 'refused: ' || sqlerrm;
  end;
  insert into _writes values ('the cleanup deletes the demo', 'refused: Not a Sandbox', outcome);

  -- A visitor deleting their own Tour, which would leave its files under a Tour no Sandbox has
  -- (PR #76's review).
  perform set_config('request.jwt.claims', json_build_object(
    'sub', au_visitor2, 'role', 'authenticated', 'is_anonymous', true)::text, true);
  set local role authenticated;
  begin
    delete from public.tour where id = sb2_tour;
    get diagnostics n = row_count;
    outcome := n || ' deleted';
  exception when insufficient_privilege then
    outcome := case when sqlerrm like 'permission denied%' then 'error: ' || sqlerrm else 'refused' end;
  end;
  execute 'set local role none';
  insert into _writes values ('a visitor deletes their Sandbox''s Tour', 'refused', outcome);

  -- Expired, but inside the grace period: closed to uploads and not yet the cleanup's.
  update public.organization set sandbox_expires_at = now() - interval '9 minutes' where id = sandbox2;
  select count(*) into n from public.expired_sandboxes() e where e.organization_id = sandbox2;
  insert into _writes values ('a Sandbox in its grace period is not listed', '0', n::text);

  set local role authenticated;
  begin
    insert into storage.objects (bucket_id, name)
    values ('source', sb2_tour::text || '/after-expiry');
    outcome := 'inserted';
  exception when insufficient_privilege then outcome := 'refused';
  end;
  execute 'set local role none';
  insert into _writes values ('a visitor uploads to their expired Sandbox', 'refused', outcome);
  perform set_config('request.jwt.claims', '', true);

  update public.organization set sandbox_expires_at = now() - interval '11 minutes' where id = sandbox2;

  select coalesce(array_to_string(e.object_names, ','), '(not listed)') into outcome
  from public.expired_sandboxes() e where e.organization_id = sandbox2;
  insert into _writes values ('an expired Sandbox is listed with its files',
                              sb2_tour::text || '/while-live', coalesce(outcome, '(not listed)'));

  -- The file is still stored, so deleting the organization would orphan it.
  begin
    perform public.delete_expired_sandbox(sandbox2);
    outcome := 'deleted';
  exception when object_not_in_prerequisite_state then outcome := 'refused: ' || sqlerrm;
  end;
  insert into _writes values ('the cleanup deletes a Sandbox that still has files',
    'refused: This Sandbox still has 1 stored files: remove them through the Storage API first',
    outcome);

  -- The Storage API's delete, which is what the job calls; here the row is all there is.
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.objects where bucket_id = 'source' and name = sb2_tour::text || '/while-live';
  perform set_config('storage.allow_delete_query', 'false', true);

  -- And now it goes, cascading to the visitor's Person, which has to get past
  -- `keep_sandbox_visitor`: that runs after the organization row is gone.
  begin
    perform public.delete_expired_sandbox(sandbox2);
    select count(*) into n from public.organization where id = sandbox2;
    outcome := case when n = 0 then 'deleted' else 'still there' end;
  exception when others then outcome := 'error: ' || sqlerrm;
  end;
  insert into _writes values ('the cleanup deletes an expired Sandbox with no files', 'deleted', outcome);
  select count(*) into n from public.person where auth_user_id = au_visitor2;
  insert into _writes values ('deleting a Sandbox deletes its visitor too', '0', n::text);

  -- Both are the job's, and nobody with a session may call either.
  insert into _writes
  select 'authenticated may execute ' || f, 'no',
         case when has_function_privilege('authenticated', f, 'execute') then 'yes' else 'no' end
  from unnest(array[
    'public.expired_sandboxes()', 'public.delete_expired_sandbox(uuid)'
  ]) f;

  select count(*) into n from private.sandbox_model_call
   where created_at > now() - interval '24 hours';
  insert into _writes values ('deleting a Sandbox leaves its calls counted',
                              ledger_used::text, n::text);

  -- Trigger functions that reach `private` -------------------------------------------------------
  -- A `security invoker` trigger function runs as whoever wrote the row, and no session role has
  -- usage on `private`, so one that calls into it fails every write to its table. This suite cannot
  -- catch that by writing: PL/pgSQL plans a trigger once per session, and once the fixtures have
  -- fired it as `postgres` the plan is reused for every role after (PR #67's review, which is how
  -- `refuse_in_sandbox` first shipped). So it asserts the class from the catalog.
  insert into _writes
  select 'invoker trigger functions that call into private', '(none)',
         coalesce(string_agg(distinct p.proname, ', '), '(none)')
  from pg_trigger t
  join pg_proc p on p.oid = t.tgfoid
  join pg_namespace n on n.oid = p.pronamespace
  where not t.tgisinternal
    and t.tgrelid in (select c.oid from pg_class c
                      join pg_namespace cn on cn.oid = c.relnamespace where cn.nspname = 'public')
    and not p.prosecdef
    and p.prosrc ~* 'private\.';

  -- The copy's column lists -------------------------------------------------------------------------
  -- `copy_organization` names every column it copies, so a column added to one of these tables later is
  -- silently left at its default in every Sandbox. This is the list the function handles, and a
  -- column missing from it fails here until somebody decides whether a Sandbox copies it. The ids,
  -- `organization_id`, the timestamps and `source_id` are handled by not copying them.
  insert into _writes
  select 'copy_organization handles every column of ' || c.table_name, '(all)',
         coalesce(string_agg(c.column_name, ', ' order by c.column_name)
                  filter (where not (c.column_name = any (h.cols || array[
                    'id', 'organization_id', 'created_at', 'updated_at', 'source_id']))), '(all)')
  from information_schema.columns c
  join (values
    ('act',                          array['name']),
    ('tour',                         array['kind', 'act_id', 'name', 'starts_on', 'ends_on', 'archived_at', 'notes']),
    ('day',                          array['tour_id', 'date', 'day_type', 'leg', 'venue_id', 'city', 'country', 'timezone', 'notes']),
    ('event',                        array['day_id', 'title', 'kind', 'starts_at_local', 'ends_at_local', 'day_offset', 'timezone', 'location', 'notes', 'sort_order']),
    ('venue',                        array['name', 'address', 'city', 'country', 'timezone', 'capacity', 'notes']),
    ('venue_person',                 array['venue_id', 'person_id', 'role', 'notes']),
    ('accommodation',                array['name', 'address', 'city', 'country', 'timezone', 'notes']),
    ('accommodation_booking',        array['day_id', 'accommodation_id', 'check_in_local', 'check_out_local', 'confirmation_code', 'room_count', 'notes', 'visibility']),
    ('accommodation_booking_person', array['accommodation_booking_id', 'person_id', 'room', 'notes']),
    ('travel',                       array['day_id', 'mode', 'reference', 'carrier', 'origin', 'destination', 'depart_at_local', 'depart_timezone', 'arrive_at_local', 'arrive_day_offset', 'arrive_timezone', 'notes', 'visibility']),
    ('travel_person',                array['travel_id', 'person_id', 'seat', 'notes']),
    ('person',                       array['auth_user_id', 'full_name', 'email', 'phone', 'notes']),
    ('tour_person',                  array['tour_id', 'person_id', 'role', 'access'])
  ) as h (table_name, cols) on h.table_name = c.table_name
  where c.table_schema = 'public'
  group by c.table_name;

  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- Report -----------------------------------------------------------------------------------------

-- Failures, then a summary line per kind. A clean run is two SUMMARY rows and nothing else —
-- an empty result would be indistinguishable from a suite that never ran, which is why the
-- summary is here rather than a bare `where not ok`.

create temporary table _report on commit drop as
select
  'read'::text                             as kind,
  e.population,
  e.subject,
  e.expected::text                         as expected,
  coalesce(a.actual::text, 'NOT MEASURED') as actual,
  coalesce(a.note, '')                     as note,
  a.actual is not distinct from e.expected as ok
from _expected e
left join _actual a
  on a.population = e.population and a.subject = e.subject

union all

select 'write', 'mixed', w.subject, w.expected, w.actual, '', w.actual = w.expected
from _writes w;

select kind, population, subject, expected, actual, note, ok
from _report
where not ok

union all

select
  'SUMMARY',
  kind,
  count(*) filter (where ok)::text || ' passed',
  count(*) filter (where not ok)::text || ' failed',
  count(*)::text || ' asserted',
  '',
  count(*) filter (where not ok) = 0
from _report
group by kind

order by 1, 2, 3;

-- Exit non-zero when anything failed. Without this the suite reports failures as rows and psql
-- still exits 0, so CI would go green over a broken policy — the report would be right and nobody
-- would be reading it. The select above has already printed by the time this raises.
do $$
declare
  failed int;
begin
  select count(*) into failed from _report where not ok;
  if failed > 0 then
    raise exception 'RLS suite: % assertion(s) failed — see the report above', failed;
  end if;
end;
$$;

rollback;
