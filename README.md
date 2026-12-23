# Mister Tour

Tour management for live music. You paste an advance email, or drop in a photo or PDF of an
itinerary, and the app proposes structured changes that you approve one by one. Crew, the artist
and outside parties each get a read-only day sheet showing what they're meant to see and nothing
else.

It was built for one real artist's West Coast run and used on it. The names in this repository
are fictional (see [The seed data](#the-seed-data)).

**Try it:** [start the demo](https://mistertour.app/auth/demo). You get your own copy of the
fictional tour below, with no email or password: paste an advance email into the Thread, approve what it
proposes, and watch the Day Sheet change. Nobody else sees your copy, and it is deleted, with
everything you pasted, within about 25 hours. Reads are limited per visit and across the demo each
day.

Or, with no sign-in at all, [a show day](https://mistertour.app/s/e93315b2aecbda9de20149b9ed339ac784be9e0d1ab0db785e7e3dc2ac8b463b)
and [a travel day](https://mistertour.app/s/ab6e8ff4c1980d526e7468f75bd7da2180d949472ca3aeaa9bd92fca726537d0)
as an outside party holding a Share Link sees them. mistertour.app holds the fictional tour and
the visitors' copies of it, and nothing else.

| Tour view                                        | Day Sheet                                      | Share Link                                       |
| ------------------------------------------------ | ---------------------------------------------- | ------------------------------------------------ |
| ![The Tour view](docs/screenshots/tour-view.png) | ![A Day Sheet](docs/screenshots/day-sheet.png) | ![A Share Link](docs/screenshots/share-link.png) |

![A Changeset: a pasted email on the left, the four records proposed from it on the right](docs/screenshots/changeset.png)

## Stack

- **Next.js 16** on the App Router, with React 19 Server Components and Server Functions, in
  TypeScript.
- **Supabase**: Postgres with row-level security, auth by magic link, and private storage for
  uploaded Sources.
- **AI SDK 7** through **Vercel AI Gateway**, calling Claude for extraction.
- **Tailwind CSS 4**, with the default palette and type scale cleared and replaced by the
  design's tokens.
- An installable PWA with a service-worker read cache, so a day sheet still opens in a venue with
  no signal ([ADR 0004](docs/adr/0004-read-cached-not-local-first.md)).
- Vercel for hosting, Resend for email.

## Visibility is enforced by the database

The app does no visibility filtering of its own
([ADR 0002](docs/adr/0002-visibility-enforced-by-rls.md)). Every screen reads through a Supabase
client running as the signed-in user, and Postgres row-level security decides which rows come
back. No read path uses the service role. So a screen has no filter that someone could forget to
write.

Four kinds of reader share the same tables: a tour admin, the crew, the artist, and an outside
party holding a **Share Link**. A Share Link is a hashed token that expires and can be revoked,
and it is scoped to one Day. The anonymous role can read only the columns that a Share Link
sheet shows. The grants are made column by column, so a staff-only field cannot be read at all,
not merely left undrawn.

[`supabase/tests/rls.sql`](supabase/tests/rls.sql) checks every kind of reader against every
table. CI runs it on every pull request, against a throwaway Postgres rebuilt from the migrations
from scratch. It has 168 read assertions and 189 write assertions, and
[`constraints.sql`](supabase/tests/constraints.sql) adds 110 more.

## Extraction is one grounded call behind an approved Changeset

A single advance email can describe a flight, a hotel and a schedule change, and all three can
refer to each other and to records that already exist. So extraction is **one model call**,
given the tour's existing records as context. It proposes operations that refer to those records
by id ([ADR 0003](docs/adr/0003-one-grounded-extraction-call-behind-an-approved-changeset.md)).
Nothing is written until a person approves the resulting **Changeset**. It is approved as a set
in one action, but the items where an error is quiet (times, dates, time zones, confirmation, flight,
phone, room and seat numbers, a value the screen flags, and any edit to an existing record) each need their own approval first
([ADR 0006](docs/adr/0006-chat-is-a-conversation-of-proposals.md)).

That call can be made again. A message about a pending card in `/chat` is a **Correction**: a fresh
grounded call over the Source and every Correction so far, whose result replaces the pending
Changeset and keeps the version it replaced, so the Correction can be undone. An item exactly
matching one in the replaced version keeps the decision made on it, unless it points at another
proposed item, and the review screen shows what the Correction changed, dropped and added
([ADR 0006](docs/adr/0006-chat-is-a-conversation-of-proposals.md)). Before either call, a typed
message is sorted by a smaller model (Haiku) into a new Source or a Correction, and asked about when
the sort is unsure ([ADR 0008](docs/adr/0008-the-model-sorts-a-typed-message-and-asks-when-unsure.md)).

Errors in extraction are quiet: a set time an hour off still looks plausible. Every written record keeps a
reference to the Source it came from.

The prompt is measured, not tuned by feel:

- **An eval set.** `npm run probe:eval` runs 12 cases against the real model, five times each by
  default. Each case is a Source plus assertions about what the Changeset must and must not
  contain, for example a Person already on file, a hotel's name leaking into a Venue, or a Day
  that isn't on the tour. The last full run passed all 12 cases, two runs each.
- **A metered cost.** Every model call is recorded with its token counts, including cache reads
  and writes. Measured from billing across 142 calls, an extraction costs **about $0.026** when
  the prompt cache is warm and about $0.06 when it is cold. The eval set calls the model, so it
  stays out of CI.

## How the documentation fits together

- [`CONTEXT.md`](CONTEXT.md): the glossary. The code, the schema and the docs use these words.
- [`docs/adr/`](docs/adr): the decisions that were real trade-offs.
- [`docs/BACKLOG.md`](docs/BACKLOG.md): every finished task, with what it decided and what it
  handed on. Code comments point into it.
- [`docs/pull-requests/`](docs/pull-requests): every merged pull request, with the written triage
  of each adversarial review. Commit messages cite
  them as `PR-N`.
- [`AGENTS.md`](AGENTS.md): working notes for whoever touches the code next, human or agent.
  Most of it covers things that cost an afternoon to find out.

## Running it locally

You need Node 24, Docker and the [Supabase CLI](https://supabase.com/docs/guides/local-development).

```sh
npm install
supabase start          # prints the local URL and keys
supabase db reset       # applies the migrations and the seed
```

Create `.env.local` and point it at the **local** stack, using the values `supabase status`
prints. (`.env.example` documents every variable, but its two public values belong to the
deployed project.)

```sh
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<publishable key>
SUPABASE_SECRET_KEY=<secret key>
AI_GATEWAY_API_KEY=<only needed for extraction>
```

Accounts are created by invite only. Invite yourself as the seeded tour admin, then start the app:

```sh
npm run invite -- b1a5e000-0000-4000-8000-000000000004 you@example.com
npm run dev
```

Open the link from the local mailbox at http://127.0.0.1:54324 to sign in. `supabase db reset`
deletes the account, so run the invite again after each reset.

## The seed data

[`supabase/seed.sql`](supabase/seed.sql) holds the tour the app was used on: eight days from
31 August to 7 September 2026, with five shows. The dates, cities and routing are the real run's.
Every name is fictional: the artist, the tour, the venues, the people, the hotels and the booking
details. They were replaced throughout the git history before this repository was published.
The pull-request archive uses the same fictional names.

The Day Sheet and Changeset screenshots also use `supabase/fixtures/day-sheet.sql` and one
extraction from an invented email, because the seed has no schedule yet.

## How it was built

It was built by one developer working with AI coding agents (Claude Code). From the sign-in screen
onward (PR-14), every pull request was reviewed by a separate agent that had not written the code. The author then triaged each finding
in writing: fix it now, defer it to a named task, or reject it with a reason. Those triages are in
[`docs/pull-requests/`](docs/pull-requests). AGENTS.md records the rules this produced and the
mistakes each rule came from.

## License

[MIT](LICENSE)
