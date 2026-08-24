-- Share Link identity (M1a-04).
--
-- A Share Link is an expiring URL granting a logged-out outsider read access to exactly one Day.
-- ADR 0002 requires that access to be a database-level identity rather than an application
-- session, so that the Day Sheet renderer, the copy-as-text export and the print view all get the
-- same answer without any of them remembering to filter.
--
-- HOW THE IDENTITY TRAVELS. The holder's request goes to PostgREST as `anon` and carries the
-- link's plaintext token in an `x-share-token` header. PostgREST exposes request headers to SQL
-- as `current_setting('request.headers')`, so a policy can read the token, hash it, and look it
-- up — no application code between the request and the decision.
--
-- The considered alternative was minting a scoped JWT per link. It was rejected for two reasons.
-- A JWT cannot be revoked, so honouring `revoked_at` would mean a `share_link` lookup on every
-- request anyway — which is the whole of this design, plus a signing key to hold. And minting
-- requires the project's JWT secret, which Supabase is moving away from exposing. Expiry and
-- revocation both live in the row here, so revoking a link takes effect on the next request.
--
-- The token is stored only as a SHA-256 hash. The plaintext exists in the URL and in the one
-- response that mints it, and nowhere else — a database dump does not hand out working links.
--
-- WHAT A HOLDER CAN READ. The Day, its Events, its Venue, and the names of the Tour and Act the
-- Day belongs to — enough to render one Day Sheet with a header on it.
--
-- WHAT A HOLDER CANNOT READ, and this is the point of ADR 0002: Accommodation bookings, Travel,
-- other Days, other Tours, the organization, or the share_link table itself. None of those get an
-- `anon` policy in this migration or any other, and under RLS a table with no policy for a role
-- returns no rows. The named failure mode — a promoter seeing which hotel the band is sleeping in —
-- is not prevented by a condition that could be written wrong; it is prevented by there being
-- nothing to write.
--
-- SUPERSEDED IN PART BY M1c-08, and noted here rather than left to be discovered by somebody
-- trusting this paragraph. The two sentences above used to include "People, tour membership" in
-- that list and to say "or any other" about it, and `20260823120000_share_link_surface.sql` made
-- both false: `design/ShareLink.dc.html` prints the Tour manager's name and phone number under the
-- venue address, so `person` and `tour_person` now carry `anon` policies scoped to the link's Tour
-- and narrowed to `access = 'admin'`. A holder reads the Tour's admins and nobody else — not the
-- crew, not the venue's own people, and not any column of a Person beyond `full_name` and `phone`,
-- because that migration also replaced every table grant here with a column grant.
--
-- The shape of the argument survives intact, which is why this is an amendment rather than a
-- retraction: what a holder cannot read is still enforced by there being nothing to write.

-- Reading the presented token ------------------------------------------------------------------
-- Not `security definer`: it reads the request, not the database. The coalesce dance is because
-- `request.headers` is unset outside a PostgREST request and `''` is not valid JSON.

create or replace function private.presented_share_token()
returns text
language sql
stable
set search_path = ''
as $$
  select nullif(
    coalesce(nullif(pg_catalog.current_setting('request.headers', true), ''), '{}')::json
      ->> 'x-share-token',
    ''
  );
$$;

comment on function private.presented_share_token() is
  'The plaintext Share Link token on the current request, from the x-share-token header, or null.';

create or replace function private.hash_share_token(p_token text)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_token, 'UTF8')), 'hex');
$$;

comment on function private.hash_share_token(text) is
  'The form a Share Link token is stored in. share_link.token_hash never holds anything else.';

-- Resolving it to a scope ----------------------------------------------------------------------
-- Four lookups rather than one because a policy can only compare a column to a scalar. Each is a
-- unique-index probe and each is `stable`, so wrapping the call in `(select ...)` in a policy
-- collapses it to one evaluation per statement rather than one per row.

create or replace function private.share_link_day_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select sl.day_id
  from public.share_link sl
  where private.presented_share_token() is not null
    and sl.token_hash = private.hash_share_token(private.presented_share_token())
    and sl.revoked_at is null
    and sl.expires_at > pg_catalog.now()
  limit 1;
$$;

comment on function private.share_link_day_id() is
  'The one Day a live, unexpired, unrevoked Share Link on this request grants, or null. Expiry '
  'and revocation are checked here, on every request, which is why the token need not be a JWT.';

create or replace function private.share_link_venue_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select d.venue_id from public.day d where d.id = private.share_link_day_id();
$$;

create or replace function private.share_link_tour_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select d.tour_id from public.day d where d.id = private.share_link_day_id();
$$;

