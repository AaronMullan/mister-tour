# Backlog

Tasks are sized to one sitting. IDs are stable — say "do M1-06" and it means this.

Decisions behind these live in [CONTEXT.md](../CONTEXT.md) and [docs/adr](./adr). Nothing here
re-argues a decision; if a task seems wrong, the ADR is the thing to change first.

Status: `[ ]` open · `[~]` in progress · `[x]` done

---

## M0 — Foundations `done`

- [x] **M0-01** Domain glossary and five ADRs
- [x] **M0-02** Git repo, private GitHub remote
- [x] **M0-03** Next.js 16 scaffold (TypeScript, Tailwind, App Router)
- [x] **M0-04** Supabase project `mister-tour` (us-west-1)
- [x] **M0-05** Core schema migration — 12 tables, RLS enabled, no policies yet
- [x] **M0-06** Design canvas approved — six screens, blue/green/orange

---

## M1a — Data layer `done`

Nothing here has a screen. Finish it before building UI so the read side has something real
underneath it.

- [x] **M1a-01** RLS helper functions in `private` — resolve the signed-in identity to a Person,
      test Tour membership, test Tour admin. `security definer`, `search_path = ''`, execute
      revoked from `anon`/`authenticated`.
      Execute could not be revoked: Postgres checks function EXECUTE against the querying role
      when it evaluates a policy, so revoking it breaks every policy rather than closing
      anything. Unreachability comes from the schema instead — `private` grants no USAGE to
      either role and is not an exposed PostgREST schema. Reasoning is in the migration header.
- [x] **M1a-02** RLS policies for the touring tables — Act, Tour, Day, Event, Venue,
      Accommodation. Read for anyone on the Tour, write for Tour admins.
      Also covers Organization, Person and tour membership, which the read side needs and which
      would otherwise be unreachable. Grants narrowed at the same time: Supabase's defaults left
      `anon` fully granted on every table with RLS as the only lock.
- [x] **M1a-03** RLS policies for the sensitive tables — Travel and Accommodation booking,
      honouring `visibility = 'staff'`. This is the one that matters; see ADR 0002.
      `staff` resolves to Tour admins — `tour_person.access` is the only access level the schema
      has. If it was ever meant to be "the working crew but not the artist", that is a third
      access level and an ADR change, not a policy change.
- [x] **M1a-04** Share Link identity — mint a scoped token for one Day, and the policies that
      let a logged-out holder read that Day and nothing else.
      The token travels as an `x-share-token` request header, which PostgREST exposes to SQL, and
      is stored only as a SHA-256 hash. A scoped JWT was the alternative and lost: it cannot be
      revoked, so honouring `revoked_at` would need the same table lookup anyway.
- [x] **M1a-05** RLS test suite — one test per population (admin, crew, share link, stranger)
      per table, asserting row counts. Depends on M1a-01…04.
      `supabase/tests/rls.sql` — 96 read assertions across eight populations, plus twelve write
      attempts. All passing; verified against a deliberately wrong expectation so a green run
      means something.
- [x] **M1a-06** Generated TypeScript types, checked in, plus the regenerate script.
      Generated from the local stack rather than the deployed project, so the types describe the
      migrations the repo owns. `npm run db:types`, which needs `npm run db:start` first.
      `src/lib/supabase/types.ts` adds the glossary's names on top. It used to restate the
      CHECK-constraint unions by hand as well; M1a-10 made those native enums, so they are derived
      now.
- [x] **M1a-07** Supabase clients — server and browser — and `.env.example`. Confirm anon key
      reads honour RLS.
      Three clients, not two: the Share Link reader must reach Postgres as `anon` regardless of
      any session in the same browser, so it uses plain `supabase-js` rather than `@supabase/ssr`.
      Confirmed against the live REST API — with the publishable key and no token, five tables
      return no rows and the other seven are refused for lack of a grant.
