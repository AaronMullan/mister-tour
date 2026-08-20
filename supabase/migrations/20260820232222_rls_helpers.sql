-- RLS helper functions (M1a-01).
--
-- Every policy in the migrations that follow resolves access through one of these rather than
-- joining inside the policy body, so the rule lives in one place and each policy stays a single
-- readable line. They are `security definer` so they can read `person` and `tour_person` without
-- tripping over those tables' own policies, `set search_path = ''` so every name they touch is
-- schema-qualified and cannot be shadowed, and `stable` so Postgres may hoist them.
--
-- Note where hoisting actually happens, because the `(select ...)` idiom is easy to cargo-cult.
-- It collapses to one evaluation per statement only when nothing inside the subquery references
-- a column of the row being tested. That is true of `(select private.current_person_id())` inside
-- each helper below — which is the call worth saving, since it is the one that hits `person` —
-- and of the no-argument Share Link lookups. It is not true of a policy passing that row's
-- `tour_id` or `organization_id`; those are correlated and run per row by design, against a
-- unique index, on a table holding a tour's worth of rows.
--
-- ON REACHABILITY. The backlog asks for `execute` to be revoked from `anon` and `authenticated`.
-- That cannot be done literally, and it was tested rather than assumed: Postgres checks function
-- EXECUTE against the *querying* role when it evaluates a policy expression, so revoking it does
-- not fail closed — every policy that calls the function fails open-endedly with
-- "42501 permission denied for function" and the table becomes unreadable to legitimate callers.
--
-- The intent behind the instruction is met at the schema level instead. `private` carries no ACL
-- entry for `anon` or `authenticated`, so neither role can name these functions in a query of its
-- own — verified: a direct `select private.current_person_id()` as `authenticated` is refused.
-- Schema USAGE is *not* re-checked when a stored policy expression runs, which is exactly what
-- lets the policies keep working. `private` is also outside PostgREST's exposed schemas, so the
-- functions have no HTTP surface at all. The revoke below states that intent explicitly rather
-- than leaving it to the default.

revoke usage on schema private from public;

-- Identity -------------------------------------------------------------------------------------
-- The signed-in authentication account resolved to a Person (docs/adr/0005). Returns null for a
-- logged-out caller, and for a signed-in account that has never been claimed onto a Person — both
-- of which make every membership test below false, which is the fail-closed answer we want.
--
-- Single-tenant assumption: `person` is unique on (organization_id, auth_user_id), so one account
-- can in principle resolve to one Person per organization. Until a session carries an
-- organization in scope there is only ever one row, and the ordering below just makes the choice
-- deterministic rather than arbitrary. ADR 0005 already records that the multi-tenant version of
-- this has to resolve which Person is in scope.

create or replace function private.current_person_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.id
  from public.person p
  where p.auth_user_id = (select auth.uid())
  order by p.created_at, p.id
  limit 1;
$$;

comment on function private.current_person_id() is
  'The signed-in auth account resolved to a Person, or null. Used by every RLS policy.';

-- Tour membership ------------------------------------------------------------------------------
-- Access is how a Person relates to a Tour, not a kind of Person: `tour_person.access` is
-- 'admin' or 'member', and `tour_person.role` ("FOH", "tour manager") is a job title with no
-- bearing on what anyone may read.

create or replace function private.is_tour_member(p_tour_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tour_person tp
    where tp.tour_id = p_tour_id
      and tp.person_id = (select private.current_person_id())
  );
$$;

comment on function private.is_tour_member(uuid) is
  'True when the signed-in Person is on this Tour in any capacity, admin included.';

create or replace function private.is_tour_admin(p_tour_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tour_person tp
    where tp.tour_id = p_tour_id
      and tp.person_id = (select private.current_person_id())
      and tp.access = 'admin'
  );
$$;

comment on function private.is_tour_admin(uuid) is
  'True when the signed-in Person administers this Tour. The write boundary, and the read '
  'boundary for records marked visibility = staff.';

-- Day shortcuts --------------------------------------------------------------------------------
-- Event, Travel and Accommodation booking all hang off a Day and never name their Tour, so
-- their policies would otherwise repeat the same lookup. These resolve the Day's Tour once.
--
-- Unlike the tour-level tests above these take a per-row argument, so they are evaluated once per
-- candidate row rather than once per statement. Both lookups are index-only (`day` primary key,
-- then `tour_person (tour_id, person_id)`), and the row counts here are a tour's worth of days
-- and a day's worth of events, so this is deliberate rather than overlooked.

create or replace function private.day_tour_id(p_day_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select d.tour_id from public.day d where d.id = p_day_id;
$$;

create or replace function private.can_read_day(p_day_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_tour_member(private.day_tour_id(p_day_id));
$$;

create or replace function private.can_admin_day(p_day_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_tour_admin(private.day_tour_id(p_day_id));
$$;

-- Organization scope ---------------------------------------------------------------------------
-- Venues and Accommodations survive across Tours and belong to the organization rather than to
-- any one Tour, so they need an organization-level test. There is no separate organization
-- membership table: a Person's `organization_id` is the membership, and organization admin means
-- administering at least one Tour in it.

create or replace function private.is_org_member(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.person p
    where p.id = (select private.current_person_id())
      and p.organization_id = p_organization_id
  );
$$;

create or replace function private.is_org_admin(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tour_person tp
    join public.tour t on t.id = tp.tour_id
    where tp.person_id = (select private.current_person_id())
      and tp.access = 'admin'
      and t.organization_id = p_organization_id
  );
$$;

comment on function private.is_org_admin(uuid) is
  'True when the signed-in Person administers at least one Tour in this organization. Note the '
  'bootstrap consequence: in an organization with no Tours nobody is an admin, so the first Tour '
  'and its first tour_person row have to be written by the service role (see the seed, M1a-08).';

-- Directory ------------------------------------------------------------------------------------
-- A Person is visible to the people they actually work with, not to the whole organization: two
-- crews for the same management company have no reason to read each other's phone numbers.

create or replace function private.shares_tour_with_person(p_person_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tour_person mine
    join public.tour_person theirs on theirs.tour_id = mine.tour_id
    where mine.person_id = (select private.current_person_id())
      and theirs.person_id = p_person_id
  );
$$;
