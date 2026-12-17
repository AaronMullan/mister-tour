-- The visitor Sandbox, its database half (M3-09, #9; ADR 0007).
--
-- A Sandbox is an ordinary organization holding a copy of the demo Tour, made for one anonymous
-- account by `public.create_sandbox` and deleted when it expires. RLS already keeps organizations
-- apart (ADR 0002), so nothing here filters a read. What this file adds is the handful of things an
-- organization admin may do that a stranger must not, now that every visitor is one.
--
-- WHAT CHANGES FOR A STRANGER TO BE AN ADMIN. Until now an organization admin was somebody a real
-- organization had invited, and several rules here lean on that without saying so. Three of them are
-- table policies, not functions, so refusing them in `create_share_link` and `create_person_invite`
-- alone, as ADR 0007 first put it, would leave each one open by a direct insert:
--
-- 1. `share_link_insert_admin` lets a Tour admin insert a Share Link row with a `token_hash` of their
--    choosing. A visitor who hashes a token they made up has a public URL on our domain serving what
--    they pasted. Refused for a Sandbox by a trigger on the table, which `create_share_link` meets
--    too, since it inserts.
-- 2. `person_invite_insert_org_admin`, the same shape, for invites. Same trigger.
-- 3. `person_insert_org_admin` and `person_update_org_admin` let an organization admin write
--    `person.auth_user_id`. The comment on `changeset_item_proposes_no_reserved_columns` says so on
--    purpose: "an admin could edit the column by hand, and may". A visitor may not: a Sandbox has
--    one account, linked when it is made, and an anonymous account is never linked outside its
--    Sandbox. Also a trigger.
--
-- THE GLOBAL CAP. Each Person gets 30 calls a day (M2-66), and each visit is a new Person, so that
-- caps a visit and not a visitor. `begin_model_call` now also counts every call made in any Sandbox
-- in the last 24 hours, from `private.sandbox_model_call`. That table is not `model_call`, because a
-- Sandbox's `model_call` rows are deleted with it (`on delete cascade` on `organization_id`) and a
-- count over them would fall when the hourly cleanup runs. It is in `private`, so it is not exposed
-- over PostgREST, and `supabase/demo/wipe.sql` truncates only `public`, so a demo reset does not
-- hand out a fresh day's allowance either.

-- What marks a Sandbox ------------------------------------------------------------------------------

alter table public.organization
  add column sandbox_expires_at timestamptz;

comment on column public.organization.sandbox_expires_at is
  'Set on a Sandbox only: when it expires and the hourly cleanup deletes it (ADR 0007). Null on '
  'every real organization. Written by create_sandbox; `organization` has no UPDATE policy, so a '
  'visitor cannot move it.';

-- Security definer, so the answer does not depend on whether the caller can read the organization:
-- it is asked from triggers that run as whoever wrote the row.
create or replace function private.is_sandbox(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.organization o
    where o.id = p_organization_id and o.sandbox_expires_at is not null
  );
$$;

comment on function private.is_sandbox(uuid) is
  'Whether an organization is a visitor Sandbox (ADR 0007).';

-- 1 and 2: no Share Link and no invite in a Sandbox ------------------------------------------------

-- Security definer, and it has to be. A `security invoker` trigger function runs as whoever wrote the
-- row, and neither `authenticated` nor `service_role` has usage on `private`, so its call to
-- `private.is_sandbox` raised `42501 permission denied for schema private` on EVERY write to these
-- tables, in every organization: revoking a Share Link and `npm run invite` withdrawing an invite
-- both broke. That was this file's first draft, found by PR #67's review and reproduced on the local
-- stack. `rls.sql` missed it because PL/pgSQL plans a trigger once per session and the fixtures had
-- fired it as `postgres` first; it now asserts the class instead (every trigger function in `private`
-- that reaches `private` is `security definer`).
create or replace function private.refuse_in_sandbox()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.is_sandbox(new.organization_id) then
    raise exception 'Not in a Sandbox: a % is not something a visitor can make', tg_table_name
      using errcode = 'insufficient_privilege';
  end if;

  return new;
end;
$$;

comment on function private.refuse_in_sandbox() is
  'Refuses a row in a Sandbox. On share_link, because a Share Link is a public URL serving what a '
  'stranger pasted, and on person_invite, because an invite links a real account into a stranger''s '
  'Sandbox (ADR 0007).';

-- INSERT and UPDATE, because an update can move a row's `organization_id`. The composite keys make
-- that move fail on their own today; this does not rely on it.
create trigger share_link_not_in_sandbox
  before insert or update on public.share_link
  for each row execute function private.refuse_in_sandbox();

create trigger person_invite_not_in_sandbox
  before insert or update on public.person_invite
  for each row execute function private.refuse_in_sandbox();

-- 3: who an account may be linked to ---------------------------------------------------------------
--
-- Rules about the data, not about who is writing, so they hold for `claim_person_invite`, for an
-- admin's hand-written update and for `create_sandbox` alike, and nothing has to tell those apart:
--
-- - **In a Sandbox, an account is linked once, when the Person is inserted, to an anonymous account,
--   and only while nobody else in that Sandbox has one.** `create_sandbox` inserts the visitor's
--   Person that way. After that the Sandbox has its one account, so the visitor's own insert or
--   update naming somebody else's account is refused, and so is changing their own link.
-- - **Outside a Sandbox, an anonymous account is never linked.** That is the refusal behind "an
--   anonymous account can't claim an invite". It raises rather than returning null, so an anonymous
--   session calling `claim_person_invite` over PostgREST gets an error, not the null that function
--   otherwise promises. The sign-in callback cannot turn that into a failed sign-in: `claimInvite`
--   in `src/lib/auth/person.ts` logs an RPC error and answers null, the same as a refused claim, and
--   the callback claims only after `verifyOtp` has returned an account (read, not run).
--
-- Security definer for the read of `auth.users`, which `authenticated` cannot see. A trigger whose
-- function is `security invoker` could not call `private.is_sandbox` either: AGENTS.md has the
-- measurement (`42501 permission denied for schema private`).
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

comment on function private.guard_person_link() is
  'Who an account may be linked to: in a Sandbox, one anonymous account, set when its Person is '
  'inserted and never changed; outside one, never an anonymous account (ADR 0007).';

create trigger person_link_guard
  before insert or update on public.person
  for each row execute function private.guard_person_link();

-- And the visitor's Person is not deleted while their Sandbox is. `person_delete_org_admin` lets an
-- organization admin delete a Person, and the copied demo has a second Tour admin, so
-- `tour_keeps_an_admin` does not object. Without this a visitor deletes themselves, and
-- `create_sandbox` makes them a second Sandbox with a fresh Person and a fresh 30 calls, as often as
-- they like (PR #67's review, reproduced). A Person deleted because their organization was is let
-- through: the cascade runs after the `organization` row is gone, so `is_sandbox` is false by then.
create or replace function private.keep_sandbox_visitor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.auth_user_id is not null and private.is_sandbox(old.organization_id) then
    raise exception 'A Sandbox keeps its visitor'
      using errcode = 'insufficient_privilege';
  end if;

  return old;
end;
$$;

comment on function private.keep_sandbox_visitor() is
  'Refuses deleting the Person a Sandbox was made for while the Sandbox exists (ADR 0007).';

create trigger person_keeps_sandbox_visitor
  before delete on public.person
  for each row execute function private.keep_sandbox_visitor();

-- The global cap ----------------------------------------------------------------------------------

-- One row per model call reserved in any Sandbox. The id is the `model_call` row's, with no foreign
-- key, because the point of this table is to outlive that row. Nothing else is kept: what a call
-- cost is on `model_call` for as long as the Sandbox lasts, and this only has to be counted.
--
-- Never pruned, deliberately. It grows by at most the cap a day, and it is the only record of how
-- much the demo was used once the Sandboxes are gone, which is what ADR 0007 says the bot-protection
-- decision is to be made from.
create table private.sandbox_model_call (
  id          uuid primary key,
  created_at  timestamptz not null default now()
);

create index sandbox_model_call_created_at_idx on private.sandbox_model_call (created_at desc);

comment on table private.sandbox_model_call is
  'Every model call reserved in a Sandbox, kept after the Sandbox is deleted, so the global daily '
  'cap can be counted (ADR 0007). Written only by begin_model_call.';

-- `private` grants nothing to `anon` or `authenticated` (M1a-01), and RLS on as well, so a future
-- grant on the schema would still not expose it.
alter table private.sandbox_model_call enable row level security;
revoke all on private.sandbox_model_call from public, anon, authenticated;

-- 60 calls in any 24 hours, across every Sandbox. UNVERIFIED as the right number: chosen on
-- 2026-12-16 from the arithmetic, not from use, for the owner to confirm. At M2-12's $0.049 a cold
-- call it is about $2.94 a day, or $88 over 30 days at the cap every day, inside the Max plan's $100
-- a month (M3-08) with room for the presenter. At M2-17's $0.0256 a warm call it is half that. A
-- function and not a setting so that a change is a migration, as `model_call_daily_cap` is.
create or replace function private.sandbox_model_call_daily_cap()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 60;
$$;

comment on function private.sandbox_model_call_daily_cap() is
  'How many model calls all Sandboxes together may start in any 24 hours (M3-09).';

-- `begin_model_call`, with the global check added after the per-Person one. The body is
-- `20261216120001_model_call_cap.sql`'s verbatim, comments included, plus the one block marked
-- THE GLOBAL CAP: `diff` of the two function definitions shows that block and nothing else.
create or replace function public.begin_model_call(
  p_tour_id   uuid,
  p_purpose   public.model_call_purpose,
  p_model     text,
  p_source_id uuid default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_person    uuid := private.current_person_id();
  v_org       uuid;
  v_cap       integer := private.model_call_daily_cap();
  v_used      integer;
  v_frees_at  timestamptz;
  v_id        uuid;
begin
  if v_person is null then
    raise exception 'Not signed in as a Person' using errcode = 'insufficient_privilege';
  end if;

  -- Who may spend a call on what. Proposing and correcting are admin-only, as Sources are
  -- (ADR 0003, ADR 0006). Questions are for anyone on the Tour. A Tour the caller cannot see and a
  -- Tour that does not exist get the same refusal.
  if p_purpose in ('extraction', 'correction') then
    if not private.is_tour_admin(p_tour_id) then
      raise exception 'Only a tour admin can do that' using errcode = 'insufficient_privilege';
    end if;
  elsif not private.is_tour_member(p_tour_id) then
    raise exception 'Not on this tour' using errcode = 'insufficient_privilege';
  end if;

  -- An extraction and a Correction are always about a Source, and it has to be one on this Tour, or
  -- the row would point the Source's spend at the wrong Tour. The admin check above already covers
  -- whether the caller may read that Source.
  if p_purpose in ('extraction', 'correction') and p_source_id is null then
    raise exception 'An % is about a Source', p_purpose using errcode = 'invalid_parameter_value';
  end if;

  if p_source_id is not null and not exists (
    select 1 from public.source s where s.id = p_source_id and s.tour_id = p_tour_id
  ) then
    raise exception 'No such source on this tour' using errcode = 'no_data_found';
  end if;

  select t.organization_id into v_org from public.tour t where t.id = p_tour_id;

  -- One Person's reservations queue behind each other, and nobody else's do. A transaction-level
  -- advisory lock, released when this function's transaction commits, which over PostgREST is the
  -- end of this one call. The count below is a new statement after the wait, so under READ COMMITTED
  -- (PostgREST's level) it takes a new snapshot and sees the row the previous holder committed. That
  -- is the same reasoning as `20261208130000_tour_keeps_an_admin.sql`. The first key is fixed so
  -- these locks cannot collide with any other advisory lock the app ever takes. It is #33's number.
  perform pg_advisory_xact_lock(33, hashtext(v_person::text));

  select count(*) into v_used
  from public.model_call m
  where m.person_id = v_person
    and m.created_at > now() - interval '24 hours';

  if v_used >= v_cap then
    -- When the caller can go again: when enough of the counted calls have aged out of the window to
    -- leave one free. With exactly `v_cap` counted that is the oldest; if the cap was lowered and
    -- more are counted, it is a later one.
    select m.created_at + interval '24 hours' into v_frees_at
    from public.model_call m
    where m.person_id = v_person
      and m.created_at > now() - interval '24 hours'
    order by m.created_at
    offset v_used - v_cap
    limit 1;

    -- `PT429` is PostgREST's own convention: a SQLSTATE of `PT` and an HTTP status is answered with
    -- that status, so this is a 429 over HTTP and a code the app can test for. The detail is the
    -- moment in ISO 8601 and the hint is the cap, so the screen can say both without a second read.
    raise exception 'Model call cap reached'
      using errcode = 'PT429',
            detail  = to_json(v_frees_at) #>> '{}',
            hint    = v_cap::text;
  end if;

  v_id := gen_random_uuid();

  -- THE GLOBAL CAP (M3-09). Only for a call in a Sandbox, and only once the caller's own cap has
  -- admitted it, so a visitor at their own cap is told about their own cap and spends nothing here.
  --
  -- Every Sandbox reservation queues behind this one lock, taken after the per-Person one: always
  -- in that order, so two callers cannot each hold the lock the other wants. The first key is #9's
  -- number, as the per-Person lock's is #33's. The second is fixed; `create_sandbox` uses
  -- `(9, hashtext(account))`, and if one ever hashes to this the cost is a moment's wait, not a
  -- wrong answer.
  --
  -- Same `PT429` and the same detail and hint as the per-Person cap, so the screen can say when and
  -- how many. The message is what tells the two apart: `src/lib/tour/model-call.ts` reads it.
  if private.is_sandbox(v_org) then
    perform pg_advisory_xact_lock(9, 0);

    v_cap := private.sandbox_model_call_daily_cap();

    select count(*) into v_used
    from private.sandbox_model_call s
    where s.created_at > now() - interval '24 hours';

    if v_used >= v_cap then
      select s.created_at + interval '24 hours' into v_frees_at
      from private.sandbox_model_call s
      where s.created_at > now() - interval '24 hours'
      order by s.created_at
      offset v_used - v_cap
      limit 1;

      raise exception 'Sandbox model call cap reached'
        using errcode = 'PT429',
              detail  = to_json(v_frees_at) #>> '{}',
              hint    = v_cap::text;
    end if;

    insert into private.sandbox_model_call (id) values (v_id);
  end if;

  insert into public.model_call
    (id, organization_id, tour_id, source_id, person_id, purpose, status, model)
  values
    (v_id, v_org, p_tour_id, p_source_id, v_person, p_purpose, 'started', p_model);

  return v_id;
end;
$$;

-- Making a Sandbox --------------------------------------------------------------------------------

-- A copied row's new id: the same for the same original within one Sandbox, so every reference
-- between copied rows is remapped by applying this to both ends, and no mapping table is needed.
-- `strict`, so a null reference stays null. The salt is the new organization's id, which no other
-- Sandbox shares. md5 is not here for secrecy; it is a stable way to turn two uuids into a third.
-- Its 13th and 17th hex digits are overwritten with a version-4 and RFC-variant nibble, so the
-- result is shaped like every other id here, `gen_random_uuid()`'s, and a strict parser anywhere
-- downstream reads it as one. That costs 6 of md5's 128 bits.
create or replace function private.sandbox_id(p_salt uuid, p_id uuid)
returns uuid
language sql
immutable
strict
set search_path = ''
as $$
  select (pg_catalog.substr(h, 1, 12) || '4' || pg_catalog.substr(h, 14, 3) || '8'
          || pg_catalog.substr(h, 18))::uuid
  from (select pg_catalog.md5(p_salt::text || p_id::text) as h) x;
$$;

comment on function private.sandbox_id(uuid, uuid) is
  'The id a row copied into a Sandbox gets: a function of the Sandbox and the original id.';

/*
 * Make a Sandbox for the signed-in anonymous account and return its Tour's id (ADR 0007).
 *
 * WHAT IT COPIES. The demo organization's rows in thirteen tables, all of them: the Act, Tour, Days,
 * Events, Venues and their contacts, Accommodations and bookings, Travel, People, `tour_person`, and
 * who is on which Travel and booking. The whole organization and not "the Tour and what it reaches",
 * because the organization is what every foreign key here is closed over (M1a-09's composite keys),
 * so a copy of all of it cannot point outside itself. The demo's venue contact, on no Tour, is the
 * row a reachability copy would have dropped. The demo organization holds one Tour, so this is the
 * same thing ADR 0007 lists.
 *
 * WHAT IT NEVER COPIES, as ADR 0007 requires. Sources, Changesets, Model calls, Share Links, invites
 * and `day_view` are not in the list. `auth_user_id` is not copied, so the presenter's account is not
 * linked into anybody's Sandbox. Every `source_id` is left null, since the Source it named is not
 * copied, and the composite key on it would refuse a dangling one anyway.
 *
 * WHAT IT COPIES FROM. The live demo, not `seed.sql`, so a Sandbox shows what the demo shows today,
 * edits the presenter approved included. The ids are the seed's fixed ones, which
 * `scripts/demo-reset.sh` puts back on every reset.
 *
 * WHO THE VISITOR IS. The copy of the demo's tour manager, Rae Okafor, the seeded Person the
 * presenter account is linked to, so a visitor sees the Tour exactly as the presenter does. That
 * Person is new, made in this transaction in an organization made in this transaction, which is the
 * narrow rule ADR 0007 adds to ADR 0005.
 *
 * ONE PER ACCOUNT. A second call from the same account returns the Sandbox it already has rather
 * than failing, so a double click or a retried request lands in the same place. The lock makes two
 * concurrent first calls queue rather than both copying.
 *
 * A NEW COLUMN ON A COPIED TABLE IS NOT COPIED until it is added below. `supabase/tests/rls.sql`
 * holds the column list this function copies and fails when a table has one it does not name.
 */
create or replace function public.create_sandbox()
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_demo_org    constant uuid := 'b1a5e000-0000-4000-8000-000000000001';
  c_demo_tour   constant uuid := 'b1a5e000-0000-4000-8000-000000000003';
  c_demo_person constant uuid := 'b1a5e000-0000-4000-8000-000000000004';
  v_account uuid := (select auth.uid());
  v_org     uuid;
  v_tour    uuid;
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

    return private.sandbox_id(v_org, c_demo_tour);
  end if;

  if not exists (
    select 1 from public.tour t
    join public.tour_person tp on tp.tour_id = t.id
    where t.id = c_demo_tour
      and t.organization_id = c_demo_org
      and tp.person_id = c_demo_person
      and tp.access = 'admin'
  ) or private.is_sandbox(c_demo_org) then
    raise exception 'There is no demo Tour to copy' using errcode = 'no_data_found';
  end if;

  v_org := gen_random_uuid();

  insert into public.organization (id, name, sandbox_expires_at)
  select v_org, o.name, now() + interval '24 hours'
  from public.organization o where o.id = c_demo_org;

  insert into public.act (id, organization_id, name)
  select private.sandbox_id(v_org, a.id), v_org, a.name
  from public.act a where a.organization_id = c_demo_org;

  insert into public.venue
    (id, organization_id, name, address, city, country, timezone, capacity, notes)
  select private.sandbox_id(v_org, v.id), v_org,
         v.name, v.address, v.city, v.country, v.timezone, v.capacity, v.notes
  from public.venue v where v.organization_id = c_demo_org;

  insert into public.accommodation
    (id, organization_id, name, address, city, country, timezone, notes)
  select private.sandbox_id(v_org, a.id), v_org,
         a.name, a.address, a.city, a.country, a.timezone, a.notes
  from public.accommodation a where a.organization_id = c_demo_org;

  insert into public.person
    (id, organization_id, auth_user_id, full_name, email, phone, notes)
  select private.sandbox_id(v_org, p.id), v_org,
         case when p.id = c_demo_person then v_account end,
         p.full_name, p.email, p.phone, p.notes
  from public.person p where p.organization_id = c_demo_org
  -- The visitor's own Person first, so `guard_person_link` finds the Sandbox without an account
  -- when it is inserted. Every other Person here has none.
  order by p.id = c_demo_person desc;

  insert into public.tour
    (id, organization_id, act_id, name, starts_on, ends_on, archived_at, notes)
  select private.sandbox_id(v_org, t.id), v_org, private.sandbox_id(v_org, t.act_id),
         t.name, t.starts_on, t.ends_on, t.archived_at, t.notes
  from public.tour t where t.organization_id = c_demo_org;

  insert into public.day
    (id, organization_id, tour_id, date, day_type, leg, venue_id, city, country, timezone, notes)
  select private.sandbox_id(v_org, d.id), v_org, private.sandbox_id(v_org, d.tour_id),
         d.date, d.day_type, d.leg, private.sandbox_id(v_org, d.venue_id),
         d.city, d.country, d.timezone, d.notes
  from public.day d where d.organization_id = c_demo_org;

  insert into public.event
    (id, organization_id, day_id, title, kind, starts_at_local, ends_at_local, day_offset,
     timezone, location, notes, sort_order)
  select private.sandbox_id(v_org, e.id), v_org, private.sandbox_id(v_org, e.day_id),
         e.title, e.kind, e.starts_at_local, e.ends_at_local, e.day_offset,
         e.timezone, e.location, e.notes, e.sort_order
  from public.event e where e.organization_id = c_demo_org;

  insert into public.accommodation_booking
    (id, organization_id, day_id, accommodation_id, check_in_local, check_out_local,
     confirmation_code, room_count, notes, visibility)
  select private.sandbox_id(v_org, b.id), v_org, private.sandbox_id(v_org, b.day_id),
         private.sandbox_id(v_org, b.accommodation_id), b.check_in_local, b.check_out_local,
         b.confirmation_code, b.room_count, b.notes, b.visibility
  from public.accommodation_booking b where b.organization_id = c_demo_org;

  insert into public.travel
    (id, organization_id, day_id, mode, reference, carrier, origin, destination,
     depart_at_local, depart_timezone, arrive_at_local, arrive_day_offset, arrive_timezone,
     notes, visibility)
  select private.sandbox_id(v_org, t.id), v_org, private.sandbox_id(v_org, t.day_id),
         t.mode, t.reference, t.carrier, t.origin, t.destination,
         t.depart_at_local, t.depart_timezone, t.arrive_at_local, t.arrive_day_offset,
         t.arrive_timezone, t.notes, t.visibility
  from public.travel t where t.organization_id = c_demo_org;

  insert into public.tour_person (id, organization_id, tour_id, person_id, role, access)
  select private.sandbox_id(v_org, tp.id), v_org, private.sandbox_id(v_org, tp.tour_id),
         private.sandbox_id(v_org, tp.person_id), tp.role, tp.access
  from public.tour_person tp where tp.organization_id = c_demo_org;

  insert into public.venue_person (id, organization_id, venue_id, person_id, role, notes)
  select private.sandbox_id(v_org, vp.id), v_org, private.sandbox_id(v_org, vp.venue_id),
         private.sandbox_id(v_org, vp.person_id), vp.role, vp.notes
  from public.venue_person vp where vp.organization_id = c_demo_org;

  insert into public.travel_person (id, organization_id, travel_id, person_id, seat, notes)
  select private.sandbox_id(v_org, tp.id), v_org, private.sandbox_id(v_org, tp.travel_id),
         private.sandbox_id(v_org, tp.person_id), tp.seat, tp.notes
  from public.travel_person tp where tp.organization_id = c_demo_org;

  insert into public.accommodation_booking_person
    (id, organization_id, accommodation_booking_id, person_id, room, notes)
  select private.sandbox_id(v_org, bp.id), v_org,
         private.sandbox_id(v_org, bp.accommodation_booking_id),
         private.sandbox_id(v_org, bp.person_id), bp.room, bp.notes
  from public.accommodation_booking_person bp where bp.organization_id = c_demo_org;

  return private.sandbox_id(v_org, c_demo_tour);
end;
$$;

comment on function public.create_sandbox() is
  'Make a Sandbox for the signed-in anonymous account, a copy of the demo Tour that expires in 24 '
  'hours, and return its Tour id. Returns the existing one on a second call (ADR 0007, M3-09).';

revoke all on function public.create_sandbox() from public, anon;
grant execute on function public.create_sandbox() to authenticated;