- [x] **M1a-08** Seed the real tour: Marisol Vance, Coast Road Solo 2026, all 8 days
      31 Aug – 7 Sep with day types, venues and cities. Real data, not fixtures.
      Must be written by the service role: nobody is an admin of an organization with no Tours,
      so the first Tour and its first `tour_person` row cannot be inserted through RLS.
      `supabase/seed.sql`, applied automatically on `supabase db reset`. Idempotent by fixed uuid,
      so re-running never overwrites a dogfood edit. Venue `address` and `capacity` are null
      rather than guessed, and no Events, Travel or Accommodation bookings are seeded — the
      routing has none, and inventing them would poison the grounding context M2 is graded
      against (ADR 0003).
- [x] **M1a-09** Organization-consistency constraints. RLS says who may write a row, not whether
      the row is well-formed: a Tour admin can currently insert a Day carrying a different
      `organization_id` than its Tour. Same for Event, Travel, booking and tour membership.
      Triggers or composite foreign keys, one migration.
      Composite foreign keys, not triggers — eleven references widened to carry `organization_id`,
      so Postgres enforces the pairing on insert and update without a function to maintain. The
      old single-column keys are dropped rather than kept: two foreign keys between the same pair
      of tables makes a PostgREST embed ambiguous. `supabase/tests/constraints.sql` covers it,
      18 assertions.
- [x] **M1a-10** Native Postgres enums for the closed sets — `day_type`, `visibility`,
      `tour_person.access`, travel `mode`. They are CHECK constraints today, which the type
      generator cannot see, so every one arrives in TypeScript as plain `string` and the unions in
      `src/lib/supabase/types.ts` have to be maintained by hand against them. Enums would make the
      generator emit the unions itself and delete that whole class of drift.
      Done, and the generator emits the value arrays too, so `DAY_TYPES` and friends are derived
      rather than restated. The one narrowing still made by hand is `DayOffset`, which is a
      smallint bounded by a CHECK — an enum of "zero" and "one" would be worse.
      Note for later: `alter type … add value` cannot run in the same transaction that uses the
      new value, so adding a day type and backfilling with it is two migrations.

## M1b — Look and feel `done`

- [x] **M1b-01** Design tokens into `globals.css` — the blue/green/orange palette, day-type
      colours, and the type ramp. Lift exact values from `design/*.dc.html`.
      Tailwind's default palette, type ramp and tracking scale are cleared rather than extended,
      so a stray `bg-zinc-800` renders as nothing visible instead of quietly working. Type is
      named in px and valued in rem, so the ramp and Tailwind's rem-based spacing move together
      when a reader enlarges their font. Two values are not in any artboard and are commented as
      such: `color-scheme: dark`, and a focus ring, which the screens do not depict and which the
      app cannot ship a keyboard path without.
- [x] **M1b-02** Fonts — Barlow Condensed, Archivo, IBM Plex Mono via `next/font`.
      Self-hosted, which matters more here than usually: a stylesheet fetched from Google at
      load-in is a request that does not come back (ADR 0004). Archivo loads as one variable
      file; the other two have no variable cut, so they list exactly the weights the artboards
      use. Declared in a plain `@theme`, not the `@theme inline` create-next-app leaves behind —
      `inline` never emits the token, so Preflight's `--default-font-family` resolved against a
      variable that did not exist and the document silently fell back to the system stack. That
      was visible in the built CSS and not in the source.
- [x] **M1b-03** Base primitives — section rule, day-type chip, mono time, panel button.
      In `src/components/`, with a `cn` that joins and nothing more: no `tailwind-merge`, because
      the primitives are shaped so nothing needs overriding — what varies between artboards is a
      prop, and a caller's `className` never collides with a base class. The 32/38/40px buttons
      and the green approved button belong to the editor and the Changeset review, so they are
      left for the screens that need them rather than guessed at.

## M1c — Screens

