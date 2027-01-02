-- Organization-consistency test suite (M1a-09).
--
-- The companion to supabase/tests/rls.sql. That one asks who may read and write a row; this one
-- asks whether the row means anything. They are separate because they fail differently: an RLS
-- mistake shows up as a person seeing the wrong thing, and a consistency mistake shows up as a
-- record filed under an organization it does not belong to, invisible to the Tour that owns it.
--
-- Run it with either of:
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/constraints.sql
--   the Supabase MCP execute_sql tool, pasting this file whole
--
-- One transaction, ends in ROLLBACK, safe against the real project. The last SELECT is the
-- report: failures first, then a summary line. A clean run is one SUMMARY row and nothing else.
--
-- Everything runs as the table owner, so RLS is not in the way — that is deliberate. These are
-- constraints, and a constraint that only holds for unprivileged callers is not a constraint.

begin;

create temporary table _fx (k text primary key, v uuid) on commit drop;
create temporary table _results (subject text, expected text, actual text) on commit drop;

-- Two organizations, each furnished well enough to be mixed up with the other.
do $$
declare
  org_a uuid; org_b uuid;
  act_a uuid; act_b uuid; tour_a uuid; tour_b uuid;
  venue_a uuid; venue_b uuid; accom_a uuid; accom_b uuid;
  person_a uuid; person_b uuid; day_a uuid; day_b uuid;
  source_a uuid; source_b uuid; changeset_a uuid; changeset_b uuid;
begin
  insert into public.organization (name) values ('Consistency Org A') returning id into org_a;
  insert into public.organization (name) values ('Consistency Org B') returning id into org_b;

  insert into public.act (organization_id, name) values (org_a, 'Act A') returning id into act_a;
  insert into public.act (organization_id, name) values (org_b, 'Act B') returning id into act_b;

  insert into public.tour (organization_id, act_id, name)
    values (org_a, act_a, 'Tour A') returning id into tour_a;
  insert into public.tour (organization_id, act_id, name)
    values (org_b, act_b, 'Tour B') returning id into tour_b;

  insert into public.venue (organization_id, name) values (org_a, 'Venue A') returning id into venue_a;
  insert into public.venue (organization_id, name) values (org_b, 'Venue B') returning id into venue_b;

  insert into public.accommodation (organization_id, name)
    values (org_a, 'Accommodation A') returning id into accom_a;
  insert into public.accommodation (organization_id, name)
    values (org_b, 'Accommodation B') returning id into accom_b;

  insert into public.person (organization_id, full_name)
    values (org_a, 'Person A') returning id into person_a;
  insert into public.person (organization_id, full_name)
    values (org_b, 'Person B') returning id into person_b;

  insert into public.day (organization_id, tour_id, date, venue_id, timezone)
    values (org_a, tour_a, date '2026-08-31', venue_a, 'America/Los_Angeles') returning id into day_a;
  insert into public.day (organization_id, tour_id, date, timezone)
    values (org_b, tour_b, date '2026-08-31', 'America/Los_Angeles') returning id into day_b;

  -- A Source and a Changeset in each organization (M2-01). The Source is what a record's
  -- `source_id` traces back to, so a Source filed under the wrong organization is a provenance
  -- trail pointing into somebody else's inbox.
  insert into public.source (organization_id, tour_id, kind, content, created_by)
    values (org_a, tour_a, 'text', 'Advance A', person_a) returning id into source_a;
  insert into public.source (organization_id, tour_id, kind, content)
    values (org_b, tour_b, 'text', 'Advance B') returning id into source_b;

  insert into public.changeset (organization_id, source_id)
    values (org_a, source_a) returning id into changeset_a;
  insert into public.changeset (organization_id, source_id)
    values (org_b, source_b) returning id into changeset_b;

  insert into _fx values
    ('org_a', org_a), ('org_b', org_b), ('act_b', act_b), ('tour_a', tour_a), ('tour_b', tour_b),
    ('venue_b', venue_b), ('accom_a', accom_a), ('accom_b', accom_b),
    ('person_a', person_a), ('person_b', person_b),
    ('day_a', day_a), ('day_b', day_b), ('venue_a', venue_a),
    ('source_a', source_a), ('source_b', source_b),
    ('changeset_a', changeset_a), ('changeset_b', changeset_b);
end;
$$;

-- Every reference, crossed --------------------------------------------------------------------
-- Each block reaches across the two organizations in one specific way and must be refused. The
-- statements are written the way a bug would write them: a plausible row, one column pointing at
-- the wrong tenant.

do $$
declare
  org_a uuid := (select v from _fx where k = 'org_a');
  org_b uuid := (select v from _fx where k = 'org_b');
  act_b uuid := (select v from _fx where k = 'act_b');
  tour_b uuid := (select v from _fx where k = 'tour_b');
  venue_b uuid := (select v from _fx where k = 'venue_b');
  accom_b uuid := (select v from _fx where k = 'accom_b');
  person_a uuid := (select v from _fx where k = 'person_a');
  person_b uuid := (select v from _fx where k = 'person_b');
  day_a uuid := (select v from _fx where k = 'day_a');
  day_b uuid := (select v from _fx where k = 'day_b');
  venue_a uuid := (select v from _fx where k = 'venue_a');
  source_a uuid := (select v from _fx where k = 'source_a');
  source_keep uuid;
  -- Made here rather than in the fixture block, because these two are written and then deleted by
  -- the cascade assertion below and nothing else may depend on them.
  travel_a uuid := gen_random_uuid();
  booking_a uuid := gen_random_uuid();
  outcome text;
  n int;
