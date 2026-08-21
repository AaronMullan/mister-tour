-- Account claim by invite (M1c-02).
--
-- docs/adr/0005 says accounts are claimed, not created: a Person is a record an admin already put
-- on a Tour, and the first successful authentication links the new authentication account onto
-- that record rather than conjuring a second one. It also says email cannot be the thing that
-- makes the link — one `info@` belongs to three people at the same venue, so an address
-- identifies an inbox and not a human. This migration is the mechanism that ADR names: an invite.
--
-- WHAT AN INVITE IS. A row naming one Person, carrying a random token that exists in plaintext
-- only in the URL it was emailed in. `share_link` is the model and the parallels are deliberate:
-- the token is stored as a SHA-256 hash, so a database dump hands out no working invites; it has
-- an `expires_at` and a `revoked_at`, both checked at claim time rather than swept; and
-- `organization_id` is carried through composite foreign keys so the row cannot name a Person
-- from another organization (M1a-09).
--
-- It differs from a Share Link in one way worth stating: a Share Link is read access, and an
-- invite is not access at all. Claiming one links an account to a Person and stops. What that
-- Person may then read is entirely `tour_person` and the policies in M1a-02 — an invite for
-- somebody who is on no Tour signs them in to nothing, which is correct and is why there is no
-- `tour_person` write anywhere below.
--
-- WHY THE CLAIM IS A FUNCTION AND NOT AN UPDATE. The person doing it cannot write the row.
-- `person_update_org_admin` requires `private.is_org_admin`, which resolves through
-- `private.current_person_id()` — and someone mid-claim has no Person yet, so they are nobody and
-- every test is false. The alternative to a definer function is the secret key in a route
-- handler, which moves the rule out of the database and away from the policies that depend on it,
-- and makes "validate the invite" and "set auth_user_id" two statements with a window between
-- them. `public.claim_person_invite` below does both in one, and returns null rather than raising
-- on every refusal, so a spent, revoked or expired invite fails closed and silently.
--
-- WHY IT IS IN `public` WHEN THE BACKLOG SAID `private`. It has to be reachable over PostgREST to
-- be callable at all, and `private` is deliberately not an exposed schema (M1a-01). This is the
-- same shape `public.create_share_link` already has, for the same reason: the function is in
-- `public` so it can be called, `security definer` so it can write what the caller cannot, and it
-- does its own authorization first. The point the backlog was making — that the rule lives in the
-- database next to the policies rather than in a route handler — holds either way.

-- Hashing --------------------------------------------------------------------------------------
-- The same digest as `private.hash_share_token`, under its own name. Two token spaces that mean
-- different things should not share a function whose comment claims `share_link.token_hash` never
-- holds anything else — and a caller presenting an invite token as a Share Link token gets
-- nothing either way, because the lookups are against different tables.

create or replace function private.hash_invite_token(p_token text)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_token, 'UTF8')), 'hex');
$$;

comment on function private.hash_invite_token(text) is
  'The form an invite token is stored in. person_invite.token_hash never holds anything else.';

-- The table ------------------------------------------------------------------------------------

create table public.person_invite (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organization (id) on delete cascade,
  person_id        uuid not null,

  -- The address this invite was sent to, which is also the address the authentication account was
  -- created for. It is here so an admin can see who was written to and when, and so a re-send has
  -- something to re-send to. IT IS NOT HOW THE CLAIM IS FOUND. Nothing below matches on it, and
  -- adding a branch that does is a change to docs/adr/0005 first.
  email            text not null,

  token_hash       text not null unique,
  expires_at       timestamptz not null,
  revoked_at       timestamptz,

  -- Spent, and by whom. `claimed_by` is the authentication account rather than the Person because
  -- the Person is already named above: what this records is which account the link ended up in
  -- the hands of, which is the interesting half if an invite is ever disputed.
  claimed_at       timestamptz,
  claimed_by       uuid references auth.users (id) on delete set null,

  created_by       uuid,
  created_at       timestamptz not null default now(),

  -- Composite keys, as M1a-09 did for every other reference: the Person an invite names and the
  -- Person who minted it must both be in the invite's organization. Without this an admin could
  -- mint an invite pointing at somebody else's directory, and the claim would honour it.
  constraint person_invite_person_id_fkey
    foreign key (person_id, organization_id)
    references public.person (id, organization_id)
    on delete cascade,

  constraint person_invite_created_by_fkey
    foreign key (created_by, organization_id)
    references public.person (id, organization_id)
    on delete set null (created_by),

  -- Claimed is one fact in two columns; half of it is a bug.
  constraint person_invite_claimed_together
    check ((claimed_at is null) = (claimed_by is null))
);

comment on table public.person_invite is
  'An admin granting one Person the ability to claim an authentication account (docs/adr/0005). '
  'The token is held only as a SHA-256 hash; the plaintext exists in the emailed URL and nowhere '
  'else. Claimed through public.claim_person_invite, never by matching an email address.';

create index person_invite_organization_id_idx on public.person_invite (organization_id);