- [x] **M1c-01** Auth: magic-link sign-in page and callback.
      `src/proxy.ts`, not `middleware.ts` — deprecated and renamed in Next.js 16. It refreshes the
      session before every matched request, which is what makes the swallowed cookie write in
      `src/lib/supabase/server.ts` safe, and turns away signed-out requests to anything outside
      `/auth`.
      The callback is written in M1c-02's shape rather than the obvious one: it establishes a
      session and then asks `src/lib/auth/person.ts` to resolve it to a Person, which is allowed
      to answer nothing. No branch there creates a Person and none matches on an address
      (ADR 0005) — the claim slots into the one marked seam. An account that resolves to nothing
      lands on `/auth/no-access` rather than on an app with every screen mysteriously empty.
      Sign-in does not create accounts either (`shouldCreateUser: false`), so today the only way
      in is an account made by hand — see "Signing in" in AGENTS.md. An address with no account
      is told the same thing as one with an account, because a logged-out form that answers
      "does this person work for this tour?" is a directory.
      The magic-link email template is overridden (`supabase/templates/magic-link.html`) so the
      link carries a `token_hash` to our own callback instead of a PKCE code through the auth
      server's. A `token_hash` verifies from any browser: ask for a link on a laptop, open it on
      the phone you actually read the tour on. The `code` path still works and is kept as a
      fallback for a project whose templates have not been customised — production's template
      lives in the dashboard, not in this repo (M1d-03).
      An adversarial review of the PR found the enumeration claim above was false as first
      written: Supabase's send limiter is per user, so reporting `over_email_send_rate_limit`
      answered exactly the question the form is not supposed to answer. Both that and
      `otp_disabled` are swallowed now. It also found that a `redirect_to` missing from the allow
      list is silently replaced with the Site URL rather than refused, which lands the emailed
      link on `/` — the proxy forwards a stray token to the callback so that fails soft instead of
      dead. `SITE_URL` is new in `.env.example` and must be set in every deployed environment
      (M1d-03): without it the destination of a sign-in email is derived from request headers,
      which the caller writes.
      Reviewed a second time, by a fresh-context agent, once that became the process (AGENTS.md).
      Four findings, three fixed here. Redirects built by the proxy carried `Set-Cookie` without
      the `Cache-Control` that must accompany it — observed on both sides of the fix by forging an
      expired access token, and the failure the comment on `setAll` was written to prevent.
      `findClaimedPersonId` threw on any Postgrest error with no `error.tsx` anywhere to catch it,
      so a blip right after `verifyOtp` ended sign-in on Next's default error page with no way to
      retry — the callback URL re-verifies a spent OTP. And `PanelButton` emitted both `h-13` and
      `h-touch` for `size="form"` with `iconOnly`, which `cn` cannot resolve; height is now chosen
      once rather than asserted in a comment. Every other button combination renders identically.
      The fourth was rejected: it claimed the proxy should forward `?error=` to the callback, but
      the auth server returns that in the URL fragment, which no server ever sees. The residual —
      no "link expired" message when the allow-list is wrong — is recorded against M1d-03.
- [x] **M1c-02** Account claim — first sign-in links the auth account to an existing Person by
      invite, never by email match. See ADR 0005.
      A `person_invite` table shaped like `share_link` — token held only as a SHA-256 hash,
      `expires_at`, `revoked_at`, `organization_id` carried through composite foreign keys — plus
      the two functions that use it. `create_person_invite` mints one for an organization admin;
      `claim_person_invite` validates and links in a single statement and returns null rather than
      raising on anything spent, revoked, expired or already taken. It has to be a function
      because someone mid-claim is nobody: `person_update_org_admin` asks whether you are an
      organization admin, and the answer resolves through a Person that does not exist yet.
      Both live in `public` rather than `private` despite the wording here, for the reason
      `create_share_link` does: `private` is not an exposed schema, so a function there cannot be
      called at all. The rule is still in the database, next to the policies, which was the point.
      The token rides as a path segment — `/auth/callback/<token>` — and the callback route says
      why at length. Short version: the email template appends `?token_hash=…` to `RedirectTo`, so
      a query parameter there collides, and the `&` fix turns Supabase's silent allow-list
      fallback from a soft landing into a URL no browser will open.
      Nothing matches on an email address. The invite token is the authority, and the address on
      the row is there so an admin can see who was written to. An invite for a Person somebody
      else has already claimed refuses, and so does a second invite claimed by an account that
      already holds a Person in the same organization — which is ADR 0005's own `info@` example,
      and would otherwise be a unique-key violation raised at someone mid-sign-in.
      **Invites are created by a script** (`npm run invite`), not a screen and not a UI-less
      Server Function. M1c has no admin surface, the invite needs the secret key regardless, and a
      POST endpoint with no caller is a worse thing to leave lying around than a command. The
      admin check lives in the database so the screen that eventually appears inherits it.
      Coverage: `rls.sql` grew a thirteenth table and the whole claim path (104 read, 25 write
      assertions), `constraints.sql` four more. One assertion is written against the catalog
      rather than by calling the function — a function EXECUTE denial under `set local role`
      segfaults the Postgres image the local stack and CI both run, reproducibly, including for
      `create_share_link`, which predates this. It does not happen through PostgREST, where an
      ungranted RPC is an ordinary 401.
      Reviewed adversarially by a fresh-context agent before merge, which is now the process (see
      AGENTS.md). Nine findings; four fixed here — a race where two live invites for one Person
      let both claims win and silently overwrite each other, a script that would send a
      guaranteed-dead invite to a Person already claimed by another account, a throw that would
      500 a request already carrying a session, and a test whose comment claimed a null-minter
      assertion it never made (the shape every service-role-minted invite has). Two more findings
      were M1c-01's rather than this task's — the proxy dropping the `Cache-Control` that must
      accompany a `Set-Cookie`, and the signed-in gate swallowing the callback's `?error=link` —
      and both are fixed on that branch, where its own review found them independently. Three
      deferred, to M1c-03, M1c-07 and M1c-08; the third of those, `PanelButton`'s `h-13`/`h-touch`
      collision, turned out to be M1c-01's new code rather than M1b's and was fixed there instead.