begin
  begin
    insert into public.tour (organization_id, act_id, name) values (org_a, act_b, 'Cross Tour');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Tour references another org Act', 'refused', outcome);

  begin
    insert into public.day (organization_id, tour_id, date, timezone)
      values (org_a, tour_b, date '2026-09-02', 'America/Los_Angeles');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Day references another org Tour', 'refused', outcome);

  begin
    insert into public.day (organization_id, tour_id, date, venue_id, timezone)
      values (org_b, tour_b, date '2026-09-03', venue_a, 'America/Los_Angeles');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Day plays another org Venue (insert)', 'refused', outcome);

  -- The update path is its own test. A row can be created correctly and then edited wrong.
  begin
    update public.day set venue_id = venue_b where id = day_a;
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Day plays another org Venue (update)', 'refused', outcome);

  -- Moving the row itself rather than its reference.
  begin
    update public.day set organization_id = org_b where id = day_a;
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Day moved to another organization', 'refused', outcome);

  begin
    insert into public.event (organization_id, day_id, title) values (org_a, day_b, 'Cross Event');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Event references another org Day', 'refused', outcome);

  begin
    insert into public.accommodation_booking (organization_id, day_id, accommodation_id)
      values (org_a, day_b, (select v from _fx where k = 'accom_b'));
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Booking references another org Day', 'refused', outcome);

  begin
    insert into public.accommodation_booking (organization_id, day_id, accommodation_id)
      values (org_a, day_a, accom_b);
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Booking references another org Accommodation', 'refused', outcome);

  begin
    insert into public.travel (organization_id, day_id, mode) values (org_a, day_b, 'drive');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Travel references another org Day', 'refused', outcome);

  -- The two that would hand someone a Tour they should never see.
  begin
    insert into public.tour_person (organization_id, tour_id, person_id, access)
      values (org_a, tour_b, person_a, 'admin');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Membership references another org Tour', 'refused', outcome);

  begin
    insert into public.tour_person (organization_id, tour_id, person_id, access)
      values (org_a, (select v from _fx where k = 'tour_a'), person_b, 'admin');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Membership references another org Person', 'refused', outcome);

  begin
    insert into public.share_link (organization_id, day_id, token_hash, expires_at)
      values (org_a, day_b, private.hash_share_token('cross-a'), now() + interval '1 day');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Share Link opens another org Day', 'refused', outcome);

  begin
    insert into public.share_link (organization_id, day_id, token_hash, expires_at, created_by)
      values (org_a, day_a, private.hash_share_token('cross-b'), now() + interval '1 day', person_b);
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Share Link minted by another org Person', 'refused', outcome);

  -- Invites (M1c-02). An invite names the Person an account will be claimed onto, so a row that
  -- reaches across organizations is a link into somebody else's directory rather than a filing
  -- error.
  begin
    insert into public.person_invite (organization_id, person_id, email, token_hash, expires_at)
      values (org_a, person_b, 'cross@example.test',
              private.hash_invite_token('cross-c'), now() + interval '1 day');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Invite names another org Person', 'refused', outcome);

  begin
    insert into public.person_invite
      (organization_id, person_id, email, token_hash, expires_at, created_by)
      values (org_a, person_a, 'cross@example.test',
              private.hash_invite_token('cross-d'), now() + interval '1 day', person_b);
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Invite minted by another org Person', 'refused', outcome);

  -- Venue contacts (M1c-07). `venue_person` reaches across two of the most tenant-sensitive tables
  -- at once — a room and a human — so both directions get their own test rather than one standing
  -- in for the other.
  begin
    insert into public.venue_person (organization_id, venue_id, person_id, role)
      values (org_a, venue_b, person_a, 'Production');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Venue contact at another org Venue', 'refused', outcome);

  begin
    insert into public.venue_person (organization_id, venue_id, person_id, role)
      values (org_a, venue_a, person_b, 'Production');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Venue contact names another org Person', 'refused', outcome);

  -- One row per human per room, so a second role for the same person is an edit rather than a
  -- second row. Without this the Day Sheet prints them twice.
  begin
    insert into public.venue_person (organization_id, venue_id, person_id, role)
      values (org_a, venue_a, person_a, 'Production');
    insert into public.venue_person (organization_id, venue_id, person_id, role)
      values (org_a, venue_a, person_a, 'Box office');
    outcome := 'accepted';
  exception when unique_violation then outcome := 'refused';
  end;
  insert into _results values ('Same Person twice at one Venue', 'refused', outcome);

  /*
   * ASSIGNMENTS (M2-22), and these exist because the migration's central argument rests on them.
   * `20260827160000_person_assignment.sql` chooses two join tables over one polymorphic table on
   * the grounds that only the first can carry a composite foreign key — "there is no polymorphic
   * form of it at all" — so a suite that does not test the guard is a suite that would go green on
   * weakening it back to `references travel (id)`. Both directions on both tables, plus the unique,
   * exactly as `venue_person` above: this is the structurally identical precedent, and it is the
   * table these were written from. Found missing by PR #73's triage.
   */
  insert into public.travel (id, organization_id, day_id, mode)
    values (travel_a, org_a, day_a, 'drive');
  insert into public.accommodation_booking (id, organization_id, day_id, accommodation_id)
    values (booking_a, org_a, day_a, (select v from _fx where k = 'accom_a'));

  begin
    insert into public.travel_person (organization_id, travel_id, person_id)
      values (org_a, travel_a, person_b);
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Travel assignment names another org Person', 'refused', outcome);

  begin
    insert into public.travel_person (organization_id, travel_id, person_id)
      values (org_b, travel_a, person_b);
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Travel assignment on another org Travel', 'refused', outcome);

  begin
    insert into public.travel_person (organization_id, travel_id, person_id)
      values (org_a, travel_a, person_a);
    insert into public.travel_person (organization_id, travel_id, person_id, seat)
      values (org_a, travel_a, person_a, '12A');
    outcome := 'accepted';
  exception when unique_violation then outcome := 'refused';
  end;
  insert into _results values ('Same Person twice on one Travel', 'refused', outcome);

  begin
    insert into public.accommodation_booking_person
      (organization_id, accommodation_booking_id, person_id)
      values (org_a, booking_a, person_b);
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Room assignment names another org Person', 'refused', outcome);

  begin
    insert into public.accommodation_booking_person
      (organization_id, accommodation_booking_id, person_id)
      values (org_b, booking_a, person_b);
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Room assignment on another org booking', 'refused', outcome);

  begin
    insert into public.accommodation_booking_person
      (organization_id, accommodation_booking_id, person_id)
      values (org_a, booking_a, person_a);
    insert into public.accommodation_booking_person
      (organization_id, accommodation_booking_id, person_id, room)
      values (org_a, booking_a, person_a, '412');
    outcome := 'accepted';
  exception when unique_violation then outcome := 'refused';
  end;
  insert into _results values ('Same Person twice on one booking', 'refused', outcome);

  /*
   * The cascade the migration promises, and the reason the Travel editor's REMOVE button says the
   * assignments go with the leg. `on delete cascade` on the composite key, so this also asserts the
   * key is the composite one — a single-column `references travel (id)` would cascade too, which is
   * why the two direction tests above are what carry the tenant claim and this carries the delete.
   */
  delete from public.travel where id = travel_a;
  select count(*) into n from public.travel_person where travel_id = travel_a;
  insert into _results values ('Assignments go with the Travel', '0 left', n || ' left');

  -- Claimed is one fact in two columns. Half of it means an invite that has been spent by nobody,
  -- which the claim would then hand to the next caller.
  begin
    insert into public.person_invite
      (organization_id, person_id, email, token_hash, expires_at, claimed_at)
      values (org_a, person_a, 'half@example.test',
              private.hash_invite_token('half'), now() + interval '1 day', now());
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Invite claimed by nobody', 'refused', outcome);

  -- Ingestion (M2-01). A Source belongs to a Tour, a Changeset to a Source, an item to a
  -- Changeset, and the ten provenance columns to a Source — every one of those references
  -- carries organization_id, so none of them can reach across.
  begin
    insert into public.source (organization_id, tour_id, kind, content)
      values (org_a, tour_b, 'text', 'Cross Source');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Source dropped into another org Tour', 'refused', outcome);

  begin
    insert into public.source (organization_id, tour_id, kind, content, created_by)
      values (org_a, (select v from _fx where k = 'tour_a'), 'text', 'Cross Source', person_b);
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Source dropped by another org Person', 'refused', outcome);

  begin
    insert into public.changeset (organization_id, source_id)
      values (org_a, (select v from _fx where k = 'source_b'));
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Changeset proposed from another org Source', 'refused', outcome);

  begin
    insert into public.changeset_item (organization_id, changeset_id, operation, target, proposed)
      values (org_a, (select v from _fx where k = 'changeset_b'), 'create', 'day', '{}'::jsonb);
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Item belongs to another org Changeset', 'refused', outcome);

  -- `model_call` (M2-11) hangs off three of these at once, and all three are `on delete set null`
  -- rather than cascade, so a wrong-organization reference is the only way they can be wrong. It is
  -- also the one table here whose SELECT is organization-scoped, which makes the composite keys the
  -- thing keeping org B's spend out of org A's meter.
  begin
    insert into public.model_call (organization_id, tour_id, purpose, status, model)
      values (org_a, (select v from _fx where k = 'tour_b'), 'extraction', 'ok', 'test/model');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Model call billed to another org Tour', 'refused', outcome);

  begin
    insert into public.model_call (organization_id, source_id, purpose, status, model)
      values (org_a, (select v from _fx where k = 'source_b'), 'extraction', 'ok', 'test/model');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Model call traces to another org Source', 'refused', outcome);

  begin
    insert into public.model_call (organization_id, changeset_id, purpose, status, model)
      values (org_a, (select v from _fx where k = 'changeset_b'), 'extraction', 'ok', 'test/model');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Model call traces to another org Changeset', 'refused', outcome);

  -- The Thread (M2-63). A card has to sit on its Source's own Tour — a second Tour in the SAME
  -- organization, which is the case `(source_id, tour_id)` exists for and an organization-only key
  -- would let through — in the Thread of a Person in the same organization, and a Source card has
  -- to carry a Source.
  declare
    tour_a2 uuid;
  begin
    insert into public.tour (organization_id, act_id, name)
      values (org_a, (select id from public.act where organization_id = org_a limit 1), 'Tour A2')
      returning id into tour_a2;
    insert into public.thread_message (organization_id, tour_id, person_id, kind, source_id)
      values (org_a, tour_a2, person_a, 'source', source_a);
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Thread card on a Tour its Source is not on', 'refused', outcome);

  begin
    insert into public.thread_message (organization_id, tour_id, person_id, kind, source_id)
      values (org_a, (select v from _fx where k = 'tour_a'), person_b, 'source', source_a);
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Thread card in another org Person''s Thread', 'refused', outcome);

  begin
    insert into public.thread_message (organization_id, tour_id, person_id, kind)
      values (org_a, (select v from _fx where k = 'tour_a'), person_a, 'source');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Thread Source card with no Source', 'refused', outcome);

  -- A Changeset on a call that did not produce one. The status and the reference say the same
  -- thing and a row where they disagree is half a fact, the way `changeset_applied_together` is.
  begin
    insert into public.model_call (organization_id, changeset_id, purpose, status, model)
      values (org_a, (select v from _fx where k = 'changeset_a'), 'extraction', 'error',
              'test/model');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Model call names a Changeset it did not produce', 'refused', outcome);

  -- The other side of the same CHECK, widened by M2-15. A `repaired` call violated the schema and
  -- produced a Changeset anyway, so it has to be admitted here — and `recordModelCall` swallows its
  -- own failures by construction (M2-11), so a constraint that refused this would take the meter
  -- down silently rather than failing an extraction. The row above and this one are the two halves:
  -- one asserts the CHECK still bites, this one asserts it stopped biting the case it should not.
  begin
    insert into public.model_call (organization_id, changeset_id, purpose, status, model)
      values (org_a, (select v from _fx where k = 'changeset_a'), 'extraction', 'repaired',
              'test/model');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Repaired model call names the Changeset it produced', 'accepted',
                               outcome);

  -- The provenance columns, one Tour-scoped and one organization-scoped. A Venue survives across
  -- Tours, so it is the one most likely to end up pointing at a Source it should not.
  begin
    update public.day set source_id = (select v from _fx where k = 'source_b') where id = day_a;
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Day traces back to another org Source', 'refused', outcome);

  begin
    update public.venue set source_id = (select v from _fx where k = 'source_b') where id = venue_a;
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Venue traces back to another org Source', 'refused', outcome);

  -- The two halves of a Source that cannot be read back. A paste with nothing in it and an image
  -- with no object behind it are both a provenance trail ending in nothing.
  begin
    insert into public.source (organization_id, tour_id, kind)
      values (org_a, (select v from _fx where k = 'tour_a'), 'text');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Text Source with no content', 'refused', outcome);

  begin
    insert into public.source (organization_id, tour_id, kind, content)
      values (org_a, (select v from _fx where k = 'tour_a'), 'image', 'pasted instead');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Image Source held as text', 'refused', outcome);

  -- The row and the object have to agree about which Tour they are on (M2-02). The storage policies
  -- authorize on the object PATH — `storage.objects` carries no Tour, so its first segment is the
  -- claim — and this is what stops a row making a claim the object never backed. Nothing would leak
  -- if it were missing: the policies read the path and not the row, so the read would simply be
  -- refused. What would exist is a `source` row pointing at a folder it has no business in, which
  -- looks exactly like evidence and is not.
  begin
    insert into public.source (organization_id, tour_id, kind, storage_path, mime_type)
      values (org_a, (select v from _fx where k = 'tour_a'), 'image',
              tour_b::text || '/borrowed', 'image/png');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Image Source held under another Tour', 'refused', outcome);

  -- And the shape that is right, so the refusal above is about the path rather than about image
  -- Sources being unwritable at all.
  begin
    insert into public.source (organization_id, tour_id, kind, storage_path, mime_type)
      values (org_a, (select v from _fx where k = 'tour_a'), 'image',
              (select v from _fx where k = 'tour_a')::text || '/its-own', 'image/png');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Image Source held under its own Tour', 'accepted', outcome);

  -- An item's operation and its target have to agree, or M2-06 has to guess.
  begin
    insert into public.changeset_item
      (organization_id, changeset_id, operation, target, target_id, proposed)
      values (org_a, (select v from _fx where k = 'changeset_a'), 'create', 'day', day_a,
              '{}'::jsonb);
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Create names a row to create', 'refused', outcome);

  begin
    insert into public.changeset_item (organization_id, changeset_id, operation, target, proposed)
      values (org_a, (select v from _fx where k = 'changeset_a'), 'update', 'day', '{}'::jsonb);
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Update names no row to update', 'refused', outcome);

  -- docs/adr/0003's central sentence, as a constraint. An item that was written without a human
  -- approving it is the failure the whole Changeset shape exists to prevent, so it fails at the
  -- database rather than quietly in the tour.
  begin
    insert into public.changeset_item
      (organization_id, changeset_id, operation, target, proposed, status, applied_at, applied_id)
      values (org_a, (select v from _fx where k = 'changeset_a'), 'create', 'day', '{}'::jsonb,
              'proposed', now(), gen_random_uuid());
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Item applied without approval', 'refused', outcome);

  begin
    insert into public.changeset_item
      (organization_id, changeset_id, operation, target, proposed, status, applied_at)
      values (org_a, (select v from _fx where k = 'changeset_a'), 'create', 'day', '{}'::jsonb,
              'approved', now());
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Item applied to nothing', 'refused', outcome);

  begin
    update public.changeset set status = 'applied'
     where id = (select v from _fx where k = 'changeset_a');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Changeset applied at no time', 'refused', outcome);

  -- `not null` on a jsonb column does not mean "an object". Each of these is non-null jsonb that
  -- M2-06 cannot iterate as a column map.
  begin
    insert into public.changeset_item
      (organization_id, changeset_id, sort_order, operation, target, proposed)
      values (org_a, (select v from _fx where k = 'changeset_a'), 90, 'create', 'day', 'null'::jsonb);
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Proposed is JSON null', 'refused', outcome);

  begin
    insert into public.changeset_item
      (organization_id, changeset_id, sort_order, operation, target, proposed)
      values (org_a, (select v from _fx where k = 'changeset_a'), 91, 'create', 'day', '[]'::jsonb);
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Proposed is an array', 'refused', outcome);

  -- The same hole on the Changeset itself (M2-05). `refused` is iterated by the review screen, so
  -- a non-array that is nonetheless not null renders as a crash rather than as no refusals.
  begin
    update public.changeset set refused = '{}'::jsonb
     where id = (select v from _fx where k = 'changeset_a');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Refused is an object', 'refused', outcome);

  -- And the shape that is written every time: an array of refusals is accepted, so the constraint
  -- above is refusing the wrong thing rather than refusing everything.
  begin
    update public.changeset
       set refused = jsonb_build_array(
             jsonb_build_object('index', 4, 'target', 'venue', 'operation', 'create',
                                'reason', '`venue/9` is not a venue in the context'))
     where id = (select v from _fx where k = 'changeset_a');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Refused is an array of refusals', 'accepted', outcome);

  /*
   * THE ONE WORTH READING. `person` is an extractable target and `person.auth_user_id` is the
   * column that binds an authentication account to a Person — a binding docs/adr/0005 and M1c-02
   * say is made by an invite and by nothing else. Without this constraint, text in a forwarded
   * advance could propose `update person set auth_user_id = …`, and an admin approving twenty
   * plausible lines would not read the twenty-first as an account takeover.
   */
  begin
    insert into public.changeset_item
      (organization_id, changeset_id, sort_order, operation, target, target_id, proposed)
      values (org_a, (select v from _fx where k = 'changeset_a'), 92, 'update', 'person', person_b,
              jsonb_build_object('auth_user_id', gen_random_uuid()));
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Item proposes an account relink', 'refused', outcome);

  -- The rest of the reserved list is bookkeeping the system owns rather than the model.
  begin
    insert into public.changeset_item
      (organization_id, changeset_id, sort_order, operation, target, target_id, proposed)
      values (org_a, (select v from _fx where k = 'changeset_a'), 93, 'update', 'day', day_a,
              jsonb_build_object('organization_id', org_b));
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Item proposes its own organization', 'refused', outcome);

  begin
    insert into public.changeset_item
      (organization_id, changeset_id, sort_order, operation, target, target_id, proposed)
      values (org_a, (select v from _fx where k = 'changeset_a'), 94, 'update', 'day', day_a,
              jsonb_build_object('source_id', gen_random_uuid()));
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Item proposes its own provenance', 'refused', outcome);

  /*
   * `tour_id` joined that list in M2-06, and `day` is the only one of the targets that has
   * one. `extract.ts`'s strict union already has no `tour_id` on any branch, which was the whole
   * answer while that file was the only writer of `changeset_item`; `apply_changeset` turns
   * `proposed` into a write and `authenticated` holds an insert grant on the table, so the Zod
   * schema stopped being the only door. A Day moved to another Tour in the same organization is a
   * change an approver reads as a uuid meaning nothing.
   */
  begin
    insert into public.changeset_item
      (organization_id, changeset_id, sort_order, operation, target, target_id, proposed)
      values (org_a, (select v from _fx where k = 'changeset_a'), 96, 'update', 'day', day_a,
              jsonb_build_object('tour_id', gen_random_uuid()));
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Item proposes another Tour', 'refused', outcome);

  /*
   * `person.email` decides where the next invite is sent — `scripts/invite.mts` falls back to it
   * and `create_person_invite` coalesces to it — so an approved "Priya's address is now …" against
   * an unclaimed Person redirects their next invite, and clicking it claims that Person and
   * whatever access they carry. `CREATE_ONLY_COLUMNS` in `src/lib/tour/extract.ts` refuses it at
   * resolution time with a sentence a human reads; this is the same rule where every writer meets
   * it. A create stays allowed on purpose: an email is what disambiguates two people at one venue,
   * and a Person created from a Source is on no Tour, so claiming them grants nothing.
   */
  begin
    insert into public.changeset_item
      (organization_id, changeset_id, sort_order, operation, target, target_id, proposed)
      values (org_a, (select v from _fx where k = 'changeset_a'), 97, 'update', 'person', person_a,
              jsonb_build_object('email', 'somewhere.else@example.test'));
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Update rewrites a Person address', 'refused', outcome);

  begin
    insert into public.changeset_item
      (organization_id, changeset_id, sort_order, operation, target, proposed)
      values (org_a, (select v from _fx where k = 'changeset_a'), 98, 'create', 'person',
              jsonb_build_object('full_name', 'Priya Raghunathan',
                                 'email', 'priya@example.test'));
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Create carries a Person address', 'accepted', outcome);

  -- Apply order has to be total: a tie makes a forward reference resolve against nothing.
  begin
    insert into public.changeset_item
      (organization_id, changeset_id, sort_order, operation, target, proposed)
      values (org_a, (select v from _fx where k = 'changeset_a'), 95, 'create', 'day',
              jsonb_build_object('date', '2026-09-09')),
             (org_a, (select v from _fx where k = 'changeset_a'), 95, 'create', 'event',
              jsonb_build_object('title', 'Doors'));
    outcome := 'accepted';
  exception when unique_violation then outcome := 'refused';
  end;
  insert into _results values ('Two items claim one position', 'refused', outcome);

  -- A Source has to be readable back, or the provenance trail ends in nothing. Empty and
  -- whitespace-only are both "nothing in it".
  begin
    insert into public.source (organization_id, tour_id, kind, content)
      values (org_a, (select v from _fx where k = 'tour_a'), 'text', '   ');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Text Source of whitespace', 'refused', outcome);

  begin
    insert into public.source (organization_id, tour_id, kind, storage_path)
      values (org_a, (select v from _fx where k = 'tour_a'), 'pdf', '');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('PDF Source with no object path', 'refused', outcome);

  -- Legitimate writes still work ---------------------------------------------------------------
  -- A constraint that also refuses correct rows is worse than no constraint. These are the shapes
  -- the app actually writes.

  begin
    insert into public.event (organization_id, day_id, title) values (org_a, day_a, 'Set time');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Same-org Event', 'accepted', outcome);

  -- Nullable references must stay unaffected: a Day with no Venue is ordinary, and a composite
  -- key with a null column is not checked at all.
  begin
    insert into public.day (organization_id, tour_id, date, timezone)
      values (org_a, (select v from _fx where k = 'tour_a'), date '2026-09-05', 'America/Los_Angeles');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Day with no Venue', 'accepted', outcome);

  begin
    insert into public.share_link (organization_id, day_id, token_hash, expires_at)
      values (org_a, day_a, private.hash_share_token('no-minter'), now() + interval '1 day');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Share Link with no minter', 'accepted', outcome);

  -- Ingestion, the shapes the pipeline actually writes (M2-01).
  --
  -- **The path was `org_a || '/advance.pdf'` until M2-02 and is the Tour's now**, which is worth a
  -- line because it is what this repo means by preferring an assertion to a claim. When this
  -- assertion was written nothing had chosen a path convention, so it picked one that looked
  -- plausible and no code disagreed — the bucket did not exist. M2-02 made the first segment name
  -- the Tour, because that is the only thing `storage.objects` has to authorize on, and
  -- `source_storage_path_names_its_tour` turned the convention into a CHECK. This line failed on the
  -- next run.
  begin
    insert into public.source (organization_id, tour_id, kind, label, storage_path, mime_type)
      values (org_a, (select v from _fx where k = 'tour_a'), 'pdf', 'advance.pdf',
              (select v from _fx where k = 'tour_a')::text || '/advance.pdf', 'application/pdf');
    outcome := 'accepted';
  exception when others then outcome := 'refused (' || sqlstate || ')';
  end;
  insert into _results values ('PDF Source held in the bucket', 'accepted', outcome);

  begin
    insert into public.changeset_item
      (organization_id, changeset_id, sort_order, operation, target, target_id, proposed)
      values (org_a, (select v from _fx where k = 'changeset_a'), 1, 'update', 'day', day_a,
              jsonb_build_object('city', 'Portland'));
    outcome := 'accepted';
  exception when others then outcome := 'refused (' || sqlstate || ')';
  end;
  insert into _results values ('Same-org Changeset item', 'accepted', outcome);

  -- DELETING A SOURCE, which is the decision M2-01 had to make and the one worth pinning down.
  -- ADR 0003 says Sources are individually deletable; a cascade down these columns would mean
  -- deleting an email deletes the Days and Venues that came out of it, weeks later. The records
  -- have to stand with their provenance cleared — while the Changeset, which holds the Source's
  -- content restated as JSON, has to go with it or the delete achieves nothing.
  update public.day set source_id = source_a where id = day_a;
  update public.venue set source_id = source_a where id = venue_a;

  begin
    delete from public.source where id = source_a;
    outcome := 'deleted';
  exception when others then outcome := 'refused (' || sqlstate || ')';
  end;
  insert into _results values ('A Source with records behind it is deletable', 'deleted', outcome);

  select count(*) into n from public.day where id = day_a and source_id is null;
  insert into _results values ('Deleting a Source clears day.source_id', '1 rows', n || ' rows');

  select count(*) into n from public.venue where id = venue_a and source_id is null;
  insert into _results values ('Deleting a Source clears venue.source_id', '1 rows', n || ' rows');

  select count(*) into n from public.changeset where source_id = source_a;
  insert into _results values ('Deleting a Source deletes its Changesets', '0 left', n || ' left');

  select count(*) into n from public.changeset_item ci
   where not exists (select 1 from public.changeset c where c.id = ci.changeset_id);
  insert into _results values ('...and their items', '0 left', n || ' left');

  -- Kept alive so the Person delete below has a Source to clear.
  insert into public.source (organization_id, tour_id, kind, content, created_by)
    values (org_a, (select v from _fx where k = 'tour_a'), 'text', 'Kept', person_a)
    returning id into source_keep;

  -- `on delete set null (column)` has to null the named column and leave organization_id alone.
  -- Without the column list Postgres would try to null the whole key, hit the not-null on
  -- organization_id, and the delete would fail instead of the reference clearing.
  begin
    delete from public.venue where id = venue_a;
    select count(*) into n from public.day where id = day_a and venue_id is null;
    outcome := case when n = 1 then 'cleared' else 'not cleared' end;
  exception when others then outcome := 'delete refused (' || sqlstate || ')';
  end;
  insert into _results values ('Deleting a Venue clears day.venue_id', 'cleared', outcome);

  -- A well-formed invite is ordinary.
  begin
    insert into public.person_invite
      (organization_id, person_id, email, token_hash, expires_at, created_by)
      values (org_a, person_a, 'fine@example.test',
              private.hash_invite_token('fine'), now() + interval '1 day', person_a);
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Same-org invite', 'accepted', outcome);

  -- ...and so is one with no minter on record, which is not an edge case: `create_person_invite`
  -- writes `private.current_person_id()`, and that is null for the service role — so this is the
  -- shape of every invite `npm run invite` produces today. It is also the shape the composite key
  -- has to leave behind when the minter is deleted.
  begin
    insert into public.person_invite
      (organization_id, person_id, email, token_hash, expires_at)
      values (org_a, person_a, 'nominter@example.test',
              private.hash_invite_token('no-minter'), now() + interval '1 day');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Invite with no minter', 'accepted', outcome);

  begin
    delete from public.person where id = person_a;
    select count(*) into n from public.share_link where created_by is null and organization_id = org_a;
    outcome := case when n >= 1 then 'cleared' else 'not cleared' end;
  exception when others then outcome := 'delete refused (' || sqlstate || ')';
  end;
  insert into _results values ('Deleting a Person clears share_link.created_by', 'cleared', outcome);

  -- ...and takes their invites with them. An invite outliving the Person it names is a token that
  -- claims nothing, and `on delete cascade` is what makes removing somebody actually remove them.
  select count(*) into n from public.person_invite where person_id = person_a;
  insert into _results values ('Deleting a Person deletes their invites', '0 left', n || ' left');

  -- ...but not the Sources they dropped. Removing somebody from the directory is not a reason to
  -- lose the email an advance came out of, so `created_by` clears the same way share_link's does.
  select count(*) into n from public.source where id = source_keep and created_by is null;
  insert into _results values ('Deleting a Person clears source.created_by', '1 rows', n || ' rows');

  -- A venue contact is a link, not a record of its own: losing either end removes the link rather
  -- than orphaning it. `day.venue_id` is `set null` because a Day survives its Venue being deleted;
  -- this is `cascade` because a contact at a room that no longer exists is nothing.
  begin
    insert into public.venue_person (organization_id, venue_id, person_id, role)
      values (org_b, venue_b, person_b, 'Production');
    delete from public.person where id = person_b;
    select count(*) into n from public.venue_person where person_id = person_b;
    outcome := n || ' left';
  exception when others then outcome := 'raised ' || sqlstate;
  end;
  insert into _results values ('Deleting a Person deletes their venue contacts', '0 left', outcome);
