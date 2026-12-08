-- A stored time zone is a region name (M2-58)
--
-- M2-54 made `resolveTimeZone` in `src/lib/tour/dates.ts` accept only `Area/Location`, and not
-- `Etc/…` or `SystemV/…`, decided on what was typed. That rule covered the Day editor's writers and
-- nothing else. `apply_changeset` writes whatever an approved proposal holds, so a model reading
-- "8:00 AM EST" could propose `EST`. Postgres stored it, and the Day Sheet read it through `Intl` as
-- `America/Panama`, which has no daylight saving: an hour out from March to November.
--
-- **This is the second half.** The first is the review screen: since this task it flags a proposed
-- zone `resolveTimeZone` declines, in amber with a caveat, so the approver rejects that one item.
-- Without the flag, one `EST` would make this CHECK fail the whole `apply_changeset` queue with no
-- warning. M2-52 put its lower bounds in the same order for the same reason.
--
-- **A shape check, the same pattern as `REGION_NAME` in `dates.ts`**, matched case-insensitively
-- with `~*` as the JS one is with `/i`. Postgres cannot ask `Intl` whether a region exists, so a typo
-- like `Amercia/Los_Angeles` passes here. The review screen flags it, and nothing else can catch it.
-- Measured before writing: the pattern below and the JS one agree on all 19 inputs tried, which
-- were `probe:dates`'s 15 zone cases plus a leading space, `ETC/UTC`, `Etcetera/X` and `EtcX/Y`. The
-- last two are accepted by both, because only the exact areas `Etc` and `SystemV` are refused.
-- Nothing derives one pattern from the other. `supabase/tests/constraints.sql` asserts the edges
-- here and `npm run probe:dates` asserts them there.
--
-- **`day.timezone` loses its `default 'UTC'`, because the CHECK would refuse its own default.**
-- `UTC` is not a place, and `REQUIRED_ON_CREATE` in `src/lib/tour/extract.ts` already refuses to
-- let a proposed Day rely on that default: "a default nobody chose is worse than a refusal a human
-- can act on". The column stays NOT NULL, so a Day written without a zone is now refused rather than
-- silently put on UTC. Nothing in the app inserts a Day except `apply_changeset`, which needs the
-- column proposed: measured by grepping `src/`, `scripts/` and `supabase/migrations/` for inserts
-- into `day`, 2026-12-08, which found none. `seed.sql` names a zone on every Day, and so does each
-- test fixture after this change.
--
-- Constraint names follow Postgres's generated `<table>_<column>_check`, as M2-52's do. A CHECK
-- passes a null, so the five nullable columns still mean "nobody has recorded it".
--
-- **Measured before writing:** production held only `America/Los_Angeles` and `America/New_York`
-- across all six columns (read-only count, 2026-12-08), and so does the local stack. So every
-- `add constraint` validates in place, with no `not valid` and no data fix-up.

alter table public.day alter column timezone drop default;

alter table public.day
  add constraint day_timezone_check
  check (timezone ~* '^(?!(etc|systemv)/)[a-z]+(/[a-z0-9_+-]+)+$');

alter table public.event
  add constraint event_timezone_check
  check (timezone ~* '^(?!(etc|systemv)/)[a-z]+(/[a-z0-9_+-]+)+$');

alter table public.venue
  add constraint venue_timezone_check
  check (timezone ~* '^(?!(etc|systemv)/)[a-z]+(/[a-z0-9_+-]+)+$');

alter table public.accommodation
  add constraint accommodation_timezone_check
  check (timezone ~* '^(?!(etc|systemv)/)[a-z]+(/[a-z0-9_+-]+)+$');

alter table public.travel
  add constraint travel_depart_timezone_check
  check (depart_timezone ~* '^(?!(etc|systemv)/)[a-z]+(/[a-z0-9_+-]+)+$');

alter table public.travel
  add constraint travel_arrive_timezone_check
  check (arrive_timezone ~* '^(?!(etc|systemv)/)[a-z]+(/[a-z0-9_+-]+)+$');
