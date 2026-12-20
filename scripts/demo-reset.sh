#!/usr/bin/env bash
# Replace everything in a database with the demo (M3-07): the fictional seed, the Day Sheet
# fixture, and the README's Share Links.
#
#   scripts/demo-reset.sh --local [--dry-run]     # the local stack
#   scripts/demo-reset.sh --linked [--dry-run]    # PRODUCTION — mistertour.app is the demo since M3-07
#
# `--dry-run` runs every statement and every check and then rolls back, so it answers "would this
# work against that database" and changes nothing that survives it. It is not free while it runs:
# `truncate` takes an ACCESS EXCLUSIVE lock on every table in `public`, so on production a Share
# Link read or a sign-in waits for the run to finish — seconds, when M3-07 ran it.
#
# DESTRUCTIVE. It runs `supabase/demo/wipe.sql` first, which deletes every row in `public` and
# every authentication account, and then empties the Sources bucket. Every visitor's Sandbox goes
# with them, mid-visit if somebody is in one: M3-09 chose deleting Sandboxes over sparing them, since
# a reset is rare and run by hand, and sparing them would mean a wipe that knows which organizations
# and accounts to keep, which is the part of this file that has to be simplest. Production's real
# tour was backed up outside this repository before M3-07 ran this; anything written to the demo
# since is demo data and is meant to go.
#
# ONE TRANSACTION. The parts are concatenated into one file between `begin` and `commit` and sent
# as one query, so a failure anywhere — a check below included — rolls the whole thing back and
# the database is as it was. The checks run before the `commit`, which is what makes them a gate
# rather than a report — measured both ways on both paths in M3-07: run alone against data that had
# not been wiped, they raised and the run exited non-zero, locally and on production; run after the
# wipe, they passed. A sign-in attempted during a reset writes `auth.audit_log_entries` or
# `auth.flow_state` and can fail the checks; that rolls back like any failure, so run it again.
#
# TWO WAYS TO SEND IT, because the CLI has two. `supabase db query --linked` (`--remote --yes`
# since CLI 3.x, which refuses a hosted change unattended without `--yes`; DEMO_RESET_PRODUCTION
# above is the consent) goes through the Management API and accepts many statements in one
# request; `--local` prepares the text as one statement and refuses (`cannot insert multiple
# commands into a prepared statement`). Both measured on CLI 2.115.0 with `select 1; select 2` —
# production inside a `begin … rollback`. UNVERIFIED on 3.x: that `--remote` still goes through the
# Management API and still takes many statements.
#
# **`--linked` has not been run on CLI 3.x at all.** Under 3.7.0 the first `--remote` command in a
# shell waits on a macOS Keychain dialog for the access token unless `SUPABASE_ACCESS_TOKEN` is set
# (measured with `db push --remote --dry-run`, AGENTS.md's `db push` bullet), so an agent's shell
# hangs here. Run `--linked --dry-run` yourself once before relying on it. If `db query` fails, the
# script stops before emptying the bucket: `set -e` and an exit status of 1, measured locally. So the local stack is reached
# with `psql` inside its database container, the form AGENTS.md documents, with `ON_ERROR_STOP`.
#
# Neither path runs psql meta-commands, so the fixture's `\set` variables are substituted below and
# its own `begin`/`commit` are dropped — a `commit` in the middle would end the outer transaction
# early and leave the rest of the file to run outside it — on a `--dry-run`, committing the wipe.
# So the assembled file is refused if a `begin`, `commit` or `rollback` appears anywhere but its
# first and last lines. A top-level `end;` would do the same and is not caught, because PL/pgSQL
# blocks end every `do` with exactly that line.
set -euo pipefail

target="${1:-}"
finish="commit;"
if [ "${2:-}" = "--dry-run" ]; then
  finish="rollback;"
elif [ -n "${2:-}" ]; then
  echo "usage: $0 --local | --linked [--dry-run]" >&2
  exit 2
fi

case "$target" in
  --local) ;;
  --linked)
    if [ "$finish" = "commit;" ] && [ "${DEMO_RESET_PRODUCTION:-}" != "yes" ]; then
      echo "Refusing: --linked is production. Set DEMO_RESET_PRODUCTION=yes to mean it." >&2
      exit 1
    fi
    ;;
  *)
    echo "usage: $0 --local | --linked [--dry-run]" >&2
    exit 2
    ;;
esac

root="$(cd "$(dirname "$0")/.." && pwd)"

# STORED FILES ARE NOT IN THE TRANSACTION. SQL cannot delete them (`storage.protect_delete`), so
# `scripts/empty-source-bucket.mts` removes them through the Storage API once the wipe has
# committed. By then no row points at any of them except a Sandbox a visitor made after the commit,
# and the script spares files under a live Sandbox's Tour for that reason.
# It is listed first, which checks the credentials and the target before anything is wiped; on a
# `--dry-run` the listing is all that runs. If the removal fails after the commit, the database is
# the demo and the bucket holds files nothing can reach: run
# `node --env-file=<file> scripts/empty-source-bucket.mts <target>` again, or the whole reset.
if [ "$target" = "--local" ]; then env_file="$root/.env.local"; else env_file="$root/.env.prod"; fi
if [ ! -f "$env_file" ]; then
  echo "Refusing: $env_file holds the secret key the bucket is emptied with, and it is missing." >&2
  exit 1
fi
empty_bucket() {
  node --env-file="$env_file" "$root/scripts/empty-source-bucket.mts" "$target" "$@"
}
empty_bucket --list

sql="$(mktemp "${TMPDIR:-/tmp}/demo-reset.XXXXXX")"
trap 'rm -f "$sql"' EXIT