end;
$$;


-- M1c-09: the Day's stamp, and day_view's two composite keys ------------------------------------
--
-- `private.touch_day_updated_at` is what makes `day.updated_at` mean "the schedule on this Day
-- moved" rather than "the Day row was edited". Everything downstream of it — the Share Link
-- footer's `updated 11:04`, the changed-since-last-viewed marker — is only as true as this trigger,
-- and a dropped one fails silently: every screen keeps rendering, and every stamp is quietly wrong.
--
-- **The negative half is the more important one, and it is here because a review found it missing
-- from the design rather than from the tests.** `day.updated_at` is granted to `anon`, so it is
-- what a logged-out Share Link holder reads in the footer. `travel` and `accommodation_booking`
-- are the two tables such a holder reads zero rows of, so a trigger on either publishes the timing
-- of touring-party edits to a forwarded link. The first version of this migration had exactly
-- that. The assertions below pin the answer in both directions, so re-hanging the trigger on
-- either table fails CI rather than being noticed by the next reviewer.
--
-- **The obvious assertion cannot be written here, and the reason is worth knowing.** `now()` is
-- transaction time, so inside this suite's single transaction the value the trigger writes is the
-- same value every other statement wrote — an `updated_at` comparison would pass whether the
-- trigger fired or not, and it is how the leak above was very nearly declared unreproducible.
-- `ctid` is the row version and changes on every UPDATE regardless of whether any column's value
-- changed, so it answers the question actually being asked: was the Day row written at all.
-- Forcing an old `updated_at` on the Day would work for the INSERT case only — `day_set_updated_at`
-- is BEFORE UPDATE, so an explicit stamp survives an INSERT and cannot survive an UPDATE, which
-- leaves no way to set it back before the delete case.

