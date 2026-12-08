-- Empty the database of everything a person wrote into it (M3-07).
--
-- DESTRUCTIVE, AND MEANT FOR PRODUCTION. M3-07 made mistertour.app the public demo: the real
-- tour's data was backed up outside this repository and this file removed it, so the fictional
-- seed could go in its place. It is run by `scripts/demo-reset.sh`, never on its own, and that
-- script wraps it in the same transaction as the reseed, so a failure anywhere leaves the database
-- as it was.
--
-- WHAT IT REMOVES, and why each line is here rather than trusting a cascade:
--
-- - Every table in `public`, found by asking the catalogue rather than listed, so a table added by
--   a later migration is not silently kept. `truncate … cascade` because `person` and `source`
--   reference each other (M2-01) and no order of deletes satisfies both.
-- - Every authentication account. A Person row is gone with `public`, but the account is in
--   `auth.users` and would otherwise survive as a sign-in with nobody behind it. Measured on the
--   local stack from `pg_constraint`: every `auth` table with a foreign key to `auth.users` has it
--   `on delete cascade` (identities, sessions, one-time tokens, MFA, OAuth, WebAuthn), and the only
--   others are `person` and `person_invite`, already truncated. The checks after the reseed in
--   `scripts/demo-reset.sh` assert the result rather than trusting that production's `auth` schema
--   is the local one.
-- - `auth.audit_log_entries`, which references nothing and holds the email addresses that signed in.
-- - `auth.flow_state`, which is keyed by a user id it does not reference.
--
-- WHAT IT REFUSES TO DO: delete stored files. A `storage.objects` row is the index of a file, and
-- removing the row leaves the file in the bucket with nothing pointing at it — Supabase's own
-- `storage.protect_delete` trigger refuses a direct delete for that reason (AGENTS.md). So this
-- stops if the bucket holds anything; empty it through the Storage API first. Measured before M3-07
-- ran: production's `source` bucket held zero objects, because all 22 of its Sources were pasted
-- text.

do $$
begin
  if exists (select 1 from storage.objects) then
    raise exception 'storage.objects is not empty: remove the files through the Storage API first';
  end if;
end;
$$;

do $$
declare
  tables text;
begin
  select string_agg(format('public.%I', tablename), ', ' order by tablename)
    into tables
    from pg_catalog.pg_tables
   where schemaname = 'public';

  execute 'truncate ' || tables || ' cascade';
end;
$$;

delete from auth.users;
delete from auth.audit_log_entries;
delete from auth.flow_state;
