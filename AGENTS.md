<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Mister Tour

A simplified tour-management app for live music. Chat-first data entry — paste an email or drop
an image or a PDF and an AI proposes structured changes you approve — plus a filtered read-only
view so crew, the artist and outside parties see what they should.

Single-tenant for now. Every table carries `organization_id` so multi-tenancy is a migration
rather than a rewrite.

## Start here

Read these three before doing anything, in this order:

1. **[CONTEXT.md](./CONTEXT.md)** — the glossary. Use these words; the `_Avoid_` lines are
   deliberate. Say Accommodation, not Hotel; Person, not User.
2. **[docs/adr](./docs/adr)** — the decisions that were real trade-offs. If a task looks
   wrong, change the ADR first, not the task.
3. **[GitHub Issues](https://github.com/AaronMullan/mister-tour/issues)** — the tracker. Each
   task is an issue titled with its stable ID (`M2-19 — …`), in a milestone
   (`M2 — Chat ingestion`, `M3 — Go public`); ideas deliberately not scheduled carry the `parked`
   label. Read the issue for your task in full, and link the PR with `Closes #n`. A new task takes
   the next free ID in its milestone. **The order work is done in is the
   [roadmap board](https://github.com/users/AaronMullan/projects/2), not the milestones**, which
   only carry the IDs. Every open issue is on it with a Track (its theme) and a Rank (one order
   across the whole board); a PR is on it only when it is one slice of a longer issue, as #67 is
   of #9. **Take the lowest Rank whose Status is Todo** — a closed issue stays on the board as
   Done and keeps its Rank. The board is private and answers 404 signed out, and gh's default
   table shows no Rank, Track or Status, so read it as JSON, whose keys are `rank`, `track` and
   `status`, and past the default limit of 30:
   `gh project item-list 2 --owner AaronMullan --format json --limit 200`. **Filing an issue
   re-triages the board; it does not append to it.** Rank it against what is already there: what
   it blocks or waits on, which Track it belongs to, and whether it should overtake something —
   a bug in shipped work usually does. Then shift the items below it so no two open items share a
   Rank, and say in the issue, in one line, where it went and why. That holds for an issue
   deferred out of a review's triage too. **Moving a whole Track, or putting a new issue in
   `0 In flight` or ahead of an In Progress item in its own Track, is the owner's call: ask rather
   than do it.** The `file-issue` skill in `.claude/skills/` is
   the whole procedure — ID, body, board, renumbering — so use it rather than doing this by hand.
   **This tracker
   started empty on 2026-12-07 (Pacific), when the repository was published.** Work open before
   that lives in the tracker of the private repository it was published from — the
   `private issue N` in `docs/BACKLOG.md` and `docs/pull-requests/`. When somebody picks one up,
   it is re-filed here, scrubbed of real data, into a milestone of the same name (create it if
   this tracker lacks it), and the private one is closed with a pointer — so a task ID can be
   older than its issue number. A finding deferred to such a task gets the same treatment:
   re-file the task, then comment on it here. IDs carry on from the private numbering: the
   highest at publication, read off the private tracker's titles and `docs/BACKLOG.md`, were
   M1d-12, M2-57 and M3-07.
   **[docs/BACKLOG.md](./docs/BACKLOG.md)** is the frozen archive of the
   tasks finished before 2026-12-03: what those decided, and what they handed on, is written
   there and code comments point at it. Read it; don't edit it.

The decisions in the ADRs are settled. Don't relitigate them mid-task — flag the concern and
carry on, or propose changing the ADR explicitly.

## Environment

|                  |                                                                                                                                                    |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supabase project | One project, in us-west-1. Its URL and publishable key are in `.env.example`; both ship to every browser                                           |
| GitHub           | `AaronMullan/mister-tour`. Its history was rewritten under fictional names before publishing (see "The tour in the seed data")                     |
| Issue tracker    | GitHub Issues, by milestone, in roadmap board order; older work is re-filed on pickup. `docs/BACKLOG.md` archives tasks finished before 2026-12-03 |
| Vercel           | production `https://mistertour.app` · GitHub-connected, so `main` ships and every PR gets a preview                                                |
| Production email | Resend, sending as `noreply@mistertour.app` (M1d-03)                                                                                               |
| Extraction model | `anthropic/claude-opus-4.8` through Vercel AI Gateway (M2-04, changed from opus-5 by M2-10) — the one thing here that costs money per request      |

Migrations live in `supabase/migrations/` and are applied through the Supabase MCP tools.
`supabase/seed.sql` holds the dogfood tour, under fictional names, and is applied on every `supabase db reset`.
`supabase/fixtures/` is **not** the seed — `supabase db reset` does not apply it, CI does not run
it, and it exists so a screen with no data in the real routing can still be looked at (M1c-04).
**But `scripts/demo-reset.sh` loads `day-sheet.sql` into production**, which is the public demo
since M3-07, so what goes in that file is published. `npm run db:fixture`
shells out to `psql` like `db:test` does, so it does not run here either; the docker form below
does.

## Working on this

`main` moves through a pull request, never a direct push. Branch protection on `main` enforces
that on GitHub. A `pre-push` hook in `.githooks/`, installed by `npm install` via the `prepare`
script, refuses the push before it leaves the machine; it was the only guard while the repository
was private and protection was behind Pro. If a push to `main` is refused, the answer is a branch
and a PR, not `--no-verify`. The
hook also runs format, lint and typecheck; the build and the two SQL suites are left to CI.

CI gates every PR: formatting, lint, types, build, then a throwaway Postgres that replays the
migrations from zero and runs `supabase/tests/rls.sql` and `supabase/tests/constraints.sql`
against it, plus migration-drift and stale-generated-types checks. `npm run db:types` regenerates
the checked-in types and needs a local stack up (`npm run db:start`).

**Every PR gets an adversarial review, and it is not optional.** The moment a PR is opened, spawn a
subagent with **fresh context** — not a fork of the author's — and have it run the `code-review`
skill at **high** effort against the PR number. It reviews and reports; it does not fix. The author
then triages the findings and acts on them, in the same session, before the PR is considered done.

Fresh context is the whole point. An agent that just wrote the code has already convinced itself,
and it re-reads its own reasoning rather than the diff. Every screen so far has proved it, and
always in the same shape — a comment asserting the thing the code underneath does not do. M1c-01
shipped an email-enumeration oracle directly beneath a comment explaining why it must not be one.
M1c-03 shipped a Tour picker that compared against UTC while its own day rows compared against
their zones, under a comment claiming that could not matter.

Triage means deciding, in writing, on each finding: fix it now, record it against a later task's
issue, or reject it with a reason. Run the widening grep under "Prefer an assertion to a claim"
before you call it done. A finding that contradicts a settled ADR is not a finding — say so and move
on. Reproduce before you believe: reviews have been wrong about a mechanism while right that
something smelled, and both of those need saying out loud. Everything fixed or rejected goes in the
PR; everything deferred goes in a comment on the issue that will own it, or a new issue if none
does.

**Triage fixes a defect. It does not change the approach.** If the fix for a finding rewrites the
strategy rather than correcting the line, stop: that is a new task and a new PR, and continuing is
how one round becomes four. PR #47 is the worked example and it cost most of a session. It opened as
"move a helper into `dates.ts`", and each round's triage answered a finding by redesigning — a
value-shaped dispatch, then a checked-in probe, then column sets — so every round reviewed code no
round had seen. Two of the four defects found were introduced by the fix for the round before; the
other two were latent bugs the opening commit made live, which is the widening rule below.
The tell is easy to read after the fact and easy to miss at the keyboard: **the diff grew between
rounds.** PR #46, the screen this all hangs off, took one round and is the larger change; the rule
is not fewer rounds, it is fewer states of the code between them. A follow-up PR that outgrows the
thing it follows up is the signal to revert and re-plan rather than keep repairing.

**A preview deployment is good for reading a screen and no good for exercising auth**, which is
worth knowing before you send a reviewer at one. Two separate reasons, both re-measured in M1d-04.
A preview is behind Vercel Authentication — signed out it answers `302` to `vercel.com/sso-api`,
so a reviewer, human or agent, has to be logged in to Vercel to see anything at all; production
is public and answers the app's own `307` to `/auth/sign-in`. And a magic link requested from a
preview **signs you in to production**: `SITE_URL` is set on Preview as well as Production and
both point at the production origin, so `requestOrigin` returns that and the emailed link never
mentions the preview at all. Check it rather than trusting this paragraph — the `/auth/v1/verify`
curl under "Deploying" answers it in one request, and today it returns `https://mistertour.app`
for a preview `redirect_to` and the URL unchanged for the production one. Keeping preview origins
off the Supabase allow-list is deliberate belt-and-braces on top: it is what would stop a forged
`Host` mailing a sign-in link somewhere else if `SITE_URL` were ever unset, which is why the
ordinary `https://*.vercel.app/**` entry is not there.

**Where knowledge goes, because it keeps ending up nowhere.** A PR comment is not a place —
Dependabot supersedes the PR and the reasoning goes with it, and nobody reads a merged PR again.
A handoff message is not a place either: if the note you write for the next session runs past a
dozen lines, that is the measure of how much belongs in this file or an issue and is not in one
yet. PR comments are for triage. Durable facts go here if they would surprise someone in another
file, in a comment beside the code if they would not, and in the task's issue if they are what a
task decided — or an ADR, if it was a real trade-off.

**Prefer an assertion to a claim.** Where a claim can be made executable, make it:
`src/lib/supabase/types.ts` fails the typecheck when the `changeset_target` enum and the `source_id`
columns disagree, and it caught a real omission with no human in the loop (M1c-07). The limit is
worth knowing too — `rls.sql` has asserted that a member's `UPDATE` matches zero rows since M1a-05,
and that did not stop the day editor nearly shipping `if (error)`, because the assertion was not
where the mistake was being made. A check helps when it fires at the point of writing, and only
about the thing being written.

**An assertion that cannot fail is a claim wearing an assertion's clothes**, and this repo wrote two
of them in consecutive PRs. Both were negative cases — a fixture whose whole job is to prove a guard
is load-bearing — and in both the fixture was chosen so that the implementation the case forbids
passed it too. M2-47's `artist manager` case put the lookalike Role on the person whose leg was
already first, so floating that group was a no-op; M2-45's malformed-timestamp case used
`"not-a-date"`, which sorts above every real date and so answered `false` with the regex guard and
without it. **Neither reached `main`**: the adversarial review caught both, and a first-parent
`git log -S` for either fixture finds nothing, so what this cost was two rounds of triage rather than
a wrong answer on a screen. M2-47's is the sharper instance — it sat under a comment reading "This is
the case a `.includes("artist")` fails", and that sentence was repeated as fact in the PR body and in
its backlog entry.

**So make the case fail before you believe it: mutate the implementation to the thing the case
forbids, run the probe, watch that one case go red, revert.** Measured on `c1e6f72` by swapping the
fixture value alone in each of today's probes. `probe:travel` with the manager holding the
already-first leg reports 52 passed under the shipped equality match and 52 under a containment
build; with the manager holding the later leg, 52 and 51, the single failure being that case.
`probe:nights` with `"not-a-date"` reports 15 passed with the regex guard and 15 with
`calendarDateOf` returning the raw slice; with `"1999"`, 15 and 14. Four green runs where two of them
should have been red. **The shipped probe files themselves answer 13 and 50**, because both have
grown since — so reproduce this by swapping one value in today's probe, not by checking out the old
file and wondering why the totals disagree.

**A positive case fails by itself when the code breaks; a negative one has to be aimed**, and that
asymmetry is why this wants a procedure rather than more care: nothing about writing
`check("an artist manager does not float", …)` tells you whether the fixture reaches the branch it
names, and the comment above it is written in the same breath and believes itself — the born-false
shape from the comment-bug taxonomy below, landing in a probe instead of a comment. **Two limits, and
the second is the one that bites.** A mutation proves the case discriminates against the alternative
you thought to write and not against the class the comment claims, so a lazy mutation buys a
documented false reassurance. And this is a rule about probe cases: `rls.sql`'s way of asserting
nothing is the opposite shape — a table missing from `_expected` joins to nothing and generates no
assertion to mutate — which is the "that is a list, not a rule" hazard below, and nothing about
mutating an implementation finds it.

**The comment bug is two bugs, and only one of them has ever been addressed.** This file and the
adversarial review have been telling this repo to re-derive its claims since M1a; M1c-08 still
produced eight of them in one session. Restating the advice is not the fix. Separating them is:

- _Born false._ Written in the same breath as the code, asserting behaviour nobody ran — "Rendered
  by the browser, so it is a client component's job", over a client component, which is
  server-rendered for its first paint. It does not feel like a claim while you write it. It feels
  like background knowledge, so "what would falsify this?" never fires.
- _Gone stale._ True until something else made it false. `src/lib/supabase/share.ts` said a Share
  Link holder reads "not People — those have no `anon` policy at all" while the migration beside it
  gave `person` one. Nobody wrote anything wrong, and no care at the keyboard would have caught it,
  because the keyboard was in a different file.

**A behaviour sentence you write or edit says what was run.** Not the whole transcript — name the
measurement and what it showed, the way `src/proxy.ts` already does: "Measured on a production
build: `signOut`, whose manifest lists only `/auth/no-access` and `/`, POSTed to `/auth/sign-in`
returned the identical `x-action-redirect` flight response it returns at the routes that do own it."
The point is that this is checkable by _shape_: a new sentence about behaviour, with no account of
how that was established, is malformed on sight and can be caught without re-deriving the mechanism.
Where you cannot establish it, `UNVERIFIED:` is a complete and honest answer.

**Behaviour means anything outside the sentence's own file**, not just Next.js and Postgres — which
is a correction, because the first draft of this rule named vendors and would have passed three of
the four instances this file cites. M1c-01's oracle comment, M1c-03's "that could not matter" and
M1c-08's "no `anon` policy at all" are claims about _this repo's_ code and schema, and they are the
bug. Scoped to what you touch: existing prose is not retroactively in breach, and a sweep to make it
conform would be a worse use of a session than the next screen.

**Widening a helper's callers makes its unstated preconditions live**, and that is a different
widening from the one below — a rule about code rather than about prose. A function can be correct
only because of who happens to call it, and nothing says so anywhere: `wallTimeLabel` and
`localDateTime` both matched `HH:MM` as a _prefix_ and returned their captured groups, which is
harmless for as long as every caller passes a Postgres `time` or `timestamp` column, and is silent
truncation the moment one passes text a model wrote. M2-05 pointed model-proposed values at both and
made two latent bugs live in one commit — `"20:45 doors 19:00"` rendered as `"20:45"` on the screen
whose entire purpose is showing an approver what they are approving. Neither function was edited.
So when you widen who calls something, the question is not "does this still compile" but **"what was
true about every previous caller that is not written down?"** — and the answer belongs in a check,
not a comment. `npm run probe:dates` is what that looks like here.

**After a widening, grep for the sentences that said you had not.** The stale half is mechanical, so
do it mechanically, at the end of triage — the review reads the diff, and a widening falsifies
sentences that are by definition not in it:

```sh
CHANGED=$(git diff --name-only <the commit you branched from>)   # NOT `main`; see below
grep -rln "anon" src/ supabase/ docs/ AGENTS.md | grep -vxF "$CHANGED"
```

Substitute what you widened — a role, a table, a policy name. Three things, each of which cost
something. **Name the base commit**: `main` moves, and once your own fixes have landed there it
filters out the files you are hunting — written with `main` this returned seven files and neither of
the two it exists to find; pinned, eight and both. **`grep -vxF`, not a pipe-joined `-v`**: the file
list is data, and `-x` plus `-F` are both load-bearing — one path holding a regex character
(`src/app/(marketing)/page.tsx` is the ordinary shape) makes the pipe-joined form drop a different
file and keep the changed one. **It filters any file the diff touched at all**, so a stale sentence
in a file you edited one unrelated line of is missed — `docs/BACKLOG.md` used to be in almost every
commit here, and was filtered on almost every run for that reason. `public/`, `next.config.ts`,
`.github/` and `scripts/` carry reasoning and are not roots at all; add them when what you changed
lives there.

**This file is not a changelog.** A milestone that ships does not earn a section describing it. What
earns a place here is a _cross-file surprise_ — something you would get wrong before you thought to
open the file that explains it. An explanation that only concerns one file belongs in a comment in
that file, and at most a pointer line here. What a task decided, and why, goes in its issue (closing
comment) or, if it is a real trade-off, an ADR. Left unchecked this file grows a section per task
and the load-bearing sentences get skimmed along with the rest.

**Things that will cost you an hour otherwise.**

- Bare `tsc --noEmit` fails on a clean checkout — five `TS2304: Cannot find name 'LayoutProps'`,
  `'PageProps'`, `'RouteContext'`. Those are generated into `.next/dev/types` by `next typegen`,
  which `tsconfig.json` includes and which `npm run typecheck` runs first. Use that.
- **Two things make that one look false, and both have fooled a reviewer here.** It passes on a tree
  that has already built, because the generated types are still lying in `.next`. And
  `"incremental": true` means a _second_ `tsc` run over unchanged files prints nothing and exits 0
  even when the first run failed — so a check that runs it twice, or runs it after anything else
  ran it, proves nothing either way. To see a real answer: `rm -rf .next tsconfig.tsbuildinfo`, run
  it **once**, then `npm run typecheck` to put the tree back.
- `next-env.d.ts` flips between importing `./.next/types/…` and `./.next/dev/types/…` depending on
  whether `next build` or `next typegen` ran last, and it says "should not be edited" while doing
  it. `tsconfig.json` includes both directories, so the line is cosmetic either way — revert the
  flip rather than committing it into an unrelated diff.
- `npm run format` before committing, or CI fails on formatting (printWidth 100).
- **A second block indented six spaces under a `- [ ]` item never converges under Prettier**, and the
  symptom reads as a broken hook. Measured on Prettier 3.9.6 with this repo's config: each `--write`
  pushes the block's second line onward four spaces deeper than the run before, unbounded. So
  `npm run format` never reports clean, `pre-push` and CI (`ci.yml:40`) both fail on `format:check`,
  and running format again fails with different content.
  **Three things about the trigger, each measured, because the obvious statement of it is wrong.**
  It is the **GFM task-list marker**, not lists in general — the identical table under a plain `- `
  bullet converges. It is the **indent**, not the table — a plain paragraph, a nested list and a code
  fence all drift the same way, so "write it as a list instead" reproduces the bug. And the threshold
  is exactly **six**: 2, 3, 4 and 5 spaces converge, 6, 7 and 8 diverge.
  **So the fix is to indent the block two spaces** rather than lining it up with the entry's prose at
  six. `docs/BACKLOG.md` triggered none of this when this was written — every entry was one
  lazy-wrapped paragraph with no second block — which is why it went unseen despite the file being
  almost all `- [ ]`.
  **M2-15 put the first one in, and two spaces on the block alone is not enough.** Everything after
  the blank line is a second block, and that includes the prose you go back to: a table at two
  followed by a paragraph at six diverged exactly as before, the paragraph gaining four spaces a run
  while the table sat still. **So once an entry has a blank line in it, the whole tail below that
  line goes at two spaces** — table and prose alike — and then `format:check` is clean and stays
  clean. Measured on Prettier 3.9.6 both ways.
- **A code span broken across a line break inside an indented list continuation loses two spaces of
  indentation per `--write`, until the line has left the list item.** A different Prettier bug from
  the one above and it reads as the same one, which is how it cost PR #66 three rounds of rewrapping.
  Write `` `passed:` `` at the end of a line and `` held.every(Boolean)` `` at the start of the next,
  under a `- [ ]` entry indented six, and successive runs put that line at 6, 4, 2, then 0 — where it
  is no longer part of the bullet at all, so a paragraph silently escapes its entry. **It converges**
  once it reaches 0, unlike the six-space block, so `format:check` passes again eventually and the
  damage is content rather than an unformattable tree.
  **Two things about the trigger, both measured on Prettier 3.9.6 against this repo's config.** The
  **marker is irrelevant** — a plain `- ` bullet loses the same two spaces a run, so this is not the
  task-list bug wearing a different hat. And the **backticks are the whole of it**: the identical
  paragraph with the span's backticks removed sits at six spaces run after run.
  **So keep an inline code span on one line.** If it will not fit, reword until it does — the
  offending sentence here became "scores a case with `held.every(Boolean)`", which fits.
- PostgREST embeds are named after the **table**, not the column: `venue(name, city)` resolves and
  `venue:venue_id(...)` returns PGRST200, because M1a-09 made those foreign keys composite.
  The exception is a pair of tables referencing **each other**, where the table name is ambiguous
  and PGRST201 asks for a constraint name instead. `source` and `person` are the only such pair
  (M2-01): `person!source_created_by_fkey(full_name)` is who dropped a Source,
  `person!person_source_id_fkey(...)` is the People it created.
- **A select string has to be one string LITERAL, and the error you get names neither the string
  nor the fix.** supabase-js reads the argument to `.select()` as a literal type to work out what
  the rows are, so the readable `[…].join(", ")` form of a long column list widens it to `string`
  and the rows lose their type. It fails loudly rather than silently — measured by writing
  `DAY_READINESS_COLUMNS` as a `.join` and running `npm run typecheck`: `TS2339: Property 'id' does
not exist on type 'GenericStringError'`, at the call site rather than at the constant. That is
  why `DAY_READINESS_COLUMNS` (M2-44) is one long line over the print width with a
  `prettier-ignore` on it.
- **`anon` is granted column by column, not table by table, and an ungranted column fails the whole
  request.** M1c-08 narrowed the seven tables a Share Link can reach to explicit column lists in
  `20260823120000_share_link_surface.sql`, so `day.notes`, `venue.notes`, `person.email` and
  `person.auth_user_id` are unreadable rather than merely undrawn. The surprise is where it bites:
  add a field to `SHARE_SHEET_COLUMNS` in `src/lib/tour/share-link.ts` and PostgREST answers
  `42501 permission denied for table day` — HTTP 401, no rows, nothing about the column you added —
  because Postgres refuses the statement rather than nulling the field. Grant it in a migration
  first. `rls.sql` asserts both directions with `has_column_privilege` — the columns that must stay
  shut and every column the share sheet's own select names — so both a widened grant and a dropped
  one fail CI even though every row count stays right. That is a list, not a rule: a column on one
  of those tables that appears in neither list is asserted by nothing, so add it to one.
- **A new table in a migration fails `rls.sql` in exactly one place, and four other lists go on
  silently not asserting it.** This bullet said "five places" until PR #45's review, which is the
  more comforting sentence and the wrong one. Measured, on the scenario it describes — `main`'s
  `rls.sql` run against a database that already had `model_call`: 144 read assertions passed, 0
  failed, and the single failure was `public tables granting service_role DML | 18 of 18 | 19 of
19`. The report is `_expected left join _actual`, so a table absent from `_expected` joins to
  nothing and produces **no assertion at all** rather than a failing one; the `anon` closed list and
  the zero-fill are `unnest(array[…])`, where a shorter array is quietly fewer assertions. Only the
  `service_role` count fires, because it alone compares against the live table count — and it
  reports `18 of 18` against `19 of 19`, a true sentence about a number that names no object.
  So the suite tells you that you forgot _something_, once, and never what.
  **A table referencing one that nothing referenced before also needs a key added to the parent, and
  that error at least names itself.** M1a-09 gave `unique (id, organization_id)` to the six tables
  that were parents at the time; `travel` and `accommodation_booking` were leaves and never got one,
  so M2-22's composite tenant guard was refused with `42830 there is no unique constraint matching
given keys for referenced table "travel"` until the migration added both. **This is the same "that
  is a list, not a rule" hazard as the column grants above**, and the table list is carried three
  times over: expected counts per population, the `tables` array the measure loop walks, and the
  zero-fill for the three link populations. Add your table to all three, plus the `anon` closed
  list, plus the count — the one failure is a prompt to check the other four, not a summary of them. The `service_role` grant itself needs
  no line: `20260824220000_service_role_grants.sql` set the default privileges, so a new table
  arrives granted. `anon` and `authenticated` do not — production's defaults hand both of them
  everything on a new table, so the `revoke all … from anon, authenticated` in your migration is
  load-bearing and its absence passes every check that runs locally.
- **A comment INSIDE a PL/pgSQL function body is schema, so it cannot be corrected in place.** The
  body is stored in `pg_proc.prosrc` verbatim, comments and all, so editing one in an already-applied
  migration makes CI's `supabase db diff --schema public,private` report the whole function
  as changed — the live database still holds the old sentence. Measured in M2-22, which corrected
  four stale counts in `20260825120000_apply_changeset.sql` and found the one inside
  `apply_changeset` reported as drift while the three in the file's header did not. **Header
  comments, DDL comments and anything outside a `$function$` body are free to edit**; the CLI matches
  applied migrations by version and not by content, so the file may move under them (measured:
  `supabase migration list --local` reported every version matched with the edited files on disk).
  **Fixing an in-body sentence means `create or replace` in a new migration**, which is a second copy
  of the whole function in the history for a sentence —
  `20260827140000_can_admin_tour_comment.sql` refuses exactly that trade for a `COMMENT ON` and the
  same reasoning applies here. So a stale sentence in a function body is usually left standing and
  corrected in the file that reads it.
- **A migration cannot add an enum value and then use it**, and the failure names neither the file
  nor the fix. `alter type … add value 'repaired'` followed by a CHECK naming `'repaired'` in the
  same file is refused whole with `55P04 unsafe use of new value "repaired" of enum type
model_call_status`, because the Supabase CLI runs a file in one transaction and Postgres forbids
  _using_ a value added in that transaction. Adding it is fine; naming it in an expression is not.
  Two files are two transactions, which is what M2-15 did — `20260825210000_model_call_repaired.sql`
  and `…210001_model_call_repaired_check.sql`. **PostgREST needs no reload for the new value**, which
  is the half worth knowing because the check is cheap and the symptom would not be: measured by
  inserting a `repaired` row through a session client straight after the migration locally, and
  confirmed on production without writing anything, by reading the enum back out of PostgREST's own
  OpenAPI document. That matters because the meter's write swallows its own failures by
  construction (M2-11; `finishModelCall` since M2-66), so a rejection there is a meter that quietly
  stops recording rather than an extraction that fails. Since M2-66 the row is reserved first, so it
  is the token counts that go missing and not the call.
  **The OpenAPI root is the read-only way to ask what PostgREST currently believes**, and the one
  thing to know is that it takes the **secret** key — `GET /rest/v1/` with a publishable key answers
  `{"message":"Secret API key required"}`, which reads as a broken URL rather than as a wrong
  credential. `definitions.<table>.properties.<column>.enum` is the list it is serving. Same shape
  as the `/auth/v1/verify` curl under "Deploying": a deployment question answered in one request
  instead of by reading a dashboard back.
- `psql` is not installed, so `npm run db:test` and its two halves do not run here; CI runs them.
  For an ad-hoc query use
  `docker exec -i supabase_db_mister-tour psql -U postgres -d postgres -c '…'`. To run a **file**,
  pipe it in — `-f <path>` cannot work, because the repo is not mounted into the container and its
  working directory is `/`, so no host path resolves and psql answers `No such file or directory`.
  This line said `-f supabase/tests/rls.sql` until M1c-07 and had never worked. Keep the
  `ON_ERROR_STOP` the scripts use, or a failure reports green:
  `docker exec -i supabase_db_mister-tour psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f - < supabase/tests/rls.sql`.
- A function EXECUTE denial raised under `set local role` **segfaults** the Postgres image the local
  stack and CI both run, reproducibly. Assert grants with `has_function_privilege` instead. It does
  not happen through PostgREST, where an ungranted RPC is an ordinary 401.
- **`insert … returning` is refused on `person`, and the error names the policy that allowed it.**
  `RETURNING` is a read of the row just written, so the table's SELECT policies have to admit it —
  and `person_select_colleague` admits a Person to the reader's own row or to somebody they share a
  Tour with, which a Person created a moment ago is neither. Measured as the seeded Tour admin:
  `insert into public.person (full_name, organization_id) values (…)` succeeds and the identical
  statement with `returning id` fails with `new row violates row-level security policy for table
"person"` — the message for the WITH CHECK that in fact passed, which is why this reads for an hour
  as a broken `is_org_admin`. `public.apply_changeset` generates the `id` before inserting and
  counts rows with `get diagnostics` instead (M2-06). Anything else that creates a Person — a
  contacts import, and the PEOPLE screen until M2-28 item 3 built it — needs the same shape. (This
  named M2-02, which is the private Sources bucket and creates no Person.)
  **The shape is what is needed and not a `security definer` function, which is the cheaper half and
  is what the PEOPLE screen does.** `person_insert_org_admin` is already the rule, so there is nothing
  for a definer function to enforce; generating the `id` in TypeScript and inserting _without_
  `.select()` is the whole of it, and a refused INSERT raises `42501` rather than matching zero rows,
  so there is nothing to count either. `src/app/people/actions.ts` is the worked example and records
  what it costs: two statements and no transaction, so a failure between the insert and the
  `tour_person` row leaves a Person on no Tour.
- **A `security invoker` function cannot reach `private`, where a stored policy expression can.**
  `revoke usage on schema private from public` (M1a-01) is re-checked when a function _body_ runs
  and is not re-checked when a policy Postgres stored earlier runs — which is the whole reason the
  helpers work at all. Measured: an invoker function calling `private.can_admin_changeset` as
  `authenticated` fails with `42501 permission denied for schema private`, while `auth.uid()` from
  the same body is fine. So an invoker function authorizes by _reading under RLS and finding no
  row_, never by calling a helper. `public.apply_changeset` and `public.create_changeset` were the
  first two functions built that way, and the comment at the top of their migration says why they
  are not `security definer`; M2-64's `revise_changeset` and `undo_revision` are built the same way
  for the same reason.
- **A file convention added while `next dev` is running may not be picked up, and the symptom is a
  blank page rather than an error.** Turbopack served a bare `<html id="__next_error__">` for a
  `notFound()` with the new `not-found.tsx` sitting right there on disk — the copy was in the HTML
  and the client wiped it. `rm -rf .next` and start again.
- **A second `next dev` behaves three different ways, and only one of them lets you keep working.**
  This bullet said for several milestones that `npm run dev` "defers to" an existing server and
  exits 0, and that a leftover `next start` was how you ended up reading a stale tree. Both halves
  were wrong, and M1d-04 measured all three cases against Next 16.3.1 rather than reasoning about
  them. What decides the outcome is **whose `.next/dev/lock` it is** and whether you named a port.
  - _Same checkout, another `next dev` already holding the lock._ It refuses — `⨯ Another next dev
server is already running`, with the holder's PID and directory, **exit 1**. Bare and `-p 3199`
    do exactly the same thing; the lock is per working directory, so naming a port changes nothing.
    The line "You can access the existing server at …" is printed on the way out of that failure,
    which is what made it look like a deferral. `next start` never takes this lock, so a leftover
    `next start` cannot produce this message at all.
  - _Different checkout, so a lock of its own, default port, 3000 held by somebody else._ It warns
    `Port 3000 is in use by process <pid>, using available port 3001 instead` and **starts and
    serves on 3001**. This is the one that costs you the afternoon: it exits 0, stays up, and your
    edits are live on a port your browser is not looking at.
  - _Different checkout, explicit `-p` on an occupied port._ Hard failure, `EADDRINUSE`, exits. It
    does not hop when you named the port.
    So: `lsof -nP -iTCP:3000 -sTCP:LISTEN` before believing an edit had no effect, and read the port
    in the startup banner rather than assuming it is the one you asked for. Both `next dev` and
    `next start` appear in `ps` as `next-server`, so `pkill -f "next dev"` misses one.
    **Two `next dev`s in one checkout is not a thing; a second checkout is.** `git worktree add` plus
    `cp -Rl node_modules` builds and runs on its own port without touching the `.next` the first one
    owns — M1d-04 did this twice. Hard links rather than a symlink, because Turbopack rejects a
    symlinked `node_modules` with "points out of the filesystem root", and `/private/tmp` is the same
    APFS volume as the repo so `-l` works there. **Treat the second tree's `node_modules` as read
    only**: `-l` shares inodes, so an `npm install`/`npm ci` run inside it — or anything that fires
    the `prepare` hook — mutates the dependencies of the checkout you were trying to leave alone.
- **Do not `pkill -f "next-server"` to fix that.** It matches every dev server on the machine, not
  yours — including the ones other agents are running from their worktrees, which is exactly what
  happened during M1c-07. Kill the PID you started, or the one `lsof -nP -iTCP:<port> -sTCP:LISTEN`
  names for the port you own — note that `next dev` is _two_ processes, a launcher and the
  `next-server` child that actually holds the port, and `lsof` names only the child. If you are one
  of several agents, take a port that is not 3000 and say which.
- **`next dev` can 403 its own `/_next/*` when the browser is on `127.0.0.1`**, and then no client
  component works — the page renders, a button takes your click, nothing happens, and the only
  trace is a warning in the dev log. `allowedDevOrigins` in `next.config.ts` fixes it, and that file
  records what was actually measured: a plain same-origin `<script src>` is **not** blocked, so this
  is not something a human typing the URL normally hits. It needs an `Origin: http://127.0.0.1:3000`
  header or a `sec-fetch-site: cross-site` classification, which is what browser-automation tooling
  sends — and that tooling is how every screen here gets reviewed.
- **The offline worker renders every Day Sheet on the tour, so a render-time side effect on
  `/day/[id]` fires eight times for one visit to the front door.** M1d-01's crawl follows the Tour
  view's own `/day/<id>` links with ordinary same-origin GETs — nothing in the request says it is a
  crawl, and nothing in `src/app/day/[id]/page.tsx` would suggest looking at `public/sw.js`.
  M1c-09's changed-since-last-viewed stamp was written this way and marked all eight Days as read
  before anybody opened one; measured against a production build, eight renders and eight
  `day_view` rows from a reader who had opened nothing. The crawl now sends `x-mt-warm: 1` and the
  page checks it. **Next's own router headers are not available for this**: `headers()` in a Server
  Component receives a custom header and does not receive `next-router-prefetch` or `rsc` — both
  measured with curl against `next start`, and the first version of that guard read the header that
  is never there.
- **Upgrading the Supabase CLI breaks two things on a local stack the old one created, and both
  look like your bug.** Measured going 2.98.2 → 2.115.0 (`brew upgrade supabase`; the Vercel CLI is
  an npm global despite the Homebrew symlink, so it is `npm i -g vercel@latest`).
  **A phantom `db diff`.** `supabase db diff --schema public,private` — CI's exact command —
  reported 76 lines of `grant … to "service_role"` against a database that was correct. The live
  database was initialised by the old CLI and the shadow is built by the new one, so the two
  disagree about `service_role`; CI never sees it because it builds both sides with one version.
  `supabase stop --no-backup && supabase start` recreates the stack and the diff is empty again.
  **`npm run invite` used to stop working here**, with `permission denied for table person` and
  then `permission denied for function create_person_invite`. The new CLI leaves the `postgres`
  role's default privileges in `public` as `service_role=Dxtm` — TRUNCATE, REFERENCES, TRIGGER,
  MAINTAIN — with no DML and no function EXECUTE, where production still has `arwdDxtm` and `X`
  (both read out of `pg_default_acl`). **The narrowing hit all three roles' defaults equally** —
  `anon` and `authenticated` read `Dxtm` locally against `arwdDxtm` deployed, exactly as
  `service_role` does. What survived is their grants on the tables that already exist, and only
  because M1a-02 declares those explicitly. `service_role` was the one role holding nothing but the
  default, so it was the only one that lost anything. **Fixed in `20260824220000_service_role_grants.sql`**, which declares it
  for existing objects and sets the default privileges so a future table does not reintroduce it —
  a no-op on production, which already had exactly these. `rls.sql` now asserts the grant over
  every table and every function in `public`, so it fails CI rather than failing an invite.
  **2.115.0 → 3.7.0 refused the config outright**, so every `supabase` command failed with
  `[inbucket] in supabase/config.toml is no longer supported`. Homebrew installed 3.7.0 on
  2026-12-19 without anybody asking for it. The section is `[local_smtp]` now, with the same keys,
  and `[auth.email]` and `[auth.sms]` `enable_signup` became `enabled`, because 3.x deprecated the
  old name. It means what it always did: that key turns the whole provider on or off, while new
  sign-ups are `[auth] enable_signup`. CI pins 3.7.0, and `database.types.ts` was regenerated on
  it.
  **The phantom `db diff` came back in a different form.** The stack 2.115.0 created was restarted
  under 3.7.0 with its volume kept (a plain `supabase stop`, without `--no-backup`). On it, CI's
  command printed ten `alter default privileges … revoke all` and `… grant` statements for `anon`
  and `authenticated`. Each one restates what `pg_default_acl` already holds there, so none of
  them changes anything. With `--use-migra` the same diff printed nothing, and `rls.sql` and
  `constraints.sql` both passed. 3.x diffs with pg-delta by default.
  **CI does not see them**: PR #98's run, which builds both sides on 3.7.0, passed the drift
  step with an empty diff. So they belong to a stack an older CLI created, and `supabase stop --no-backup && supabase start` clears them at the cost of
  the local data. The gate still fires under pg-delta: a table created by hand on the local stack
  put 8 lines naming it into CI's command, and none after it was dropped. Not measured under
  pg-delta: that an edited comment inside a function body still counts as drift (the PL/pgSQL
  bullet above was measured under migra).
  **What else 3.x changed that this repo leans on**, read from the v3.0.0 release notes rather than
  recalled. A command given no target acts on the local stack, so a bare `supabase db push` pushes
  to the **local** database and not to production. `--local` does nothing except warn. `--linked`
  is deprecated in favour of `--remote`. Every command that changes a hosted project fails
  unattended unless it is given `--yes`. Run `--remote`, read the target line it prints, then
  confirm.

- **The `storage` schema is outside every gate this repo runs, and that is four separate holes.**
  M2-02 put a private bucket and three `storage.objects` policies in
  `20260826120000_source_storage.sql`, and each of these was measured rather than assumed.
  - **`db diff` never looks at it.** CI's command is `supabase db diff --schema
public,private`, so a storage policy edited by hand on a live local stack is invisible to the
    drift check — the one thing that would otherwise catch a migration and a database disagreeing.
    Compare `pg_policies` for `schemaname = 'storage'` by hand, which is what `rls.sql` now does.
  - **A direct `delete from storage.objects` is refused for everybody**, by a BEFORE STATEMENT
    trigger (`storage.protect_delete`) that raises `42501 Direct deletion from storage tables is not
allowed` unless `storage.allow_delete_query` is `'true'`. It fires before any policy is consulted,
    so an assertion that "a member may not delete an object" passes against a policy letting the
    whole world through. `rls.sql` sets the GUC with `set_config(…, true)` first, and the pair that
    means something is the admin's delete removing a row in the same block.
  - **`create policy` on `storage.objects` works as `postgres` even though it owns nothing there.**
    `supabase_storage_admin` owns the table and `postgres` is neither its owner nor a member —
    checked on the deployed project, where `postgres` is not a superuser either — and the policy is
    created anyway. Measured on both, in a transaction that was rolled back. So a migration is the
    right place for these and needs no dashboard trip; do not spend an afternoon on the ownership
    error you are expecting.
  - **`postgres` holds `bypassrls` on production and locally, and is a superuser on neither** —
    `rolsuper` is false on both, read out of `pg_roles`. That is what lets `rls.sql` write its
    `storage.objects` fixtures before dropping into a restricted role, and it is worth stating
    because the obvious explanation for the bullet above is "it is superuser locally", which a
    review measured and it is not.
- **supabase-js sends a `Blob` as multipart and takes the content type from the Blob, ignoring the
  `contentType` option.** Any other body — an `ArrayBuffer`, a `Buffer` — goes raw with
  `contentType` as the header. Measured by `npm run probe:storage` on its first run:
  `upload(path, new Blob([png]), { contentType: "image/png" })` was refused by the bucket as
  `mime type application/octet-stream is not supported`, because that is what a Blob's `type` is
  when nothing sets one. It reads as the bucket rejecting a PNG. `createFileSource` passes
  `await file.arrayBuffer()` for that reason and for a better one: the content type is validated in
  TypeScript, stored on `source.mime_type` and enforced by the bucket, and all three have to be one
  string rather than three plus whatever the browser put on the `File`.
- **A header a Route Handler sets is replaced by a matching `headers()` entry in `next.config.ts`,
  and the more specific config entry is how you win it back.** M2-08's `/sources/[id]/file` returned
  `content-security-policy: default-src 'none'; sandbox` on its own `Response`; the browser was
  served `frame-ancestors 'none'`, which is the catch-all `source: "/:path*"` entry that has been in
  that file since M1c-07. Measured both ways against `npm run build && npx next start`, reading the
  response headers with a session cookie rather than in a browser. Adding a second entry for
  `source: "/sources/:id/file"` — after the catch-all, restating `frame-ancestors` so the route does
  not lose it — serves all three directives. **So a security header written in a route is worth
  reading back before believing**, because the failure is silent and the header that survives looks
  deliberate.
- **The reader's session cookie can be rebuilt outside a browser, which is how a Route Handler's
  headers get measured.** `@supabase/ssr` stores the whole session as `sb-<ref>-auth-token` =
  `base64-` + base64url of the session JSON, chunked at 3,180 characters into `.0`, `.1`, … and the
  ref for the local stack is the first hostname label, so `127`. Mint a session with
  `signedInClient` from `scripts/probe-session.ts`, build that cookie, and `fetch` the route with
  it: response headers, status codes and byte counts all become readable from a script. Browser
  automation cannot do this — the tooling refuses to hand back response headers — and `curl` alone
  has no session, so a signed-out request is the proxy's `307` and tells you nothing about the route.
- **An empty file input reaches a Server Function as a zero-byte `File` whose NAME depends on how
  the form was submitted, so a guard that reads the name is a guard that fails open.** This broke
  `/chat`'s paste box in production for the whole of M2-08: the guard was `picked.name !== ""` under
  a comment asserting an empty input arrives with an empty name, so every submission looked like it
  carried a file and pasting an email answered "One at a time: this reads either the text or the
  image" with no image on the form. Measured twice — on a production build by logging the part
  (`{"isFile":true,"name":"blob","size":0}`), and by parsing each wire shape through the same
  `Response.formData()` a Server Function receives:
  | on the wire                                                                                         | arrives as                | who sends it                     |
  | --------------------------------------------------------------------------------------------------- | ------------------------- | -------------------------------- |
  | `filename="blob"`                                                                                   | `File` `"blob"`, 0 bytes  | React's Server Function encoding |
  | `filename=""`                                                                                       | `File` `""`, 0 bytes      | a native multipart submit, no JS |
  | no `filename`                                                                                       | the string `""`           | a plain text field               |
  | `filename="a.png"`                                                                                  | `File` `"a.png"`, 3 bytes | somebody who chose a file        |
  | **Ask the size.** It is the reader's question rather than a fact about serialization, and it is the |
  | only thing true of all four rows. The wider lesson is the one this file keeps repeating and this is |
  | the most expensive instance of: every measurement in M2-08 was taken _with_ a file attached, so the |
  | path with no file — the primary one — was the one nothing ran.                                      |
- **Browser automation cannot resize the window here, and `window.open` with a `width=` feature can
  — which is how a narrow viewport gets driven at all.** `resize_window` reports success and changes
  nothing: measured on the same window twice, asking for 430 and then 500 both left `innerWidth` at
  1295, and a review agent independently hit a floor of 1224. `window.open(url, "name",
"width=500,height=800")` opens a real popup whose `innerWidth` is 500 and where
  `matchMedia("(min-width: 64rem)")` is false, so `lg:` rules genuinely do not apply and the
  narrow layout can be measured rather than reasoned about. Read the child's `document` through the
  returned handle and `close()` it when done. M2-20 needed this twice: once to establish that a
  `display: contents` wrapper contributes zero client rects below the breakpoint, and once because
  the first attempt shipped a comment saying the narrow path "could not be driven", which was true
  of the tool and not of the browser.
- **Do not switch branches in this checkout while a review subagent is running against it.** A
  reviewer reads the working tree as well as the diff, and M2-09's triage moved the tree out from
  under PR #63's review mid-run; that reviewer noticed and rebuilt its verification in a throwaway
  `git worktree`, which is the fix if you are the one being moved. If you are the one moving, commit
  and wait, or work in a worktree of your own — the same advice the two-`next dev` bullet above gives
  for ports, for the same reason.
- **React resets an uncontrolled form field when a Server Function answers**, which is why the paste
  box is controlled and why M2-08's file chip has to be cleared in the same breath. Measured on a
  production build: attach a file, submit, and when the action returns `input.files.length` is 0. A
  file input cannot be controlled, so this is the one place the reset is observable — and it is the
  measurement that settled a claim `src/app/chat/source-box.tsx` had been carrying as `UNVERIFIED`
  since M2-07. The trap is a screen that contradicts itself: React state saying a file is attached
  over a form that no longer carries one, so pressing again reads something else.
  **"Uncontrolled" is not the whole rule, and a controlled `<select>` is reset where a controlled
  `<input>` is not** (M2-28 item 4). The reset restores each control to its DOM _default_: for an
  input that is the `value` attribute, which React sets alongside the property, and for a select it is
  the `selected` attribute on an option, which React never sets for a controlled one. So a form whose
  action refuses redraws every text field holding what was typed, and the select alone snaps back to
  its first option. Traced on a production build in
  `src/app/day/[id]/edit/travel-editor.tsx`: at +0ms after submit the select read `ferry` at index 4,
  and from +50ms — when the action answered — `flight` at index 0, permanently.
  **Two obvious fixes do not work, both measured**, because the ordering is not what it looks like:
  re-committing the state inside the action runs _before_ the reset, and queuing that behind a
  `setTimeout(…, 0)` runs before it too, since the reset arrives with the server's answer tens of
  milliseconds later. What works is making the select uncontrolled — `defaultValue` puts the
  attribute there — with a `key` on it, so a value the app changes still takes.
  **`defaultValue` is read when the select mounts and not after**, which matters once the reader
  picks something: measured on `next dev` in PR #88, a `defaultValue` following a picked value in
  state left `defaultSelected` on the old option, so the reset snapped back anyway. The chip in
  `src/app/chat/source-box.tsx` writes `option.defaultSelected` in its change handler instead;
  re-keying on the pick works too, at the cost of the reader's focus.
  **This is a refusal-path bug and therefore an invisible one**: on the happy path the form is meant
  to clear, so nothing looks wrong until somebody is told to fix a field and the form has answered by
  forgetting what they typed.
- **The extraction model's per-image limit is stated in base64 and differs by provider, so the
  number the app can rely on is not the one the happy path gets.** 10 MB base64 on the Claude API
  directly, **5 MB on Amazon Bedrock and Google Cloud** — and the Vercel AI Gateway routes across a
  model's providers on its own (M2-10 watched it report four for one model), so the strictest was
  the one that had to hold. **Since M3-10 extraction is pinned to `anthropic`**, so the Bedrock and
  Google figures no longer bind this bullet's constant or the next one's; they were deliberately not
  raised. **UNVERIFIED: whether the gateway imposes a request-size limit of its own**, which is what
  to measure before citing the Claude API's numbers as the new ceiling. Base64 costs four bytes per
  three, so 5 MB encoded is 3.75 MB of file, which
  is where `MAX_IMAGE_BYTES` (3.5 MB) comes from and why it is far below the bucket's 10 MiB. The
  formats are JPEG, PNG, GIF and WebP, an animated GIF is read as its first frame, and an image is
  scaled to at most 2,576 pixels on the long edge before it is read — so a full-resolution phone
  photograph is the same Source as a smaller one with the extra bytes discarded on arrival. Read out
  of the vision documentation rather than recalled; the numbers are dated 2026-08-26.
- **A PDF is bounded by the whole request and not per image, which is a different number, a
  different provider ceiling and a limit the app cannot enforce at all.** The request cap is 32 MB on
  the Claude API, **20 MB on Amazon Bedrock and 30 MB on Google Cloud**, so the gateway's routing
  made 20 MB the one that had to hold until M3-10's pin — the same argument as the image bullet
  above, landing
  somewhere else, which is why `MAX_PDF_BYTES` (8 MB) and `MAX_IMAGE_BYTES` (3.5 MB) are two
  constants rather than one. **The limit that actually bites is pages**: at most 600 per request, or
  **100 when the request's context window is under 1M tokens**, and the documentation warns that a
  dense document fills the context before either, because every page is read as text _and_ as an
  image at roughly 1,500–3,000 text tokens plus the image cost. Nothing in this repo counts pages —
  it would mean parsing the document, since a page tree in a compressed object stream is not
  greppable — so a long PDF is refused by the provider rather than at the door, which is the one
  place the door-not-the-provider rule is knowingly broken (M2-09, recorded in its backlog entry).
  A PDF must be unencrypted and carry no password. Read out of the PDF-support and API-overview
  documentation rather than recalled; the numbers are dated 2026-08-26.
- **CSP `sandbox` is honoured for an HTML document and is not applied to a PDF**, so a comment
  claiming it defends a PDF served from your own origin is false. Measured in Chrome 149 (M2-09) by
  serving one 20 KB PDF and one HTML page from the same local server with the identical
  `frame-ancestors 'none'; default-src 'none'; sandbox`: the HTML document reads `origin` as
  `"null"` and does not run its inline `<script>`; the PDF reads the real origin, has
  `document.contentType` of `application/pdf`, and Chrome instantiates its viewer (it injects
  `pdf_embedder.css`). `next.config.ts` said that directive was "the one that will still hold when
  M2-09 serves a PDF" — written a milestone before anything could run it, which is the born-false
  shape. What does hold is that PDFium's script engine is not the web platform's, plus `nosniff` and
  an explicit content type off a closed list. **Screenshots cannot settle this**: the tooling's
  capture of a PDF tab is blank grey whether or not a CSP is present, because it does not capture
  plugin content — the DOM is what answers, not a picture.
- **`import "server-only"` throws under plain Node, so a probe cannot import a `server-only` module
  — and `--conditions=react-server` is the whole fix.** That package's `exports` map sends the
  default condition at a module whose entire body is a `throw`, and the `react-server` condition at
  an empty file, which is the resolution Next uses for a Server Component. Without the flag a probe
  dies on its first import with "This module cannot be imported from a Client Component module",
  which reads as a bug in the probe. `npm run probe:storage` passes it; nothing before M2-02 needed
  to, because `extract.ts`, `grounding.ts` and `changeset-review.ts` are all plain modules. This is
  what lets a probe measure the checked-in file rather than a rewritten copy of it, which is the
  same thing `scripts/at-alias.mjs` exists for.
- **Rebasing a stacked PR onto `main` and pushing before changing its base can leave the new head
  with no CI run, and closing and reopening the PR starts one.** Measured once, on PR #92's
  timeline and its Actions runs: head force-pushed to `ee05892` at 23:51:41Z on 2026-12-18, base
  changed from PR #91's branch to `main` four seconds later, no run for that commit until the PR
  was closed and reopened at 23:55, when one started and passed. `ci.yml` triggers on
  `pull_request` with no branch filter, so the base is not what excluded it. What was measured of
  the cause: `git merge-tree --write-tree db6b39d ee05892`, the old base's head against the rebased
  one, exits 1, so the PR conflicted with its base when the push landed. **UNVERIFIED, from memory
  of GitHub's documentation and not read for this**: that a `pull_request` workflow does not run
  while the PR conflicts, and that a base change is an `edited` event the default trigger ignores.
  If that is right, changing the base first and pushing second avoids it; that order was not tried.
- A `supabase db diff` that is interrupted can leave its shadow database running on `shadow_port`
  (54320), and every later diff then fails with "Try stopping the running project". It is an
  unnamed container carrying `com.supabase.cli.project=mister-tour`; remove it and retry.
- **`next dev` and `next start` disagree about Server Functions, and dev tells you the safe lie.**
  A cross-route action POST — an id posted to a route that does not import it — answers `200 {}`
  without running under `next dev`, and under a production build it is forwarded to a worker that
  owns the action and _runs_. That reads exactly like a framework access check and is not one; it
  cost this repo a merged-and-caught security claim in four checked-in files (M1c-07). Anything
  about Server Function dispatch, forwarding or reachability has to be measured against
  `npm run build && npx next start`, on a port that is not 3000.
- **`supabase/tests/rls.sql` owns five addresses** — `admin@`, `crew@`, `stranger@`, `outsider@`
  and `invitee@example.test` — and `auth.users` is unique on email. `npm run invite` to any of them
  makes the suite fail while building its own fixtures, on a database with nothing wrong with it.

## Design

Six approved screens are checked in as `design/*.dc.html` — read them for exact values rather
than inventing any. `design/Main.dc.html` is the Day Sheet, not a shell or an index.
`design/mister-tour-screens.html` is a generated bundle, not a source file; regenerate it rather
than editing it.

Palette roles, which are a system and not a mood:

- **Blue** `#7fa3c0` — structure, navigation, selection
- **Green** `#7f9c5a` — confirmed, saved, staff-only
- **Orange** `#f26a1b` — three uses only: set time, van call, primary action
- **Unresolved** — a human still has to decide this. The token is `unresolved`, and it references
  `day-rehearsal` rather than repeating its hex; there is no `amber`.
- Ground `#101519`, panel `#182027`, ink `#e6e9e4`, dim `#8fa0aa`, rule `#2c3a45`
- Day types — show orange, travel blue, off green, press `#4f8f8a`, rehearsal `#c79a3c`

Type: Barlow Condensed for panel labels (uppercase, wide tracking), Archivo for body,
IBM Plex Mono for every time and reference code so digits stay tabular.

## Look and feel

All of the above is tokenised in `src/app/globals.css` under `@theme` (M1b). Use the tokens; the
hex above is the summary and the artboards are the source. Read that file before writing UI —
it is commented, and two of its decisions will surprise you:

- **Tailwind's default palette, type ramp and tracking scale are cleared, not extended.** The
  palette is a closed system, so `bg-zinc-800` and `text-lg` are not near misses — they are
  classes that do not exist and will render as nothing at all.
- **The type ramp is named in px and valued in rem.** `text-15` is 15px at the default root and
  scales with the reader's font size, as does Tailwind's rem-based spacing alongside it.

The namespaces: surfaces `ground` `stripe` `card` `panel` `selected`, tinted bands `band-set`
`band-confirmed`, rules `rule` `rule-soft`, ink `ink` `ink-soft` `dim` `faint` `ink-set`, roles
`blue` `blue-bright` `green` `orange` `unresolved`, and `day-show` `day-travel` `day-off`
`day-press` `day-rehearsal`. Type is `text-11` … `text-62`, tracking is `tracking-4` …
`tracking-28` in hundredths of an em, and the faces are `font-label` `font-body` `font-mono`. Two
named spacing steps: `px-gutter` (18px, the phone gutter on every artboard) and `h-touch` (44px,
what every row and control is built to).

Fonts are loaded by `next/font` in `src/app/layout.tsx` and declared in a **plain `@theme`**.
Not `@theme inline`, which is what create-next-app leaves behind: `inline` never emits the token,
so Preflight resolves `--default-font-family` against a variable that does not exist and the
whole document falls back to the system stack. That failure is visible only in the built CSS.

Primitives live in `src/components/` — `SectionRule`, `DayTypeChip`, `MonoTime`, `PanelButton`,
`UnresolvedChip`, `PastedAt`, `StaffOnlyBadge`, `SaveState`, `NextDayBadge` (exported from
`mono-time.tsx`). `cn` in `src/lib/cn.ts` joins class names and nothing else; there is no
`tailwind-merge`, so a `className` that conflicts with a base class resolves by stylesheet order
and is a coin toss. **Choose each class once, per branch, from a table** — `PanelButton` and
`src/app/day-row.tsx` both show the shape. If a primitive needs to vary, add a prop rather than
overriding it from outside.

## Writing a screen

Every screen reads through `createServerSupabaseClient`, which reaches Postgres as `authenticated`
carrying the session's JWT. **There is no filtering to write and none to forget** (ADR 0002), and
no service-role path on a read. The consequence that catches people: an empty result is an answer,
not a failure — a reader on no Tour gets an empty array, so the Tour view has an empty state
rather than an error. `/auth/no-access` asks a _different_ question, whether the account resolves
to a Person at all, and only that page asks it.

Date handling lives in `src/lib/tour/dates.ts` and is not optional reading before you touch a date.
A Day's `date` is a calendar date, so `new Date("2026-08-31")` is midnight UTC and renders as the
30th in California; "today" is answered per Day against that Day's own zone; and anything reasoning
about today without knowing where it is uses the window today occupies across the planet. All three
are written out in that file, with the failure each one prevents.

## Signing in

Auth is a magic link and nothing else (M1c-01). `src/proxy.ts` — `proxy.ts`, not `middleware.ts`,
which Next.js 16 deprecated and renamed — refreshes the session on every matched request and sends
signed-out requests for anything outside `/auth` to `/auth/sign-in`. It does authentication only:
what a signed-in person may read is RLS's answer, settled per query (ADR 0002).

Four things are load-bearing. The first three come from ADR 0005, and the mechanics of all of them
are written out in `src/lib/auth/person.ts`, the callback
(`src/app/auth/callback/[[...invite]]/page.tsx` and its `actions.ts` — an optional catch-all,
because the invite token rides as a path segment) and `supabase/migrations/*_person_invite.sql`.

- **A session is not a Person.** Signing in proves an inbox. A Person is a record an admin already
  put on a Tour, and the callback resolves one rather than creating one. There is no branch that
  upserts from an email address and there must not be, because one `info@` belongs to three people
  at the same venue.
- **An account is linked to a Person by an invite and by nothing else** (M1c-02) — never by
  matching an address. The invite is the authority; the address on the row is so an admin can see
  who was written to.
- **Sign-in creates no accounts** (`shouldCreateUser: false`). An address nobody has invited gets
  no email — and the same "check your email" back, because the alternative is a logged-out form
  that answers whether a given person works for this tour. **That option governs the form and
  nothing else**: the publishable key ships to every browser, and with the project's sign-ups on,
  anyone can call `signInWithOtp` with `shouldCreateUser: true` themselves and have us mail any
  address (measured locally, M3-17). So sign-ups were turned off (M3-17, #62), and M3-09 turned
  them back on locally because anonymous sign-in needs them: **what keeps the door shut since then
  is the before-user-created hook**, which admits an anonymous account and refuses every other
  sign-up, password included, and the send-email hook, which mails nothing an anonymous account
  asks for. Production's sign-ups and anonymous sign-in went on on 2026-12-17, after both hooks
  were live there; a public OTP sign-up and a password `signUp` were then refused with a 403 and
  made no account (#9). The hook refuses
  `inviteUserByEmail` too, which is why `npm run invite` uses `admin.createUser` (ADR 0007, "As
  built"). Read production's value with `GET /auth/v1/settings` and the publishable key; it is
  read-only and reports `disable_signup`.
- **The two invite functions are `security definer` in `public`, not `private`.** They have to be
  callable over PostgREST and `private` is not an exposed schema, exactly as `create_share_link` is.
  The rule about who may invite still lives in the database, so the admin screen that turns up
  later calls the same function. Put the next one in the same place for the same reason.

**Every Server Function in the app is invocable, signed out, through any public route** — `/auth/*`,
and `/s/*` since M1c-08 added the Share Link view to `PUBLIC_PREFIXES`. M1d-11 added
`/api/cron/keepalive` for the scheduler, but on Vercel that path is not routable at all (measured on
its preview: GET `404`, POST answered by the not-found page), so it adds nothing there; M3-09's
`/api/cron/sandbox-cleanup` sits behind the same trigger and must keep it, since it holds the secret
key. Next
resolves an action id from a global map and forwards the POST to a worker that owns it, so the route
it is posted to is not a constraint — and `/auth/*` is public by construction, so `src/proxy.ts`
never sees those calls and no matcher change would let it. Authorization goes inside the function
(`requireSignedInPerson`), never in the proxy, which does authentication for navigations only.
`src/lib/auth/person.ts` has the measurement and the two wrong claims it replaced. The callback
follows the same rule from the other side: it verifies nothing on a `GET`, so opening the URL has no
side effect and only a same-origin POST signs anybody in (M1c-07).

An invite grants nothing on its own: it links an account to a Person, and what that Person may read
is `tour_person` and the policies in M1a-02. Invite somebody who is on no Tour and they sign in
successfully, resolve to a Person, and land on the Tour view's empty state.

**Creating invites is a script, not a screen** — `npm run invite`. M1c has no admin surface to hang
one on, and minting an invite needs the secret key regardless — it is what brings the
authentication account into being, which is why a reset costs you one.

## Running it locally

```sh
supabase start && supabase db reset       # keys are printed by `supabase status`
npm run invite -- b1a5e000-0000-4000-8000-000000000004 you@example.com
```

That is the seeded Person, who is the tour admin. **`next dev` must be running on port 3000 first**:
since M3-09 every auth email is sent by the app's own send-email hook, which the auth container
reaches at `host.docker.internal:3000`, so with no server there the invite reports that the link
could not be sent and the sign-in form says "check your email" over nothing. `.env.local` needs
`SEND_EMAIL_HOOK_SECRET` and `MAILPIT_URL` from `.env.example`. Read the mail at
http://127.0.0.1:54324 and open the link; you are signed in and claimed in one click. Re-running the invite withdraws whatever was
outstanding for that Person and sends a fresh one, which is also the answer to a link that expired
in somebody's inbox — the sign-in half is good for an hour, the invite for a week.

**Claiming that account with no browser takes one RPC, and the obvious route does not work.** A
probe needs a claimed account — `signedInClient` in `scripts/probe-session.ts` mints a session from
the secret key, and an unclaimed one resolves to no Person, so `seededTourId` throws "no readable
tour — is the fixture loaded and the account claimed?" and reads as a broken fixture. Opening the
printed callback URL does nothing: it verifies nothing on a `GET` by construction (M1c-07), so only
a same-origin POST claims anybody, which means a running dev server. The shortcut is that
`public.claim_person_invite` is the whole of that POST and is `grant execute … to authenticated` —
so a session client plus `rpc("claim_person_invite", { p_token })` claims it headlessly, where
`p_token` is the **path segment** of the printed link and not the `token_hash` query parameter
beside it. Do not write `person.auth_user_id` by hand instead: ADR 0005 says an account is linked by
an invite and by nothing else, and the function is that rule — a hand-written UPDATE is a local
database that no longer demonstrates what the code does. Measured in M2-14, which hit all of this
setting up `npm run probe:eval`.

- **`supabase migration up` applies a new migration to the local stack without a reset**, which is what you
  want once there is anything in the database worth keeping — a claimed account, an extraction's
  Changeset, anything a probe wrote. `supabase db reset` replays every migration from zero and
  takes all of it with it. Measured in M2-05, which added a column to `changeset` against a stack
  holding M2-04's extraction: the migration applied, the claimed account still signed in, and the
  nine `changeset_item` rows were still there. Follow either with `npm run db:types`, which CI
  checks.
  **This is the rule, not a preference: the owner's settings block `supabase db reset` in auto
  mode** unless they ask for it by name, whatever state the stack is in. Read off the rule list a
  session is given, 2026-12-18; it lives in the owner's settings and not in this repository, so it
  can change with no diff here. That covers the reset at the top of this section too. Where a reset
  really is the remedy — `npm run probe:eval` prints one when an approved Changeset has written
  into the tour — ask the owner. `supabase stop --no-backup` loses the same data and is not
  blocked, so ask before that as well.
- **`supabase db reset` wipes the authentication account**, so re-run the invite after every one.
  The symptom otherwise is a page saying you are not on a tour, which looks exactly like a bug you
  just introduced.
- **`.env.local` has to point at the local stack**, not the deployed project, or the sign-in form
  emails a real address.
- Template changes in `supabase/config.toml` are read when the containers start, so a `db reset`
  alone will not pick them up — `supabase stop && supabase start` will.
- Production's email templates and redirect allow-list live in the Supabase dashboard, not in this
  repo (M1d-03). Getting the allow-list wrong fails soft and confusingly; that entry says how.
- **`vercel env pull` overwrites `.env.local` with the deployed project's values**, which undoes the
  bullet two above this one in one command — the pulled file points `NEXT_PUBLIC_SUPABASE_URL` at
  production, and then the sign-in form emails a real address. Pull to a path (`vercel env pull
/tmp/x.env --environment=development`) and copy the one line you came for.
- **Extraction credentials: a key locally, OIDC in a deployment** (M2-04). The AI SDK resolves
  `AI_GATEWAY_API_KEY` first and falls back to `VERCEL_OIDC_TOKEN` —
  `getGatewayAuthToken` in `@ai-sdk/gateway` returns the key immediately and only reaches
  `getVercelOidcToken()` without one. A deployment sets neither: Vercel mints an OIDC token per
  request, so production holds no long-lived gateway secret, and adding the key there would trade
  that away for nothing. Minting one is `vercel ai-gateway api-keys create`, no dashboard needed.
  **The OIDC token does NOT need re-pulling, and the first version of this bullet said it did.**
  `@vercel/oidc` refreshes it itself, from the CLI login plus `.vercel/project.json`: measured by
  unsetting `VERCEL_OIDC_TOKEN` entirely and calling `getVercelOidcToken()`, which returned a fresh
  token valid another 12 hours with no `vercel env pull`. The 12-hour lifetime is real and the
  errand built on it was not. **So the two reasons to hold a key are the ones that survive that**:
  it carries a spend cap (on gateway-billed spend only since M3-08, below), and it works where the
  refresh cannot — a fresh clone, a `git worktree`,
  or CI, none of which have `.vercel/project.json`.
  **The key carries a $50/month cap** with alerts at 75% and 100%
  (`--budget 50 --refresh-period monthly --alert-thresholds 75,100`) — roughly 2,000 warm calls at
  M2-17's measured $0.0256, or 1,000 cold at M2-12's $0.049, so how many extractions it buys depends
  on how close together they fall. (Gateway-billed calls only since M3-08 — see below.) It was $20 until M2-17, whose eval work spent $3.63 of it and
  found the key at $19.77 with a session still running.
  **A key's budget cannot be edited, which is the thing to know before trying.** There is no
  `api-keys update` on the CLI at 59.6.2, `PATCH /v1/api-keys/<id>` answers "Nothing to update:
  provide `name` and/or `metadata`", and guessing at the `ai-gateway/budgets` endpoints risks
  writing a **scope-level** budget, which is everybody's and would cap production's gateway-billed calls too. So raising a
  cap means creating a second key at the new figure and repointing `.env.local` — which is what
  happened, and the old key is left alive rather than removed so the swap stays reversible.
  `vercel ai-gateway api-keys remove <id>` retires it. **Read the spend with `list`, never `inspect`** — `vercel ai-gateway
api-keys inspect <id>` prints `budget none` for a key that has one, so it reads as "no cap was
  ever set"; `vercel ai-gateway api-keys list -F json` carries `quota.currentSpend` and
  `quota.limitAmount`. Both measured against this key while it held $0.0545 of spend.
  **Since M3-08 the tokens are paid by the Max plan's monthly API credits, not by the gateway, and
  that moved what every cap above covers.** The Vercel team has a bring-your-own-key Anthropic key
  (AI Gateway → Bring Your Own Key) from a dedicated Console organization that holds nothing but the
  plan's $100 a month — no purchased credits, no card, no auto-reload. Measured 2026-12-08 with one
  five-token call of `EXTRACTION_MODEL` each way — the laptop key, and an OIDC token with the key
  unset (the development environment's, refreshed by `@vercel/oidc`; not one minted inside a
  production deployment): both came back `finalProvider: "anthropic"`, one provider attempt,
  `credentialType: "byok"`, and `cost: "0"` against a `marketCost` of `0.00018`. That is n=1 each.
  The Console's Billing page then read promotional credit **$99.99 of $100.00**, purchased balance
  $0.00, no payment method — the cent being those two calls and the dashboard's key test.
  **Since M3-10 extraction is pinned to the `anthropic` provider** (`EXTRACTION_ROUTING` in
  `src/lib/tour/extract.ts`), because a call the gateway serves on another provider does not use
  this key and bills the gateway's credits. Unpinned, `fallbacksAvailable` read `bedrock`,
  `claudeaws` and `vertexAnthropic`; pinned, empty (one call per credential, issue #18). **It costs
  failover, and it does not stop "Fallback to Vercel Keys"** below. Measured 2026-12-11 (M2-71,
  #39) on a **modified** call — `EXTRACTION_ROUTING` plus `anthropic.structuredOutputMode:
"outputFormat"`, which shipped extraction does not set and which is what drew the 400 — so this
  is not a failure production extraction meets. `routing.modelAttempts[0].providerAttempts` listed
  two attempts, both `provider: "anthropic"` and both 400: the first on `credentialType: "byok"`,
  the second on `"system"`. It retried even a non-retryable 400. That `system` is Vercel's own key,
  billed to the gateway's credits, is what Vercel's docs say rather than a reading.
  **UNVERIFIED: what that retry cost** — no balance was read before or after; the reasoning is that
  a 400 is refused before inference, and that a failure reaching inference would be paid from the
  pool. **The fallback is left on, by the owner's decision (M3-16, #54)**: when the BYOK call fails,
  extraction can still be answered at the pool's expense if the `system` retry succeeds — in the
  one measured case it did not, and whether an exhausted Console organization falls back at all is
  the UNVERIFIED a few lines below. `npm run probe:eval` fails a pass served on `system`, because
  `servedBy` reads the attempt that succeeded — checked by handing it the measured shape with the
  model attempt and the second provider attempt both marked successful, which reads `anthropic` on
  `system`. Production has no such check; the gateway's `/v1/credits` balance is the place to look.
  **What Vercel's BYOK page says, read 2026-12-02's edition on 2026-12-08, and not measured here:**
  BYOK keys are team-scoped, so every project on the team calling Anthropic through the gateway
  shares the same $100; spend through them is "metered separately" and not counted in budgets, so
  the laptop key's `--budget` no longer covers local extraction; **Fallback to Vercel Keys** is on by
  default and retries a failed BYOK call on Vercel's keys, billed to the gateway's credits; turning
  it off is team-wide and adds a fee of $0.20 per 1,000 BYOK requests; the gateway uses the oldest
  enabled key per provider and falls back to Vercel's keys rather than to a standby one; and BYOK
  requests need a **positive gateway credit balance** or are refused with a `402`. That last one
  matters here: the gateway pool held $17.74 on 2026-12-08 (`/v1/credits`), and if fallback ever
  drains it, extraction stops even with Console credits left.
  **So production is bounded, not hard-capped**: by the $100 a month plus the team-wide gateway pool,
  provided nobody turns on auto top-up, and that pool is shared with any other project on the team.
  **UNVERIFIED: what an exhausted Console organization does through the gateway** — whether
  Anthropic's "credit balance is too low" refusal falls back as the docs' general rule says, and what
  `/chat` shows if it does not. The owner chose not to measure it (M3-08, issue #8): the app is used
  rarely enough to deal with it when it happens. **Production's own extraction was measured the same day**, from the
  deployment, through `/chat` on mistertour.app signed in as the demo's presenter account: one
  extraction, the gateway's `/v1/credits` balance unchanged at $17.7432606 before and after, and
  the Console's promotional credit down from $99.99 to $99.93. An older Anthropic key was already In Use on the
  team when M3-08 began; the new one showed In Use only once that was disabled.
  **A 429 saying `No access to this model at this time` is the GATEWAY refusing, before it contacts
  any provider — and the provider's status page will tell you nothing.** The message reads as "you
  are going too fast" and the SDK raises it as `GatewayRateLimitError` after its two retries, so the
  first two guesses are the key and the burst rate. Both are wrong. Measured in M2-10 against
  `anthropic/claude-opus-5`:
  - `providerMetadata.gateway.routing.totalProviderAttemptCount` is **0**. The gateway made no
    provider call at all, so nothing that happened at Anthropic, Bedrock or Vertex is involved.
    **This field is the diagnosis** and it is in the 429 body — read it before theorising.
  - Forcing the route with `providerOptions: {gateway: {only: ["anthropic"]}}` changes
    `resolvedProvider` and changes nothing else: still 429, still zero attempts.
  - `vercel ai-gateway models endpoints anthropic/claude-opus-5` reported **98.7–100% uptime on all
    four providers** at the same moment, and `status.claude.com` reported no incident. Both were
    telling the truth; neither is about this.
  - The key held $0.26 of its $20 and `/v1/credits` answered 200.
  - `anthropic/claude-opus-4.8`, `4.6`, `claude-sonnet-5` and `claude-haiku-4.5` all answered **200**
    on the same key within the same second. Only opus-5 refused.
  - Over 42 probes in 14 minutes, opus-5 answered **3 times and never twice in a row** — **4 in 57
    over 19 minutes** by the time the poller was stopped, which is the figure M2-10's entry quotes
    and is the same run read later, not a second measurement — so a
    pre-flight check that takes one 200 as "it is back" is worthless — measured, by a poller that
    did exactly that and whose run 429'd two minutes later.

  **UNVERIFIED: why the gateway refuses.** Intermittent success plus `rate_limit_exceeded` plus a
  listed model is consistent with a shared allocation this account is mostly at the back of the
  queue for, and that is a guess. What is established is where the refusal is made, which is enough
  to stop looking at the provider.
  **It reaches production**, so it is worth recognising rather than debugging: `/chat` shows M2-07's
  `not-read` state, the Source is kept and nothing is proposed. Correct behaviour, and not a bug.
  **Failures that look alike, and one that lies.** `GatewayAuthenticationError` is the SDK's class
  for a rejected key _and_ for a bad OIDC token — same class, `statusCode: 401`, differing only in
  message, so read the message. A `403 customer_verification_required` is a different thing
  entirely: the team has no card on file and nothing is served until one is, free credits included.
  It is what blocked M2-04's first call. **Do not check any of this against `/v1/models`** — that
  endpoint answers `200` with no `Authorization` header at all and `200` with an empty bearer, so
  the obvious diagnostic gives a confident all-clear from a shell holding no credential; only a
  malformed one gets a 401. `/v1/credits` discriminates properly, and all six cases were measured:
  `curl -s -o /dev/null -w '%{http_code}' https://ai-gateway.vercel.sh/v1/credits -H "Authorization:
Bearer $AI_GATEWAY_API_KEY"` — 200 with a good key, 401 with none, empty or bad.

## Deploying

Production is Vercel, at `https://mistertour.app`, reading the Supabase project in the table above.
Deploys go out through the Vercel CLI. The `.vercel/` directory is gitignored and holds the project
link; `vercel link` also appends `.env*` to `.gitignore` if you let it, which re-ignores the
committed `.env.example` — the existing rule already handles env files correctly, so drop that line.

Three things here are not guessable from the files.

- **Production credentials live in `.env.prod`, and the name is load-bearing.** Next.js loads
  `.env`, `.env.local`, `.env.production` and `.env.production.local` automatically; it does not
  load `.env.prod`. That is the point — the secret key bypasses RLS entirely, so it must never
  arrive by default in a command someone ran for another reason. `npm run invite` is
  `--env-file-if-exists=.env.local`, so pointing it at production is deliberate and explicit:
  `node --env-file=.env.prod scripts/invite.mts <person-id> <email>`. The local and production
  secret keys are both `sb_secret_` plus 41 characters, so they cannot be told apart by eye; if one
  is in the wrong file the symptom is `401 Invalid API key` with a hint about another project.
- **`supabase db push --remote` is how a migration reaches production.** Before CLI 3.x this was
  plain `supabase db push`, and that command now pushes to the local stack (see the CLI-upgrade
  bullet above). Unattended it needs `--yes`, and an interactive prompt defaults to No. **Under
  3.7.0 the first `--remote` command of a shell waits for a macOS Keychain dialog** that gives it
  the access token, unless `SUPABASE_ACCESS_TOKEN` is set. An agent cannot click that dialog.
  Measured: `supabase db push --remote --dry-run` printed `Target: project mister-tour … ·
production`, then `Waiting for macOS Keychain access`, and nothing else for 50 seconds. The
  section above says migrations go through the Supabase MCP tools; those write a version number of
  their own, which then disagrees with the file in `supabase/migrations/`. Push the file. M1c-08's
  went out this way and was verified in step with local rather than assumed — zero table-level
  `anon` grants, seven column-granted tables, `person.email` refused, `mistertour.app/s/<bogus>`
  rendering the dead-link screen.
  **It pushes the tree, not the migration you meant.** A file in `supabase/migrations/` dated
  after the target's latest migration goes out with no question; one dated before it is refused,
  and the refusal recommends `--include-all`, which is the flag that ships it. So a checkout
  carrying another branch's migration can ship that one too, and that error is a reason to stop
  and look rather than to add the flag. Run it from a checkout of the branch being shipped, with
  `--dry-run` first, which prints the list and applies nothing. Measured on CLI 2.115.0, before
  `--remote` existed, with
  `supabase db push --local --dry-run` and one stray file each way: the later one was listed under
  `migrations`, the earlier one exited with `LegacyDbPushMissingRemoteError`. Local stack only;
  nothing unintended has reached production this way.
- **Measure auth mail on the local stack, not on production.** Production sends real mail from
  `noreply@mistertour.app`, and the local stack's mail lands in Mailpit instead, so a question
  about what a mailer path does is answered there. ADR 0007 records the method: switch the
  settings in `supabase/config.toml` for the run, restart the stack, then restore the file and
  restart again. This is a default and not a ban: the presenter invite after a demo reset is an
  ordinary production send. It began as a line an agent wrote in a handoff message on 2026-12-16
  and was repeated as a rule; the owner did not set it.
- **Custom SMTP is a prerequisite for a working deploy, not a production nicety.** Supabase will not
  let you edit an email template until the project has SMTP configured, and the stock templates
  break both auth flows rather than merely looking wrong. `supabase/config.toml` has the detail
  beside the two template declarations.
- **The Supabase redirect allow-list can be checked without sending anything.** `GET
/auth/v1/verify?token=invalid&type=magiclink&redirect_to=<url>` answers with a `Location` that is
  either the URL you asked for — meaning it is on the list — or the project's Site URL, meaning it
  was silently substituted. That is the whole failure mode from M1c-01, made observable in one
  curl, and it is how the production list was verified rather than by reading the dashboard back.

## The tour in the seed data

Marisol Vance, Coast Road Solo 2026, 31 Aug – 7 Sep. The dates, cities and routing are a real
artist's West Coast run, the one the app was dogfooded on; the artist, the tour, the venues, the
people and the hotels are fictional, replaced throughout the history before the repository was
published. Where a comment or the backlog says "the real tour", "the real routing" or "on
production", it means that run under these names — and, for "on production", before M3-07. Keep
the seed true to that shape rather than filling it in.

**Production is the public demo since M3-07, and holds this seed and nothing real.** On
2026-12-07 the real tour's data was backed up outside this repository and
`scripts/demo-reset.sh --linked` replaced it with the seed, `supabase/fixtures/day-sheet.sql` and
the two Share Links in `supabase/demo/share-links.sql`, whose tokens are in the README on purpose.
Two things follow that would surprise you elsewhere. **Production has one invited account, and
inviting another onto the demo is a decision rather than a chore** (the anonymous accounts of demo
visitors, since M3-09, are not invited and are deleted after a day). M3-08 decided the first: a presenter
address, a `+` alias of the owner's used for nothing else, invited as the seeded Tour admin on
2026-12-08 so `/chat` could be demonstrated and measured there. The reset below deletes it, so
re-run the invite with `.env.prod` after one. The reason it is a decision: one account resolves to one Person, the
oldest — `private.current_person_id()` is `order by p.created_at, p.id limit 1`, read rather than
run, and `findClaimedPersonId` orders the same way — so an address put on the demo's organization would shadow
any real organization the same address joined later. A real tour goes in a new organization with
an address the demo has never seen. And **re-running the reset is how the demo is repaired**: it
deletes every row in `public` and every authentication account, checks the result before it
commits, and `--dry-run` does all of it and rolls back. Since M3-09 it then empties the Sources
bucket through the Storage API, outside the transaction and sparing any Sandbox made since, so it needs `.env.prod` for `--linked`
(`.env.local` for `--local`), and a dry run removes no file. Every visitor's Sandbox goes with it.

The seed is also deliberately incomplete. `seed.sql` has no Events, no Travel, no Accommodation
bookings and no venue addresses, because the real routing has none and a fabricated record poisons the grounding
context M2 is graded against (ADR 0003, M1a-08). A screen that needs data the seed does not have
has to decide what to do about that, and say which it chose — it is not licence to invent a tour.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