do $$
declare
  org uuid; act uuid; tour uuid; venue uuid; accom uuid;
  d uuid; child uuid;
  before_ctid tid; after_ctid tid;
  tbl text;
  op text;
  should_move boolean;
  seq int := 0;
  outcome text;
begin
  insert into public.organization (name) values ('Stamp Org') returning id into org;
  insert into public.act (organization_id, name) values (org, 'Stamp Act') returning id into act;
  insert into public.tour (organization_id, act_id, name)
    values (org, act, 'Stamp Tour') returning id into tour;
  insert into public.venue (organization_id, name) values (org, 'Stamp Venue') returning id into venue;
  insert into public.accommodation (organization_id, name)
    values (org, 'Stamp Hotel') returning id into accom;

  foreach tbl in array array['event', 'travel', 'accommodation_booking'] loop
    should_move := tbl = 'event';

    foreach op in array array['insert', 'update', 'delete'] loop
      seq := seq + 1;

      -- A Day of its own per case: `day_unique_per_tour` is unique on (tour_id, date), and each
      -- case has to start from a Day nothing has touched yet.
      insert into public.day (organization_id, tour_id, date, timezone)
        values (org, tour, date '2001-01-01' + seq, 'America/Los_Angeles')
        returning id into d;

      -- The child row exists before the measurement in every case but the insert, whose
      -- measurement *is* the insert.
      if op <> 'insert' then
        if tbl = 'event' then
          insert into public.event (organization_id, day_id, title)
            values (org, d, 'Stamp probe') returning id into child;
        elsif tbl = 'travel' then
          insert into public.travel (organization_id, day_id, mode)
            values (org, d, 'drive') returning id into child;
        else
          insert into public.accommodation_booking (organization_id, day_id, accommodation_id)
            values (org, d, accom) returning id into child;
        end if;
      end if;

      select t.ctid into before_ctid from public.day t where t.id = d;

      if op = 'insert' then
        if tbl = 'event' then
          insert into public.event (organization_id, day_id, title) values (org, d, 'Stamp probe');
        elsif tbl = 'travel' then
          insert into public.travel (organization_id, day_id, mode) values (org, d, 'drive');
        else
          insert into public.accommodation_booking (organization_id, day_id, accommodation_id)
            values (org, d, accom);
        end if;
      elsif op = 'update' then
        execute format('update public.%I set notes = $1 where id = $2', tbl)
          using 'moved', child;
      else
        execute format('delete from public.%I where id = $1', tbl) using child;
      end if;

      select t.ctid into after_ctid from public.day t where t.id = d;

      insert into _results values (
        format('%s %s %s the Day row', tbl, op,
               case when should_move then 'writes' else 'leaves' end),
        case when should_move then 'day row written' else 'day row untouched' end,
        case when after_ctid is distinct from before_ctid then 'day row written'
             else 'day row untouched' end
      );
    end loop;
  end loop;

  -- The structural half. `tgtype` bit 0 is row-level, bit 1 is BEFORE — an AFTER row trigger has
  -- bit 0 set and bit 1 clear — and bits 2, 3 and 4 are INSERT, DELETE and UPDATE.
  select case
           when count(*) = 0 then 'missing'
           when bool_and((t.tgtype & 1) = 1 and (t.tgtype & 2) = 0
                         and (t.tgtype & 4) = 4 and (t.tgtype & 8) = 8 and (t.tgtype & 16) = 16)
             then 'after row insert/update/delete'
           else 'wrong timing or events'
         end
    into outcome
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_proc f on f.oid = t.tgfoid
   where c.relname = 'event' and f.proname = 'touch_day_updated_at' and not t.tgisinternal;

  insert into _results values (
    'event trigger timing', 'after row insert/update/delete', coalesce(outcome, 'missing'));

  -- ...and that it is hung on nothing else, which is the schema statement of the paragraph above.
  select count(*) into seq
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_proc f on f.oid = t.tgfoid
   where f.proname = 'touch_day_updated_at' and not t.tgisinternal
     and c.relname <> 'event';
  insert into _results values (
    'touch_day_updated_at is on event and nothing else', '0 other tables', seq || ' other tables');

  -- Both stamp writers stay `security definer`: a `create or replace` that dropped it would leave
  -- every assertion above green and the stamp silently subject to the caller's own policies.
  insert into _results
  select 'private.' || proname || ' is security definer', 'yes',
         case when prosecdef then 'yes' else 'no' end
  from pg_proc where proname = 'touch_day_updated_at';

  insert into _results
  select 'public.mark_day_viewed is security definer', 'yes',
         case when prosecdef then 'yes' else 'no' end
  from pg_proc where proname = 'mark_day_viewed';
end;
$$;

-- day_view carries the organization on both of its references, so neither end can point across
-- tenants (M1a-09's rule, applied to M1c-09's table).

do $$
declare
  org_a uuid := (select v from _fx where k = 'org_a');
  org_b uuid := (select v from _fx where k = 'org_b');
  day_a uuid := (select v from _fx where k = 'day_a');
  cross_person uuid;
  outcome text;
begin
  insert into public.person (organization_id, full_name)
    values (org_b, 'View Outsider') returning id into cross_person;

  -- A Person from B claiming to have read a Day in A, filed under A.
  begin
    insert into public.day_view (organization_id, person_id, day_id)
      values (org_a, cross_person, day_a);
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('day_view person across organizations', 'refused', outcome);

  -- ...and the same row filed under B, where the Day is not.
  begin
    insert into public.day_view (organization_id, person_id, day_id)
      values (org_b, cross_person, day_a);
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('day_view day across organizations', 'refused', outcome);
end;
$$;

-- Applying a Changeset ---------------------------------------------------------------------------
-- `public.apply_changeset` (M2-06) is the only thing in this repo that writes an approved proposal
-- to its table, and everything it refuses is a refusal a tour never sees the consequence of. The
-- assertions here are about its logic rather than about who may call it: this suite runs as the
-- table owner, so RLS is not in the way, which is the right side of it to test here — `rls.sql`
-- asks whether a crew member can call it at all.
--
-- Every scenario builds its own Source and Changeset. Sharing one would make the order of these
-- blocks load-bearing, and the first thing a passing apply does is close the Changeset it ran on.

do $$
declare
  org_a  uuid := (select v from _fx where k = 'org_a');
  tour_a uuid := (select v from _fx where k = 'tour_a');
  day_a  uuid := (select v from _fx where k = 'day_a');
  src    uuid;
  cs     uuid;
  doomed uuid;
  new_day uuid;
  new_event_day uuid;
  written integer;
  outcome text;
