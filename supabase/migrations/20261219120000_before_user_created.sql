-- The before-user-created auth hook (M3-09, #9; ADR 0007).
--
-- Anonymous sign-in needs the project's sign-ups on, and with sign-ups on anyone holding the
-- publishable key can create an account at any address (`signInWithOtp` with `shouldCreateUser:
-- true`, or a password `signUp`), which mails that address. No project setting closes that while
-- leaving anonymous sign-in open. This hook does: Supabase Auth calls it before every account it is
-- about to create, and it admits an anonymous account and nothing else.
--
-- So the only way a non-anonymous account comes into being is an admin call the hook does not see.
-- `npm run invite` creates the account with `admin.createUser` for that reason: the hook fires on
-- `admin.inviteUserByEmail` with an event indistinguishable from a public sign-up, and does not
-- fire on `admin.createUser` (ADR 0007 records both measurements and the choice).
--
-- A Postgres function rather than an HTTP hook because it reads nothing and decides from the event
-- alone; there is no network hop to fail and no secret to hold. `supabase/config.toml` points the
-- local stack at it, and production points at it from the dashboard (Authentication → Hooks).

create function public.before_user_created(event jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  -- `is_anonymous` is a JSON boolean on the event. Anything else, including a missing field, is a
  -- refusal: the function fails closed.
  select case
    when (event -> 'user' -> 'is_anonymous') = 'true'::jsonb then '{}'::jsonb
    else jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 403,
        'message', 'Sign-up is by invitation only.'
      )
    )
  end
$function$;

comment on function public.before_user_created(jsonb) is
  'Auth hook (before-user-created): admits anonymous accounts only. M3-09, ADR 0007.';

-- Only the auth server calls this. Revoked from `anon` and `authenticated` by name as well as from
-- `public`, because the deployed project's default privileges grant both of them execute on every
-- new function in `public` (AGENTS.md; rls.sql's closed `anon` list explains the floor).
revoke execute on function public.before_user_created(jsonb) from public, anon, authenticated;
grant execute on function public.before_user_created(jsonb) to supabase_auth_admin;
