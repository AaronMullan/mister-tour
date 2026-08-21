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

## The tour in the seed data

Marisol Vance, Coast Road Solo 2026, 31 Aug – 7 Sep. Real dates, real venues — this is the
tour the app gets dogfooded on, so keep it accurate.