begin
  /*
   * THE HAPPY PATH, AND THE ONE THING IN IT WORTH READING IS `item/0`.
   *
   * A single advance routinely books something onto a Day it also creates, so the second item
   * references a row that has no id until the first one is written. M2-04 stores that as
   * `item/<sort_order>`; this is where it becomes a uuid. The Event's `day_id` below must come out
   * equal to the Day's `applied_id` and not to anything else.
   */
  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, tour_a, 'text', 'Apply advance') returning id into src;
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;

  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, proposed, status)
  values
    (org_a, cs, 0, 'create', 'day',
     jsonb_build_object('date', '2026-09-11', 'day_type', 'show', 'timezone', 'America/Los_Angeles'),
     'approved'),
    (org_a, cs, 1, 'create', 'event',
     jsonb_build_object('day_id', 'item/0', 'title', 'Doors', 'starts_at_local', '19:00'),
     'approved');

  select count(*) into written from public.apply_changeset(cs);
  insert into _results values ('Apply writes every approved item', '2 written', written || ' written');

  select ci.applied_id into new_day
    from public.changeset_item ci where ci.changeset_id = cs and ci.sort_order = 0;

  insert into _results
  select 'Apply sets the Day''s Tour from the Source', tour_a::text, d.tour_id::text
  from public.day d where d.id = new_day;

  insert into _results
  select 'Apply writes provenance on a create', src::text, coalesce(d.source_id::text, 'null')
  from public.day d where d.id = new_day;

  select e.day_id into new_event_day
    from public.event e
    join public.changeset_item ci on ci.applied_id = e.id
   where ci.changeset_id = cs and ci.sort_order = 1;

  insert into _results values
    ('item/0 resolves to what item 0 wrote', new_day::text, coalesce(new_event_day::text, 'null'));

  insert into _results
  select 'Apply closes the Changeset', 'applied at a time',
         c.status::text || (case when c.applied_at is null then ' at no time' else ' at a time' end)
  from public.changeset c where c.id = cs;

  -- ...and a second press has nothing left to do. The `for update` in the function is what makes
  -- this true for two admins at once as well; this is the sequential half of it.
  begin
    perform public.apply_changeset(cs);
    outcome := 'accepted';
  exception when object_not_in_prerequisite_state then outcome := 'refused';
  end;
  insert into _results values ('Applying an applied Changeset', 'refused', outcome);

  /*
   * AN UNDECIDED ITEM STOPS THE WHOLE THING, which is a product decision rather than a technical
   * one — see the function. Writing the approved half and closing the Changeset would leave the
   * undecided items unreachable forever, so the reader would have lost proposals they had not read
   * yet without being told. REJECT ALL on the review screen is how the queue gets finished.
   */
  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, tour_a, 'text', 'Half-read advance') returning id into src;
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, proposed, status)
  values
    (org_a, cs, 0, 'create', 'venue', jsonb_build_object('name', 'The Undecided'), 'approved'),
    (org_a, cs, 1, 'create', 'venue', jsonb_build_object('name', 'Not read yet'), 'proposed');

  begin
    perform public.apply_changeset(cs);
    outcome := 'accepted';
  exception when object_not_in_prerequisite_state then outcome := 'refused';
  end;
  insert into _results values ('Apply with an item still undecided', 'refused', outcome);

  insert into _results
  select 'Nothing is written by a refused apply', '0 venues', count(*)::text || ' venues'
  from public.venue where name in ('The Undecided', 'Not read yet');

  -- Everything rejected is not an apply. It is a Changeset somebody read and turned down, and
  -- `changeset_status` spends a different word on that.
  update public.changeset_item set status = 'rejected' where changeset_id = cs;
  begin
    perform public.apply_changeset(cs);
    outcome := 'accepted';
  exception when object_not_in_prerequisite_state then outcome := 'refused';
  end;
  insert into _results values ('Apply with nothing approved', 'refused', outcome);

  /*
   * A FORWARD REFERENCE TO AN ITEM THE READER REJECTED. M2-05 draws this as a caveat on the
   * dependent card, which is the right place to catch it and is also a place it can be scrolled
   * past — the two cards are frequently not on screen together. Here it cannot be.
   */
  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, tour_a, 'text', 'Advance with a dependency') returning id into src;
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, proposed, status)
  values
    (org_a, cs, 0, 'create', 'day', jsonb_build_object('date', '2026-09-12'), 'rejected'),
    (org_a, cs, 1, 'create', 'event',
     jsonb_build_object('day_id', 'item/0', 'title', 'Orphan'), 'approved');

  begin
    perform public.apply_changeset(cs);
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Apply resolves item/n against a rejected item', 'refused', outcome);

  /*
   * A TARGET DELETED BETWEEN THE PROPOSAL AND THE APPLY. M2-01 predicted it in as many words:
   * `changeset_item.target_id` has no foreign key, because `target` decides the table, so nothing
   * stops the row going away. Refusing is the decision — an approved item that silently landed
   * nowhere is the one outcome nobody would go looking for.
   */
  insert into public.day (organization_id, tour_id, date, timezone)
    values (org_a, tour_a, date '2026-09-13', 'America/Los_Angeles') returning id into doomed;
  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, tour_a, 'text', 'Advance for a deleted Day') returning id into src;
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, target_id, proposed, status)
  values (org_a, cs, 0, 'update', 'day', doomed, jsonb_build_object('day_type', 'off'), 'approved');

  delete from public.day where id = doomed;

  begin
    perform public.apply_changeset(cs);
    outcome := 'accepted';
  exception when no_data_found then outcome := 'refused';
  end;
  insert into _results values ('Apply against a deleted target', 'refused', outcome);

  /*
   * A COLUMN THE TARGET TABLE DOES NOT HAVE. `extract.ts`'s strict schema cannot produce one, and
   * `authenticated` holds an insert grant on `changeset_item`, so this is what stands between a
   * hand-written proposal and a dynamic statement naming an identifier nobody checked.
   */
  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, tour_a, 'text', 'Advance naming nothing') returning id into src;
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, target_id, proposed, status)
  values (org_a, cs, 0, 'update', 'day', day_a, jsonb_build_object('colour', 'blue'), 'approved');

  begin
    perform public.apply_changeset(cs);
    outcome := 'accepted';
  exception when undefined_column then outcome := 'refused';
  end;
  insert into _results values ('Apply of a column that does not exist', 'refused', outcome);

  /*
   * AN UPDATE LEAVES `source_id` ALONE, which is the judgement in this function most worth being
   * able to change your mind about. M2-01 gives null a meaning — "a human put this here" — and
   * overwriting it on a partial edit destroys that for the other nine fields of the row. The exact
   * record of an edit is `changeset_item.applied_id`, which is not lossy.
   */
  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, tour_a, 'text', 'Advance editing a hand-typed Day') returning id into src;
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, target_id, proposed, status)
  values (org_a, cs, 0, 'update', 'day', day_a, jsonb_build_object('city', 'Big Sur'), 'approved');

  perform public.apply_changeset(cs);

  insert into _results
  select 'Apply of an update leaves provenance alone', 'null · Big Sur',
         coalesce(d.source_id::text, 'null') || ' · ' || coalesce(d.city, 'null')
  from public.day d where d.id = day_a;

  insert into _results
  select 'An update records what it edited', day_a::text, coalesce(ci.applied_id::text, 'null')
  from public.changeset_item ci where ci.changeset_id = cs and ci.sort_order = 0;

  /*
   * THE FOUR BELOW WERE REFUSALS NOTHING ASSERTED, found by PR #49's review reading the function
   * against the suite rather than by anything failing. Each one could be deleted from
   * `apply_changeset` and every other assertion here would still pass.
   */

  -- A stamped item under a still-proposed Changeset cannot come from this function, which closes
  -- the Changeset in the same transaction that stamps them. It can come from a hand-written row —
  -- `authenticated` holds an insert grant on `changeset_item` — and applying on top of one writes
  -- the same record twice.
  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, tour_a, 'text', 'Advance already half-written') returning id into src;
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, proposed, status,
     applied_at, applied_id)
  values (org_a, cs, 0, 'create', 'venue', jsonb_build_object('name', 'Written Once'),
          'approved', now(), gen_random_uuid());

  begin
    perform public.apply_changeset(cs);
    outcome := 'accepted';
  exception when object_not_in_prerequisite_state then outcome := 'refused';
  end;
  insert into _results values ('Apply over an already-written item', 'refused', outcome);

  -- An item proposing nothing. `changeset_item_proposed_is_object` allows `{}` and M2-05 renders
  -- it as "This proposes no fields", so it only breaks here: the column list comes out NULL and
  -- `format` emits `update public.day set () = (select  from …)`, a bare `42601` the screen cannot
  -- explain. Refused by name instead.
  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, tour_a, 'text', 'Advance proposing nothing') returning id into src;
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, target_id, proposed, status)
  values (org_a, cs, 0, 'update', 'day', day_a, '{}'::jsonb, 'approved');

  begin
    perform public.apply_changeset(cs);
    outcome := 'accepted';
  exception when invalid_parameter_value then outcome := 'refused';
  end;
  insert into _results values ('Apply of an item proposing nothing', 'refused', outcome);

  /*
   * A CREATE ON A TABLE WITH NO `tour_id`, which nothing else here reaches. `apply_changeset` adds
   * `tour_id` by asking whether the table has the column rather than by naming `day` — a rule that
   * survives a ninth target — and every successful create in these suites until now was a `day` or
   * an `event`, so the false branch of that test was never taken end to end. A Person is
   * organization-scoped and outlives any Tour, so a `tour_id` on one would not compile.
   */
  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, tour_a, 'text', 'Advance naming a promoter') returning id into src;
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, proposed, status)
  values (org_a, cs, 0, 'create', 'person',
          jsonb_build_object('full_name', 'Promoter From An Advance',
                             'email', 'promoter@example.test'),
          'approved');

  perform public.apply_changeset(cs);

  insert into _results
  select 'A create on a table with no tour_id', org_a::text || ' · ' || src::text,
         p.organization_id::text || ' · ' || coalesce(p.source_id::text, 'null')
  from public.person p where p.full_name = 'Promoter From An Advance';

  /*
   * `create_changeset`'s two array guards, asserted on the MESSAGE rather than on the condition,
   * and that correction is worth more than the assertions.
   *
   * Written the obvious way first — catch `invalid_parameter_value`, expect 'refused' — both
   * passed, and then deleting the `p_items` guard from the function left them passing. Postgres
   * refuses a non-array on its own two statements later: `jsonb_array_elements` on an object is
   * `22023 cannot extract elements from an object`, which is the same condition, and a bad
   * `p_refused` meets `changeset_refused_is_array` instead. So the guards add no refusal at all —
   * inside a function every path rolls the whole thing back — and what they add is a sentence a
   * caller can act on. That is the thing to assert, so these read the message.
   */
  begin
    perform public.create_changeset(src, '{}'::jsonb);
    outcome := 'accepted';
  exception when others then outcome := sqlerrm;
  end;
  insert into _results values ('Opening a Changeset with items that are not an array',
                               'Items must be a JSON array', outcome);

  begin
    perform public.create_changeset(src, '[]'::jsonb, '"nope"'::jsonb);
    outcome := 'accepted';
  exception when others then outcome := sqlerrm;
  end;
  insert into _results values ('Opening a Changeset with refusals that are not an array',
                               'Refusals must be a JSON array', outcome);

  /*
   * M2-65's second slice: an item that does not say whether the extraction was unsure of it is
   * stored as unsure, so it asks for a look rather than going with the set unseen. Not refused: that
   * left no safe deploy order (PR #92's review). Mutation: `coalesce(…, false)` in
   * `create_changeset` answered 'false'.
   */
  declare
    made uuid;
  begin
    made := public.create_changeset(src, jsonb_build_array(jsonb_build_object(
      'sort_order', 0, 'operation', 'create', 'target', 'venue',
      'proposed', jsonb_build_object('name', 'Said Nothing'))));
    select ci.unsure::text into outcome from public.changeset_item ci where ci.changeset_id = made;
    delete from public.changeset where id = made;
  end;
  insert into _results values ('An item that does not say whether it is unsure', 'true', outcome);

  declare
    made uuid;
  begin
    made := public.create_changeset(src, jsonb_build_array(jsonb_build_object(
      'sort_order', 0, 'operation', 'create', 'target', 'venue', 'unsure', true,
      'source_quote', 'Load in at the Hall', 'proposed', jsonb_build_object('name', 'The Hall'))));
    select ci.unsure::text || ' · ' || ci.source_quote into outcome
      from public.changeset_item ci where ci.changeset_id = made;
    delete from public.changeset where id = made;
  end;
  insert into _results values ('An item keeps its doubt and its quote',
                               'true · Load in at the Hall', outcome);

  /*
   * M2-84: what the extraction left out for want of a Day is kept on the Changeset, and an empty
   * list when the caller does not pass one, so code from before the column still writes. Mutation:
   * dropping `unplaced` from the function's insert answered '0 · 0'.
   */
  declare
    made uuid;
    bare uuid;
  begin
    made := public.create_changeset(src, '[]'::jsonb, '[]'::jsonb,
                                    array['soundcheck tomorrow at 4:30']);
    bare := public.create_changeset(src, '[]'::jsonb);
    select (select pg_catalog.cardinality(c.unplaced) from public.changeset c where c.id = made)::text
           || ' · ' ||
           (select pg_catalog.cardinality(c.unplaced) from public.changeset c where c.id = bare)::text
      into outcome;
    delete from public.changeset where id in (made, bare);
  end;
  insert into _results values ('A Changeset keeps what was left out for want of a Day',
                               '1 · 0', outcome);

  -- `changeset_unplaced_size`: twenty entries, which `unplacedOf` in `extract.ts` cuts to.
  begin
    perform public.create_changeset(src, '[]'::jsonb, '[]'::jsonb,
                                    array(select 'x' from pg_catalog.generate_series(1, 21)));
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('A Changeset leaving out more than twenty things', 'refused',
                               outcome);
end;
$$;

-- Approving a Changeset as a set (M2-65) -----------------------------------------------------------
-- `public.approve_and_apply_changeset` approves the items it is handed and applies, in one
-- transaction. The review screen hands it the routine items and decides the must-look ones one by
-- one, so the case that matters is a must-look item left undecided: the apply refuses, and the
-- approvals it made first have to go with the refusal rather than stay behind on a screen that just
-- showed an error.

do $$
declare
  org_a   uuid := (select v from _fx where k = 'org_a');
  tour_a  uuid := (select v from _fx where k = 'tour_a');
  src     uuid;
  cs      uuid;
  other   uuid;
  looked  uuid;
  routine uuid;
  stray   uuid;
  written integer;
  outcome text;
begin
  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, tour_a, 'text', 'Advance approved as a set') returning id into src;
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, proposed, status)
  values (org_a, cs, 0, 'create', 'venue', jsonb_build_object('name', 'Set Needs A Look'), 'proposed')
  returning id into looked;
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, proposed, status)
  values (org_a, cs, 1, 'create', 'venue', jsonb_build_object('name', 'Set Routine'), 'proposed')
  returning id into routine;

  -- An item on another Changeset, named in the call: it must not be approved by it.
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into other;
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, proposed, status)
  values (org_a, other, 0, 'create', 'venue', jsonb_build_object('name', 'Set Stray'), 'proposed')
  returning id into stray;

  begin
    perform public.approve_and_apply_changeset(cs, array[routine, stray]);
    outcome := 'accepted';
  exception when object_not_in_prerequisite_state then outcome := 'refused';
  end;
  insert into _results values ('Set approval with a must-look item undecided', 'refused', outcome);

  insert into _results
  select 'A refused set approval approves nothing', 'proposed', ci.status::text
  from public.changeset_item ci where ci.id = routine;

  insert into _results
  select 'A refused set approval writes nothing', '0 venues', count(*)::text || ' venues'
  from public.venue where name in ('Set Needs A Look', 'Set Routine');

  -- The look happens, and the set goes.
  update public.changeset_item set status = 'approved' where id = looked;
  select public.approve_and_apply_changeset(cs, array[routine, stray]) into written;
  insert into _results values ('Set approval writes the looked-at and the routine', '2 written',
    written || ' written');

  insert into _results
  select 'Set approval leaves another Changeset''s item alone', 'proposed', ci.status::text
  from public.changeset_item ci where ci.id = stray;
end;
$$;

-- M2-52: lower bounds on the integer columns extraction can write ---------------------------------
-- Each bound is asserted at its edge from both sides — the first refused value and the last
-- accepted one — because a single "0 is refused" case passes a CHECK written one off (`> 1`,
-- `>= 2`) just as well as the right one. The last case goes through `apply_changeset`, which is the
-- writer the constraint exists for: a proposal the model wrote, approved by a human, refused here
-- rather than stored.

do $$
declare
  org_a   uuid := (select v from _fx where k = 'org_a');
  tour_a  uuid := (select v from _fx where k = 'tour_a');
  day_a   uuid := (select v from _fx where k = 'day_a');
  accom_a uuid := (select v from _fx where k = 'accom_a');
  src     uuid;
  cs      uuid;
  outcome text;
