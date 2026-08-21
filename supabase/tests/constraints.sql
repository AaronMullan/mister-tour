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

  insert into public.day (organization_id, tour_id, date, venue_id)
    values (org_a, tour_a, date '2026-08-31', venue_a) returning id into day_a;
  insert into public.day (organization_id, tour_id, date)
    values (org_b, tour_b, date '2026-08-31') returning id into day_b;

  insert into _fx values
    ('org_a', org_a), ('org_b', org_b), ('act_b', act_b), ('tour_a', tour_a), ('tour_b', tour_b),
    ('venue_b', venue_b), ('accom_b', accom_b), ('person_a', person_a), ('person_b', person_b),
    ('day_a', day_a), ('day_b', day_b), ('venue_a', venue_a);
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
    insert into public.day (organization_id, tour_id, date) values (org_a, tour_b, date '2026-09-02');
    outcome := 'accepted';
  exception when foreign_key_violation then outcome := 'refused';
  end;
  insert into _results values ('Day references another org Tour', 'refused', outcome);

  begin
    insert into public.day (organization_id, tour_id, date, venue_id)
      values (org_b, tour_b, date '2026-09-03', venue_a);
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
    insert into public.day (organization_id, tour_id, date) values (org_a, (select v from _fx where k = 'tour_a'), date '2026-09-05');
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
end;
$$;

-- Report -----------------------------------------------------------------------------------------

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