- [x] **M1c-03** Tour view — day list with legs, day types, today marker, unresolved chips.
      Replaces the M1b specimen at `/`. Read entirely through RLS: the Tours a reader can see are
      the Tours they are on, and the empty answer to that query is a screen rather than a failure.
      **The `/auth/no-access` gap is closed by this screen, not by the gate.** The gate fires once,
      on the callback, and Tour membership changes after it — somebody added on Tuesday would still
      be bounced on Wednesday. Checking it per request means a query per navigation in the one place
      the Next.js docs say authorization does not belong. And RLS answers it for free on a query
      this page already makes: zero Tours _is_ the answer. So `/auth/no-access` keeps asking whether
      the account resolves to a Person — and its copy now says that, and points at the invite link
      that fixes it, rather than talking about tours — and the Tour view answers its own empty case
      every time it is opened.
      Four things the one-line entry above did not say, and what each was decided as.
      **Legs render conditionally; the seed is unchanged.** The routing has no legs and M1a-08 would
      not invent any (ADR 0003), and `design/TourView.dc.html` draws no leg heading either — so
      conditional rendering is what makes the code match the approved screen rather than a fallback
      for missing data. Verified by typing two legs into the local database and reading them back.
      Consecutive runs, not values, so a tour that returns to a region says so twice in date order.
      A tour that is only half legged up gets a bare rule where the heading would be, because
      without one the unlabelled days sit flush under the last leg and read as part of it.
      **The today marker is answered per Day, against the zone that Day carries** — a show in Big
      Sur is still tonight's show at 01:00 in a hotel two zones away, which is ADR 0001's argument
      about Events applied to the Day. Seen by shifting the seeded dates locally so a show landed on
      today, and the zone half checked directly: at 05:30 UTC on 3 Sep the Los Angeles Day is still
      the 2nd. An unusable `day.timezone` falls back to UTC rather than throwing, because `Intl`
      rejects a name Postgres accepted and a typo should not take the tour list down.
      **The unresolved chip is derived from the record, not parsed out of `notes`.** The artboard's
      "LAX OR BURBANK?" is the tour manager's own words, and in the seed those words are inside
      prose; turning that sentence into that chip is a heuristic over free text that fails silently
      the first time somebody writes a note differently, and there is no field for a short label to
      live in instead. So the chip asks what the row can answer — this Day names nowhere — and says
      which field is missing. On the real tour that puts a chip on exactly the two Days the artboard
      draws one on. The note stays a note, which is where `design/Main.dc.html` renders it (M1c-04).
      **Names come from the data, values from the artboard**, so it is Sterling Theatre and Lantern
      Theatre. The artboard is stale on both and PR #11 exists to have corrected them.
      Three rows differ from the artboard and all three are the same reason — it shows information
      the schema has no field for. The today row's "set 21:00" is an Event and needs a rule for
      which Event is the set time, recorded against M1c-04 below. The two travel rows' titles are
      that day's note.
      One residual, stated rather than left to be found: an account that resolves to no Person also
      reads zero Tours, so if it returns to `/` on a session it already has — rather than through
      the callback, the only thing that routes to `/auth/no-access` — it gets this screen's message
      instead of that page's. Both are true and only the more specific advice is lost. Not fixed by
      redirecting, because `/auth/no-access` already redirects back here once a Person resolves and
      the opposite edge would bounce somebody between two pages when the database flaps.
      Also here: a fifth primitive, `UnresolvedChip`, and `--color-unresolved` naming the amber that
      `design/Changeset.dc.html` spends on the same job. The rows do not link anywhere yet; their
      destination is the Day Sheet.
      Reviewed adversarially by a fresh-context agent before merge, which is the process (AGENTS.md).
      Fourteen findings; eleven fixed here, one recorded below, one rejected, one answered in a
      comment. Every one was reproduced before it was believed, and every one that was fixed was
      re-run after. Worth naming the two that were not caught by writing the code carefully.
      The Tour picker compared against UTC's date while the Day rows compared against their own
      zones, so on a Pacific tour at 18:00 on the final show — UTC already the next day — the tour
      had "ended" and the app opened on the next one, with tonight nowhere on the screen. Up to
      seventeen hours of it, invisible on a seed with one Tour because the past-tour fallback
      rescued it by accident. `tour` carries dates and no zone, so today is now the window it is
      across the planet — UTC-12 to UTC+14 — and a Tour is current as long as it is current
      anywhere. The same finding turned up two more in that function: an undated draft beat a run
      starting in ten days, and "the most recently finished" was really the latest-_starting_,
      because the list is ordered by `starts_on`.
      And `placeOf` used `??` where the callers used truthiness, so a `city` cleared to `''` — free
      text with nothing constraining it — rendered a row with no title at all _and_ an amber chip
      beside the blank. `groupByLeg` guarded the identical hazard one function away.
      The chip's predicate changed as well, and for the better: it asked "does this Day name
      anywhere" while the label promised "Venue?", so a show Day holding a city with no `venue_id` —
      a routing hold, the most ordinary unresolved thing on a tour — rendered identically to a
      confirmed booking. The question is per day type now, so the label is true.
      Rejected: the `Intl` formatter cache is an unbounded module-level Map keyed on `day.timezone`.
      Only Tour admins can write that column, the keys are a handful of IANA names, and caching the
      UTC fallback under a bad key is what makes the fallback cheap.
      **Not addressed, and nothing owns it yet: there is no way to reach a second Tour.** RLS allows
      a Person on two concurrent Tours and `chooseCurrentTour` collapses them to one with no
      affordance for the others. Left alone deliberately — single-tenant, one seeded Tour, and no
      artboard for a switcher, so building one would be inventing a screen. It becomes a task the
      first time a second Tour exists.
