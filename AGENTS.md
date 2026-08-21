<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Mister Tour

A simplified tour-management app for live music. Chat-first data entry — paste an email or drop
an image and an AI proposes structured changes you approve — plus a filtered read-only view so
crew, the artist and outside parties see what they should.

Single-tenant for now. Every table carries `organization_id` so multi-tenancy is a migration
rather than a rewrite.

## Start here

Read these three before doing anything, in this order:

1. **[CONTEXT.md](./CONTEXT.md)** — the glossary. Use these words; the `_Avoid_` lines are
   deliberate. Say Accommodation, not Hotel; Person, not User.
2. **[docs/adr](./docs/adr)** — five decisions that were real trade-offs. If a task looks
   wrong, change the ADR first, not the task.
3. **[docs/BACKLOG.md](./docs/BACKLOG.md)** — tasks with stable IDs (`M1a-01`). Update the
   status boxes as you go.

The decisions in the ADRs are settled. Don't relitigate them mid-task — flag the concern and
carry on, or propose changing the ADR explicitly.

## Environment

|                  |                                                                      |
| ---------------- | -------------------------------------------------------------------- |
| Supabase project | `mister-tour` · ref `thwzxmqplxcwqtveupxu` · us-west-1               |
| Supabase org     | `AaronMullan's Org` · `woundhxeghvziqdyqnqo`                         |
| GitHub           | `AaronMullan/mister-tour`, private                                   |
| Design canvas    | (private design canvas, not published) |
| Issue tracker    | None, deliberately. `docs/BACKLOG.md` is it.                         |
| Vercel           | Not yet linked. CLI not installed (`npm i -g vercel`).               |

Migrations live in `supabase/migrations/` and are applied through the Supabase MCP tools.
`supabase/seed.sql` holds the real tour and is applied on every `supabase db reset`.

## Working on this

`main` moves through a pull request, never a direct push. GitHub cannot enforce that here —
branch protection and rulesets are both behind Pro for private repos — so a `pre-push` hook in
`.githooks/` stands in for it, installed by `npm install` via the `prepare` script. If a push to
`main` is refused, that is the hook and the answer is a branch and a PR, not `--no-verify`. The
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
and it re-reads its own reasoning rather than the diff. M1c-01 is the argument: it shipped with a
comment above the sign-in action explaining why the form must not be an email-enumeration oracle,
and the code directly underneath was one. Nine real defects came out of that review, one of which
falsified the PR's own security claim.

Triage means deciding, in writing, on each finding: fix it now, record it against a later backlog
task, or reject it with a reason. A finding that contradicts a settled ADR is not a finding — say
so and move on. Everything fixed or rejected goes in the PR; everything deferred goes in
`docs/BACKLOG.md` against the task that will own it, the way two of M1c-01's landed on M1c-07.

## Design

Six approved screens are checked in as `design/*.dc.html` — read them for exact values rather
than inventing any. `design/mister-tour-screens.html` is a generated bundle, not a source file;
regenerate it rather than editing it.

Palette roles, which are a system and not a mood:

- **Blue** `#7fa3c0` — structure, navigation, selection
- **Green** `#7f9c5a` — confirmed, saved, staff-only
- **Orange** `#f26a1b` — three uses only: set time, van call, primary action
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
`blue` `blue-bright` `green` `orange`, and `day-show` `day-travel` `day-off` `day-press`
`day-rehearsal`. `unresolved` is a sixth role added in M1c-03 — the amber two artboards spend on
"a human still has to decide this" — and it references `day-rehearsal` rather than repeating its
hex. Type is `text-11` … `text-62`, tracking is `tracking-4` … `tracking-28` in
hundredths of an em, and the faces are `font-label` `font-body` `font-mono`. Two named spacing
steps: `px-gutter` (18px, the phone gutter on every artboard) and `h-touch` (44px, what every
row and control is built to).

Fonts are loaded by `next/font` in `src/app/layout.tsx` and declared in a **plain `@theme`**.
Not `@theme inline`, which is what create-next-app leaves behind: `inline` never emits the token,
so Preflight resolves `--default-font-family` against a variable that does not exist and the
whole document falls back to the system stack. That failure is visible only in the built CSS.

Primitives live in `src/components/` — `SectionRule`, `DayTypeChip`, `MonoTime`, `PanelButton`,
`UnresolvedChip`.
`cn` in `src/lib/cn.ts` joins class names and nothing else; there is no `tailwind-merge`, so a
`className` that conflicts with a base class resolves by stylesheet order and is a coin toss. If
a primitive needs to vary, add a prop rather than overriding it from outside.

`src/app/page.tsx` is the Tour view — see below.

## Reading the tour

`/` is the Tour view (M1c-03) and the app's front door. Two queries, both through
`createServerSupabaseClient`, both answered by the policies — there is no filtering written there
and none to forget (ADR 0002). The Tours a reader can see are the Tours they are on, so **zero
Tours is an answer and not a failure**, and the screen says so rather than rendering an empty list.

That is also where the `/auth/no-access` gap landed. That page asks whether an account resolves to
a Person; being on a Tour is a different question, and only a screen can ask it every time rather
than once at the callback. Its copy now says what it asks, and points at the invite that fixes it.

Three things about it are decisions rather than details, and all three are written out at length
where they live:

- **Legs render only where there is a leg** (`src/lib/tour/day-list.ts`). The real routing has
  none, the artboard draws none, and inventing some in the seed would poison M2's grounding
  context. Consecutive runs, not values.