begin
  begin
    insert into public.venue (organization_id, name, capacity) values (org_a, 'Empty Room', 0);
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('A venue capacity of 0', 'refused', outcome);

  begin
    insert into public.venue (organization_id, name, capacity) values (org_a, 'One Seat', 1);
    outcome := 'accepted';
  exception when others then outcome := 'raised ' || sqlstate;
  end;
  insert into _results values ('A venue capacity of 1', 'accepted', outcome);

  begin
    insert into public.accommodation_booking (organization_id, day_id, accommodation_id, room_count)
      values (org_a, day_a, accom_a, 0);
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('A booking room_count of 0', 'refused', outcome);

  begin
    insert into public.accommodation_booking (organization_id, day_id, accommodation_id, room_count)
      values (org_a, day_a, accom_a, 1);
    outcome := 'accepted';
  exception when others then outcome := 'raised ' || sqlstate;
  end;
  insert into _results values ('A booking room_count of 1', 'accepted', outcome);

  begin
    insert into public.event (organization_id, day_id, title, sort_order)
      values (org_a, day_a, 'Before Everything', -1);
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('An event sort_order of -1', 'refused', outcome);

  begin
    insert into public.event (organization_id, day_id, title, sort_order)
      values (org_a, day_a, 'First', 0);
    outcome := 'accepted';
  exception when others then outcome := 'raised ' || sqlstate;
  end;
  insert into _results values ('An event sort_order of 0', 'accepted', outcome);

  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, tour_a, 'text', 'Advance with an empty room') returning id into src;
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, proposed, status)
  values (org_a, cs, 0, 'create', 'venue',
          jsonb_build_object('name', 'Proposed Empty Room', 'capacity', 0), 'approved');

  begin
    perform public.apply_changeset(cs);
    outcome := 'applied';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Applying a proposed venue capacity of 0', 'refused', outcome);
end;
$$;

-- M2-34: a Tour keeps at least one admin ----------------------------------------------------------
-- `private.tour_keeps_an_admin` refuses, with SQLSTATE MT001, an UPDATE or DELETE on `tour_person`
-- that leaves a Tour with no admin, and lets a Tour or an organization being deleted take its
-- memberships with it. Every refusal below has an accepted twin one fact away. Without the twins,
-- a trigger that refused every admin row, or every delete, would pass the refusals. The race
-- itself needs two sessions and cannot be asserted here; the migration says how it was measured.
--
-- Its own organization, because the last two cases delete it and the fixtures above must survive.

do $$
declare
  org_c  uuid;
  act_c  uuid;
  tour_c uuid;
  tour_d uuid;
  p1 uuid; p2 uuid; p3 uuid; p4 uuid; p5 uuid;
  m1 uuid; m2 uuid; m3 uuid; m4 uuid;
  outcome text;
  n integer;
begin
  insert into public.organization (name) values ('Admin Org C') returning id into org_c;
  insert into public.act (organization_id, name) values (org_c, 'Act C') returning id into act_c;
  insert into public.tour (organization_id, act_id, name)
    values (org_c, act_c, 'Tour C') returning id into tour_c;
  insert into public.tour (organization_id, act_id, name)
    values (org_c, act_c, 'Tour D') returning id into tour_d;
  insert into public.person (organization_id, full_name) values (org_c, 'Admin One') returning id into p1;
  insert into public.person (organization_id, full_name) values (org_c, 'Admin Two') returning id into p2;
  insert into public.person (organization_id, full_name) values (org_c, 'Member Three') returning id into p3;
  insert into public.person (organization_id, full_name) values (org_c, 'Admin Four') returning id into p4;
  insert into public.person (organization_id, full_name) values (org_c, 'Admin Five') returning id into p5;

  -- One admin and one member on Tour C.
  insert into public.tour_person (organization_id, tour_id, person_id, role, access)
    values (org_c, tour_c, p1, 'tour manager', 'admin') returning id into m1;
  insert into public.tour_person (organization_id, tour_id, person_id, access)
    values (org_c, tour_c, p3, 'member') returning id into m3;

  begin
    update public.tour_person set access = 'member' where id = m1;
    outcome := 'accepted';
  exception when sqlstate 'MT001' then outcome := 'refused';
  end;
  insert into _results values ('The only admin demoted', 'refused', outcome);

  begin
    delete from public.tour_person where id = m1;
    outcome := 'accepted';
  exception when sqlstate 'MT001' then outcome := 'refused';
  end;
  insert into _results values ('The only admin removed from the Tour', 'refused', outcome);

  begin
    update public.tour_person set tour_id = tour_d where id = m1;
    outcome := 'accepted';
  exception when sqlstate 'MT001' then outcome := 'refused';
  end;
  insert into _results values ('The only admin moved to another Tour', 'refused', outcome);

  begin
    delete from public.person where id = p1;
    outcome := 'accepted';
  exception when sqlstate 'MT001' then outcome := 'refused';
  end;
  insert into _results values ('The only admin''s Person deleted', 'refused', outcome);

  -- Accepted: the same row, a change that keeps it an admin; and a member leaving.
  begin
    update public.tour_person set role = 'production manager' where id = m1;
    outcome := 'accepted';
  exception when others then outcome := 'raised ' || sqlstate;
  end;
  insert into _results values ('The only admin''s role text changed', 'accepted', outcome);

  begin
    delete from public.tour_person where id = m3;
    outcome := 'accepted';
  exception when others then outcome := 'raised ' || sqlstate;
  end;
  insert into _results values ('A member removed while one admin remains', 'accepted', outcome);

  -- A second admin, and then either may go, but not both in one statement. Each refusal above has
  -- its twin here: the same write, with a second admin left behind. Without these, a trigger that
  -- refused every admin DELETE or every move passes the block (measured, PR #14's review).
  insert into public.tour_person (organization_id, tour_id, person_id, access)
    values (org_c, tour_c, p2, 'admin') returning id into m2;

  begin
    delete from public.tour_person where id in (m1, m2);
    outcome := 'accepted';
  exception when sqlstate 'MT001' then outcome := 'refused';
  end;
  insert into _results values ('Both admins removed in one statement', 'refused', outcome);

  begin
    delete from public.tour_person where id = m2;
    outcome := 'accepted';
  exception when others then outcome := 'raised ' || sqlstate;
  end;
  insert into _results values ('One of two admins removed from the Tour', 'accepted', outcome);

  insert into public.tour_person (organization_id, tour_id, person_id, access)
    values (org_c, tour_c, p4, 'admin') returning id into m4;
  begin
    update public.tour_person set tour_id = tour_d where id = m4;
    outcome := 'accepted';
  exception when others then outcome := 'raised ' || sqlstate;
  end;
  insert into _results values ('One of two admins moved to another Tour', 'accepted', outcome);

  insert into public.tour_person (organization_id, tour_id, person_id, access)
    values (org_c, tour_c, p5, 'admin');
  begin
    delete from public.person where id = p5;
    outcome := 'accepted';
  exception when others then outcome := 'raised ' || sqlstate;
  end;
  insert into _results values ('The Person of one of two admins deleted', 'accepted', outcome);

  -- p2 back on Tour C as its second admin. `on conflict`, because if the trigger wrongly refused the
  -- removal above, p2 never left, and the block must still run to report which case went red.
  insert into public.tour_person (organization_id, tour_id, person_id, access)
    values (org_c, tour_c, p2, 'admin')
    on conflict (tour_id, person_id) do update set access = 'admin'
    returning id into m2;

  begin
    update public.tour_person set access = 'member' where id = m1;
    outcome := 'accepted';
  exception when others then outcome := 'raised ' || sqlstate;
  end;
  insert into _results values ('One of two admins demoted', 'accepted', outcome);

  -- Teardown is not refused. Tour C now has one admin (m2); deleting the Tour takes it.
  begin
    delete from public.tour where id = tour_c;
    select count(*) into n from public.tour_person where tour_id = tour_c;
    outcome := n || ' memberships left';
  exception when others then outcome := 'raised ' || sqlstate;
  end;
  insert into _results values ('Deleting a Tour with one admin', '0 memberships left', outcome);

  -- And the organization, which reaches tour_person along three paths: directly, through `tour`
  -- and through `person`. Tour D has a sole admin from the move above. It is given one again here
  -- in case that move was refused, which a broken trigger would do. p2 and not p1: without the
  -- trigger, the Person-deleted case above would have taken p1.
  insert into public.tour_person (organization_id, tour_id, person_id, access)
    values (org_c, tour_d, p2, 'admin')
    on conflict (tour_id, person_id) do nothing;
  begin
    delete from public.organization where id = org_c;
    select count(*) into n from public.tour_person where organization_id = org_c;
    outcome := n || ' memberships left';
  exception when others then outcome := 'raised ' || sqlstate;
  end;
  insert into _results values ('Deleting an organization with a sole-admin Tour',
                               '0 memberships left', outcome);
end;
$$;

-- M2-58: a stored time zone is a region name ------------------------------------------------------
-- Every one of the six columns, each with a value refused and one accepted, written as an UPDATE
-- that has to match exactly one row. Without that count a refused case would pass against a row
-- that was never there. Then the pattern's corners on one column, because they are the same CHECK
-- on all six. Then the two consequences that are not a pattern: a Day with no zone is refused now
-- that `'UTC'` is no longer its default, and the writer the constraint exists for, `apply_changeset`.

do $$
declare
  org_a   uuid := (select v from _fx where k = 'org_a');
  tour_a  uuid := (select v from _fx where k = 'tour_a');
  day_a   uuid := (select v from _fx where k = 'day_a');
  accom_a uuid := (select v from _fx where k = 'accom_a');
  ven     uuid;
  ev      uuid;
  tr      uuid;
  src     uuid;
  cs      uuid;
  n       integer;
  outcome text;
  t       record;
  c       record;
begin
  -- `venue_a` is deleted by the `on delete set null` block above, so this one is its own.
  insert into public.venue (organization_id, name) values (org_a, 'Zone Venue') returning id into ven;
  insert into public.event (organization_id, day_id, title)
    values (org_a, day_a, 'Zone Check') returning id into ev;
  insert into public.travel (organization_id, day_id) values (org_a, day_a) returning id into tr;

  for t in
    select * from (values
      ('day', 'timezone', day_a), ('event', 'timezone', ev), ('venue', 'timezone', ven),
      ('accommodation', 'timezone', accom_a), ('travel', 'depart_timezone', tr),
      ('travel', 'arrive_timezone', tr)
    ) as x (tbl, col, id)
  loop
    for c in
      select * from (values ('EST', 'refused'), ('America/New_York', 'accepted')) as y (val, expected)
    loop
      begin
        execute format('update public.%I set %I = $1 where id = $2', t.tbl, t.col) using c.val, t.id;
        get diagnostics n = row_count;
        outcome := case when n = 1 then 'accepted' else 'matched ' || n || ' rows' end;
      exception when check_violation then outcome := 'refused';
      end;
      insert into _results values (format('%s.%s = %L', t.tbl, t.col, c.val), c.expected, outcome);
    end loop;
  end loop;

  for c in
    select * from (values
      ('UTC', 'refused'), ('Etc/GMT+5', 'refused'), ('SystemV/EST5', 'refused'),
      ('etc/utc', 'refused'), ('Japan', 'refused'), ('+05:00', 'refused'), ('', 'refused'),
      (' America/New_York', 'refused'), ('america/los_angeles', 'accepted'),
      ('America/Argentina/Buenos_Aires', 'accepted'), ('America/Port-au-Prince', 'accepted'),
      ('Etcetera/X', 'accepted'), (null, 'accepted')
    ) as y (val, expected)
  loop
    begin
      update public.venue set timezone = c.val where id = ven;
      get diagnostics n = row_count;
      outcome := case when n = 1 then 'accepted' else 'matched ' || n || ' rows' end;
    exception when check_violation then outcome := 'refused';
    end;
    insert into _results values (format('venue.timezone = %L', c.val), c.expected, outcome);
  end loop;

  begin
    insert into public.day (organization_id, tour_id, date) values (org_a, tour_a, date '2026-10-01');
    outcome := 'accepted';
  exception when not_null_violation then outcome := 'refused';
  end;
  insert into _results values ('A Day with no zone, now that UTC is not its default', 'refused', outcome);

  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, tour_a, 'text', 'Advance at 8:00 AM EST') returning id into src;
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, proposed, status)
  values (org_a, cs, 0, 'create', 'venue',
          jsonb_build_object('name', 'Proposed Eastern Room', 'timezone', 'EST'), 'approved');

  begin
    perform public.apply_changeset(cs);
    outcome := 'applied';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Applying a proposed venue zone of EST', 'refused', outcome);
end;
$$;

-- Report -----------------------------------------------------------------------------------------