- [ ] **M1c-04** Day Sheet — the deliverable. Schedule with `+1` handling, venue, hotel,
      travel, notes. Per-viewer filtered by RLS.
      Owns **which Event is the set time**, from M1c-03. `event` has a `title` and no type column,
      so "the set" is a rule somebody has to write down — this screen needs it for the orange band
      and the Tour view needs it for the `set 21:00` its artboard puts on today's row, which is the
      one thing that screen could not build. Whatever is settled here, the Tour view reads.
      Also owns **linking the Tour view's rows to a Day**. They are inert today because this route
      does not exist.
- [ ] **M1c-05** Copy as text — plain-text day sheet on the clipboard, formatted to survive
      being pasted into WhatsApp.
- [ ] **M1c-06** Print stylesheet for the Day Sheet — PDF via the browser, no render service.
- [ ] **M1c-07** Day editor — day type, schedule rows, venue and accommodation links,
      visibility toggle, inline edit.
      Two things left over from M1c-01 have to be settled before this screen writes anything, and
      both are harmless only while nothing mutates.
      **Login CSRF.** The callback establishes a session from a bare GET, so a link requested for
      the attacker's own address and opened by someone else silently signs that person into the
      attacker's account. Today they would type an advance into a tour that is not theirs. The fix
      is a confirmation step — the callback renders "sign in as x@y?" and a POST does the verify —
      which also stops mail scanners consuming links, and costs one click. A nonce cookie is the
      other option and gives up the cross-device property the whole email template was chosen for.
      **Server Functions are reachable through the public prefix.** An action id resolves from a
      global manifest, so posting one to `/auth/sign-in` runs it with no gate, and the gate's 307
      preserves method and body. Both harmless while every action is RLS-bound; the day editor's
      are not automatically. Check authorization inside each Server Function — the Next.js docs
      say the same, at `01-app/03-api-reference/03-file-conventions/proxy.md`.
