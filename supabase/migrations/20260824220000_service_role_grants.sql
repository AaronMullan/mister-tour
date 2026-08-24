-- The one role that was living on Supabase's defaults, declared (M1d-08 fallout).
--
-- M1a-02 argued that Supabase's default privileges should not be load-bearing, and narrowed `anon`
-- and `authenticated` by hand on every table. It did not finish the sentence: `service_role` was
-- never mentioned anywhere in this repo — `grep -rn service_role supabase/migrations/` finds only
-- two prose lines — so it kept whatever the platform happened to hand it. That held until the
-- Supabase CLI changed what it hands out locally.
--
-- WHAT BROKE, MEASURED. Upgrading the CLI 2.98.2 → 2.115.0 and recreating the local stack left the
-- `postgres` role's default privileges in `public` as `service_role=Dxtm` — TRUNCATE, REFERENCES,
-- TRIGGER, MAINTAIN — with no INSERT, SELECT, UPDATE or DELETE, and no EXECUTE on functions at all.
-- Production, read the same way through `pg_default_acl`, still has `service_role=arwdDxtm` on
-- tables and `X` on functions. So `npm run invite` — the only way to sign in locally, and what
-- AGENTS.md documents as such — failed with `permission denied for table person`, and then with
-- `permission denied for function create_person_invite` once the tables were fixed by hand.
--
-- `anon` and `authenticated` were untouched by the same change, and the reason is the whole point:
-- their grants are written down. `authenticated` still had its four DML privileges on `day` because
-- M1a-02 granted them explicitly, and `anon` still had zero table-level grants because M1a-02
-- revoked them and M1c-08 replaced them with column grants. Only the undeclared role moved.
--
-- THIS IS A NO-OP ON PRODUCTION, and that is checked rather than hoped: before this migration is
-- applied, all 18 tables in `public` there already carry `service_role=arwdDxtm` and all 6
-- functions carry `X`. (Eight privileges, not seven — `information_schema.role_table_grants` has no
-- row for MAINTAIN, so counting there is what produced "seven" in an earlier draft of this file.)
-- It exists to make the local database say the same thing as the deployed one without a human
-- re-running `psql` after every `supabase db reset`, which is what the workaround in AGENTS.md was.

-- Existing objects -------------------------------------------------------------------------------
-- A loop over `pg_tables` rather than the named list M1a-02 used, because that list is now six
-- tables out of date and the answer here is genuinely "all of them": `service_role` is the
-- bypass-RLS key the platform issues — `pg_roles.rolbypassrls` is true for it and false for `anon`
-- and `authenticated` — so there is no policy boundary between it and the data, and a table it may
-- not read is a table `npm run invite` cannot see the day somebody adds one.

do $$
declare
  t text;
begin
  -- `coalesce` because `array_agg` over no rows is NULL rather than `{}`, and FOREACH over NULL
  -- raises `22004 FOREACH expression must not be null`. Unreachable here — eighteen tables exist
  -- by the time this runs — and left in so the idiom is safe wherever it gets copied.
  foreach t in array coalesce(
    (select array_agg(tablename order by tablename) from pg_tables where schemaname = 'public'),
    '{}'::text[]
  )
  loop
    execute format('grant all on public.%I to service_role', t);
  end loop;
end;
$$;

-- `grant all` rather than the four DML privileges that were actually missing, and a review is what
-- changed it: the default-privileges clause below grants `all`, so granting a subset here would
-- leave existing and future tables on different sets, converging only for as long as the platform
-- keeps handing out `Dxtm` — which is the assumption this whole migration exists to stop making.
--
-- `all routines` rather than `all functions`: the two differ on procedures (PG11+), and the
-- assertion in `rls.sql` counts every `pg_proc` row in `public` including `prokind = 'p'`. None
-- exists today; the mismatch is removed rather than left to be discovered by the first one.

grant all on all routines in schema public to service_role;

-- Future objects ---------------------------------------------------------------------------------
-- Without this the next migration that creates a table reintroduces the bug in exactly the shape
-- that took an afternoon to find, and the fix would be to remember. Default privileges attach to
-- the role that runs the ALTER, which for every migration here is `postgres`: the deploy path
-- connects as that role — `current_user` and `session_user` both read `postgres` — and every table
-- and function in `public` on production is owned by it, which is the same row `pg_default_acl`
-- already carries there.
--
-- **Deliberately only `service_role`, and not because `anon` and `authenticated` are already
-- closed.** A draft of this said their "whole design is that a new table starts closed", which is
-- false where it matters: production's default ACL for `postgres` in `public` is
-- `{postgres=arwdDxtm, anon=arwdDxtm, authenticated=arwdDxtm, service_role=arwdDxtm}` on tables and
-- grants both of them `X` on functions, so a new object there starts **open** until a migration
-- shuts it. The sentence read true because it was measured on a local stack, where the CLI has
-- narrowed `anon` to `Dxtm` — the same local-measured-as-general mistake this file was written to
-- fix. `20260824120000_day_view.sql` says the corrected version in this same branch.
--
-- They are excluded because widening them here would be the opposite of M1a-02 and M1c-08, which
-- open exactly what a screen needs and nothing more. Narrowing them here — an
-- `alter default privileges … revoke` — is the change that would make "starts closed" true, and it
-- is parked in docs/BACKLOG.md rather than smuggled into a migration about `service_role`.

alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on functions to service_role;
alter default privileges in schema public grant all on sequences to service_role;

-- **Sequences are in the list even though this schema has none**, and an earlier draft left them
-- out on exactly that reasoning — which a review pointed out is the argument this migration exists
-- to reject. There is nothing to grant today: every primary key is a uuid with
-- `gen_random_uuid()`. But the local default for sequences is `service_role=w` — UPDATE and
-- neither USAGE nor SELECT — against `rwU` on production, so the first `serial` column anybody adds
-- reproduces this bug in a shape neither assertion below covers, surfacing as a failing
-- `npm run invite` rather than as red CI. Identity columns are exempt; `serial` is not.

-- One function that was open on production and closed everywhere it could be tested -------------
--
-- `public.can_admin_day` is `security definer` and was reachable by a **logged-out** request.
-- `20260822030000_venue_contact.sql` wrote `revoke all on function … from public`, and `from
-- public` is not enough: `anon` holds its own grant from the `postgres` default ACL, not one
-- inherited through `PUBLIC`, so revoking `PUBLIC` leaves it standing. The four functions written
-- `from public, anon` were never affected; this is the one that was not.
--
-- **It could not be caught by anything this repo runs**, which is the part worth keeping. The
-- local stack's default ACL for functions is `{postgres=X/postgres}` — `anon` is not in it — so
-- `revoke … from public` is sufficient locally and insufficient deployed, and CI builds from
-- migrations onto a local stack. Measured on both: `has_function_privilege('anon', …, 'execute')`
-- is false locally and true on the hosted project, and against production with the publishable key
-- and no session, `POST /rest/v1/rpc/can_admin_day` answered `200` with `false` while
-- `create_share_link` answered `401 42501` as it should.
--
-- Harmless as it stands and fixed anyway: for `anon`, `private.current_person_id()` is null, so the
-- function returns false for a real Day id and a made-up one alike — no oracle, nothing disclosed.
-- What is wrong is that it is reachable at all, and that the next `security definer` function
-- written to the same pattern would be too.

revoke all on function public.can_admin_day(uuid) from anon;

-- `share_link_expires_at()` is deliberately left executable by `anon` — a Share Link holder reads
-- their own link's expiry through it (M1c-08), and it takes no arguments and returns one interval.