create index person_invite_person_id_organization_id_idx
  on public.person_invite (person_id, organization_id);

create index person_invite_created_by_organization_id_idx
  on public.person_invite (created_by, organization_id)
  where created_by is not null;

-- The admin list is "what is still outstanding for this Person", so the partial index is the one
-- that gets used. Expiry is checked per claim, so an expired row is only dead weight.
create index person_invite_pending_idx
  on public.person_invite (organization_id, expires_at)
  where claimed_at is null and revoked_at is null;

alter table public.person_invite enable row level security;

-- Grants and policies --------------------------------------------------------------------------
-- Same shape as every other table: `anon` gets nothing at all, and `authenticated` gets the
-- narrowest grant that lets the policies below be the interesting part (M1a-02). No delete grant
-- and no delete policy — revoking sets `revoked_at`, so a withdrawn invite stays on the record
-- rather than vanishing, exactly as a revoked Share Link does.
--
-- Reads are organization-admin rather than "the Person it names". An invitee never selects from
-- this table: the claim happens inside a `security definer` function that reads it as its owner,
-- which is what stops a signed-in account enumerating outstanding invites.

revoke all on public.person_invite from anon, authenticated;
grant select, insert, update on public.person_invite to authenticated;

create policy person_invite_select_org_admin on public.person_invite
  for select to authenticated
  using ((select private.is_org_admin(organization_id)));

-- Inserts go through create_person_invite below, which is `security definer` and does not consult
-- this policy. It is here so the two paths agree about who may do it.
create policy person_invite_insert_org_admin on public.person_invite
  for insert to authenticated
  with check ((select private.is_org_admin(organization_id)));

create policy person_invite_update_org_admin on public.person_invite
  for update to authenticated
  using ((select private.is_org_admin(organization_id)))
  with check ((select private.is_org_admin(organization_id)));

-- Minting --------------------------------------------------------------------------------------
-- Returns the plaintext token exactly once. After this the row holds only the hash and the invite
-- cannot be recovered, only replaced — mint another one, which is also the answer when a link has
-- expired in somebody's inbox.

create or replace function public.create_person_invite(
  p_person_id  uuid,
  p_email      text default null,
  p_expires_in interval default interval '7 days'
)
returns table (invite_id uuid, invite_token text, invite_expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_organization_id uuid;
  v_person_email    text;
  v_email           text;
  v_token           text;
  v_expires_at      timestamptz;
  v_id              uuid;
begin
  -- Read as the definer, so the Person is found whether or not the caller can see them, and the
  -- admin test below is the only thing that decides. Same reason as create_share_link.
  select p.organization_id, p.email
    into v_organization_id, v_person_email
    from public.person p
   where p.id = p_person_id;

  if v_organization_id is null then
    raise exception 'No such Person' using errcode = 'no_data_found';
  end if;

  /*
   * Organization admins mint invites. The service role is let through as well, and that is not a
   * hole so much as the same bootstrap the seed already documents (M1a-08): there is no admin
   * screen until later in M1c, so the only caller today is `npm run invite`, which runs
   * server-side with the secret key. The rule is written here rather than in the script so that
   * the eventual admin UI — calling this as the signed-in admin — inherits it unchanged.
   *
   * The test is on the `role` GUC rather than on `request.jwt.claims ->> 'role'`. The GUC is the
   * database role PostgREST switched into, and switching into `service_role` requires membership
   * that neither `anon` nor `authenticated` has. `request.jwt.claims` is an ordinary custom
   * setting that any caller reaching SQL could write.
   */
  if pg_catalog.current_setting('role', true) is distinct from 'service_role'
     and not private.is_org_admin(v_organization_id) then
    raise exception 'Only an organization admin may invite a Person'
      using errcode = 'insufficient_privilege';
  end if;

  -- The Person's own address is the default, and overriding it is deliberate rather than routine:
  -- whoever reads the mail becomes this Person, so the caller has to mean it.
  v_email := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, v_person_email, '')));

  if v_email = '' then
    raise exception 'An invite needs an address to send to, and this Person has none on record'
      using errcode = 'invalid_parameter_value';
  end if;

  if p_expires_in is null or p_expires_in <= interval '0' then
    raise exception 'An invite must expire in the future' using errcode = 'invalid_parameter_value';
  end if;

  v_token      := pg_catalog.encode(extensions.gen_random_bytes(32), 'hex');
  v_expires_at := pg_catalog.now() + p_expires_in;

  insert into public.person_invite (
    organization_id, person_id, email, token_hash, expires_at, created_by
  )
  values (
    v_organization_id, p_person_id, v_email, private.hash_invite_token(v_token), v_expires_at,
    private.current_person_id()
  )
  returning id into v_id;

  return query select v_id, v_token, v_expires_at;
end;
$$;

comment on function public.create_person_invite(uuid, text, interval) is
  'Mints an invite for one Person and returns its plaintext token once. Organization admins, and '
  'the service role while there is no admin screen.';