- **Today is per Day, in that Day's zone** (`src/lib/tour/dates.ts`). Everything else in that file
  is a calendar date held in UTC on purpose: `new Date("2026-08-31")` formatted in Los Angeles is
  the 30th, which would start the tour a day early for the person running it.
- **The unresolved chip is derived, not parsed.** A Day that names no place gets a chip saying
  which field is missing. The artboard's chip text lives inside `day.notes` as prose and there is
  no field for a short label, so the note stays a note and the chip asks what the row can answer.

The rows do not link anywhere yet; the Day Sheet is M1c-04, which also has to settle which Event
is the set time before either screen can show one.

## Signing in

Auth is a magic link and nothing else (M1c-01). `src/proxy.ts` — `proxy.ts`, not `middleware.ts`,
which Next.js 16 deprecated and renamed — refreshes the session on every matched request and sends
signed-out requests for anything outside `/auth` to `/auth/sign-in`. It does authentication only:
what a signed-in person may read is RLS's answer, settled per query (ADR 0002).

Two things about it are load-bearing, and both come from ADR 0005.

- **A session is not a Person.** Signing in proves an inbox. A Person is a record an admin already
  put on a Tour, and the callback resolves one through `src/lib/auth/person.ts` rather than
  creating one — there is no branch there that upserts from an email address, because one `info@`
  belongs to three people at the same venue. An account that resolves to nothing is signed in and
  reads zero rows everywhere, which is fail-closed and would be baffling, so it lands on
  `/auth/no-access` instead.
- **Sign-in creates no accounts** (`shouldCreateUser: false`). An address nobody has invited gets
  no email — and the same "check your email" back, because the alternative is a logged-out form
  that answers whether a given person works for this tour.

## Invites

The link between an account and a Person is made by an invite and by nothing else (M1c-02). The
whole of it is `supabase/migrations/*_person_invite.sql`: a `person_invite` row naming one Person,
carrying a token stored only as a SHA-256 hash, with an `expires_at` and a `revoked_at` — the same
shape as a Share Link, for the same reasons.

Two functions, and both are `security definer` in `public` because they have to be callable over
PostgREST, exactly as `create_share_link` is:

- `create_person_invite(person, email, expires_in)` mints one and returns its plaintext token
  once. Organization admins, plus the service role while there is no admin screen.
- `claim_person_invite(token)` links the signed-in account to the Person the invite names and
  spends the invite, in one statement. It returns null — never an error — for an invite that is
  unknown, expired, revoked, already spent, or aimed at a Person somebody else has claimed.
  Someone mid-claim is nobody, so they cannot write `person.auth_user_id` through RLS; that is why
  this is a function and not an update.

The token travels as a **path segment**, `/auth/callback/<token>`, not a query parameter. The
callback route explains why at length: the email template appends `?token_hash=…` to whatever
`RedirectTo` holds, so a query parameter there produces one parameter holding two values, and
writing the template with `&` instead turns Supabase's silent allow-list fallback into a URL no
browser will open. `supabase/templates/invite.html` is overridden for the same reason the
magic-link one is — a `TokenHash` verifies from any browser, a PKCE code does not.

**Creating invites is a script, not a screen** — `npm run invite`. M1c has no admin surface to hang
one on, and the invite needs the secret key regardless (it is what brings the authentication
account into being). The rule about who may invite still lives in the database, so the admin screen
that turns up later calls the same function as the signed-in admin.

```sh
supabase start && supabase db reset       # keys are printed by `supabase status`
npm run invite -- b1a5e000-0000-4000-8000-000000000004 you@example.com
```

That is the seeded Person, who is the tour admin. Read the mail at http://127.0.0.1:54324 and open
the link; you are signed in and claimed in one click. Re-running it withdraws whatever was still
outstanding for that Person and sends a fresh one, which is also the answer when a link has expired
in somebody's inbox — the sign-in half of it is good for an hour, the invite for a week.

An invite grants nothing on its own. It links an account to a Person; what that Person may read is
`tour_person` and the policies in M1a-02. So invite somebody who is on no Tour and they sign in
successfully and read nothing — they do **not** land on `/auth/no-access`, because that page asks
whether the account resolves to a Person and it now does. `person_select_colleague` lets everyone
read their own row, so the resolve succeeds and the callback sends them to `/`. Put the
`tour_person` row in before you send the invite. M1c-03 owns closing the gap properly.

`.env.local` has to point at the local stack rather than the deployed project, or the form emails
a real address. Sent mail is caught by the local stack and read at http://127.0.0.1:54324.
Template changes in `supabase/config.toml` are read when the containers start, so a `db reset`
alone will not pick them up — `supabase stop && supabase start` will.

The magic-link email is a checked-in template (`supabase/templates/magic-link.html`) rather than
Supabase's default, so the link lands on `/auth/callback` carrying a `token_hash`. That verifies
from any browser — ask for a link on a laptop, open it on the phone you read the tour on — where
the default template's PKCE code only works in the browser that asked. The callback still accepts
a `code`, so a project running the stock template signs people in rather than failing at the last
step. Production's template and redirect allow-list live in the Supabase dashboard, not in this
repo (M1d-03).

## The tour in the seed data

Marisol Vance, Coast Road Solo 2026, 31 Aug – 7 Sep. Real dates, real venues — this is the
tour the app gets dogfooded on, so keep it accurate.