- [ ] **M1c-08** Share Link — admin creates and revokes; logged-out view renders one Day.
      Check `hasSignInToken` in `src/proxy.ts` before adding a route, from M1c-02's review. It
      forwards any non-`/auth` request carrying a `code` query parameter to the auth callback,
      query intact — and `code` is a generic enough name that a Share Link or a promoter code
      would be silently hijacked into a sign-in attempt, becoming a 405 if it was a POST. It could
      not be tightened at the time without giving up the documented fallback it exists for: a
      `redirect_to` missing from Supabase's allow-list is replaced by the bare Site URL, and the
      stock PKCE template's `?code=` is exactly what lands. The `token_hash` half is already
      unambiguous. Latent today — nothing uses `code`.
- [ ] **M1c-09** Changed-since-last-viewed highlighting on the Day Sheet.

## M1d — Ship

- [ ] **M1d-01** Service worker caching the current Tour's Days for offline reading.
- [ ] **M1d-02** PWA manifest and icons — installable on a phone home screen.
- [ ] **M1d-03** Deploy to Vercel, env vars, production domain.
      The redirect allow-list is the setting to get right, and M1c-01's review found the cost of
      getting it wrong is one notch worse than recorded. An origin missing from the list is
      silently replaced with the Site URL, so an emailed link lands on `/` — the proxy forwards a
      stray `token_hash` from there, so sign-in still works. But when the auth server rejects a
      link it hands the reason back in the URL _fragment_, which never reaches the server at all;
      landing on `/` therefore loses "that link has expired" and shows a bare sign-in form. With
      the list correct the link lands on `/auth/callback`, which answers `?error=link` and says
      so. Nothing in the app can recover the fragment server-side, so the allow-list is the fix.
- [ ] **M1d-04** Dogfood pass — walk the real tour on a phone and write down what's wrong.

---

## M2 — Chat ingestion

Do not start before M1a-08 and M1c-04. Extraction is graded against real existing records;
testing it against an empty database flatters it badly (ADR 0003).

- [ ] **M2-01** `source` and `changeset` tables, plus `source_id` provenance columns on every
      extractable table. One migration.
- [ ] **M2-02** Private storage bucket for Sources, signed access, admin-only, per-Source delete.
- [ ] **M2-03** Grounding context builder — the Tour's Days, Venues, Accommodations and People,
      shaped for the prompt.
- [ ] **M2-04** Extraction call via AI Gateway — one call, union of proposed operations,
      referencing existing records by id.
- [ ] **M2-05** Changeset review UI — per-item approve/reject, entity resolution choice,
      before/after on edits.
- [ ] **M2-06** Apply approved items transactionally, writing provenance.
- [ ] **M2-07** Paste text as a Source.
- [ ] **M2-08** Drop an image as a Source — vision extraction.
- [ ] **M2-09** Drop a PDF as a Source.
- [ ] **M2-10** Extraction eval set — a dozen real emails with expected output, so changes to
      the prompt are measurable rather than vibes.

---

## Deliberately not doing

Recorded so they don't get re-proposed. Guest lists, set lists, accounting and settlement,
tasks, advance templates, tour books, in-app messaging, push notifications, `.ics` import,
structured passport/visa/medical fields, and local-first offline editing (ADR 0004).

## Parked

- **Email-in** — a forwarding address per Tour so an advance never needs the app opened. The
  highest-leverage feature in the product; deliberately after M2 because it drags in inbound
  mail infrastructure.
- **Read-side chat** — "where are we sleeping Thursday?". Cheap once M2's tool layer exists,
  but it must respect visibility before it ships.