fixture() {
  # The fixture's own `\set` lines are read and substituted as psql would, so its uuids live in one
  # place. `\b` keeps `:venue` from matching inside a longer name; the fixture holds no `::` cast.
  # Any other meta-command, or a `:name` left over on a line that is not a comment, is a variable
  # this did not learn and stops the run. Perl rather than sed, because macOS's sed has no `\b`.
  perl -e '
    my (%var, @out);
    while (<>) {
      if (/^\\set\s+(\w+)\s+\x27\x27(\x27[^\x27]*\x27)\x27\x27\s*$/) { $var{$1} = $2; next }
      die "unparsed psql meta-command: $_" if /^\\/;
      next if /^\s*(begin|commit)\s*;\s*$/i;
      push @out, $_;
    }
    for (@out) {
      for my $k (keys %var) { s/:$k\b/$var{$k}/g }
      die "unsubstituted variable: $_" if !/^\s*--/ && /(?<![:\w]):[a-z_]+\b/;
      print;
    }
  ' "$root/supabase/fixtures/day-sheet.sql"
}

{
  echo "begin;"
  cat "$root/supabase/demo/wipe.sql"
  cat "$root/supabase/seed.sql"
  fixture
  cat "$root/supabase/demo/share-links.sql"
  cat <<'CHECKS'
do $$
declare
  failures text[] := '{}';
  n bigint;
begin
  -- Nobody can sign in, and nothing the wipe was meant to take survived it.
  select count(*) into n from auth.users;               if n <> 0 then failures := failures || format('auth.users %s', n); end if;
  select count(*) into n from auth.identities;          if n <> 0 then failures := failures || format('auth.identities %s', n); end if;
  select count(*) into n from auth.sessions;            if n <> 0 then failures := failures || format('auth.sessions %s', n); end if;
  select count(*) into n from auth.refresh_tokens;      if n <> 0 then failures := failures || format('auth.refresh_tokens %s', n); end if;
  select count(*) into n from auth.one_time_tokens;     if n <> 0 then failures := failures || format('auth.one_time_tokens %s', n); end if;
  select count(*) into n from auth.audit_log_entries;   if n <> 0 then failures := failures || format('auth.audit_log_entries %s', n); end if;
  select count(*) into n from auth.flow_state;          if n <> 0 then failures := failures || format('auth.flow_state %s', n); end if;
  select count(*) into n from public.person where auth_user_id is not null;
                                                        if n <> 0 then failures := failures || format('claimed person %s', n); end if;
  select count(*) into n from public.person_invite;     if n <> 0 then failures := failures || format('person_invite %s', n); end if;
  select count(*) into n from public.source;            if n <> 0 then failures := failures || format('source %s', n); end if;
  select count(*) into n from public.changeset;         if n <> 0 then failures := failures || format('changeset %s', n); end if;
  select count(*) into n from public.model_call;        if n <> 0 then failures := failures || format('model_call %s', n); end if;

  -- What is left is the demo and its Sandbox template, and nothing else.
  select count(*) into n from public.organization;      if n <> 2 then failures := failures || format('organization %s, want 2', n); end if;
  select count(*) into n from public.organization
   where id not in ('b1a5e000-0000-4000-8000-000000000001', private.sandbox_template_id());
                                                        if n <> 0 then failures := failures || format('foreign organization %s', n); end if;
  select count(*) into n from public.day where organization_id = private.sandbox_template_id();
                                                        if n <> 8 then failures := failures || format('template day %s, want 8', n); end if;
  select count(*) into n from public.event where organization_id = private.sandbox_template_id();
  if n <> (select count(*) from public.event where organization_id = 'b1a5e000-0000-4000-8000-000000000001') then
    failures := failures || format('template event %s, not the demo''s', n);
  end if;
  select count(*) into n from public.tour where organization_id = 'b1a5e000-0000-4000-8000-000000000001';
                                                        if n <> 1 then failures := failures || format('tour %s, want 1', n); end if;
  select count(*) into n from public.day where organization_id = 'b1a5e000-0000-4000-8000-000000000001';
                                                        if n <> 8 then failures := failures || format('day %s, want 8', n); end if;
  select count(*) into n from public.share_link where revoked_at is null and expires_at > now();
                                                        if n <> 2 then failures := failures || format('live share_link %s, want 2', n); end if;

  if cardinality(failures) > 0 then
    raise exception 'demo reset checks failed: %', array_to_string(failures, '; ');
  end if;
end;
$$;
CHECKS
  echo "$finish"
} > "$sql"

inner="$(sed -e '1d' -e '$d' "$sql" | grep -inE '^[[:space:]]*(begin|commit|rollback)[[:space:]]*;' || true)"
if [ -n "$inner" ]; then
  echo "Refusing: transaction control inside the assembled file would escape the outer one:" >&2
  echo "$inner" >&2
  exit 1
fi

if [ "$target" = "--local" ]; then
  docker exec -i supabase_db_mister-tour \
    psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -f - < "$sql"
else
  supabase db query --remote --yes -f "$sql"
fi

if [ "$finish" = "rollback;" ]; then
  echo "Dry run on $target: every statement and check passed, and it was rolled back."
  echo "No stored file was removed."
  exit 0
fi

empty_bucket

echo "Demo reset on $target. Share Links:"
echo "  /s/e93315b2aecbda9de20149b9ed339ac784be9e0d1ab0db785e7e3dc2ac8b463b  (show day, 2 Sep)"
echo "  /s/ab6e8ff4c1980d526e7468f75bd7da2180d949472ca3aeaa9bd92fca726537d0  (travel day, 31 Aug)"