revoke all on function public.create_person_invite(uuid, text, interval) from public, anon;
grant execute on function public.create_person_invite(uuid, text, interval) to authenticated;

-- Claiming -------------------------------------------------------------------------------------
-- The whole of M1c-02 in one statement's worth of transaction. Called by the auth callback with
-- the token out of the URL, as a signed-in caller whose session was established moments earlier.
--
-- Every refusal returns null rather than raising, and they are indistinguishable from each other
-- on purpose. The caller has one thing to do with any of them — send this account to
-- /auth/no-access — and telling a holder which of "no such invite", "expired", "revoked" and
-- "already spent" they hit tells them something about a token they evidently do not have.

create or replace function public.claim_person_invite(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth_user_id uuid := (select auth.uid());
  v_invite       public.person_invite;
  v_holder       uuid;
  v_linked       integer;
begin
  if v_auth_user_id is null or coalesce(p_token, '') = '' then
    return null;
  end if;

  -- `for update` rather than a bare select: two clicks of the same link arriving together must
  -- not both find it unclaimed. The second waits here and then falls into the spent branch below.
  select * into v_invite
    from public.person_invite pi
   where pi.token_hash = private.hash_invite_token(p_token)
     for update;

  if not found then
    return null;
  end if;

  if v_invite.revoked_at is not null or v_invite.expires_at <= pg_catalog.now() then
    return null;
  end if;

  if v_invite.claimed_at is not null then
    -- Re-opening a link that has already done its job signs you in rather than failing, which is
    -- what someone who left the email open on their phone will do. Only for the account that
    -- spent it: an invite belongs to one Person and is used once.
    return case when v_invite.claimed_by = v_auth_user_id then v_invite.person_id else null end;
  end if;

  select p.auth_user_id into v_holder
    from public.person p
   where p.id = v_invite.person_id;

  -- Somebody else already claimed this Person. The invite stays unspent and unusable, which is
  -- the honest state: an admin can revoke it, and can see that it was never taken up.
  --
  -- This read is advisory rather than decisive. `for update` above locks the *invite*, and two
  -- live invites for one Person are two different rows, so two accounts racing on them do not
  -- contend here at all — both would read a null holder and both would pass this test. What
  -- actually decides is the guarded update below, which is why it is written the way it is.
  if v_holder is not null and v_holder is distinct from v_auth_user_id then
    return null;
  end if;

  /*
   * This account already holds a different Person in the same organization. `person` is unique on
   * (organization_id, auth_user_id), so writing this would raise rather than return, and the
   * caller would get a 500 in the middle of signing in.
   *
   * It is a real case rather than a defensive one, and it is ADR 0005's own example: two Persons
   * at the same venue share one `info@`, so two invites arrive in one inbox and both links carry
   * a session for the same account. The first claim wins; the second refuses and the holder lands
   * on /auth/no-access still signed in as the first. Sorting that out means two addresses, which
   * is a conversation with the venue rather than something this function can fix.
   */
  if v_holder is null and exists (
    select 1
    from public.person p
    where p.organization_id = v_invite.organization_id
      and p.auth_user_id = v_auth_user_id
  ) then
    return null;
  end if;

  /*
   * The linking write, and the only thing that settles who won.
   *
   * The `auth_user_id` test in the WHERE is what makes "first claim wins" true rather than
   * merely likely. Under READ COMMITTED a second claimer blocks on this row lock, and when the
   * first commits Postgres re-checks the qualifier against the updated row — which no longer
   * matches, so the second gets zero rows and returns null with its invite still unspent.
   * Written as an unguarded update, both claims would succeed and the second would quietly
   * overwrite the first, leaving that account signed in and resolving to nothing while its
   * invite read as claimed by it.
   *
   * The exception handler covers the other direction: the same account racing two invites for
   * two different Persons. `person` is unique on (organization_id, auth_user_id), so the loser
   * of that race raises rather than returning — and this function's whole contract with the
   * callback is that a refusal is a null and never a 500 mid-sign-in.
   */
  begin
    update public.person
       set auth_user_id = v_auth_user_id
     where id = v_invite.person_id
       and (auth_user_id is null or auth_user_id = v_auth_user_id);
    -- Read inside the block: `end` is not a statement, but leaving a diagnostics read to reach
    -- across a subtransaction boundary is the kind of thing that works until it does not.
    get diagnostics v_linked = row_count;
  exception when unique_violation then
    return null;
  end;

  if v_linked = 0 then
    return null;
  end if;

  update public.person_invite
     set claimed_at = pg_catalog.now(),
         claimed_by = v_auth_user_id
   where id = v_invite.id;

  return v_invite.person_id;
end;
$$;

comment on function public.claim_person_invite(text) is
  'Links the signed-in authentication account to the Person an invite names, and spends the '
  'invite. Returns the Person, or null for any invite that is unknown, expired, revoked or '
  'already spent. Never matches on an email address (docs/adr/0005).';

revoke all on function public.claim_person_invite(text) from public, anon;
grant execute on function public.claim_person_invite(text) to authenticated;