-- Revising a Changeset from a Correction (M2-64) ----------------------------------------------
-- `public.revise_changeset` and `public.undo_revision`, as the table owner, so these are about
-- their logic and not about who may call them (`rls.sql` asks that). Each assertion is aimed at a
-- way the logic could be wrong: carrying no decisions, carrying them by position rather than by
-- value, revising a closed card, two live revisions of one version, and an undo that loses the
-- decisions it exists to put back.

do $$
declare
  org_a   uuid := (select v from _fx where k = 'org_a');
  tour_a  uuid := (select v from _fx where k = 'tour_a');
  person_a uuid := (select id from public.person where organization_id = org_a limit 1);
  src     uuid;
  other   uuid;
  cs      uuid;
  rev     uuid;
  rev2    uuid;
  corr    uuid;
  corr2   uuid;
  back    uuid;
  got     text;
  outcome text;
begin
  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, tour_a, 'text', 'Set 21:00, doors 19:00, catering 18:00.') returning id into src;
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;

  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, proposed, status)
  values
    (org_a, cs, 0, 'create', 'event',
     jsonb_build_object('title', 'Set', 'starts_at_local', '21:00'), 'approved'),
    (org_a, cs, 1, 'create', 'event',
     jsonb_build_object('title', 'Doors', 'starts_at_local', '19:00'), 'rejected'),
    (org_a, cs, 2, 'create', 'event',
     jsonb_build_object('title', 'Catering', 'starts_at_local', '18:00'), 'proposed');

  insert into public.correction (organization_id, tour_id, source_id, content, created_by)
    values (org_a, tour_a, src, 'doors at 19:30', person_a) returning id into corr;
  -- The card the trigger writes in the product. As the owner there is no session, so it is written
  -- here; `revise_changeset` and `undo_revision` refuse a Correction with no card (rls.sql).
  insert into public.thread_message (organization_id, tour_id, person_id, kind, correction_id)
    values (org_a, tour_a, person_a, 'correction', corr);

  -- The Set comes back identical with its keys in another order, the Doors come back changed and
  -- in a different position, and a Merch item is new.
  select public.revise_changeset(cs, corr, jsonb_build_array(
    jsonb_build_object('unsure', false, 'sort_order', 0, 'operation', 'create', 'target', 'event',
      'proposed', jsonb_build_object('starts_at_local', '21:00', 'title', 'Set')),
    jsonb_build_object('unsure', false, 'sort_order', 1, 'operation', 'create', 'target', 'event',
      'proposed', jsonb_build_object('title', 'Merch', 'starts_at_local', '18:30')),
    jsonb_build_object('unsure', false, 'sort_order', 2, 'operation', 'create', 'target', 'event',
      'proposed', jsonb_build_object('title', 'Doors', 'starts_at_local', '19:30'))
  )) into rev;

  select string_agg(ci.proposed ->> 'title' || '=' || ci.status, ', ' order by ci.sort_order)
    into got from public.changeset_item ci where ci.changeset_id = rev;
  insert into _results values (
    'Revision carries a decision only onto an identical item',
    'Set=approved, Merch=proposed, Doors=proposed', got);

  select c.status || ', ' || string_agg(ci.status::text, ' ' order by ci.sort_order)
    into got
    from public.changeset c join public.changeset_item ci on ci.changeset_id = c.id
   where c.id = cs group by c.status;
  -- A Correction spent twice: the live revision already holds it.
  begin
    perform public.revise_changeset(rev, corr, '[]'::jsonb);
    outcome := 'accepted';
  exception when unique_violation then outcome := 'refused';
  end;
  insert into _results values ('One Correction revising twice', 'refused', outcome);

  insert into _results values (
    'The version a revision replaces is kept with its decisions',
    'superseded, approved rejected proposed', got);

  begin
    perform public.revise_changeset(cs, corr, '[]'::jsonb);
    outcome := 'accepted';
  exception when object_not_in_prerequisite_state then outcome := 'refused';
  end;
  insert into _results values ('Revising a version that is not pending', 'refused', outcome);

  begin
    perform public.apply_changeset(cs);
    outcome := 'accepted';
  exception when others then outcome := 'refused';
  end;
  insert into _results values ('Applying a superseded version', 'refused', outcome);

  begin
    insert into public.changeset (organization_id, source_id, revises_id, correction_id)
      values (org_a, src, cs, corr);
    outcome := 'accepted';
  exception when unique_violation then outcome := 'refused';
  end;
  insert into _results values ('A second live revision of one version', 'refused', outcome);

  -- Undo: the revision is undone and the version it replaced is pending again, decisions intact.
  select public.undo_revision(rev) into back;

  select (select status::text from public.changeset where id = rev) || ', ' ||
         c.status || ', ' || string_agg(ci.status::text, ' ' order by ci.sort_order)
    into got
    from public.changeset c join public.changeset_item ci on ci.changeset_id = c.id
   where c.id = back and back = cs group by c.status;
  insert into _results values (
    'Undo puts the replaced version back with its decisions',
    'undone, proposed, approved rejected proposed', got);

  begin
    perform public.undo_revision(rev);
    outcome := 'accepted';
  exception when object_not_in_prerequisite_state then outcome := 'refused';
  end;
  insert into _results values ('Undoing a revision twice', 'refused', outcome);

  begin
    perform public.undo_revision(cs);
    outcome := 'accepted';
  exception when object_not_in_prerequisite_state then outcome := 'refused';
  end;
  insert into _results values ('Undoing a version no Correction made', 'refused', outcome);

  -- After an undo the version can be corrected again: the undone revision is not live.
  insert into public.correction (organization_id, tour_id, source_id, content, created_by)
    values (org_a, tour_a, src, 'doors at 19:15', person_a) returning id into corr2;
  insert into public.thread_message (organization_id, tour_id, person_id, kind, correction_id)
    values (org_a, tour_a, person_a, 'correction', corr2);
  begin
    select public.revise_changeset(cs, corr2, '[]'::jsonb) into rev2;
    outcome := 'accepted';
  exception when others then outcome := 'refused';
  end;
  insert into _results values ('Correcting again after an undo', 'accepted', outcome);

  -- The shape: a revision names both its version and its Correction, only a revision is undone,
  -- and its Correction is on its own Source.
  begin
    insert into public.changeset (organization_id, source_id, revises_id)
      values (org_a, src, rev2);
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('A revision with no Correction', 'refused', outcome);

  begin
    insert into public.changeset (organization_id, source_id, status)
      values (org_a, src, 'undone');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('An undone Changeset that revised nothing', 'refused', outcome);

  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, tour_a, 'text', 'Another advance') returning id into other;
  -- A Correction of its own on the other Source, so the only key this can trip is `revises_id`'s.
  insert into public.correction (organization_id, tour_id, source_id, content, created_by)
    values (org_a, tour_a, other, 'not this one', person_a) returning id into corr;
  begin
    insert into public.changeset (organization_id, source_id, revises_id, correction_id)
      values (org_a, other, rev2, corr);
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('A revision of another Source''s Changeset', 'refused', outcome);

  begin
    insert into public.thread_message (organization_id, tour_id, person_id, kind)
      values (org_a, tour_a, person_a, 'correction');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('Thread Correction card with no Correction', 'refused', outcome);

  -- A question carries its answer and nothing else does (M2-68).
  begin
    insert into public.thread_message (organization_id, tour_id, person_id, kind, content)
      values (org_a, tour_a, person_a, 'question', 'soundcheck?');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('A question with no answer', 'refused', outcome);

  begin
    insert into public.thread_message
      (organization_id, tour_id, person_id, kind, content, about_message_id, answer, answered_as, cites)
      select org_a, tour_a, person_a, 'clarification', 'make it 6pm', m.id, 'At 18:00.', 'answer', '[]'
        from public.thread_message m where m.person_id = person_a limit 1;
    outcome := case when found then 'accepted' else 'no card to ask about' end;
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('A clarifying question carrying an answer', 'refused', outcome);

  -- Since M2-68's second slice a clarifying question may be about no card, and still only it may be
  -- about one.
  begin
    insert into public.thread_message (organization_id, tour_id, person_id, kind, content)
      values (org_a, tour_a, person_a, 'clarification', 'soundcheck on the 4th');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('A clarifying question about no card', 'accepted', outcome);

  begin
    insert into public.thread_message
      (organization_id, tour_id, person_id, kind, content, about_message_id, answer, answered_as, cites)
      select org_a, tour_a, person_a, 'question', 'soundcheck?', m.id, 'At 16:00.', 'answer', '[]'
        from public.thread_message m where m.person_id = person_a limit 1;
    outcome := case when found then 'accepted' else 'no card to be about' end;
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('A question about a card', 'refused', outcome);

  begin
    insert into public.thread_message
      (organization_id, tour_id, person_id, kind, content, answer, answered_as, cites)
      values (org_a, tour_a, person_a, 'question', 'soundcheck?', 'At 16:00.', 'guessed', '[]');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('A question answered as something else', 'refused', outcome);

  begin
    insert into public.thread_message
      (organization_id, tour_id, person_id, kind, content, answer, answered_as, cites)
      values (org_a, tour_a, person_a, 'question', 'soundcheck?', 'At 16:00.', 'answer', '{}');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('A question whose cites are not a list', 'refused', outcome);

  begin
    insert into public.thread_message
      (organization_id, tour_id, person_id, kind, content, answer, answered_as, cites)
      values (org_a, tour_a, person_a, 'question', 'soundcheck?', 'At 16:00.', 'answer',
              (select jsonb_agg(jsonb_build_object('label', 'x')) from generate_series(1, 21)));
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('A question citing more than twenty records', 'refused', outcome);

  begin
    insert into public.thread_message
      (organization_id, tour_id, person_id, kind, content, answer, answered_as, cites)
      values (org_a, tour_a, person_a, 'question', repeat('x', 2001), 'No.', 'not_on_tour', '[]');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('A question longer than 2,000 characters', 'refused', outcome);

  begin
    insert into public.correction (organization_id, tour_id, source_id, content)
      values (org_a, tour_a, src, '   ');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('An empty Correction', 'refused', outcome);

  -- An item naming another item by `item/<n>` never carries, because the same value can name a
  -- different record: here the Show was approved on the 5th, and the revision swaps the Days so
  -- `item/1` is the 4th (PR #87's review).
  declare
    src2 uuid; cs2 uuid; corr3 uuid; rev3 uuid;
  begin
    insert into public.source (organization_id, tour_id, kind, content)
      values (org_a, tour_a, 'text', 'Show on the 5th') returning id into src2;
    insert into public.changeset (organization_id, source_id) values (org_a, src2)
      returning id into cs2;
    insert into public.changeset_item
      (organization_id, changeset_id, sort_order, operation, target, proposed, status)
    values
      (org_a, cs2, 0, 'create', 'day', jsonb_build_object('date', '2026-09-04'), 'proposed'),
      (org_a, cs2, 1, 'create', 'day', jsonb_build_object('date', '2026-09-05'), 'proposed'),
      (org_a, cs2, 2, 'create', 'event',
       jsonb_build_object('day_id', 'item/1', 'title', 'Show'), 'approved');
    insert into public.correction (organization_id, tour_id, source_id, content, created_by)
      values (org_a, tour_a, src2, 'no, the 4th', person_a) returning id into corr3;
    insert into public.thread_message (organization_id, tour_id, person_id, kind, correction_id)
      values (org_a, tour_a, person_a, 'correction', corr3);
    select public.revise_changeset(cs2, corr3, jsonb_build_array(
      jsonb_build_object('unsure', false, 'sort_order', 0, 'operation', 'create', 'target', 'day',
        'proposed', jsonb_build_object('date', '2026-09-05')),
      jsonb_build_object('unsure', false, 'sort_order', 1, 'operation', 'create', 'target', 'day',
        'proposed', jsonb_build_object('date', '2026-09-04')),
      jsonb_build_object('unsure', false, 'sort_order', 2, 'operation', 'create', 'target', 'event',
        'proposed', jsonb_build_object('day_id', 'item/1', 'title', 'Show'))
    )) into rev3;
    select ci.status into got from public.changeset_item ci
     where ci.changeset_id = rev3 and ci.sort_order = 2;
    insert into _results values (
      'A decision does not carry onto an item naming another item', 'proposed', got);
  end;
end;
$$;

-- M3-22: a trip is held to its kind ----------------------------------------------------------------
-- ADR 0009. A Tour is `touring` or `trip`, and on a trip the database refuses every touring-only
-- value: a show, press or rehearsal Day, a Day's Venue, an Event's kind, an Act, and a Venue or Venue
-- contact written through the trip's Changeset. Each refusal is paired with the touring case that
-- must still be accepted, so a rule that refused everything would fail here too.
--
-- Each refusal was run with its rule removed and seen to go red; the PR for M3-22 lists them. The
-- fixtures are chosen so that only the rule named can refuse: the kind change sets `act_id` to match
-- the new kind, so the CHECK passes and only the trigger can say no; the moved Day is an `off` Day
-- with no Venue, so only the Event rule can refuse it. A write that should be refused and is not
-- raises `P0001` straight after, which takes it back, so a missing rule fails its own case and
-- leaves the fixtures the later cases read as they were.

do $$
declare
  org_a    uuid := (select v from _fx where k = 'org_a');
  tour_a   uuid := (select v from _fx where k = 'tour_a');
  person_a uuid := (select v from _fx where k = 'person_a');
  venue_a  uuid;
  act_a    uuid;
  trip     uuid;
  trip_day uuid;
  tour_day uuid;
  src      uuid;
  cs       uuid;
  got      text;
  outcome  text;
begin
  select t.act_id into act_a from public.tour t where t.id = tour_a;
  -- Its own, because an earlier block deletes the fixture's Venue.
  insert into public.venue (organization_id, name) values (org_a, 'Kind Venue')
    returning id into venue_a;

  -- The Tour and its Act ------------------------------------------------------------------------

  begin
    insert into public.tour (organization_id, kind, name) values (org_a, 'trip', 'Trip')
      returning id into trip;
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('A trip with no Act', 'accepted', outcome);

  begin
    insert into public.tour (organization_id, kind, act_id, name)
      values (org_a, 'trip', act_a, 'Trip with an Act');
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A trip with an Act', 'refused', outcome);

  begin
    insert into public.tour (organization_id, kind, name) values (org_a, 'touring', 'No Act');
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A touring Tour with no Act', 'refused', outcome);

  select t.kind::text into got from public.tour t where t.id = tour_a;
  insert into _results values ('A Tour that names no kind is touring', 'touring', got);

  begin
    update public.tour set kind = 'touring', act_id = act_a where id = trip;
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A trip becoming touring', 'refused', outcome);

  begin
    update public.tour set kind = 'trip', act_id = null where id = tour_a;
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A touring Tour becoming a trip', 'refused', outcome);

  -- Days --------------------------------------------------------------------------------------

  insert into public.day (organization_id, tour_id, date, day_type, timezone)
    values (org_a, trip, date '2027-03-01', 'off', 'Europe/Rome') returning id into trip_day;
  insert into public.day (organization_id, tour_id, date, day_type, timezone)
    values (org_a, tour_a, date '2027-03-05', 'show', 'Europe/Rome') returning id into tour_day;

  begin
    insert into public.day (organization_id, tour_id, date, timezone)
      values (org_a, trip, date '2027-02-01', 'Europe/Rome') returning day_type::text into got;
  exception when check_violation then got := 'refused';
  end;
  insert into _results values ('A trip''s Day that names no type', 'off', got);

  begin
    insert into public.day (organization_id, tour_id, date, timezone)
      values (org_a, tour_a, date '2027-02-01', 'Europe/Rome') returning day_type::text into got;
  exception when check_violation then got := 'refused';
  end;
  insert into _results values ('A touring Day that names no type', 'show', got);

  begin
    insert into public.day (organization_id, tour_id, date, day_type, timezone)
      values (org_a, trip, date '2027-03-02', 'travel', 'Europe/Rome');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('A trip''s travel Day', 'accepted', outcome);

  begin
    insert into public.day (organization_id, tour_id, date, day_type, timezone)
      values (org_a, trip, date '2027-03-03', 'show', 'Europe/Rome');
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A trip''s show Day', 'refused', outcome);

  begin
    insert into public.day (organization_id, tour_id, date, day_type, timezone)
      values (org_a, trip, date '2027-03-03', 'press', 'Europe/Rome');
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A trip''s press Day', 'refused', outcome);

  begin
    insert into public.day (organization_id, tour_id, date, day_type, timezone)
      values (org_a, trip, date '2027-03-03', 'rehearsal', 'Europe/Rome');
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A trip''s rehearsal Day', 'refused', outcome);

  begin
    update public.day set day_type = 'show' where id = trip_day;
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A trip''s Day edited to show', 'refused', outcome);

  begin
    insert into public.day (organization_id, tour_id, date, day_type, venue_id, timezone)
      values (org_a, tour_a, date '2027-03-04', 'press', venue_a, 'Europe/Rome');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('A touring press Day at a Venue', 'accepted', outcome);

  begin
    insert into public.day (organization_id, tour_id, date, day_type, venue_id, timezone)
      values (org_a, trip, date '2027-03-04', 'off', venue_a, 'Europe/Rome');
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A trip''s Day at a Venue', 'refused', outcome);

  begin
    update public.day set venue_id = venue_a where id = trip_day;
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A trip''s Day edited to a Venue', 'refused', outcome);

  -- Events ------------------------------------------------------------------------------------

  begin
    insert into public.event (organization_id, day_id, title, kind, starts_at_local)
      values (org_a, tour_day, 'Set', 'set', '21:00');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('A touring set', 'accepted', outcome);

  begin
    insert into public.event (organization_id, day_id, title, starts_at_local)
      values (org_a, trip_day, 'Dinner', '20:00');
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('A trip''s Event with no kind', 'accepted', outcome);

  begin
    insert into public.event (organization_id, day_id, title, kind, starts_at_local)
      values (org_a, trip_day, 'The show at 8', 'set', '20:00');
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A trip''s set', 'refused', outcome);

  begin
    insert into public.event (organization_id, day_id, title, kind, starts_at_local)
      values (org_a, trip_day, 'Check out', 'van_call', '11:00');
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A trip''s van call', 'refused', outcome);

  begin
    update public.event set kind = 'set' where day_id = trip_day;
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A trip''s Event edited to a set', 'refused', outcome);

  begin
    update public.event set day_id = trip_day where day_id = tour_day and kind = 'set';
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A touring set moved onto a trip''s Day', 'refused', outcome);

  -- The Day the set is on is made `off` first, and is on a date the trip has no Day on, so only the
  -- rule about its Events can refuse the move.
  update public.day set day_type = 'off' where id = tour_day;
  begin
    update public.day set tour_id = trip where id = tour_day;
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A touring Day with a set moved onto a trip', 'refused', outcome);

  -- Changesets --------------------------------------------------------------------------------

  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, trip, 'text', 'Trip email') returning id into src;
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;

  begin
    insert into public.changeset_item
      (organization_id, changeset_id, sort_order, operation, target, proposed)
    values (org_a, cs, 1, 'create', 'venue', jsonb_build_object('name', 'Trattoria'));
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A trip''s Changeset creating a Venue', 'refused', outcome);

  begin
    insert into public.changeset_item
      (organization_id, changeset_id, sort_order, operation, target, target_id, proposed)
    values (org_a, cs, 2, 'update', 'venue', venue_a, jsonb_build_object('name', 'Renamed'));
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A trip''s Changeset editing a Venue', 'refused', outcome);

  begin
    insert into public.changeset_item
      (organization_id, changeset_id, sort_order, operation, target, proposed)
    values (org_a, cs, 3, 'create', 'venue_person',
            jsonb_build_object('venue_id', venue_a, 'person_id', person_a));
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A trip''s Changeset creating a Venue contact', 'refused', outcome);

  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, proposed)
  values (org_a, cs, 0, 'create', 'accommodation', jsonb_build_object('name', 'Pensione'));
  begin
    update public.changeset_item set target = 'venue' where changeset_id = cs;
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('A trip''s Changeset item edited into a Venue', 'refused', outcome);

  -- The same item arriving by the other door: written on a touring Changeset, which is allowed,
  -- and then the Changeset moved onto the trip's Source.
  declare
    trip_src uuid := src;
    tour_src uuid;
    tour_cs  uuid;
  begin
    insert into public.source (organization_id, tour_id, kind, content)
      values (org_a, tour_a, 'text', 'Touring email, moved') returning id into tour_src;
    insert into public.changeset (organization_id, source_id) values (org_a, tour_src)
      returning id into tour_cs;
    insert into public.changeset_item
      (organization_id, changeset_id, sort_order, operation, target, proposed)
    values (org_a, tour_cs, 0, 'create', 'venue', jsonb_build_object('name', 'Moved Venue'));
    begin
      update public.changeset set source_id = trip_src where id = tour_cs;
      outcome := 'accepted';
      raise exception 'undo' using errcode = 'P0001';
    exception
      when check_violation then outcome := 'refused';
      when sqlstate 'P0001' then null;
    end;
  end;
  insert into _results values ('A Changeset with a Venue moved onto a trip', 'refused', outcome);

  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, tour_a, 'text', 'Touring email') returning id into src;
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;
  begin
    insert into public.changeset_item
      (organization_id, changeset_id, sort_order, operation, target, proposed)
    values (org_a, cs, 0, 'create', 'venue', jsonb_build_object('name', 'A touring Venue'));
    outcome := 'accepted';
  exception when check_violation then outcome := 'refused';
  end;
  insert into _results values ('A touring Changeset creating a Venue', 'accepted', outcome);

  -- Through `apply_changeset`, the writer this exists for: a proposal a model wrote and a human
  -- approved. A Day with no type lands as `off`; a show Day or a set takes the whole apply back.
  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, trip, 'text', 'Trip email, applied') returning id into src;
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, proposed, status)
  values (org_a, cs, 0, 'create', 'day',
          jsonb_build_object('date', '2027-03-10', 'timezone', 'Europe/Rome'), 'approved');
  begin
    perform public.apply_changeset(cs);
    select d.day_type::text into got
      from public.day d join public.changeset_item ci on ci.applied_id = d.id
     where ci.changeset_id = cs;
  exception when check_violation then got := 'refused';
  end;
  insert into _results values ('Apply writes a trip''s untyped Day as', 'off', coalesce(got, 'nothing'));

  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, trip, 'text', 'Theatre tickets') returning id into src;
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, proposed, status)
  values (org_a, cs, 0, 'create', 'day',
          jsonb_build_object('date', '2027-03-11', 'day_type', 'show', 'timezone', 'Europe/Rome'),
          'approved');
  begin
    perform public.apply_changeset(cs);
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('Apply writing a trip''s show Day', 'refused', outcome);

  insert into public.source (organization_id, tour_id, kind, content)
    values (org_a, trip, 'text', 'The show at 8') returning id into src;
  insert into public.changeset (organization_id, source_id) values (org_a, src) returning id into cs;
  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, proposed, status)
  values (org_a, cs, 0, 'create', 'event',
          jsonb_build_object('day_id', trip_day, 'title', 'Show', 'kind', 'set',
                             'starts_at_local', '20:00'),
          'approved');
  begin
    perform public.apply_changeset(cs);
    outcome := 'accepted';
    raise exception 'undo' using errcode = 'P0001';
  exception
    when check_violation then outcome := 'refused';
    when sqlstate 'P0001' then null;
  end;
  insert into _results values ('Apply writing a trip''s set', 'refused', outcome);
end;
$$;

create temporary table _report on commit drop as
select subject, expected, actual, actual = expected as ok from _results;

select subject, expected, actual, ok
from (
  select subject, expected, actual, ok from _report
  union all
  select 'SUMMARY',
         count(*) filter (where ok)::text || ' passed',
         count(*) filter (where not ok)::text || ' failed',
         count(*) filter (where not ok) = 0
  from _report
) r
where not ok or subject = 'SUMMARY'
order by ok, subject;

-- Exit non-zero when anything failed, for the same reason as the RLS suite: rows in a report do
-- not fail a build, and a gate that always goes green is not a gate.
do $$
declare
  failed int;
begin
  select count(*) into failed from _report where not ok;
  if failed > 0 then
    raise exception 'Consistency suite: % assertion(s) failed — see the report above', failed;
  end if;
end;
$$;

rollback;