create or replace function private.share_link_act_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select t.act_id from public.tour t where t.id = private.share_link_tour_id();
$$;

-- Minting --------------------------------------------------------------------------------------
-- The one function in `public`, because an admin has to call it over the API. It returns the
-- plaintext token exactly once; after this the row holds only the hash and the link cannot be
-- recovered, only replaced.

create or replace function public.create_share_link(
  p_day_id     uuid,
  p_label      text default null,
  p_expires_in interval default interval '14 days'
)
returns table (share_link_id uuid, share_token text, share_expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tour_id         uuid;
  v_organization_id uuid;
  v_token           text;
  v_expires_at      timestamptz;
  v_id              uuid;
begin
  -- Reads `day` as the definer, so the Day is found whether or not the caller can see it, and
  -- the admin test below is the only thing that decides. Do not collapse these two steps.
  select d.tour_id, d.organization_id
    into v_tour_id, v_organization_id
    from public.day d
   where d.id = p_day_id;

  if v_tour_id is null then
    raise exception 'No such Day' using errcode = 'no_data_found';
  end if;

  if not private.is_tour_admin(v_tour_id) then
    raise exception 'Only a Tour admin may mint a Share Link' using errcode = 'insufficient_privilege';
  end if;

  if p_expires_in is null or p_expires_in <= interval '0' then
    raise exception 'A Share Link must expire in the future' using errcode = 'invalid_parameter_value';
  end if;

  v_token      := pg_catalog.encode(extensions.gen_random_bytes(32), 'hex');
  v_expires_at := pg_catalog.now() + p_expires_in;

  insert into public.share_link (
    organization_id, day_id, token_hash, label, expires_at, created_by
  )
  values (
    v_organization_id, p_day_id, private.hash_share_token(v_token), p_label, v_expires_at,
    private.current_person_id()
  )
  returning id into v_id;

  return query select v_id, v_token, v_expires_at;
end;
$$;

comment on function public.create_share_link(uuid, text, interval) is
  'Mints a Share Link for one Day and returns its plaintext token once. Tour admins only.';

revoke all on function public.create_share_link(uuid, text, interval) from public, anon;
grant execute on function public.create_share_link(uuid, text, interval) to authenticated;

-- The share_link table itself ------------------------------------------------------------------
-- Admins list and revoke their Day's links. Revoking is an update setting `revoked_at`; there is
-- no delete policy, so a revoked link stays on the record rather than vanishing. Inserts go
-- through create_share_link above, which is `security definer` and does not consult this policy —
-- it is here so the two paths agree about who may do it.
--
-- No `anon` policy: a holder never selects from share_link. The lookup happens inside
-- private.share_link_day_id(), which is `security definer` and reads the table as its owner. That
-- is what stops a holder enumerating tokens.

drop policy if exists share_link_select_admin on public.share_link;
create policy share_link_select_admin on public.share_link
  for select to authenticated
  using (private.can_admin_day(day_id));

drop policy if exists share_link_insert_admin on public.share_link;
create policy share_link_insert_admin on public.share_link
  for insert to authenticated
  with check (private.can_admin_day(day_id));

drop policy if exists share_link_update_admin on public.share_link;
create policy share_link_update_admin on public.share_link
  for update to authenticated
  using (private.can_admin_day(day_id))
  with check (private.can_admin_day(day_id));

-- The five anon doors --------------------------------------------------------------------------
-- Grants first: M1a-02 stripped `anon` back to nothing on every table, so these five selects are
-- the entirety of what a logged-out request can even attempt. No insert, update or delete is
-- granted to `anon` anywhere, on any table.

grant select on public.day, public.event, public.venue, public.tour, public.act to anon;

drop policy if exists day_select_share_link on public.day;
create policy day_select_share_link on public.day
  for select to anon
  using (id = (select private.share_link_day_id()));

drop policy if exists event_select_share_link on public.event;
create policy event_select_share_link on public.event
  for select to anon
  using (day_id = (select private.share_link_day_id()));

drop policy if exists venue_select_share_link on public.venue;
create policy venue_select_share_link on public.venue
  for select to anon
  using (id = (select private.share_link_venue_id()));

drop policy if exists tour_select_share_link on public.tour;
create policy tour_select_share_link on public.tour
  for select to anon
  using (id = (select private.share_link_tour_id()));

drop policy if exists act_select_share_link on public.act;
create policy act_select_share_link on public.act
  for select to anon
  using (id = (select private.share_link_act_id()));

-- Expiry is checked per request, so an expired row is only dead weight, but the sweep that will
-- eventually delete them wants this.
create index if not exists share_link_expires_at_idx
  on public.share_link (expires_at)
  where revoked_at is null;
