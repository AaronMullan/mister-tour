# Backlog

Tasks are sized to one sitting. IDs are stable — say "do M1a-06" and it means this.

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

## M1c — Screens `done`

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
      first time a second Tour exists. (It did: M2-55 built the switcher.)
- [x] **M1c-04** Day Sheet — the deliverable. Schedule with `+1` handling, venue, hotel,
      travel, notes. Per-viewer filtered by RLS.
      `/day/[id]`, from `design/Main.dc.html`. One query with embedded resources, and PostgREST
      resolves an embed as the same role in the same statement — so `event`, `travel` and
      `accommodation_booking` each come back filtered by their own policies, the staff/tour split
      included. There is no `visibility` filter in the screen and there must not be (docs/adr/0002).
      A Day you may not read and a Day that does not exist are the same 404, deliberately: a 403 on
      a real id beside a 404 on an invented one is an oracle for which Days exist, which is exactly
      what a Share Link holder must not be able to ask (M1c-08).
      Four things the one-line entry did not say, and what each was decided as.
      **Which Event is the set time: a column, `event.kind`, and never the title.** `event` has free
      text and no type, so "the set" had to be written down somewhere. Matching on the word fails
      silently the first time somebody types "Showtime" or "Vance — 80 min", and it fails by
      rendering an ordinary grey row where the one thing everybody opens the sheet for is meant to
      be; M1c-03 turned down the identical shortcut for the unresolved chip. The enum has two values
      and not a vocabulary of event types — `set` and `van_call` — because those are the two rows
      the design draws in orange and every other row renders identically, so a wider column would be
      structure no screen reads. **The label still comes from `title`**, so a bus tour writes "Bus
      call" and gets BUS CALL; `kind` decides emphasis and nothing else. Nothing forbids two sets on
      one Day — a matinee and an evening show is real, the sheet draws both, and the Tour view takes
      the first and says so. Easier to add that constraint later than to unpick one.
      The Tour view reads it, which closes M1c-03's open item: today's row now says `set 21:00`
      where every other row says its city. A second query rather than an embed, so a sixty-date
      routing does not drag every Event across the wire for ten of them, and it lands on the partial
      index the migration adds. It fails soft — an Event query that blips logs and leaves the city.
      **The seed has nothing for most of this screen, and the answer was not to seed more.** No
      Events, no Travel, no bookings, no venue addresses, because the real routing has none and
      M1a-08 would not invent any (docs/adr/0003). So every section renders only when it has
      content, and the schedule — the reason anybody opens a day sheet — has an empty state naming
      where times come from rather than a blank. On the real tour that is a true header, a true day
      type and the tour manager's own note on three of the eight Days, and it fills in from the day
      editor (M1c-07) or from extraction (M2).
      That is not checkable by reading it, so there is also `supabase/fixtures/day-sheet.sql`, which
      loads `design/Main.dc.html` into a local stack — the artboard's own times, notes and names,
      not new fiction — and puts the built screen beside the approved one. Not the seed: nothing
      applies it, `db reset` wipes it, CI never sees it, and every row carries an `f1c7` uuid.
      **The PRODUCTION contact the artboard draws has no table, so it is not drawn** (closed by M1c-07,
      which built `venue_person`; the rest of this paragraph is the reasoning that deferred it). A venue-side
      production manager is not in the schema — `venue` has a name, an address and a note, a Person
      is organization-scoped with no link to a room, and `design/DayEditor.dc.html` has no field for
      one either, so a migration inventing that relationship would be inventing it for nobody. What
      the schema does hold is who is running this Tour, which is what `design/ShareLink.dc.html`
      draws in the same slot — so the sheet renders the Tour's admins, labelled with their `role`.
      Under their own CONTACTS heading rather than inside VENUE, because filing a tour manager under
      a heading that says VENUE says they work at the venue, and because three of the eight Days
      have no venue at all. The gap is recorded against M1c-07 below.
      **Seeing per-viewer filtering needs two accounts**, and one account cannot: signed in as the
      seeded admin every record is visible and the staff-only branch never runs. The fixture adds a
      second Person with `access = 'member'`, and the two were opened side by side — the member gets
      the tour-visible hotel on 31 Aug and no HOTEL section at all on 2 Sep, and no TRAVEL section
      where the staff-only flight is. Absent, not redacted, which is what whole-record visibility
      means: there is no middle state to draw and nothing downstream has to know how to draw one.
      Smaller things. Events sort by **instant**, resolved wall-time-against-zone, which docs/adr/0001
      asks for in as many words — a Day that leaves Tokyo at 10:00 JST and lands in Los Angeles at
      04:00 PDT sorts backwards on strings. `day_offset` rides inside the instant, so a 00:30 van
      call lands after a 22:30 load-out without a second rule, and an Event whose zone differs from
      the Day's says which zone it is in. An Event with no time sorts last and keeps its empty time
      column rather than being dropped; CONTEXT.md says that is not an Event, and losing it silently
      is worse than showing it. `MonoTime` grew the second orange size M1b-03 deferred until a screen
      proved it needed one, and the `+1` badge became its own primitive placed beside the label —
      the time column is a fixed 58px so a column of times aligns, and a badge does not fit in it.
      The header says `Big Sur · PDT` where the artboard says "Big Sur, California", because there is
      no state on `venue` or `day` and a two-letter country code reads worse than nothing.
      Two things are on the screen that no artboard draws, both stated rather than smuggled: a back
      chevron on the wordmark, because the artboards are standalone states and this is the screen
      M1d-02 installs to a home screen, where a standalone window has no browser back button; and a
      TRAVEL section built in HOTEL's shape, because the backlog asks the sheet for travel and it is
      one of the two records the whole visibility split exists for. The footer the artboard draws —
      COPY AS TEXT and print — is _not_ here: those are M1c-05 and M1c-06, and an orange primary
      action that does nothing is worse than an absent one, which is the call M1c-03 made about its
      two dead tabs.
      Reviewed adversarially by a fresh-context agent before merge, which is the process
      (AGENTS.md). Fifteen findings; thirteen fixed here, two rejected with a reason, none deferred.
      Every one was reproduced before it was believed. Four are worth naming.
      **Travel times printed with no zone, and the two zone columns were fetched and thrown away.**
      A JFK→LAX leg rendered `08:00 – 11:00` under a header naming one zone, turning six hours into
      three — on the record type most likely to cross a zone, eight lines below the function written
      to stop exactly that happening to an Event, and under a header comment claiming the rule held
      for every time on the sheet. Fixed, and the fixture grew the leg that shows it.
      **The comment justifying a 1000-character unbreakable select string was false**, and it is the
      shape AGENTS.md warns about — written, as it happens, in the same hour as a paragraph about
      not writing them. It claimed newlines in the string make supabase-js infer `any`. Both halves
      of the library eat whitespace: the type parser defines `Whitespace` as space, newline or tab
      and strips it before every identifier, and `select()` strips it at runtime before building the
      URL. Checked at both levels; the string is wrapped now and the inference is identical.
      **One section rule per record.** `travel.map` and `bookings.map` each drew a full heading, so
      a Day with a drive and a flight stacked two TRAVEL headings — invisible in a fixture holding
      one of each, which is why the fixture now holds three. Fixing it moved the STAFF ONLY badge,
      and the badge had to stay true: on the rule it speaks for the whole section, so it goes there
      only when every record under it is staff-only — which is the single-record case the artboard
      draws — and a mixed section labels the records instead. Confirmed as a member, who sees a
      section with no badge rather than a gap where one was.
      **`zoneAbbreviation` fell back to UTC on a zone `Intl` will not take**, so one typo in
      `day.timezone` would print `Big Sur · UTC` over a page of Pacific times. It answers null now.
      That is the opposite of `calendarDateIn`'s deliberate UTC fallback, and the difference is
      whether the answer is compared or printed — both are commented with which they are.
      The rest, briefly: `tel:` folded extension digits into the number, so "(831) 555-0147 x2"
      dialled an eleven-digit number that connects to nothing — the very string the comment above it
      claimed to handle. `setTimeOf` compared wall-time strings twelve lines below a comment
      refusing to, and could not do better because the query omitted `timezone`; it takes the Day
      and sorts by instant now. Five sections had no headings or landmarks on the longest screen in
      the app. `aria-current` stayed on the `<li>` when the link moved inside it. A duplicated
      `sr-only` announced "set time set 21:00". Contact keys collided on role plus name. Four
      selected columns were never read, and `country`, `tour.id`, `ends_at_local` and
      `accommodation.city` are gone. `CONTEXT.md` said "bus call" where the enum says `van_call`, and
      the glossary now records which spelling the schema uses and why. The fixture's header claimed
      "both phone numbers" when it has one, and stitched two artboards' venue notes without saying
      so. `AGENTS.md` pointed at `npm run db:fixture` without the `psql`-is-not-installed caveat it
      gives the SQL suites one paragraph later.
      Rejected, both with reasons. The partial index this migration originally added on `kind` was
      **removed rather than defended** — the reviewer was right that `event_day_id_order_idx` already
      leads on `day_id` with the same column list, and filtering ten rows is free; the migration now
      says why there is no index instead. And filtering the `tour_person` embed to admins in the
      query was declined: it is a tour's roster, a handful of rows, RLS already says the roster is
      readable to the tour, and a filter on a doubly-nested embed is a PGRST-shaped footgun for no
      measurable gain. The dead columns beside it were removed, which was the half worth having.
      One thing the review did not find and cost an hour anyway, now in AGENTS.md: a `next start`
      from an earlier build held port 3000, so every `npm run dev` after it silently deferred to the
      old server and three rounds of fixes appeared not to work. `rm -rf .next` does not help,
      because the problem is which process is answering.
- [x] **M1c-05** Copy as text — plain-text day sheet on the clipboard, formatted to survive
      being pasted into WhatsApp.
      `src/lib/tour/day-sheet-text.ts` builds the string on the server, from the same `SheetDay` the
      screen rendered — so what a reader may copy is RLS's answer and not a second decision
      (docs/adr/0002). A member copies the Day they were shown, because it is the only Day they have.
      The button is the first client component in the app, and it is one because the clipboard has
      no server equivalent; what crosses the boundary is a finished string.
      **Staff-only records are included and marked**, which is the decision this task owns. Leaving
      them out would break the main use — "where are we sleeping" is most of why anybody sends a day
      sheet to the crew — and it would do it silently. So the marker travels with the data, on the
      section heading when it speaks for everything under it and on the line when it does not, from
      the same predicate the screen uses (`isAllStaff`, shared rather than written twice). Once the
      text is on the clipboard the app enforces nothing, and the honest move is to tell the person
      pasting what they are about to paste.
      **Surviving WhatsApp is mostly what it does not do.** No tabs, no padded columns, no box
      drawing and no `*bold*` — WhatsApp renders that markup and every other target shows the
      asterisks, and this button's output also goes into SMS, Signal, email and Slack. Emphasis is
      capitals, which survive everywhere and are already the words the design uses for SET and VAN
      CALL. Two spaces between a time and its title rather than alignment, because a proportional
      font destroys the alignment anyway and a collapsed pair of spaces still reads.
      Three smaller calls. The title line drops when a Day names nowhere, because `titleOf` falls
      back to the day type and that is already on the line above — a travel Day read "TRAVEL" over
      "Travel". The unresolved chip is not in the text: it is a prompt to an admin that a field is
      empty, and "Venue?" is not something a crew member can act on, while the note two lines down
      says the same thing in the tour manager's own words. And the contact label is sentence case
      with a colon rather than the screen's caps, because the caps are a typographic treatment of
      `tour_person.role` and not a property of it.
      Failure is visible. `navigator.clipboard.writeText` rejects on a refused permission and in
      Safari when the write is not inside the gesture that asked for it, and a copy button that
      silently does nothing is worse than none — the label says "Press again to copy". All three
      states were observed in the browser, the third of them because a script-driven click is not a
      user gesture and rejects by construction.
- [x] **M1c-06** Print stylesheet for the Day Sheet — PDF via the browser, no render service.
      One `@media print` block in `globals.css`, and it redefines **tokens** rather than components.
      Every surface, rule and ink in the app resolves through a custom property (M1b-01), so a
      palette swap is a stylesheet change instead of a `print:` variant on several hundred elements
      — and a screen built after this one prints correctly without knowing the block exists.
      **The app is dark and only dark, and that is the whole problem.** Browsers do not print
      background colours unless the reader has turned background graphics on, so a day sheet sent
      straight to a printer comes out as `#e6e9e4` on white: blank. So print inverts to ink on
      paper, keeps the role colours, and darkens blue and green, which are chosen against a
      `#101519` ground and are unreadable on white.
      The small filled badges — day type, STAFF ONLY, `+1` — are a colour behind `text-ground`, so
      with backgrounds off they are white on white. `print-color-adjust: exact` is the property that
      exists for this and it costs three chips of ink. Checked the worst case deliberately, with
      every tint knocked out as well: the set row still reads, because its orange rules are borders
      and borders always print.
      No timestamp on the sheet, which was considered and rejected: the page could have been open
      for hours before somebody printed it, so a "printed at" line rendered at request time would be
      a confident lie. What a printed sheet needs to be trusted is a freshness signal that knows when
      the data changed, and that is M1c-09's question rather than this one's.
      Reviewed adversarially by a fresh-context agent before merge (AGENTS.md). Nine findings, all
      nine acted on, none deferred. Two are worth naming and a third is a correction to this entry.
      **Every section rule vanished on paper**, which is the failure this whole block exists to
      prevent, sitting directly under a comment saying rules have to be visible on white.
      `SectionRule` draws its line as `bg-rule h-px` — a background on a one-pixel box rather than a
      border — so with background graphics off SCHEDULE, VENUE, CONTACTS, TRAVEL and HOTEL printed
      as uppercase words floating in space, and so did the Tour view's leg divider and the square
      between the facts under a tour's name. `bg-rule` joins the `print-color-adjust: exact` list.
      **The sticky bar did not reach the bottom of a short page.** A sticky box is only ever shifted
      _up_ to stay in the scrollport and never pushed down past its place in flow, so on a Day with
      no travel and no bookings — three of the eight seeded Days — it sat directly under the empty
      schedule with ground below it. `mt-auto` restores the artboard's spacer for the short case
      while sticky still handles the long one. Both were invisible on the Days the fixture fills.
      **The `allowedDevOrigins` explanation here was wrong and is corrected.** A plain same-origin
      `<script src>` is not blocked: it sends no `Origin` and `sec-fetch-site: same-origin`, and
      `block-cross-site-dev.js` allows exactly that. Curling a live dev server with each shape gives
      200 for that, 403 for an explicit `Origin: http://127.0.0.1:3000`, and 403 for
      `sec-fetch-site: cross-site`. Browser-automation tooling sends the blocking shapes, which is
      how it surfaced — two static chunks and the HMR socket 403'd while driving the app through
      Claude-in-Chrome, so React never loaded. Toggling only that line against an identical wiped
      `.next` still flips hydration off and back on, so the line stays; but the claim that it had
      silently broken the sign-in form since M1c-01 is **withdrawn**, because nothing established it
      and a human typing the URL sends none of those headers.
      The rest: `navigator.clipboard` is `undefined` rather than unwilling outside a secure context
      — which is exactly how anyone checks a phone-first sheet on a phone, over `http://192.168.x.x`
      — so reaching for `.writeText` threw a `TypeError`, was caught like any other failure, and told
      that reader to press again forever; there is a fourth state now that says something true and
      does not reset. `break-inside` keeps a box whole and says nothing about keeping two together,
      so a heading could still strand at a page foot despite a comment claiming otherwise —
      `break-after: avoid` was the missing half, and a `break-before: auto` beside it was a no-op.
      `emphasise` shouted anything with a non-null `kind` while the screen names the two values and
      falls through to plain, so a third kind added by M1c-07 would have diverged silently; it is a
      `Record<EventKind, …>` now and fails the typecheck instead. A staff-only leg's note went out as
      an unmarked line below its marked headline. The exported text carried no year, on the one
      artifact that leaves the app and gets forwarded weeks later. And a comment claimed the print
      block hid the back chevron, which `print:hidden` does.
- [x] **M1c-07** Day editor — day type, schedule rows, venue and accommodation links,
      visibility toggle, inline edit.
      Owns **`event.kind`**, from M1c-04. The column decides which schedule row is the set and which
      is the van call, and today the only thing that can write it is SQL — so the editor needs a
      control for it, and it is the one field on a schedule row whose value is not free text.
      Also inherits **the venue contact that has no table**, from the same task. `design/Main.dc.html`
      prints a PRODUCTION contact under the venue and nothing in the schema can hold one: `venue` has
      a name, an address and a note, and a Person is organization-scoped with no link to a room. It
      needs a schema decision before it needs a screen — columns on `venue` are the cheap answer and
      wrong the second a room has two contacts or a new promoter takes it over; a `venue_person`
      join is the honest one and is a table nothing else asks for yet. Whichever it is, this artboard
      is the one that would grow the field, so the decision belongs here.
      **The two things left over from M1c-01 are done, and landed on their own before the editor
      wrote anything.** Both were reproduced against the running app first, and one of the two was
      recorded here with the wrong mechanism.
      **Login CSRF — real, and fixed.** The callback established a session from a bare `GET`:
      confirmed with a `curl` carrying no `Origin`, no cookies and no user in the loop, which came
      back holding a live `sb-…-auth-token`. So anything that can make a browser fetch a URL signed
      it in — a mail scanner, a link-preview bot, a prefetch, an `<img src>` on a page the reader
      never chose to visit. The attack that matters here is not the theoretical one: an attacker
      asks for a link to their _own_ address, gets a tour manager to open it, and the tour manager
      types the next advance into the attacker's tour.
      `route.ts` is now `page.tsx` plus `actions.ts`. The GET reads the link and draws a button and
      verifies nothing; `confirmSignIn` does the work. A **Server Function** rather than a `POST`
      handler, because Next checks `Origin` against `Host` on every one and aborts the action when
      they disagree — measured: a cross-site post of the identical form 500s and plants no cookie,
      where a route handler would have had to grow its own token to say the same thing. It
      progressively enhances, which is the property the sign-in form was built around: the rendered
      form carries `method="POST" encType="multipart/form-data"` and a `$ACTION_ID_…` field, and
      posting exactly that with no `Next-Action` header and no JavaScript returns 303 and signs in.
      The invite path was walked end to end the same way — the token rides the catch-all into a
      hidden field, and the claim lands.
      **It does not say "sign in as x@y?", which is how this entry asked for it, and it cannot.**
      The address is not in the URL and the only thing that produces it is verifying the token —
      the side effect the page exists to defer. Putting it in the link instead makes it worse: the
      URL is the caller's to write, so the page would show a victim their own address over a button
      that signs them into somebody else's account, and a confirmation that can be made to lie is
      worse than one that admits what it does not know. The security value never depended on the
      address — the attack it stops is the one where the browser is signed in without its owner
      doing anything. What it _can_ say truthfully it does: who this browser is signed in as now,
      read from a verified session, which is the shared venue laptop.
      The second benefit claimed above is real and is why the GET verifies nothing rather than
      verifying into a parked cookie: a GET on this URL is now free of side effects, so a scanner
      can walk it without spending somebody's link. Confirmed — the GET plants no cookie and the
      link still works afterwards.
      **Server Functions: the recorded mechanism was right, the refutation of it was wrong, and an
      adversarial review caught that before it merged.** The first version of this branch claimed
      that `server-reference-manifest.json` keys each action id to the routes that import it, so an
      id posted anywhere else comes back `200 {}` unrun — and wrote that into `person.ts`,
      `proxy.ts`, AGENTS.md and this entry. It reproduced, under `next dev`.
      Under a **production build** it is false. `getServerModuleMap()` is global and
      `selectWorkerForForwarding` forwards the POST to a worker that owns the action: `signOut`,
      whose manifest workers are `/auth/no-access` and `/`, POSTed signed out to `/auth/sign-in`
      returned the identical `x-action-redirect` flight response it returns at the routes that do
      own it. So the original wording — "posting one to `/auth/sign-in` runs it with no gate" — was
      correct, and the exposure is wider than either version said: **every** Server Function is
      reachable signed out through any `/auth/*` route, no import required, and `/auth/*` is public
      by construction so no matcher change reaches it.
      The trap is that `next dev` answers `200 {}` to the same call. Dev tells you there is a
      framework access check and production does not have one. That is in AGENTS.md now, because
      it is what made a wrong claim survive being checked — and it is the second time on this task
      that measuring the right thing in the wrong place produced a confident falsehood.
      The conclusion was unchanged by all of it: the check goes in the function.
      `requireSignedInPerson` in `src/lib/auth/person.ts` answers a verified session resolved to a
      Person and nothing else. What a Person may _write_ stays RLS's answer (docs/adr/0002).
      **The proxy's 401 was removed rather than fixed, and that is a reversal.** It was added here
      to stop the gate's 307 re-posting an action at `/auth/sign-in`; given the above it cannot
      gate anything, and it made the common failure worse. What replaced it is two measured
      behaviours rather than one guess. A hydrated page's `fetch` is let through, so it reaches its
      action, is refused there, and the form draws the refusal beside the field — Next's client
      throws on a response it cannot parse as a flight stream and there is no `error.tsx` to catch
      that, so turning it away was worse than doing nothing. The form post a page makes _before_ it
      hydrates carries no `next-action` header at all, is not forwarded, and 307ing it to another
      route makes it a 500 reading "Failed to find Server Action" — reproduced — so it gets a 303,
      the one redirect that turns a POST into a GET, and the reader lands on the sign-in screen.
      **The fix opened a new hole and the review found that too: the confirmation page was
      framable.** Turning a zero-click GET CSRF into a one-click confirmation is only an improvement
      if the click cannot be stolen, and nothing in the app sent `X-Frame-Options` or a
      `frame-ancestors` directive — not `next.config.ts`, not the proxy, and Next sends neither by
      default. An attacker could frame the callback under a decoy button and spend one stolen click
      to land a tour manager in their tour, with Next's `Origin` check satisfied because the submit
      really does come from this origin. `next.config.ts` now sends `frame-ancestors 'none'`,
      `X-Frame-Options: DENY`, `Referrer-Policy: same-origin` — a sign-in URL carries a bearer token
      in its query string — and `nosniff`, on every route.
      Four smaller findings, all reproduced and all fixed. A duplicated query parameter arrives as
      an array, and the first version dropped every array outright: `?error=a&error=b` slipped past
      the short-circuit and drew a live Sign in button on a link the auth server had already
      rejected, and a duplicated `token_hash` bounced a good link to the sign-in form with no
      explanation. It takes the first value now, which is what the Route Handler's
      `searchParams.get()` did. The `Origin` claim in `actions.ts` overstated Next: a request with
      **no** `Origin` at all is let through with a logged warning rather than aborted, which is not
      browser-reachable but is why that check defends against pages and not against `curl`. A
      comment still said the auth routes use Route Handlers, which this task deleted the last of.
      And `CurrentSession` had `AuthNotice`'s class string copied out instead of using it.
      The review also withdrew one of its own findings after measuring it in both modes — the
      proxy's `Cache-Control` appears not to reach rendered pages under `next dev` and does reach
      them in a production build, so the `Set-Cookie`-on-a-cacheable-response bug M1c-01 fixed has
      not come back. Same trap, opposite direction.
      Incidental, and said out loud rather than smuggled: `.claude/worktrees/` and
      `.claude/settings.local.json` are ignored by git, prettier and eslint. An agent worktree there
      is a second checkout of this repo, so without it every local check runs over the tree twice and
      fails on unrelated work in progress. Narrowed from `.claude/` on review, so a shared
      `settings.json` or a checked-in skill would still be ours.
      **The editor itself, and the five things it had to settle.**
      `/day/[id]/edit`, from `design/DayEditor.dc.html`. Day type, schedule rows including
      `event.kind`, the Day's note, the accommodation visibility toggle, and the venue card.
      **A refused write is silent, and that is the finding this whole screen is built around.**
      Postgres does not raise on an `UPDATE` or `DELETE` no policy admits — it matches zero rows and
      reports success. Over PostgREST that is a bare `204 No Content`, which supabase-js hands back
      as `{ error: null }`. Measured as a real signed-in member against the running stack, and the
      suite has asserted the same shape since M1a-05 without anybody reading it as a warning about
      application code (`crew updates a Day → 0 rows`). So `if (error) …`, which is how every one of
      these functions would otherwise have been written, reports a save that never happened — to
      exactly the reader who was not allowed to make it, which is the failure docs/adr/0004 exists to
      forbid. `INSERT` is the exception and does raise `42501`; naming the asymmetry is the point.
      The answer is one `write` helper that asks for the affected rows back and counts them, and it
      is the only path to the database in that file, so an action added later cannot forget. Watched
      it fire: a member posting the admin's own form logged
      `write matched no rows — RLS refused it silently` and changed nothing.
      **A member is not shown controls RLS will refuse, and the screen asks the database rather than
      working it out.** `private.is_tour_admin` is one `exists` over `tour_person`, which is readable
      to the tour — so the app _could_ re-derive it, and would then own a second copy of an
      authorization rule in a second language. This repo has paid for that class of drift twice
      already. `public.can_admin_day` is a `security definer` wrapper over the same function the
      `day`, `event` and `accommodation_booking` policies call, in `public` for the reason
      `create_share_link` is (AGENTS.md). A member gets 307'd from `/edit` to the Day Sheet — sent,
      not refused, because they may read the Day and a 404 would be a lie — and the sheet draws no
      EDIT affordance for them. It decides what to draw and nothing else: the route asks again and
      every write asks Postgres a third time.
      **`event.kind` gets a column the artboard does not draw**, stated rather than smuggled. It has
      to exist — M1c-04 added the column with the note that only SQL could write it — and it is the
      one field on a row whose value is not free text, so it is the only one drawn as a choice. The
      empty option is not filler: a row promoted to SET by mistake has to be demotable, and a `kind`
      control without a null option is a one-way door.
      **Nothing autosaves**, which is the second departure. The artboard draws a focused time field
      and a `saved 11:04` stamp with no per-row control, implying save-on-blur — and that is the
      wrong shape for this app specifically, because docs/adr/0004 says writes require connectivity
      and must fail loudly. A field that posts when it loses focus puts the failure where the reader
      has already stopped looking. The stamp stays; the thing that produces it is a button.
      **The venue contact has a table**, closing M1c-04's gap: `venue_person`, a join and not three
      columns on `venue`. Columns are wrong the second a room has two contacts — a production
      manager, a box office and a promoter's rep are three people at one address — and wrong again
      in the way docs/adr/0005 already argued, because a name and a number in a second table _is_ a
      second contact record for a human the system may already hold. It takes `venue`'s own
      organization-admin write rule, because who to call at a room is venue knowledge that survives
      across Tours (CONTEXT.md) rather than a fact about one Day.
      One policy is load-bearing and was found by reading rather than by watching it fail:
      `person_select_colleague` lets you read yourself and anyone who shares a Tour with you, and a
      venue's production manager shares no Tour with anybody — so the embed would have resolved the
      link row and handed back `person: null`, and `venueContactsOf` drops a link whose Person did
      not resolve — so the contact would have vanished from the sheet without a trace, which is
      harder to notice than a blank.
      `person_select_venue_contact` fixes it narrowly: readable _because_ you can read the venue,
      not because you are in the organization. Widening `person_select_colleague` instead would hand
      every reader the whole directory, which is what that policy exists to withhold.
      **No Share Link policy, and the suite is why.** One was written and then taken out: `anon` has
      no grant on `person`, so a link holder would have read the link row and not the human on it —
      the exact half-drawn line the policy above exists to prevent. Fixing that properly means
      granting `anon` select on `person`, which is not a line to add speculatively for the
      least-trusted population in the system when the payload is a working mobile number. It is also
      M1c-08's call, and its artboard's. Recorded there.
      **M1c-08 answered it: still no Share Link policy, and now because the artboard says so.** It
      granted `anon` the columns it needed on `person` — so the half-drawn line stopped being the
      obstacle — and left `venue_person` shut anyway, because `design/ShareLink.dc.html` draws no
      PRODUCTION line at all. The contact it draws is the **Tour's** manager. So a logged-out
      promoter still cannot read who runs the room, and `rls.sql`'s zero for `venue_person` under
      `share_link` is a decision rather than a consequence.
      `venue_person` is also a **changeset target**, which the typecheck caught rather than M2-06 at
      apply time — M2-01 checks the enum and the seven `source_id` columns against each other, and
      adding the column without the value would have been a record extraction can write and the
      review UI cannot show. It belongs there on the merits: `PRODUCTION Dana Whitfield` is a line
      out of a venue advance. And it does not cross M2-01's line — `tour_person` is excluded because
      putting somebody on a Tour is granting access, and a venue contact grants nothing.
      The Day Sheet renders it inside VENUE, where `design/Main.dc.html` draws it and where M1c-04
      could not, and the copy-as-text export carries it too — the production manager's number is the
      most-asked-for line on a day sheet, and leaving it in the app means it gets retyped off a
      screenshot.
      **Three things were only found in a browser**, which is the argument for opening one.
      `<input type="time">` renders in the _browser's_ locale, so the seeded 14:00 load-in drew as a
      clipped `02:0` — a twelve-hour clock on the one screen where every other time is 24-hour
      tabular mono, and no attribute overrides it. It is a text field with a `pattern` now, and the
      Server Function repeats the check because a pattern is a browser convenience and a direct POST
      ignores it. Both halves were exercised: the browser blocks `9pm` before any request, and with
      validation bypassed the action answers "Times are 24-hour, like 21:00 or 00:30."
      The heading row and the event rows are two separate grids, and the last track was `auto` —
      which sizes to its own grid's content, so it came out 0px wide in the header and 132.6px in a
      row, and `minmax(0,1fr)` beside it absorbed the difference. Every heading sat 133px right of
      the field it named. It reads as loose tracking; it was found with `getComputedStyle`.
      And the add row was keyed by the row count so that adding an Event remounted it and cleared
      the fields — which also threw away its `useActionState`, so a successful add saved in complete
      silence. Stable key and an explicit reset now.
      **`export const IDLE` in a `"use server"` file is invalid**, and `next build` compiles it
      happily — every export of such a module must be an async function, and Next rejects it at
      runtime with `invalid-use-server-value`. The first sign was a 500 on the first save. It lives
      in `write-state.ts` now, which is also where the client components get the type from.
      Progressive enhancement holds, and was checked rather than assumed: `useActionState` renders
      `$ACTION_REF_`/`$ACTION_KEY` instead of `$ACTION_ID_`, and a form posted with JavaScript out
      of the loop changed `day_type` and came back 200. The key is bound to a render, so a replayed
      post fails with "Failed to find Server Action" — which is what a stale tab does, not a bug.
      Closing M1d-01's deferral: `useActionState` has no rejection path, so an action whose `fetch`
      fails offline surfaced at the nearest error boundary, and there was none anywhere under
      `src/app`. There is one for this route now — scoped here rather than at the root, because the
      blast radius of a failed edit should be the editor and not the Day Sheet the read cache exists
      to keep on screen. It does not retry: a boundary cannot know what the write was, and re-running
      an unknown mutation is how you get two sets.
      Not built, and each for a reason the artboard makes. ADD DAY is drawn and is absent — a Day
      needs a date, there is no artboard for asking for one, and M1c-03 already settled that an
      affordance which does nothing is worse than none. The venue card is read-only, because
      choosing a Venue means a picker over every Venue the organization holds and that screen does
      not exist either. Both are the same call M1c-04 made about the PRODUCTION contact, which is
      the one this task finally got to make the other way.
      Coverage: `rls.sql` 136 read and 46 write assertions, `constraints.sql` 57, both green, and
      `supabase db diff --local` clean.
      Reviewed adversarially by a fresh-context agent before merge (AGENTS.md). Thirteen findings;
      thirteen acted on, none deferred to a later task. **No security hole** — the reviewer posted
      all five actions as a member and as an account resolving to no Person, against a production
      build, and watched the asymmetry this screen is built on: four refusals in the zero-rows
      branch, one real `42501` on the insert. It also caught one of its own tests as invalid before
      reporting it, which is the standard.
      **Every save reshuffled the schedule.** The editor embedded `event(...)` with no ordering and
      rendered it as returned, and PostgREST returns an embed in heap order — which _moves when a
      row is updated_. A 14:00 load-in dropped below the 00:30 van call on the one screen a tour
      manager types into, while the Day Sheet beside it stayed right because it sorts. The fix was
      not a second sort: `scheduleRows`'s comparator is now `inScheduleOrder`, exported and called
      by both, because the screen you edit on and the screen you print must not disagree about what
      order the night runs in. The seeded Day was already in the broken state when this was found.
      **A comment claimed a narrowness the predicate does not have**, which is the shape AGENTS.md
      names. `person_select_venue_contact` said "readable _because_ you can read the venue, not
      because you are in the organization" and tests exactly organization membership; the two
      coincide only because `venue_select_org_member` happens to use the same test. The consequence
      is written down now rather than implied: attaching any Person to any venue publishes their
      whole row to the organization, because RLS is row-level and there is no column filter.
      **The error boundary spoke about a write and also caught the page's own read.** Someone who
      merely opened the editor during a database blip was told their edit had not reached the tour,
      about an edit they never made. The read failure renders in place now, as the Day Sheet's
      already did, and `error.tsx` is left for the thing it names.
      Four more of the same kind of overreach. The refusal copy asserted "you don't have permission"
      for an empty result, which is a guess — two admins on one Day, the first removes a row and the
      second saves it, and a tour admin is told they lack permission on their own tour. `kind`
      absent and `kind` invalid were one branch, so a POST omitting the field got retry advice for
      something retrying cannot fix. `text()` bounded nothing, and a 20,000-character title was
      written and rendered on the sheet, the export and the print view. And `booking[0]` was an
      unordered pick driving the STAFF ONLY toggle, so with two bookings two loads of one URL could
      hang the switch on different records — not reachable on a fixture with one booking per Day,
      which is why it had to be read rather than used.
      The rest: `cn(FIELD, "px-1")` emitted `px-2` and `px-1` and resolved by stylesheet order, so
      the one field that asked for tighter padding silently did not get it — padding is chosen per
      field now, the way `PanelButton` splits height off its size table; a `col-span-full` on a
      non-grid child was a class that did nothing; the STAFF ONLY switch was a 30×16 hit target,
      faithful to the artboard and under WCAG 2.5.8's 24×24 on the only write control that decides
      whether a promoter learns where the band sleeps — the switch is still 30×16 and the button
      around it is 44px now; its accessible name was an action that read as the opposite of its own
      `aria-pressed` state; `weekdayFullLabel(...).slice(0, 3)` reimplemented `weekdayLabel`; and the
      five new policies omitted `to authenticated`, which is M1a-02's convention.
      `src/lib/auth/person.ts` said there was no `error.tsx` anywhere under `src/app`, which this
      task made false — the conclusion holds because the new one is scoped to the editor, but the
      sentence it rested on did not.
      Closed for free from the reviewer's non-findings: the event update and delete are scoped
      `.eq("day_id", dayId)` as well as by id. RLS already stopped the write, but a mismatched pair
      revalidated the wrong Day's sheet.
      **One thing to know before Next changes it:** `revalidatePath` currently refreshes every
      previously visited page rather than only the path named, and the Next 16 docs say in as many
      words that this is temporary. This screen relies on it — a saved row appears without a reload
      because of it. When that narrows, the editor goes stale after every save.
- [x] **M1c-08** Share Link — admin creates and revokes; logged-out view renders one Day.
      `/s/[token]`, from `design/ShareLink.dc.html`, plus a SHARE LINK block in the day editor.
      **The either/or this entry was written around turned out to be already settled, and by the
      schema rather than by a decision.** It asked whether the Share Link view reuses
      `DAY_SHEET_COLUMNS` or reads through a select of its own. It cannot reuse it: `venue_person`
      is not the only ungranted table in that select, and the first refusal hides the next.
      Measured one at a time against the local stack with a minted link before anything was
      written — full select → `42501 … venue_person`; drop the two person embeds → `42501 …
travel`; `tour(tour_person(…))` alone → `42501 … tour_person`; the five granted tables →
      `200` and the whole Big Sur day. Granting `anon` on `travel` and `accommodation_booking` is
      the one thing M1a-04 exists to refuse, so a select of its own was forced and only the
      contact was ever really open.
      **The artboard's contact is the Tour's manager, not the venue's**, which is the other half
      the entry had wrong. `design/ShareLink.dc.html` prints `TOUR MGR · Rae Okafor · +1 503 555
0198` under the address and draws no PRODUCTION line at all, unlike `design/Main.dc.html`.
      So the widening M1c-07 deferred here is not the one the approved screen asks for:
      **`venue_person` stays shut**, with no `anon` grant and no policy, and `rls.sql`'s zero for
      it is now a decision rather than a side effect. What the artboard does need is `tour_person`
      and `person`, which is the wider door of the two.
      **Column-level grants are what made that defensible, and the first draft of the migration
      said they were impossible.** RLS has no column filter — true, and the reason the reasoning
      stopped there for a while. Postgres _grants_ are column-aware and PostgREST honours them,
      which was checked over the real path rather than argued: granted columns plus the venue embed
      → `200`; `select=notes` → `42501`; `select=*` → `42501`; `person?select=full_name,phone`
      → the two admins of the link's Tour and nobody else; `person?select=email` → `42501`; the
      same requests with no token → `[]`. Note the direction of failure — an ungranted column takes
      down the **whole request** rather than coming back null, so a screen asking for something it
      may not have is a loud error and never a quietly empty line.
      **So the five whole-table `anon` grants from M1a-04 became column lists in the same
      migration**, which is how the _other_ thing this task found got closed rather than merely
      recorded. `day` and `venue` were granted whole, so a link holder could already read
      `day.notes` — "No cell signal on Highway 1 past Ragged Point" — and `venue.notes` — "Gets
      cold fast after sundown; bring layers to the merch table". No artboard drew either, and not
      drawing them was never withholding them: the publishable key is public by design (ADR 0002
      puts the boundary in the policies, not in key secrecy) and a holder knows their own token.
      `event.notes` **is** granted, and the difference is the artboard rather than a judgement
      about tone — `80 minutes · hard curfew 22:30` under the orange SET row is that column.
      The standing cost, stated rather than discovered: every future column on those seven tables
      is invisible to a Share Link until somebody adds it to the migration. Fail-closed on the
      least-trusted population, and the failure lands as a 42501 in front of a developer.
      **`rls.sql` grew the assertion the row counts could not make.** Every count in that suite
      stays green over a widened column grant, because `day.notes` sits on a row the policy already
      admits — the only thing withholding it is the grant. So there are now `has_column_privilege`
      assertions in both directions: eleven columns that must stay shut (including
      `person.auth_user_id`, which ADR 0005 exists to protect) and nineteen that must stay open,
      because asserting only the noes goes green on a migration that grants nothing and breaks the
      screen instead. `share_link`'s `tour_person` and `person` counts moved from 0 to 1, and the
      `1` is really asserting the _member_ row: `crew` is on the fixture Tour and `tour_person`
      holds two rows for it, so a policy scoped to the Tour and not to `admin` would read 2 and
      hand a promoter the whole crew list with their mobile numbers.
      **`hasSignInToken` is narrowed, which was the other thing this entry asked for.** `code` is
      honoured only at the site root now; `token_hash` stays unambiguous everywhere. The narrowing
      is exact rather than a guess about safe routes: the branch exists for one documented failure,
      a `redirect_to` missing from Supabase's allow-list being replaced by **the bare Site URL**, so
      the root is the only place a stray `code` can be a sign-in link. All four cases measured
      against a production build — `/?code=` → the callback, `/day/x?code=` → sign-in rather than
      hijacked, `token_hash` → the callback from both, and `/s/<token>?code=` → 200 and untouched.
      **Two things the artboard needs that nothing exposed.** "expires 4 Sep" is
      `share_link.expires_at`, and `anon` has no read on `share_link` and must never get one —
      that is what stops a holder enumerating tokens — so it arrives as
      `public.share_link_expires_at()`, `security definer`, in `public` for the same reason
      `create_share_link` is. "updated 11:04" is the **latest** of the Day's and its Events'
      `updated_at`, not the Day's alone: editing an Event does not touch `day.updated_at`, so the
      Day by itself would say "updated 09:00" over a schedule somebody rewrote at 16:00, which is
      worse than no stamp because it is a claim. In the Day's zone, like every other time on the
      sheet (docs/adr/0001).
      **Expired, revoked, mistyped and never-real are one screen, deliberately.** All four are zero
      rows, because expiry and revocation live inside the same lookup as the hash. Telling a holder
      _which_ would confirm to anybody rattling the door that a token was once real. A 200 rather
      than `notFound()`, unlike `/day/[id]` — that route serves people with an account, and this one
      serves somebody who was sent a URL, for whom the useful answer is "ask for a fresh link".
      Nothing is cached: `src/proxy.ts` marks `/s/*` `no-store` and `public/sw.js` skips it, both
      because a stored copy is a link that cannot be withdrawn, which is the whole of M1a-04's
      argument for a row in a table over a signed JWT. Verified end to end — withdraw in the editor,
      and the very next request for that URL is the dead-link screen.
      **The admin half is in the day editor and no artboard draws it**, so where it lives is this
      task's call: creating and revoking are writes, every write already sits behind that route's
      `canAdminDay` gate, the Day Sheet is a read screen M1c-04 kept dead controls off, and the
      editor owns the refused/failed plumbing a write needs. The minted URL is shown once, as
      selectable text rather than behind a copy button — `create_share_link` returns the plaintext
      exactly once and the row keeps only a SHA-256, and `navigator.clipboard` is `undefined` on the
      `http://192.168.x.x` a phone reaches this app on over venue wifi (M1c-05), which is the worst
      possible place for that failure. Revoke is keyed on `day_id` **and** `revoked_at is null` as
      well as `id`, so re-pressing it matches nothing and says so rather than silently moving the
      withdrawal timestamp forward, and it counts the returned rows because a refused `UPDATE` is a
      `204` with no error attached (M1c-07).
      Smaller things. `scheduleRows` takes a structural `ScheduleContext` now rather than a
      `SheetDay`, so the Share Link sheet draws the identical schedule through the same sort — one
      artboard's worth of rows for the population least able to complain about them being wrong.
      `requestOrigin` moved out of the sign-in action into `src/lib/site-origin.ts`; the two callers
      are exposed to a forged `Host` differently and that is written down there. `SHARE_LINK_DAYS`
      lives in `share-state.ts` rather than beside the action because a `"use server"` file whose
      exports are not all async functions has _no_ exports — the trap `write-state.ts` already
      records, walked into anyway, and Turbopack names the import rather than the constant.
      **Reviewed adversarially by a fresh-context agent before merge, which is the process
      (AGENTS.md).** Fourteen findings and one rejection; twelve fixed here, one deferred to M1c-09,
      one accepted as a decision that needed stating rather than changing. Worth naming four.
      **A hydration mismatch under a comment asserting it could not happen** — the recurring defect
      here, and it survived being written and re-read. The editor's link list formatted its expiry
      with `toLocaleDateString` under the words "Rendered by the browser, so it is a client
      component's job"; a client component is server-rendered for its first paint, so that ran on
      the server too, where Vercel's clock is UTC. `save-state.tsx` documents the identical hazard
      one directory away. It also **disagreed by a day with the holder's own sheet**, which formatted
      the same instant in UTC — two files each justifying a different zone and neither mentioning the
      other. Both now go through one `expiryLabel`, in the Day's zone, on the server. Falsified by
      serving the same page under `TZ=UTC`, `TZ=America/Los_Angeles` and `TZ=Pacific/Kiritimati`:
      `expires 3 Sep` all three times.
      **The "must stay open" assertions covered 24 of the ~44 columns the select needs**, which is
      the wrong half of a fail-closed design to leave unasserted — drop `event.location` in a later
      migration and every row count stays green while the sheet is a 42501. And `act` and
      `tour_person` had no asserted-shut column at all, so `grant select on public.act to anon` would
      also have passed. Both lists are complete now, and the assertions were falsified in both
      directions rather than assumed to work: revoking one granted column and granting one shut
      column each fail the suite and exit non-zero.
      **`share_link_expires_at()` was a second copy of the liveness rule.** The other three
      `private.share_link_*_id()` helpers derive from `share_link_day_id()`; this one repeated the
      four-part predicate verbatim, so revocation would have had two definitions. The predicate moved
      into `private.share_link_id()` and `share_link_day_id()` was redefined on top of it —
      `create or replace`, so every M1a-04 policy is untouched. Its `comment on function` moved with
      it, because a database comment goes stale as silently as one in a file.
      **Two comments outside this diff had become false and were amended, not left.**
      `src/lib/supabase/share.ts` said a holder reads "not People — those have no `anon` policy at
      all" while the migration beside it added two, and M1a-04's own header said the same thing with
      "or any other" attached. Both now say what is true and point at what changed.
      These two are also what the widening grep in AGENTS.md was validated against: at `ae8a964`
      with the base pinned to `ea432bd` it returns eight files with both among them, and with a bare
      `main` — after these fixes had landed there — seven files with neither. That is why the line
      in AGENTS.md names a commit.
      Rejected, with the evidence: a malformed token was reported to 500 rather than render the
      dead-link screen. `createClient` does throw synchronously on a non-Latin-1 header value — that
      much reproduces — but Next 16.3.1 hands a dynamic segment to the page still percent-encoded,
      so the value is always ASCII. `/s/%0Aabc`, `/s/日本語` and `/s/abc%20def` all answer `200` with
      the dead-link screen against a production build. Right that it smelled; wrong about the
      mechanism, and the input validation it proposed would have been dead code.
      Accepted as a decision rather than a fix: **`event.notes` ships more than the flattering
      example.** The migration justified granting it with `80 minutes · hard curfew 22:30`, and the
      same fixture Day also sends a promoter `Hand carry from the pull-in — no dock` — a sentence out
      of the `venue.notes` withheld nine lines above — and `Hwy 1 north · no fuel after Cambria`, a
      routing note on a Day whose `travel` table is shut. Still granted: what makes a note reachable
      is that somebody put it on a schedule row, and the schedule is what this link exists to send.
      The migration now says so, so the person writing the note knows where it goes.
      **Known and left alone: an admin with no phone renders as a name with no number.** The seeded
      tour admin has no `phone`, so a promoter's sheet says `TOUR MANAGER  Rae Okafor` with
      nothing to ring. Dropping contacts without a number would make an admin who has not filled in
      their phone vanish from every share with no signal, which is worse; the name is still worth
      having at a box office. The signed-in sheet behaves identically.
- [x] **M1c-09** Changed-since-last-viewed highlighting on the Day Sheet.
      `20260824120000_day_view.sql`, `src/lib/tour/day-view.ts`, and the marker on both screens.
      **The deferral from M1c-08 is closed, and its supporting claim was false.** It said — and so
      did `src/lib/tour/share-link.ts` — that `private.set_updated_at` is `BEFORE UPDATE` on `day`
      and `event` "and on nothing else — checked in `pg_trigger`, not assumed". `pg_trigger` says
      fourteen tables: the eleven from the core-schema loop plus `venue_person`, `changeset` and
      `changeset_item`. `venue` is one of them, which matters because `updatedStampOf` reads
      `venue.updated_at` in the same expression. The mechanism was right — BEFORE UPDATE, so blind
      to INSERT and DELETE, and that holds for all fourteen — and the census was invented. Both
      sentences are corrected here. A citation is not a measurement, and this one read like one.
      **The stamp covers `event` and nothing else, and that is a reversal.** The first version of
      this branch also hung the trigger on `travel` and `accommodation_booking`, reasoning that all
      three name exactly one Day and are drawn on that Day's sheet. The adversarial review found
      what that costs and it is the worst possible audience: `day.updated_at` is granted to `anon`
      and is the leading term in `updatedStampOf`, so it is the `updated 16:40` a **logged-out
      promoter** reads in the Share Link footer — and those two tables are exactly the ones a Share
      Link holder reads zero rows of. Reproduced before it was believed, across two transactions
      because `now()` is transaction time and a single-transaction test answers "did not move" for
      the wrong reason: editing a `visibility = 'staff'` booking moved `day.updated_at` from
      19:58:33.340 to 19:58:33.454, and `has_column_privilege('anon', 'public.day', 'updated_at')`
      is true. The promoter's footer would have moved for a record they cannot see the existence of.
      `event` carries no `visibility` column, so every row that moves the stamp is one every reader
      of the sheet — signed in or holding a link — can already see. Drawing the line at the schema
      rather than at a judgement about which edits feel sensitive is what makes that checkable.
      That also dissolves the member-visible leak this entry used to argue for at length: with no
      `visibility`-bearing table in the trigger set, a member never sees a marker for a record they
      cannot read, and no sentence on screen has to be careful about it.
      **Deferred, and it is a real cost rather than a tidy one.** A Travel leg or a hotel booking
      that changes moves nothing, so it marks nothing and does not date the Share Link footer.
      Today that costs almost nothing — the app never writes `travel`, and its only write to
      `accommodation_booking` is the staff/tour toggle in the day editor, which is the leakiest
      thing that could have moved it. **Whichever task first edits either table owns this**, and
      what it needs is a second stamp `anon` cannot read, not a wider one that it can. Re-hanging
      `touch_day_updated_at` on those tables now fails CI in four places, deliberately.
      `venue` is out for a different reason and always was: organization-level, outlives any Tour,
      so touching it would fan out to every Day that ever played the room across Tours the editor
      may not administer. `updatedStampOf` reaches a corrected address through its own
      `venue.updated_at` term.
      **`day_view` has one writer and it is not the caller.** `authenticated` holds `select` and
      nothing else; `public.mark_day_viewed` is `security definer`, derives `organization_id` from
      the Day rather than trusting a client to send it, gates on `private.can_read_day`, and moves
      the stamp with `greatest` so two renders racing cannot move a reader's last-viewed backwards.
      Same shape and same reasons as `create_share_link` and the invite functions (ADR 0005).
      **Never read is not the same as changed.** A Day with no `day_view` row draws no marker. The
      alternative lights up the entire tour on a first sign-in, where the marker would mean "you
      are new here". A Day added to the routing yesterday is likewise new rather than changed.
      **THE THING THAT NEARLY SANK IT, AND IT WAS NOT PREFETCH.** The Day Sheet stamps as a side
      effect of rendering, so the question was what else renders one. Measured against
      `npm run build && npx next start`: signing in and loading the Tour view produced **eight Day
      Sheet renders and eight `day_view` rows**, for a reader who had opened nothing — M1d-01's
      service worker follows the Tour view's own `/day/<id>` links to fill the offline cache, and
      those are ordinary same-origin GETs. The marker would never have fired for anybody. `sw.js`
      now sends `x-mt-warm: 1` on every crawl fetch and the page skips the stamp when it sees it;
      re-measured after the fix, the crawl cached all eight Days and wrote zero rows, and opening
      one Day wrote exactly one.
      A header rather than a query parameter because the URL is the worker's cache key — a
      `?warm=1` copy is filed where no navigation can find it.
      **The guard that was written first could not have worked.** It read `next-router-prefetch`.
      `headers()` in a Server Component does not receive Next's internal router headers: sent with
      curl against the production build, `x-probe: yes` and `x-mt-warm: 1` both arrive and appear
      in `headers().keys()`, while `next-router-prefetch: 1` and `rsc: 1` are absent from that list
      entirely. **Left open for whoever adds a `loading.tsx`.** With the crawl throttled, loading
      the Tour view with all eight rows on screen rendered no Day Sheet at all — Next 16.3.1 does
      not prefetch a fully dynamic route with no `loading.tsx`. Adding one is a one-file change
      that would turn eight silent prefetches into eight false reads, and nothing in the app can
      detect it. Re-measure this if that file ever appears.
      **The Tour view carries the marker too, which is wider than this entry's title.** Said plainly
      because it is a widening: the Day Sheet is where a change is described, and nobody opens a
      Day Sheet to find out whether it was worth opening. A blue dot on the row, the blue UPDATED
      chip on the rows that moved, the band above the sheet. Blue throughout because the palette's
      three roles are a closed system and none of them is a notice — the call M1d-01's offline
      banner already made.
      `TourDay` grew `updated_at`, which forced `NamedDay` out of it: the four naming helpers in
      `day-list.ts` read only `day_type`, `city` and `venue`, and typing them to that lets
      `EditorDay` — the Day the editor is editing — keep satisfying them without growing a column
      it never draws. Not the editor's _rail_, which looks like the same case and is not: the rail
      goes through `tourDays` and `TOUR_DAY_COLUMNS`, so it reads `updated_at` and ignores it. The
      first version of this entry and of the comment in `day-list.ts` both said "rail", and the
      widening grep under AGENTS.md is what caught it — in prose written in the same session as
      the change it describes.
      **Asserted rather than claimed.** `constraints.sql` proves all nine cases — three tables ×
      insert/update/delete — write the Day row, plus the trigger timing out of `pg_trigger`;
      `rls.sql` proves a Person reads their own `day_view` row and not their colleague's, that
      `authenticated` has no insert/update/delete grant, and that `mark_day_viewed` answers true
      for a member and false for a stranger. Both were falsified before being believed: dropping
      `event_touch_day` fails four assertions, and granting insert plus widening the policy to
      `can_read_day` fails four more.
      The `updated_at` assertion cannot be written the obvious way — `now()` is transaction time,
      so inside the suite's single transaction the trigger writes the value the row already has.
      `ctid` is the row version and changes on any UPDATE, so it answers the question actually
      being asked. That is in the file, where the next person to touch it will be standing.
      **Reviewed adversarially by a fresh-context agent before merge, which is the process
      (AGENTS.md).** Seventeen findings; every one acted on, two rejected with reasons. Four are
      worth naming beyond the Share Link reversal above.
      **The stated reason for `security definer` on the trigger function was unreachable.** It said
      that without it `day_update_admin` would filter the UPDATE to zero rows and the stamp would
      fail silently. It cannot: `day_update_admin` is `is_tour_admin(tour_id)`, every policy
      admitting a write to `event` is `can_admin_day(day_id)` — the same predicate — and
      `authenticated` holds table UPDATE on `day`. A mechanism claim with no measurement under it,
      which is the shape this repo keeps producing. `security definer` stays; the reason it stays is
      now the true one, and `constraints.sql` asserts `prosecdef` on both functions.
      **Read-before-stamp could swallow a change permanently.** The sheet reads `day.updated_at`,
      responds, then stamps in an `after` callback; a write committing in that window was recorded
      as seen by a reader never shown it, and never marked again because the comparison is
      one-sided. `mark_day_viewed` now takes the render instant, bounded by `least(…, now())` so
      the future cannot be stamped and `greatest` so the past cannot overwrite a later read.
      **The editor was marking its own work as news.** `/day/[id]/edit` is a different route and
      never stamped, so a tour manager who retimed three rows and navigated back read "Changed
      since you last read this" over rows they had just typed. Every write in `edit/actions.ts` now
      stamps the Day it changed — writing a row being the strongest evidence there is that you were
      looking.
      **`rls.sql` asserted a parity its own comment claimed and it did not measure.** The oracle
      argument needs a Day you may not read and a Day that does not exist to answer identically;
      only the first was exercised. Both are now, plus the fact that a refused mark writes no row —
      counted as the owner, because `day_view_select_own` would hide such a row from any other
      reader and a count taken as somebody else cannot tell "refused" from "written and invisible".
      Two rejected. The per-row trigger writes the Day once per Event rather than once per
      statement; a `REFERENCING NEW TABLE` form would fix it, and a day editor save is a handful of
      Events on one Day, so it is not worth getting the three `tg_op` arms right in — revisit if
      M2's apply ever writes Events in bulk. And `harden_schema_advisories.sql` saying
      `set_updated_at` runs "on every write to eleven tables" was left alone once as historical,
      then corrected: the count is fourteen and "on every write" is wrong in exactly the way this
      whole branch is about.
      **Applied to production ahead of the merge, and verified in step rather than trusted.**
      `supabase db push`, one migration, `20260824120000`; local and remote now report the same
      version. Migration first is the right order here: the schema is additive, so the deployed
      code carries on unaffected, whereas merging first would leave `lastViewedAt` reading a table
      that does not exist. Checked afterwards against the real project — the table, RLS on, one
      policy, `select` for `authenticated` and nothing else, no `anon` grant, `execute` on
      `mark_day_viewed` for `authenticated` and not `anon`, `prosecdef` on both functions, and the
      trigger AFTER row insert/update/delete on `event` and on no other table. Fifteen checks,
      all matching local.
      The behavioural half ran inside a `do` block ending in `raise exception`, so the probe Event
      it wrote never existed: `insert=t update=t delete=t`, and afterwards production still holds
      eight Days, zero Events and zero `day_view` rows. That shape is worth reusing — production
      carries the real tour and ADR 0003 says a fabricated record there is worse than an absent
      one, so a behavioural check against it has to be one that cannot leave anything behind.
      One thing the push confirmed independently: `set_updated_at` is on **fourteen** triggers in
      production too, which is the census this branch corrected in two files and was told was
      eleven in a third.
      **Where the widening grep still does not reach.** It found three sentences and missed that
      one, in a listed root, in a file containing `set_updated_at` — because its output was read as
      a list of candidates and each hit was not opened. The tool worked; the triage of it did not.

## M1d — Ship

- [x] **M1d-01** Service worker caching the current Tour's Days for offline reading.
      `public/sw.js`, plus `src/app/offline-cache.tsx` as the app's half of it. A read cache and
      nothing else (docs/adr/0004): what is stored is whole rendered pages, exactly as this reader's
      browser received them, and the assets that let those pages draw themselves.
      **The one rule the worker exists to keep is the one about writes.** Its `fetch` handler
      returns immediately for anything that is not a GET, so every Server Action goes to the network
      untouched and rejects when the network is not there — no queue, no replay, nothing optimistic.
      Next.js 16 ships a flag that does precisely the forbidden thing: `experimental.useOffline`
      holds a failed Server Action pending and retries it when the connection returns, which is the
      sync engine ADR 0004 rejected, arriving as one line of config. It is deliberately not enabled
      and `next.config.ts` says so. Confirmed by submitting a Server Action against a killed server:
      `TypeError: Failed to fetch`, Next's error UI, no retry. Not pretty — see the deferral against
      M1c-07 below — but loud.
      **Which Days get cached is not decided here, and that is the point.** A `warm` message from
      the page has the worker fetch `/` and follow the `/day/<id>` links in the markup it gets back.
      The Tour view is already this reader's own RLS-filtered answer (docs/adr/0002), so the set of
      Days it links to _is_ the set they may read — there is no second place where "which Days" is
      decided and therefore no second place to get it wrong. Eight fetches on the seeded tour, from
      one visit to the front door, throttled to one crawl per ten minutes and repeated when the
      `online` event fires, which on tour is a car park rather than a desk.
      The same pass reads the `/_next/static/` references out of the pages it just cached, and that
      is not an optimisation. Without it a phone that installed the app and immediately lost signal
      reloads into unstyled, unhydrated HTML — the day sheets are in the cache and the stylesheet
      that makes them day sheets is not. Taking the list out of the markup rather than out of a
      build manifest means there is no build step to wire up and the two cannot drift apart.
      A clean crawl then prunes: `/_next/static/` names are content hashes, so a deploy adds a whole
      new set beside the old one and the cache grows by the size of the app every time. Pages are
      pruned to the same list, which is worth more than disk — a Day pulled from the routing, or one
      on a Tour somebody has been taken off, would otherwise keep opening offline long after the
      Tour view stopped linking to it. Only after a crawl where every fetch came back: pruning
      against a half-finished idea of the current build deletes files the app is using, and turns a
      patchy connection into a broken offline app.
      **A cached page is one reader's answer, so the cache belongs to one account and says which.**
      There is nothing to filter with after the fact — a page is HTML and which rows RLS put in it
      is not recoverable from the bytes — so the whole page cache is dropped when the reader
      changes. `src/app/layout.tsx` posts the signed-in account's id on every load and the worker
      compares it with the one it stored. Three answers, not two: an id, `null` for signed out, and
      `undefined` when the auth check itself failed. Collapsing the third into the second would
      empty a phone's cache because a JWKS lookup timed out, which is the moment the cache exists
      for. Verified all three ways, and the signed-out case end to end: clearing the session cookies
      and reloading lands on the sign-in form, and the nine cached pages are gone before it renders.
      The assets cache is _not_ dropped with it, deliberately — a file under `/_next/static/` is the
      same bytes for every reader and carries no data.
      **RSC payloads are deliberately not cached**, which was the one call that could have gone
      either way. The payload a `<Link>` fetches is a diff against the router's current tree: it
      varies with `Next-Router-State-Tree`, and a prefetch returns a different, partial one under
      the same URL. Filing several under one key and replaying the wrong one gives a page that is
      subtly wrong rather than one that fails, which is the worst thing a cache can do to a set
      time. The reason it costs nothing is that the App Router already falls back to a full page
      load when that fetch fails — measured, not assumed: with the server killed, the back chevron
      on a Day Sheet arrived at the Tour view with all eight rows, served from cache as an ordinary
      navigation.
      Pages are network-first and assets are cache-first. A day sheet that is wrong is worse than
      one that is slow, so a reader with a bar of signal reads what the database says now; a
      content-hashed asset can only ever be itself. Nothing under `/auth` is touched at all — those
      responses carry `Set-Cookie`, `src/proxy.ts` marks them `no-store` for that reason, and a
      sign-in form replayed from cache is a form that cannot work. `/offline` is the last answer
      when a navigation has no cached page, and it is a route rather than a string in the worker so
      that it is drawn from the same tokens as every other screen; it holds no data, which is what
      lets it live in the shared asset cache and survive a change of reader.
      **A cached day sheet with nothing to date it is the failure this is one step away from** —
      crew reading a set time that moved this morning, in a room where they cannot check. So the
      worker stamps every stored response and the banner reads the stamp for the page actually on
      screen out of the Cache API: "Offline — showing the copy saved at 14:32. Nothing can be
      changed until you're back." The second sentence is the other half of ADR 0004, said before
      somebody tries a write rather than after. It is blue, because the three palette roles are a
      closed system and none of them is a warning; inventing a fourth hue for one bar would be the
      first crack in that.
      **The worker registers in production builds only, and a development build actively
      unregisters it.** `next dev` serves `/_next/static/` under names that keep their spelling while
      their contents change, so cache-first — correct against a real build, where those names are
      hashes — would pin the app to whatever compiled first and make every later edit invisible. And
      `next start` and `next dev` answer on the same origin, so a worker installed by a build keeps
      controlling the dev server afterwards: an hour of "my edit does nothing" with nothing in the
      terminal, which is the shape of trap AGENTS.md already collects two of.
      Verified in Chrome against `next build && next start` on port 3005 (port 3000 was another
      agent's): nine pages and twenty-one assets cached from one visit; the server killed; a Day
      Sheet reloaded from cache complete with fonts, tokens and a working COPY AS TEXT button; a
      link navigation offline; the offline fallback on an uncached URL; a stale asset planted in the
      cache and pruned by the next crawl.
      Reviewed adversarially by a fresh-context agent before merge, which is the process
      (AGENTS.md). Fifteen findings and three speculative notes; fifteen fixed, two rejected with a
      reason, four deferred. Every one was reproduced first, and one of them was reproduced and
      found to be right about the smell and wrong about the fix. Three are worth naming, and the
      first two are the same mistake in two places — **a claim about a cached page that stopped
      being true the moment it was cached**.
      **A stale `/offline` page could delete the current reader's entire tour.** Every page in this
      app renders the root layout, and the root layout serialises the signed-in account's id into
      its markup for this cache — including `/offline`, under a comment stating in as many words
      that it holds no data. That page lives in the shared cache, is never purged with the pages,
      and is served precisely when a reader is offline with nothing else to show them. So: reader B,
      offline, hits an uncached URL, gets A's stored copy of it, and the copy tells the worker that
      A has arrived — which purges B's whole tour, at the one moment there is no way to fetch it
      back. Not a leak; the opposite, and worse. The fix is that a page no longer gets to assert who
      is reading. The worker records what it did for the navigation before any of that page's script
      runs, and the page asks over a `MessageChannel`; only a document that came off the network is
      believed. Reproduced by pointing the worker at a second account and serving the fallback
      offline — nine pages before, nine pages after, viewer unchanged.
      **The sign-out purge had never fired, and the entry above previously claimed it was tested.**
      What was tested was clearing the cookies and reloading, which is a document load and re-renders
      everything. The button is not that: `signOut` is a Server Action ending in a `redirect`, so the
      router navigates client-side, the root layout is a shared segment above both screens and is
      reused rather than re-rendered, and the account id it rendered with never changes. Nothing
      remounted, the worker was never told, and one reader's day sheets — staff-only Accommodation
      and Travel included — stayed on a phone about to be handed to somebody else. The session is now
      re-checked on every change of page, and re-checked against the _cookie_ rather than the markup:
      the cookie is what is on the device now. Only the unambiguous direction is acted on — no cookie
      means signed out; a cookie present says nothing about which account, and the fresh-document path
      answers that. Reproduced with a sentinel on `window` to prove the document never reloaded: same
      document, nine cached pages gone.
      **The banner asked `navigator.onLine`, which is the wrong question.** It reports link state, so
      venue wifi behind a captive portal — the ADR 0004 scenario almost exactly — reads as online
      while every request fails and this worker quietly serves yesterday. It now asks the worker,
      which knows. Reproduced by stopping the server with the machine still on wifi: `navigator
.onLine` true, and the bar correctly reads "Showing the copy saved at 20:14".
      Two were rejected. **The fonts one was right that something smelled and wrong about the
      remedy**: the stylesheet declares twenty-seven `.woff2` cuts and the crawl caches the seven the
      document preloads, so the comment claiming it caches every font the app needs was false. The
      proposed fix — scan the CSS too — would download three hundred kilobytes of subsets for scripts
      this app does not set, to a phone at a load-in, so that a sentence could be true. The sentence
      was changed instead, and it now says which seven and why. (It also turns out the CSS names them
      _relatively_, as `url(../media/…)`, so the existing pattern could not have found them anyway.)
      And a line in AGENTS.md about a leftover `next start` installing a worker that then controls
      `next dev` was declined, because a development build now unregisters whatever it finds and
      deletes the caches — the trap is closed in code rather than in a note somebody has to read.
      The rest, briefly. A `cache.put` that rejects on a full quota was awaited on the response path,
      so a stylesheet that downloaded perfectly well became a network error, and — worse — a fresh
      day sheet was thrown away in favour of the cached one while the reader was online and therefore
      saw no banner dating it; every put is caught now and none is awaited before the response goes
      out, which also stops the worker buffering every navigation to its last byte and foreclosing
      streaming. The pages prune was gated on the _asset_ crawl completing, so one 404 on one chunk
      left a withdrawn Day readable offline for ever; the two guards are separate now. The two
      message handlers raced over the same cache and could leave a new account throttled out of its
      own crawl for ten minutes; they are serialised. The banner opened the cache by a name written
      out a second time in a second file, which a version bump would have silently broken; it asks
      the worker instead. `Content-Encoding: gzip` was being copied onto decoded bytes. The live
      region is now always in the document rather than inserted and populated in one paint. The Day
      link pattern was thirty-six of anything rather than a uuid. The 512px icons were not precached.
      A comment named a file that does not exist. And `npm run icons` exists now, so the script's
      byte-identical claim is one command rather than a paragraph.
      Deferred. **M1c-07**, the first screen that writes: a Server Action failing offline takes the
      whole tree down to Next's own "This page couldn't load". Loud, which is what ADR 0004 asks for,
      and not an answer — the day editor needs a boundary that keeps the day sheet on screen and says
      the edit did not save. **M1d-03** owns two, both recorded against it below: `/sw.js` is inside
      the proxy's gate, and the root layout runs a second `getClaims()` per render.
- [x] **M1d-02** PWA manifest and icons — installable on a phone home screen.
      `src/app/manifest.ts`, which Next serves at `/manifest.webmanifest` and links itself. Not a
      nice-to-have: ADR 0004 ends by saying a PWA with a home-screen install is what covers the crew
      case without a second codebase, and an offline cache is worth much less from a browser tab
      that gets closed.
      `id` is set as well as `start_url`, because without it the install identity is _derived_ from
      the start URL and the day that URL changes the phone treats it as a different app — the crew
      end up with two icons, one of which no longer works. `start_url` is the Tour view rather than
      a Day, since which Day matters changes every morning. `background_color` is the app's own
      ground, or the launch flashes white, which on a dark app reads as a broken load. No
      `orientation`: a sheet is read one-handed in portrait and printed in landscape, and locking it
      only takes away a choice the reader is better placed to make.
      **The icons are generated by `scripts/icons.mts` and no file is fetched from anywhere.** It
      writes four PNGs with a CRC and a `deflate` and nothing else — no dependency, no network, no
      generator site whose palette guess nobody in this repo can account for — and re-running it
      produces the same bytes, so a diff means somebody changed the mark.
      **The mark has no lettering, and that is a decision rather than a shortcut.** The wordmark is
      MISTER TOUR in Barlow Condensed; there is no font rasteriser here, and hand-plotting an
      approximation of those letterforms would be inventing a second wordmark that looks like the
      first from a distance. So it draws a shape the artboards already have:
      `design/TourView.dc.html` gives every Day row a spine coloured by day type, and three of those
      rows with one show in the middle is the app's own picture of what it is for. Blue leads
      because blue is structure; the single orange spine is the show, which is the one use of orange
      an app icon is entitled to.
      Two 512s, not one file with two purposes. A maskable icon is cropped by the launcher to
      whatever shape it likes and only the middle 80% survives, so the maskable cut draws the same
      mark inside a box that fits the circle and the plain cut uses the room it actually has;
      declaring one file as both is how an icon ends up either clipped through the mark or lost in
      its own margin. `src/app/apple-icon.png` is the 180px cut, and Next writes the
      `apple-touch-icon` link for it. Nothing is transparent: iOS composites a home-screen icon onto
      white, and a transparent background would put dim grey bars on white paper.
      What `metadata.appleWebApp` emits was read out of the built HTML rather than assumed, and it
      is not what a decade of PWA tutorials say — Next writes `mobile-web-app-capable`, not the
      Apple-prefixed tag they all still use, which browsers deprecated in favour of it. The status
      bar is the one setting with no manifest equivalent and is `black`: `default` is white with
      black text directly above a `#101519` ground, and `black-translucent` puts the page underneath
      the status bar, which would need safe-area padding on every screen.
- [x] **M1d-03** Deploy to Vercel, env vars, production domain.
      Live at **https://mistertour.app**, reading the `mister-tour` Supabase project. `www`
      redirects to the apex; `mister-tour.vercel.app` remains an alias but is deliberately not a
      valid redirect target (below).
      **The project was reset rather than repaired, and that was the cheaper of the two.** The
      recorded `core_schema` version digit and the four unapplied migrations are both moot now:
      `supabase db reset --linked` replayed all twelve from zero and re-ran `seed.sql`. It cost
      nothing because the project held one organization, one tour, eight days, one Person and
      **zero auth users** — and repairing would have left the older seed behind, without the
      `venue_person` table or the `source_id` columns. `supabase db diff --linked` answers "No
      schema changes found". An earlier run of that diff reported a `drop extension` for `pg_net`,
      which is not drift: it ships in the local Docker image, is absent on the hosted project, and
      no migration references it.
      **The redirect allow-list is two exact URLs, and it is checkable without sending mail.**
      `https://mistertour.app/auth/callback` and `https://mistertour.app/auth/callback/*` — the only
      two shapes the app builds, from `sign-in/actions.ts` and `scripts/invite.mts`. Deliberately
      not `https://*.vercel.app/**`: `requestOrigin` falls back to request headers, and this list is
      what stops a forged `Host` mailing a sign-in link to somebody else's server, so a wildcard over
      every deployment on Vercel would hand that away. Verified by asking
      `/auth/v1/verify` for an invalid token with a given `redirect_to`, and reading the `Location`:
      both app URLs come back preserved, while `https://evil.example.com/auth/callback` and
      `https://mister-tour.vercel.app/auth/callback` are both silently replaced with the Site URL.
      That is the M1c-01 substitution behaviour, made observable in one curl.
      **`SITE_URL` is set on Preview as well as Production, both to the production origin.** A
      preview URL is not on the allow-list and would be substituted anyway, so the choice is between
      the configured origin and the request header — and the header is the thing this variable
      exists to stop trusting. The consequence, stated rather than discovered: a sign-in link
      requested from a preview deployment signs you in to production. Development is left unset so
      `next dev` keeps its request-origin fallback.
      **Custom SMTP turned out to be a prerequisite for a working deploy, not a production
      nicety, and that was not known when this task was written.** Supabase will not let you edit an
      email template until the project has SMTP configured. That matters because the stock templates
      do not merely look wrong — they break both auth flows. The stock magic link sends
      `{{ .ConfirmationURL }}`, a PKCE code that only verifies in the browser that asked for it, so
      M1c-01's whole "ask on a laptop, open on a phone" premise dies; the stock invite has nowhere to
      carry the invite token that `scripts/invite.mts` puts in `RedirectTo`, so M1c-02's claim path
      dies outright. Recorded in `supabase/config.toml` beside the two template declarations, where
      somebody reading the overrides will find it.
      Mail goes through **Resend**, sending as `noreply@mistertour.app`. Not the Vercel Marketplace
      integration: its free plan is refused to an account that already belongs to a Resend team, and
      paying $20/month there would have provisioned a second Resend whose only output —
      `RESEND_API_KEY` in the Vercel project — nothing in this app reads, because it is Supabase
      Auth that sends. DKIM and both SPF records live in Vercel's DNS zone for the domain, which
      Vercel registers and nameservers, and Resend reports the domain verified. There is no DMARC
      record; deferred to M1d-04 below.
      **Production credentials live in `.env.prod`, and the name is the point** — Next.js loads
      `.env.local` and `.env.production.local` automatically and does not load this one, so the
      RLS-bypassing secret key cannot arrive by default in a command run for another reason. See
      AGENTS.md.
      Both items handed over by M1d-01's review are closed here.
      **`/sw.js` is out of the proxy's gate**: `js` joins the extension list in the matcher, and the
      workaround in `offline-cache.tsx` that registered only from signed-in screens went with it —
      leaving a workaround beside a comment describing a fixed bug is how comments stop being
      trusted. Verified against the real deployment: `/sw.js` answers 200 signed out, and on
      `mistertour.app` the worker registers, activates, takes control and creates all three caches.
      **The second `getClaims()` costs nothing in production, and the reason recorded against it was
      wrong.** M1d-01 said the project still issues HS256 and so the layout's call is a second round
      trip. A real access token from production decodes to
      `{"alg":"ES256","kid":"81ed588b-…","typ":"JWT"}`, and that `kid` is the key the project's JWKS
      publishes — so `getClaims` takes the local-verify branch, and `GLOBAL_JWKS` in
      `@supabase/auth-js` is a module-level TTL cache written for exactly Vercel's shared-memory
      execution. No signing-key setting was needed; the project was already asymmetric. The layout
      comment now says what was measured, and says explicitly that the local stack's signing
      algorithm was **not** measured rather than assuming it matches.
      **The residual recorded against this task — no "link expired" message — did not survive
      contact.** The reasoning behind it was that the auth server returns rejection reasons in the URL
      fragment, which never reaches a server. True, but it applies only to links that go through the
      auth server's `/verify`, and these templates deliberately do not: the emailed link goes
      straight to `/auth/callback?token_hash=…`, so a dead link reaches the confirm button and fails
      inside `confirmSignIn`, which redirects to `?error=link`. Walked in production with a spent
      invite token: "That link has expired or has already been used." And the browser was signed in
      at the time and was not bounced to `/`, so M1c-02's proxy exception holds there too.
      Verified end to end on production, not inferred: invite sent through Resend and reported
      delivered, subject `You're on the tour — Mister Tour` from `noreply@mistertour.app`; the link
      in the delivered HTML carries the invite token as a path segment under `/auth/callback/`,
      with `token_hash` and `type=invite` as query parameters joined by a literal `&`; the GET
      renders "Finish
      signing in" with no side effect (M1c-07); pressing it lands on the Tour view showing Coast Road
      Solo 2026. On a second visit while signed in, the callback names the current account, which is
      the shared-venue-laptop case M1c-07 built it for.
      Reviewed adversarially by a fresh-context agent before merge. Three findings, all three the
      same shape and all three in comments written by this task: a sentence asserting something the
      code underneath does not do. `GLOBAL_JWKS` is shared between clients but is **not** "fetched
      once per process" — `fetchJwk` re-requests on a ten-minute `JWKS_TTL` and on any `kid` the
      cached set lacks, so the saving is small rather than the zero claimed. Registering the worker
      from an auth screen does not fill any cache: `warm()` returns early for a signed-out reader and
      `install` only calls `skipWaiting()`, so the worker controls the origin with three empty caches
      until the next full document load. And the `viewer` message is not sent from an auth screen at
      all, because `sw.js` returns before setting `servedFrom` for `/auth/*`, so `ask()` resolves
      null — the reliable signed-out purge is the cookie-keyed effect, not that line.
      One consequence claimed by the review was **rejected**: that the empty-cache worker creates an
      offline failure. It does not create one — with no worker registered a reader offline in the
      same window got the browser's own error page too. The window is no worse, and no better.
      The fourth thing it found was pre-existing: `PRECACHE_PATHS` in `public/sw.js` is introduced as
      "files precached", which `install` has never done. The word is corrected; whether `install`
      _should_ precache the shell rather than leaving it to a crawl a signed-out visit cannot run is
      recorded against M1d-04.
      **The Vercel project is connected to GitHub**, so `main` deploys to production and every pull
      request gets its own preview — confirmed by a preview build starting on its own seconds after
      a push to this branch. `vercel link` could not make that connection: the repo is private and
      the Vercel GitHub App had to be granted access to it by hand first, after which
      `vercel git connect` found it already done.
      Two caveats before anyone leans on previews for review. They sit behind Vercel Authentication
      — a signed-out request answers `302` to `vercel.com/sso-api` — so a reviewer, human or agent,
      has to be logged in to Vercel to open one at all; production is public, previews are not. And
      a magic link requested from a preview signs you in to _production_, because the preview origin
      is deliberately not on the Supabase allow-list. So a preview is good for reading a screen and
      poor for exercising auth, which is worth knowing before it wastes somebody's afternoon.
      **Deferred. M1d-04** owns three: a DMARC record for `mistertour.app`, which Resend does not require but
      which makes Gmail and Outlook less inclined to junk a brand-new sending domain reaching a
      touring party's phones; and the fact that magic-link sign-in from a preview deployment lands on
      production, which will be confusing the first time somebody reviews a PR that way; and whether
      `install` in `public/sw.js` should precache the shell, per the review note above.
- [x] **M1d-04** Dogfood pass — walk the real tour on a phone and write down what's wrong.
      **Done: the walk, and the three items inherited from M1d-03.** DMARC is published, the
      preview sign-in caveat has a home in AGENTS.md, and `install` should _not_ precache the shell
      — all three are written up at the end of this entry, with what each one measured. What follows
      first is the screen-by-screen pass, at a real 393×795 viewport against the local stack.
      **How, because getting a phone viewport was most of the work.** `resize_window` in the browser
      tooling reports success and does not resize — the tab stays at whatever the window is, and
      `outerWidth` reads 0 because it is not the foreground window. What does work is a sized
      `window.open(url, name, 'width=393,height=852,popup=yes')`: a real 393px viewport, same-origin,
      scriptable from the opener, so layout can be measured even though the popup is outside the
      tooling's tab group and cannot be screenshotted. Two traps beside it. Full screenshots are not
      colour-faithful — a `#101519` page comes back with a light surround that is not on the page,
      confirmed by painting `body` red and watching the surround follow; `zoom` on a region is
      faithful and was used for every colour check. And same-origin means same **port**: the opener
      has to move to the port under test before it can read the popup at all.
      Everything below is a measurement, not an impression. The seeded tour has no Events outside
      2 Sep, so **this ran against seed + fixture** (`supabase/fixtures/day-sheet.sql` was already
      applied to the local database: 10 Events, 3 Travel, 2 bookings, 1 `venue_person`, and one venue
      with an address). Good for a layout pass, since four of the screens are empty otherwise — but
      the content below is fixture content and is not the real routing (ADR 0003, M1a-08).
      **1. The day editor scrolls sideways on a phone, and the rail is not why.**
      The six-track `GRID` at `src/app/day/[id]/edit/schedule-editor.tsx:61` has no responsive
      variant, so its four fixed tracks (84 + 104 + 52 + 152 = 392px) plus five 12px gaps give a
      452px floor inside the 337px the column actually has at 393px. There is
      no scroll container around it, so the overflow lands on the **document**: `scrollWidth` 480
      against `clientWidth` 393, on every one of the eleven rows. The whole page drifts 87px under
      the thumb — day-type buttons, notes field and all — rather than the times table scrolling
      inside itself. The comment above that line explains why the six tracks are what they are and
      is about header-to-row agreement; it was tuned at desktop width and says nothing about narrow
      ones. The day rail above it was the first suspect and is innocent: it is
      `flex overflow-x-auto md:flex-col`, box 393, `scrollWidth` 1589 — correctly scrolling inside
      itself.
      **Fixed here.** One `overflow-x-auto` around the heading row and every event row, with
      `min-w-fit` on the content inside it, so the table scrolls within itself and the page does not
      move: at 393px `scrollBy(500, 0)` now leaves `pageXOffset` at 0, the container reads 322
      against a 452 `scrollWidth`, and every row is 452 so its `border-b` spans the full width. At
      1444px nothing changed — the container does not scroll and the tracks still resolve to
      `84px 505px 180px 104px 52px 152px`. This is containment, not a phone layout: the editor is a
      1280px artboard and there is no drawing for a phone one, so **whether the editor should become
      a phone screen at all is a design question and is recorded below rather than answered here.**
      `min-w-fit` and not `min-w-max`, which was written first and measured wrong — the reasoning and
      the four variants are in the comment on `ScheduleEditor`.
      **Since confirmed on the deployed site**, which the fix had not been until now — it shipped in
      b42c481 measured only against a local production build. Driven at a real 393px viewport on
      `https://mistertour.app/day/…0023/edit`, signed in, on production's own data: the container
      reads 322 against a 452 `scrollWidth`, setting `scrollLeft = 500` moves it to its maximum of
      130 while `pageXOffset` stays 0, `scrollBy(500, 0)` on the window leaves `pageXOffset` at 0,
      and `documentElement.scrollWidth` equals `clientWidth` at 378. The `min-w-fit` wrapper is 452
      wide, so the row spans the scroll width rather than the viewport. The day rail beside it is
      378 against 1589 and scrolling inside itself, as before. Production carries one Event on this
      Day rather than the fixture's eleven, so the table is real but short — the containment is
      being exercised, not vacuously true.
      **2. The rail never scrolls the day you are editing into view.** Opening the editor for 2 Sep
      at 393px puts the selected item's box at x=365 of a 393px viewport — hard against the right
      edge, effectively off screen. The screen that tells you which day you are changing does not
      show it until you swipe.
      **3. The editor's controls are mostly under 44px — but this is a desktop screen, and one
      control already shows how it should be done.** Two corrections to what this entry said first,
      both caught by the review. It claimed "the editor uses `h-touch` nowhere", which is false:
      `src/app/day/[id]/edit/visibility-toggle.tsx:62` is `h-touch -my-3.5`, and the comment above it
      explains that the hit target is deliberately padded to 44px around the artboard's 30×16 switch,
      citing WCAG 2.5.8. It renders on any Day with a booking, which includes the very Day this walk
      measured — the enumeration below simply missed it because the probe only listed controls
      _under_ 44. And the "Happens after midnight" checkbox is not a 14×14 target: the `<input>` is
      14×14, but it sits in a `<label>` that also holds the "+1", so the real region is ≈34×20.
      Still short, and the number was wrong.
      What survives: day-type buttons 40, every text input 36, the kind `<select>` 36, SAVE/REMOVE/ADD
      36, "Preview sheet" 38, "Back to the tour" 16×16, the after-midnight label ≈34×20. And the
      framing is weaker than it was written, because `design/canvas.json` sizes the Day editor at
      **1280** — 36px fields on a desktop artboard are not a violation of a touch rule. The finding
      that is actually worth acting on is the narrow one: the one control here that _is_ 44px shows
      what the others would look like if this screen ever becomes a phone screen, and it got there by
      padding the artboard's own dimensions rather than by redrawing them.
      **4. On the Day Sheet, EDIT is the one interactive thing that ignores a rule the artboard keeps
      twelve times.** `design/Main.dc.html` is a 390px phone artboard and uses `height: 44px` twelve
      times; EDIT is 42×27, hand-rolled at `src/app/day/[id]/page.tsx:308` as `border px-2 py-1`,
      while "Copy as text" — the thing you would reach for least at a load-in — is a correct 303×44
      because it is a `PanelButton`. Sharper than first written, too: the phone artboard has **no
      edit control at all**, so its size was invented by M1c-07 rather than taken from a drawing.
      **The `tel:` half of this finding is withdrawn.** It said the 16px-tall phone numbers were a
      rule violation; they are the design. `design/Main.dc.html:131` draws the number as an inline
      `<a>` inside a 15px baseline-aligned line, and `sections.tsx:127` matches it exactly. A 16px
      tap target for the number you call at a load-in is still worth raising — but as a question for
      the artboards, not as an implementation bug, and this entry asserted a violation without
      checking the drawing it was citing.
      **5. Offline reading does what ADR 0004 promises.** Measured against a production build, since
      `src/app/offline-cache.tsx:69` deliberately unregisters the worker under `next dev` — so the
      offline half of a phone pass **cannot** be walked on the dev server, and a run that skips this
      step has not tested the feature the app exists for. Built in a throwaway worktree so the
      running dev server's `.next` was never touched (see AGENTS.md). Worker registered, activated
      and controlling; 9 pages cached (`/` and all eight Days), 23 shell entries, meta carrying
      viewer and warmed-at. Server killed: the Day Sheet and the Tour view both served from cache
      under a dated OFFLINE banner, and `/day/<id>/edit` — never crawled, correctly — fell to the
      NO SIGNAL page. Server back: live pages again, no stale copy, no intervention.
      **6. Offline, the sheet says nothing can be changed and still offers EDIT.** The banner reads
      "Showing the copy saved at 09:20. Nothing can be changed until you're back" and the EDIT link
      is right there, rendered and tappable, pointing at a route that is not in the cache. Tapping it
      gives NO SIGNAL, whose only action is "Back to the tour" → `/`, so the Day you were reading is
      gone and you find it again from the list. Three taps to return to where you already were, in
      the exact situation the cache exists for. Distinct from the M1c-01 deferral that M1c-07 closed:
      that one was the editor's own error boundary, this is the sheet offering a door that is locked.
      **7. The tour admin is a contact you cannot contact.** Rae Okafor renders under CONTACTS as a
      bare name, while Rae Okafor beside him carries a number and is a `tel:` link. The account being
      dogfooded is the one entry on the sheet with nothing to act on. The cause is `person.phone`
      being null and nothing else: this entry first blamed `person.email` too, which is a non-cause
      and would have sent somebody to fill in seed emails for no visible change —
      `DAY_SHEET_COLUMNS` selects `person(full_name, phone)` (`src/lib/tour/day-sheet.ts:43-44`),
      `SheetContact` carries no email, and `sections.tsx` renders name plus `tel:`. A populated email
      would draw nothing. `supabase/seed.sql:125-126` declines to invent addresses under ADR 0005,
      which is correct and unrelated.
      **8. A missing venue address is silent, while a missing travel destination shouts.** An
      undecided destination gets a loud `DESTINATION?` unresolved chip; a venue with no address
      renders as nothing at all, and four of the five seeded venues have none. Not a bug and not a
      licence to invent one (ADR 0003) — but a show day whose address is simply absent, on the screen
      a driver opens, is worth an explicit answer rather than a gap.
      **Checked and cleared, so nobody re-reports them.** PEOPLE and CHAT lead nowhere and that is
      deliberate, reasoned in `tour-chrome.tsx` and rendered as `<span>` so nothing claims to be
      pressable. The worker being absent under `next dev` is deliberate, as above. `+1 503 555 0198`
      appearing on every Day looked like a venue contact leaking across Days and is Rae Okafor, a
      tour manager, correctly on all of them. **Zero horizontal overflow** at 393px on the Tour view,
      the Day Sheet, `/offline` and the not-found page, and `/day/not-a-uuid` answers "Day not found"
      rather than erroring.
      This list first said those four screens also had **zero sub-44px targets**, which contradicted
      finding 4 twenty lines above it and was false for three of the four. Only the Tour view is
      genuinely clean (`day-row.tsx:80` is `min-h-touch`, `TAB_LAYOUT` is `h-14`). The Day Sheet has
      EDIT at 42×27 and its own unpadded back link; `/offline` and the not-found page each have a
      bare `<Link>` around 20px tall (`offline/page.tsx:44`, `not-found.tsx:25`) as their **only**
      control — and on `/offline` that is the one thing a reader with no signal can press. A cleared
      list is read specifically so a later session can skip re-checking, so retiring real hits into
      it is worse than not writing one.
      **Not walked, and saying so rather than guessing.** The signed-out screens. `/auth/sign-in`
      redirects a signed-in reader to `/`, and reaching them means signing out — which costs the
      session and one of the two emails an hour `supabase/config.toml` allows. Static reading of
      `src/app/auth/layout.tsx` shows an explicit single-column branch below `md` and a swatch row
      that fits (≈312px inside 357px), but it has not been seen at 393px.
      **What the walk produced, and who owns it.** Finding 1 is fixed above. Findings 5 and the
      cleared list need nothing. The rest are real and none of them belong to a task yet, so they are
      written here rather than left implied — the review caught this entry recording eight findings
      and then deferring only the three it inherited. - **M1d-05** (new, below) takes the phone-usability set: findings 2, 3, 4 and 6 — the rail not
      scrolling the current day into view, the editor's sub-44px controls _if_ the editor becomes a
      phone screen, EDIT at 42×27 on a 390px artboard that keeps 44px twelve times, and the offline
      sheet offering an EDIT link that cannot work. Finding 6 is the one with a reader stuck at a
      venue behind it and should go first. - **Findings 7 and 8 are data-and-design questions, not code.** A tour manager with no phone
      on the sheet, and a venue address that is absent rather than declared absent. Both want an
      answer about what the screen says when the record is empty, which is the same shape as the
      `unresolved` chip already solves for a travel destination — so they belong with whoever next
      touches the artboards, not with a bug fix.
      **The three inherited items are closed. Here is what each one turned out to be.**
      **DMARC is published: `_dmarc.mistertour.app TXT "v=DMARC1; p=none;"`**, in Vercel's zone
      beside DKIM and SPF. Resolving at the authoritative nameserver and at both 8.8.8.8 and
      1.1.1.1. Aaron chose the policy and declined a `rua`, and the second half is worth writing
      down because a bare record looks like a half-finished one: **there was no reporting address
      available to put in it.** His Gmail cannot receive aggregate reports — RFC 7489's
      external-destination rule means `gmail.com` would have to publish
      `mistertour.app._report._dmarc.gmail.com` authorising it, and `dig` returns nothing — and
      nothing receives mail at `@mistertour.app` either, because the apex has no MX at all; the only
      MX in the zone is on `send.`, for SES feedback. So the real options were a third-party
      reporting service or none, and none was chosen. `p=none` earns the deliverability benefit that
      motivated the item on its own: Gmail and Outlook's bulk-sender guidance asks that a record
      exist, not that it be strict. Adding `rua` later is a one-line DNS edit.
      **The preview caveat now lives in AGENTS.md under "Working on this", beside the review
      mandate** — deciding _where_ was most of this item. It is a cross-file surprise, so by that
      file's own rule it goes in that file rather than in a comment; the question was which section.
      "Deploying" owns the mechanism and holds the other three preview-and-env facts, but the person
      who gets bitten is a reviewer opening a preview, and a reviewer reads the review paragraph and
      never scrolls to "Deploying". So it went where the reader is standing, and deliberately was
      **not** put in both places — the same sentence in two sections is how that file rots.
      Both halves were re-measured rather than copied across from M1d-03. A preview signed out
      answers `302` to `vercel.com/sso-api` while production answers the app's own `307` to
      `/auth/sign-in`; `SITE_URL` is set on Production and Preview and unset on Development; and the
      `/auth/v1/verify` curl substitutes a preview `redirect_to` with `https://mistertour.app` while
      preserving the production one. That last one is the executable form of the claim and is what
      the AGENTS.md paragraph tells the reader to run rather than trust it.
      **`install` should not precache the shell, and the reason is not cost — it is that it cannot
      work in the case it was proposed for.** Measured against `npm run build && next start` on
      3187, in a throwaway worktree so the running dev server's `.next` was untouched.
      `/offline` is **inside `src/proxy.ts`'s gate**. The matcher excludes root files carrying one of
      a list of extensions; `/offline` has none, so it goes through, and a signed-out GET is
      `307 → /auth/sign-in`. That is the whole answer. In the exact window the note was written
      about — worker registered from an auth screen, signed out, three empty caches — an install-time
      fetch of `/offline` follows that redirect and gets a 200 sign-in page, which `isStorable`
      rejects because `redirected` is true. The precache stores nothing in the only case that
      motivates it. And the one thing standing between it and filing a **sign-in page under
      `/offline`** is that guard, which is precisely the trap `isStorable`'s own comment already
      describes for `warm()`.
      What _would_ land signed out is the manifest and the three icons — 510, 541, 2140 and 1955
      bytes, 5.0 KB together, all four outside the matcher and all four answering 200. None of them
      is a screen: a launcher icon does not make a page render with no signal.
      Signed in, an install-time precache is duplicated work. `warm()` fetches the same five paths on
      the same document load, moments later.
      And "the shell" in the sense that would actually matter — the CSS, chunks and fonts a page
      needs to draw itself — `install` **cannot** fetch, because it does not know what they are.
      There is no build-time asset manifest wired into `sw.js`; the list is derived by parsing
      rendered HTML, which is what `warm()` does and what its comment explains. An `install` that
      parsed the one page it can reach signed out would pull **697 KB** onto every signed-out
      visitor's phone — 1 stylesheet at 31.1 KB, 9 scripts at 558.8 KB, 7 `.woff2` at 107.0 KB,
      summed over HTTP using the worker's own `STATIC_REF` regex — for the screen least useful
      offline. So M1d-03 fixed the real defect when it corrected the word "precached" in
      `PRECACHE_PATHS`; the behaviour underneath was already right.
      **The obvious counter-move, recorded rather than left for somebody to re-derive.** Everything
      above hangs on `/offline` being inside the gate — and that is one word away from not being,
      exactly as `/sw.js` was in M1d-03. Exempt the route and a signed-out `install` fetch returns an
      unredirected 200, and "cannot work" dissolves. The review of this PR was right that closing the
      question without naming that was closing it too fast. It is still declined, and **here the
      reason _is_ cost**, which is the one place the "not cost" framing above needs qualifying: the
      route is exempted, and then a signed-out precache either stores 16 KB of HTML whose stylesheet
      is not there — an unstyled NO SIGNAL page — or it chases the assets and costs the 697 KB above,
      on every signed-out visitor, to give a reader with no Days cached a prettier way to be told
      there is no signal. M1d-03's review already conceded that window is "no worse, and no better".
      A proxy-gate change is not worth buying that. If a future task wants it, the thing that makes
      it worth revisiting is a reader who has Days cached and no shell — not this window.
      **What that window actually needs is a different change, and it is deferred rather than made
      here.** `warm` is never posted after a sign-in. The register effect's deps are `[viewer]`,
      `OfflineCache` renders in the root layout (`src/app/layout.tsx:81`), and the callback's
      redirect is a client-side navigation through that shared layout — so `viewer` never changes,
      the effect does not re-run, and the second effect returns early now that a session cookie is
      present. A reader who signs in on their phone at the venue therefore holds three empty caches
      until the next full document load. `src/app/offline-cache.tsx` already says this and the code
      reads consistently with it, but **this was not driven in a browser** and is stated as a
      reading, not a measurement. **M1d-06** below owns it.
      **And driven in a browser it is false** — `warm` _is_ posted after a sign-in, because a Server
      Function's `redirect()` re-renders from the root and `viewer` does change. This paragraph is
      left as written, caveat included, because the caveat was the right one and it is what got the
      measurement made. M1d-06 has the numbers and says what was actually broken.
- [x] **M1d-05** The phone-usability set M1d-04's walk turned up. Four items, measured, with the
      numbers and the reproduction in the M1d-04 entry above rather than repeated here.
      **Three shipped, one closed won't-fix.** Findings 6, 4 and 2 are fixed; finding 3 is declined,
      because Aaron settled the question the other three hung off — **the Day editor stays a desktop
      screen**. `design/canvas.json` is unchanged: Day editor and Changeset review remain 1280,
      only the Day Sheet, Share Link and Tour view are 390. 36px fields on a desktop artboard are
      not a touch-rule violation, so the enumeration in M1d-04's finding 3 stands as a record rather
      than a defect list. **If that answer ever changes this needs an artboard before it needs
      code**, and `visibility-toggle.tsx:62` is the pattern — keep the drawn dimensions, pad the hit
      target to 44px around them. Finding 2 was fixed anyway, and deliberately: it corrects an
      initial scroll position rather than a drawn dimension, so it needed no drawing to be made
      against, and "the screen that tells you which day you are changing does not show it" is a bug
      at any width where the rail scrolls sideways.
      **Everything below was measured against a production build at a real 393px viewport** — the
      `window.open(url, name, 'width=393,…')` technique M1d-04 documented — in a throwaway worktree,
      with the local stack's own data. Built rather than `next dev`, because the service worker
      unregisters itself there (`offline-cache.tsx`) and finding 6 is unobservable without it.
      **Finding 6 — the sheet no longer offers a door that cannot open.** `useOffline()` is a new
      context on `OfflineCache`, and the point of it is that it is **the banner's own condition and
      not a second opinion**: the bar saying "Nothing can be changed until you're back" and any
      control that would attempt a change now read one value, so they cannot disagree, which is
      precisely what the finding was. `src/app/day/[id]/edit-link.tsx` returns null on it. Verified
      in all four states: online, EDIT renders with its href and no banner; server killed and the
      page reloaded from cache, the banner reads "Showing the copy saved at 10:51…" and **EDIT is
      not rendered and no link to `/edit` exists in the document at all**; `navigator.onLine`
      forced false on a live page, banner without a timestamp and EDIT gone; restored, both back.
      Note the second of those needs `navigator.onLine` actually overridden — dispatching a
      synthetic `offline` event does nothing, because the handler reads the property rather than the
      event, and a first run of this test passed for the wrong reason.
      `OfflineCache` now wraps `{children}` in the root layout instead of sitting beside them. The
      children are a server-rendered slot passed through a client component, so nothing below became
      client code; a context provider emits no DOM, so the flex layout of `<body>` is unchanged.
      **Two things the review corrected here, and the first invalidated the premise.**
      **The editor _was_ cached, so "a route the crawl deliberately never caches" was true of the
      wrong thing.** `warm()` has never crawled it — but `fromNetworkFirst` stored every successful
      navigation outside `/auth/*`, with no path exclusion, so a reload of the editor, a typed URL, a
      bookmark or the App Router's full-load fallback all put it in `PAGES`. Offline it then came
      back _as a form_, under the "Nothing can be changed until you're back" bar, with none of
      `day-type-picker`, `day-notes`, `schedule-editor` or `visibility-toggle` consulting
      `useOffline()` — the same screen-contradicts-itself shape as finding 6, one route over, and
      M1d-04 and the first draft of this task both asserted it away. `EDITOR_PATH` in `public/sw.js`
      — renamed `NEVER_STORED` by M2-07, which put `/chat` and `/changeset/[id]` under the same rule
      — now enforces what the sentence claimed: the editor is served but never stored, so offline the
      route falls to `/offline`. Verified — after two hard navigations to the editor and a reload
      while online, `mt-pages-v1` holds `/` and the eight Day Sheets and **no `/edit` entry**. Copies
      cached before this rule are removed by the crawl's own prune, which keeps only `/`, `/offline`
      and the linked Days.
      **Stale and offline are two different facts, and reading them as one was a regression.** The
      first version hid EDIT on `stale || dropped`, and `stale` never clears: `served` is set once
      per document, so an admin who read a cached sheet in the venue and walked out to the car park
      got the signal back — the `rewarm` listener fires on exactly that event — and the control was
      still gone until a full document load, which a standalone PWA has no button for. Worse, `stale`
      is path equality, so a soft navigation away and back made it true again on a page that had just
      come off the network. Now a recovery is remembered (`useRecovered`), and
      `offline = dropped || (stale && !recovered)`. A captive portal never fires `online`, so `stale`
      still carries the answer in the case it is believed for.
      **The banner had to move with it, or the fix would have created the contradiction it removes.**
      Its two sentences answer two different questions and are now emitted independently: the copy is
      old whenever `stale`, a write is refused only while `offline`. The label follows the connection
      too — "Offline" against "Saved copy" — because one word out of step with what the screen lets
      you do is this whole bug. Measured: served from cache with `navigator.onLine` **true**, which
      is the captive-portal shape, gives "Offline · Showing the copy saved at 11:19. Nothing can be
      changed until you're back." with EDIT absent; after an `online` event, "Saved copy · Showing
      the copy saved at 11:19. Reload to see the current version." with EDIT back and its href
      intact. Still honest in both: the copy really is from 11:19 either way.
      **The honest limit, stated because the shape of it invites a stronger reading.** `useOffline()`
      starts false, so on a cached page EDIT is briefly present before it goes. How briefly depends
      on which half answers: `dropped` lands on the first effect flush, while `stale` needs
      `register()`, `serviceWorker.ready` and a `MessageChannel` round trip that `ask()` abandons
      after a full second — and that slow path is the captive-portal case. So milliseconds usually,
      up to a second where it matters most. This was measured accidentally: a probe run too soon
      after a reload read no banner and EDIT present, which looked like the fix failing and was the
      window. A tap inside it lands on NO SIGNAL, which is the old behaviour and no worse.
      **Finding 4 — a `touch-target` utility, and four links that now have 44px under them.** New
      `@utility` in `globals.css` rather than a component or a class constant, because the concern
      is orthogonal to appearance and the four callers share nothing else. It expands the hit area
      with an absolutely positioned `::after` and **not** with `h-touch -my-3.5`, which is what
      `visibility-toggle.tsx:62` does: that one cancels a known amount of its own row's padding, so
      it is right there and only there, and a utility used in four containers must not have to be
      told its parent's padding. Measured: the `::after` computes to 44px on every caller;
      `elementFromPoint` hits the link at the top, centre and bottom of the 44px band in all four
      cases; drawn sizes are untouched (EDIT 42.2×26.5, Day Sheet back 112.1×19.5, `/offline` back
      134×18, not-found back 116×16); and the Day Sheet's top bar is **53.5px with the utility and
      53.5px with it removed at runtime**, which is the A/B rather than the assertion that it adds
      no layout. The overhang steals no taps — 13–14px each side against gaps of 24px and 30px.
      Not `PanelButton` for EDIT, which was M1d-04's suggestion: that primitive is a 44px-tall
      `<button>`, this is a navigation, and giving the top bar a 44px box would push it past the
      42px the drawing gives it to fix a hit target that was never about the bar's height.
      **Finding 2 — the rail starts where the reader is.** `DayRailList` is the `<ol>` and nothing
      else; the rows stay server-rendered and arrive as `children`. `scrollLeft` rather than
      `scrollIntoView`, which walks every scrollable ancestor and would scroll the document to bring
      the rail into view — moving the page out from under someone who has not touched it. Keyed on
      `currentId` rather than `[]`, because moving between two Days in the editor re-renders this
      component in place rather than remounting it, and a mount-only effect would leave the rail
      pointing at the Day you just left. Verified: 2 Sep now sits at x=47–331 of a 378px rail, fully
      visible, where M1d-04 measured its box starting at x=365 of 393. The ends clamp as the comment
      claims — 31 Aug lands at `scrollLeft` 0, 7 Sep at 1206 which is exactly `maxScroll`, both fully
      visible — and the middle centres. Navigating between three Days repositioned each time, which
      is the `currentId` dep doing its job. `pageXOffset` and `pageYOffset` stay 0 throughout, and
      M1d-04's overflow containment still holds (`documentElement.scrollWidth` equals `clientWidth`).
      Above `md` it is inert and the guard is **measured, not a media query in JavaScript**:
      `scrollWidth` 235 against `clientWidth` 235 at 1444px, so it returns early and the page does
      not move.
      **Rotation was missed first time round.** The guard is width-dependent and the width changes
      without this component remounting, so opening the editor in landscape — a phone is 852–932 CSS
      px that way, past `md` — returned early, and rotating to portrait left the rail at 0: finding 2
      again, reachable by a turn of the wrist. It re-centres on `resize` now, guarded by a ref so it
      only ever positions a Day it has not positioned yet. Measured across the breakpoint: at 900px
      the guard returns early and `scrollLeft` is 0; resized to 393px the selected Day centres at
      x=51–327 of 378; and scrolling back to 0 by hand and resizing again **leaves it at 0**, so the
      handler does not fight a reader who has swiped.
      **And the reason given for `[currentId]` over `[]` was wrong, though the code was not.** The
      comment said a route change re-renders this component in place rather than remounting it.
      Next 16.3.1 does the opposite: `layout-router.js` keys the segment subtree on
      `createRouterCacheKey(segment)`, which is `` `id|<value>|d` `` for a dynamic segment, so
      changing the Day changes the key and React remounts everything below `[id]`. A `[]` effect
      would have run. The dependency stays because it is right either way — and the measurement
      quoted for it, watching the rail reposition between Days, cannot tell the two mechanisms
      apart, which is exactly how the claim outran the evidence.
      **Finding 3, declined, and what would reopen it.** The editor's controls at 36–40px and the
      after-midnight label at ≈34×20 are unchanged. They are not a violation while the editor is a
      1280px artboard, and nothing here pretends the numbers went away — M1d-04's enumeration is the
      record. What reopens this is a 390px Day editor artboard, not a later reading of the same
      measurements. Note the one control on that screen that already _is_ 44px,
      `visibility-toggle.tsx:62`, got there by padding the artboard's own 30×16 switch rather than
      redrawing it, and `touch-target` above is now the reusable form of that move.
      Explicitly **not** in scope, and still isn't: inventing a stacked phone layout for the schedule
      table. M1d-04 contained its overflow so the page no longer drags sideways; going further is a
      design pass.
      **Left alone deliberately: NO SIGNAL still goes to `/` rather than back.** M1d-04 framed
      finding 6 as either/or and preferred closing the door, which is what shipped. The other half —
      teaching `/offline` to go back — is now reachable only through the small hydration window
      above, or by opening an uncached URL directly, where there is often no history to go back to.
      Not worth a control that sometimes does nothing.
- [x] **M1d-06** The read cache after a sign-in. **The premise was wrong, and the real defect was
      one line to its left.**
      This was filed as "`warm` is never posted after a sign-in, so a just-invited phone holds an
      empty cache until the app is next opened cold", read from the code and flagged twice — here
      and in M1d-04 — as not having been driven in a browser. Driven in a browser it is false. A
      Server Function's `redirect()` re-renders from the root, so `viewer` goes from `null` to the
      account id, the register effect's `[viewer]` dependency changes, the effect runs again and
      posts `warm`; the tour is in the cache about a second after the button. **M1d-07 corrected the
      mechanism in that sentence and left the conclusion standing**: the layout is not rendered
      inside the action POST at all — the server logs `POST /auth/callback` and then a separate
      `GET /`, and it is that request which renders with the new session. Measured three times
      against `npm run build && npx next start` on Next 16.3.1, entering the way an invited phone
      does — straight to the emailed link as the first visit to that origin — once with a real
      `npm run invite` link and twice with a magic link. That the shared root layout is _not_ reused
      across an action redirect is the one sentence three milestones of comments had backwards.
      **What was actually broken: the cache filled under the signed-out key.** `viewer` was posted
      only when `ask()` said this page came off the network, and on this path it says nothing at all
      — `/auth/*` returns before `respondWith`, so the callback never sets `servedFrom`, and the
      redirect out of it is client-side, so nothing else sets it either. `ask()` answers `null`, the
      guard is false, and `warm` then files nine pages of one reader's tour beside a `VIEWER_KEY`
      still reading `""`.
      **Two costs, and this entry had predicted only the cheaper one.** The crawl is discarded on the
      next document load — 9 of 9 pages refetched, measured by comparing `x-mt-cached-at` across the
      reload. And the one nobody had named: **a sign-out in between purges nothing.**
      `rememberViewer(null)` computes `""`, compares it against the stored `""`, finds them equal and
      keeps its hands off — so a signed-out reader's day sheets, staff-only Accommodation and Travel
      included, stay on the phone. That is the exact failure the second effect in
      `offline-cache.tsx` exists to prevent, defeated by a stale key rather than by a missing call.
      Nine pages survived a sign-out before the fix; none after.
      **The fix is one condition, and the invariant under it is the part worth keeping.** A change in
      `viewer` inside one document can only come from a live server render: cached HTML is the
      _first_ render of a document and never a later one, and a client-side navigation fetches its
      RSC payload over the network, falling back to a full load — a new document — when that fails.
      So a re-run is precisely the case where `servedFrom` is stale and the prop is not, and the
      effect may speak. It posts `viewer` before `warm`, and the worker serialises them, so the purge
      lands on an empty cache and the crawl that follows is kept. After the fix 8 of 9 pages survive
      a reload, the ninth being `/` itself, which the reload genuinely refetched.
      **Declined: the "post `warm` when a session cookie appears" effect this entry proposed.** It is
      a second mechanism for something that already happens, and it would race the register effect's
      own `warm` — arriving first it would file the crawl under `""` again, which is the bug.
      **Also corrected, from the same measurement: the sign-out comment.** The register effect
      re-runs on `signOut`'s redirect too, and arrives silenced for the same reason
      (`/auth/sign-in` sets no `servedFrom`), so the second effect had been doing the purging alone.
      Its comment was wrong about the mechanism and right about the conclusion. Both speak now, which
      `rememberViewer` takes as one purge and one no-op. The second effect stays: it asks the cookie
      on every change of page, so it still catches a session that ended with no render to say so —
      expired, cleared in another tab, revoked.
      **Still not asked, and still worth asking:** `warm()` fetches `/` and the Days **before**
      `PRECACHE_PATHS` and the static assets, so a crawl that dies part-way can leave Day Sheets
      cached with no stylesheet. That ordering is deliberate for the Days-first reason, but nobody
      has looked at what a cached page with no CSS is at a load-in.
      **Two things that made this measurable, for whoever drives the next one.** Cookies ignore the
      port, so `127.0.0.1:3187` and `localhost:3187` share a session with whatever is signed in on
      `:3000` — `t1.localhost`, `t2.localhost` and so on each get a fresh jar, are still secure
      contexts so the worker registers, and let you take a signed-out run without touching a
      colleague's dev session. And `POST /auth/v1/admin/generate_link` with the secret key returns a
      `token_hash` without sending mail, so it does not spend the two-per-hour email rate limit in
      `supabase/config.toml`.
      **One review finding rejected, and it turned up a real one on the way.** The review read
      `rememberViewer`'s `previous !== null` guard as the same hole one step earlier — pages written
      before any `viewer` message was ever stored surviving a sign-out. Chased, that state is not
      reachable: the second effect posts `viewer: null` from the signed-out screen the reader
      arrives on, which stores `""`, so `previous` is never `null` by the time anything can fill
      `PAGES`. What _is_ reachable is one column over, and is **M1d-07** below.
- [x] **M1d-07** `warm` now carries the identity it is warming for, and it settles whose cache it is
      filling before it fills it. A crawl that cannot answer either question does not run.
      **The failure is real. So is the route this entry named — though the first four runs said it
      was not, and the paragraph built on them was wrong twice over.**
      Filed as: a `getClaims` blip on the render that follows a sign-in fills `PAGES` with a live
      session's Day Sheets while `VIEWER_KEY` still reads `""`. `src/proxy.ts` calls `getClaims`
      **first** on every request and reads a failure as signed out, so a check that fails for _both_
      of them bounces a protected route to `/auth/sign-in` and, a round trip later, back. Four runs
      failing exactly one JWKS request at exactly that moment ended correct every time —
      `VIEWER_KEY` the account id, nine pages — and this entry concluded from that the layout could
      not fail on a protected route at all, because the two calls shared one key cache.
      **They do not share one, and the review of the PR is what caught it.** `GLOBAL_JWKS` is module
      state and `GoTrueClient` is compiled into two module instances — the proxy's in
      `.next/server/chunks/[root-of-the-server]…`, the app's in `.next/server/chunks/ssr/…`, neither
      loading the other. Next 16's own proxy doc says it "can run outside of your application's main
      runtime", and on Vercel it is a function of its own. So each call fetches its own key. Refuse
      the **second** JWKS request of a cold server and one request logs the proxy `signed-in` and
      `viewerId` erroring: `/` renders with `viewer: undefined`. What the four runs showed is only
      that failing the _first_ request takes the proxy down with it. The two-fetch pattern was in
      the harness logs from the first control run, unexplained and written off — which is the whole
      of how the wrong conclusion got written down as a measurement.
      **The first reproduction, before any of that was understood, came through `/auth/*`** — the one
      surface the proxy does not gate, and where the bounce lands. Failing the first four JWKS
      requests and passing the rest: the sign-in screen renders with `viewer: undefined`, the page
      posts `viewer: undefined` (a no-op in `rememberViewer`) and then `warm`, the crawl succeeds
      because the endpoint is back, and nine Day Sheets of a live session land under
      `VIEWER_KEY: ""`. The cached `/day/…22` is the signed-in render — `200`, Tidewater Music Hall, no
      sign-in form. Posting the exact message the second effect sends on a sign-out
      (`{type:"viewer", viewer:null}`) purged **nothing**: all nine still there. The next
      network-served document load heals it — purge, re-crawl under the id — so the exposure runs
      from the blip to that load, and a sign-out inside it is the leak.
      **The review found a second door with no blip in it at all, and it is the wider one.**
      `rememberViewer` writes `VIEWER_KEY` only when the page can vouch for the answer, and on the
      first load after the worker installs it cannot: the worker did not handle that navigation, so
      `servedFrom` is `null`, `ask()` answers nothing and the `viewer` message is withheld. A reader
      **already signed in** when the worker first appeared therefore had a tour cached under no key
      at all — and `rememberViewer`'s `previous !== null` guard then skips the purge, so the sign-out
      after it deletes nothing. Reproduced by clearing the worker and the caches with the session
      cookie left intact, which is also what Safari's seven-day eviction leaves behind: nine pages,
      `VIEWER_KEY` absent, all nine still there after the sign-out message. That is not a narrow
      window — it is every signed-in reader on the deploy that first shipped the worker.
      **What shipped, in two halves.** `warm` takes `viewer` and returns before touching anything
      when it is `undefined`; and it then settles `VIEWER_KEY` — claiming the cache for this crawl
      when nothing has claimed it, and refusing to fill a cache claimed by somebody else. The
      refusal is deliberately not a purge: the value can be a _stale_ id off a cached page, and
      M1d-06's rule is that a claim nothing vouches for must never delete a tour. Re-measured
      against both doors: with the blip, `warm` arrives carrying `undefined`, nothing is cached and
      `WARMED_KEY` is unstamped; with the worker cleared under a live session, the crawl now writes
      the key and the sign-out message takes all nine pages with it. The healthy path is unchanged —
      nine pages under the account id, 23 shell entries.
      **The three options, and why this one.** Having the _page_ skip `warm` on `undefined` has the
      same effect on the first door and puts the rule where the invariant is not: everything in
      `PAGES` belongs to `VIEWER_KEY` is the worker's rule, and the worker would still take a crawl
      request from anywhere — nor would it have closed the second door. Teaching `META` to tell "not
      told" from "signed out" fixes the purge rather than the state, and spends an amendment to ADR
      0002's account-per-cache rule. Making `rememberViewer` purge on `undefined` stays rejected for
      the reason the comment there gives.
      **One thing the refusal buys that was not the point of it.** Two tabs, one phone: tab A signs
      out and the worker purges and stores `""`, while tab B's `online` retry still holds `B` in its
      closure and fires later. That used to re-crawl B's tour into the cache the sign-out had just
      emptied; now the stored `""` does not match and it is refused. Read off the rule rather than
      driven, and noted by the second review rather than by the fix.
      **What the fix still does not cover, because nothing in that file can.** A page served from the
      cache quotes the account it was rendered for, so its `viewer` can be _stale_ rather than
      unknown or absent, and no comparison in the worker would tell. `servedFrom` and the guard in
      `offline-cache.tsx` are what stand there, unchanged.
      **Two things measured on the way that were not the task.** The local stack signs ES256 with a
      `kid` its own JWKS publishes — which closes the "not measured, and so not claimed" paragraph in
      `layout.tsx` and means a measurement taken against either stack applies to both. And M1d-06's
      _mechanism_ for the post-sign-in re-render is wrong: the server sees `POST /auth/callback` and
      then a separate `GET /`, with no layout render inside the POST. That `GET /` is the router's
      RSC fetch, not a document navigation — the same document throughout, which is how it was
      measured, and which is what keeps `viewerChangedHere` load-bearing rather than dead. Corrected
      in `offline-cache.tsx` and against M1d-06 above.
      **The price, stated because it is real and nowhere else records it.** A refusal is sticky for
      the life of the document: the effect only re-runs when `viewer` changes, a client-side
      navigation reuses the layout's answer, and the `online` retry re-posts the same refused value.
      What ends it is the next document load whose own auth check succeeds — and a standalone PWA
      has no reload button, the same absence M1d-05 hit from the other side. So a reader whose auth
      check blipped at the wrong moment holds no offline copy until the app is closed and reopened.
      That is the right way round — the alternative is a tour cached for a reader nobody can name
      and a sign-out that cannot clear it — but if it ever bites, the shape of the answer is a way
      to re-ask who is reading without a full load, not a loosening of the refusal.
      **The harness is checked in, because the next person will need it and a description is not a
      tool.** `scripts/jwks-blip.mts`, `npm run jwks-blip`: a reverse proxy in front of the local
      stack that forwards everything and fails `/.well-known/jwks.json` on demand, armed over
      `POST /__blip/fail?count=N&after=M` — pass `M` key requests, then fail `N`. **`after` is the
      control that matters and the first draft of this tool did not have it**, which the review
      caught: `count` alone selects a prefix, and a prefix starting at the first request always
      takes `src/proxy.ts` down with it, so a protected route redirects to the sign-in form and the
      render is never reached. `after=1` is what leaves the proxy satisfied and the render blind.
      Driven that way against the merged fix: `/` renders, and the worker is left with no
      `VIEWER_KEY` and no `PAGES` at all — the two-cache finding, reproduced by the checked-in tool
      rather than by the scratch one that found it. Its header carries the rest of the recipe: build
      the app against that port, use a production build, restart the server for a cold key cache,
      and take a fresh `*.localhost` subdomain per run. The two things not in it,
      because they are one line each: `POST /auth/v1/admin/generate_link` for sign-in links that
      spend no email budget, and a `ServiceWorker.prototype.postMessage` shim in the page to record
      what the app told the worker. **No app code is patched to produce the error** — one 503 there
      makes `getClaims` return `AuthRetryableFetchError` with no retry, probed on its own before any
      of the runs above. Rewritten from the scratch version and re-driven end to end against the
      merged fix, so the recipe in that header is measured rather than remembered.
- [ ] **M1d-08** Re-test the three dev-dependency holds in `.github/dependabot.yml`, and remove the
      ones that have stopped being true. Filed by #30, which added them, because an `ignore` entry
      is otherwise permanent and silent: Dependabot's version updates only touch **direct**
      dependencies, and neither blocker is one — so nothing will ever open a PR to announce that
      the fix landed. The Parked entry below has the measurement and the two attributions that were
      wrong the first time. **Stays open**: it is a standing re-test, not a thing that completes.
      Each hold has its own check, and they are independent:
      `eslint >= 10` lifts when `eslint-plugin-react` publishes past `7.37.5` with a peer ceiling
      above `^9.7` — `npm view eslint-plugin-react version peerDependencies` answers it, and
      `eslint-config-next` carries it as a caret, so a lockfile refresh is the whole of the fix.
      `typescript >= 7` lifts when `typescript-eslint` peers past `<6.1.0`; note TS **6** is already
      allowed through, so Dependabot may offer 6.0.3 before any of this and CI judges that on its
      own.
      `@types/node >= 25` is not an upstream wait at all — it is pinned to the major the app runs,
      which is `engines.node` in package.json, so it moves when that moves and the two go together.
      **Run 2026-08-23, the same day it was filed, so it proves little about the holds and a lot
      about what a run turns up.** None of the three lifted: `eslint-plugin-react` still 7.37.5 at
      `^9.7`, `typescript-eslint` still 8.67.0 at `<6.1.0`, the declared Node still 24.
      `eslint-config-next@16.3.2` shipped while the run was going and changed nothing but its own
      `@next/eslint-plugin-next`. (**It did not ship while the run was going**: it published
      2026-08-21T09:43Z, two days before. Corrected by the run of 2026-08-24, which got the same
      date wrong in the other direction before checking it.) **That is not evidence for anything, and the first draft of this
      paragraph claimed it was** — "the first evidence for the corrected mechanism rather than the
      retracted one". It cannot be: `eslint-plugin-react` has published nothing past 7.37.5, so
      there was no upstream fix for _any_ mechanism to deliver, and an observation both explanations
      predict equally discriminates between them not at all. Recorded because writing it felt like
      confirming the correction, which is the tell.
      **Two things the run found that the three checks were not looking for.**
      **ESLint v9 is end-of-life, and the date is the fact worth keeping.** The whole line went EOL
      **2026-08-06** — seventeen days before this run — with 9.39.5 on 2026-07-10 as its last
      release (eslint.org/version-support). Until that date 9.x sat in the maintenance tier, which
      explicitly covers "critical bug fixes, including security issues". So the
      "9.x still receives its own advisories" clause written into `dependabot.yml` an hour earlier
      was true until three weeks ago and false when written. Corrected there.
      **Do not re-derive this from npm**, which is what the first draft did and got half-right for
      the wrong reason: it read `9.39.5 is deprecated` as though something had happened to that
      version, when every 9.x carries the identical string, and `dist-tags` still reports
      `maintenance: 9.39.5` with three 9.x releases shipped _after_ 10.0.0. npm alone reads as if
      9.x were still served. The date is the discriminating evidence; the deprecation string is not.
      The hold is still not what causes it (ESLint 10 cannot run here at all) and `eslint` never
      reaches production, so the exposure is CI and dev machines — but if an advisory lands this
      stops being a wait and has to be forced. TypeScript carries no such notice on the version in use.
      And **the retraction of "Vercel is choosing its own default" was itself unchecked**, which is
      the same error one paragraph apart. `vercel project inspect` reports `Node.js Version 24.x`,
      and the first draft called that "explicitly set" — but the command prints the _effective_
      version and says nothing about provenance, and 24.x is Vercel's current default for a new
      project. This project was created 2026-08-21. So the sentence being retracted was probably
      right, and only `engines.node` makes the question moot. What is true either way: CI, Vercel
      and `@types/node` already agreed on 24, and the repo declared it nowhere.
      **Decided and done, having been left open by #30:** `engines.node` is `"24.x"`, and it is now
      the only place a Node version is written. CI does not pin one — both jobs that need Node use
      `node-version-file: package.json`, which resolves `engines.node` — and Vercel reads the same
      field, overriding its dashboard setting. An earlier draft kept `node-version: 24` in CI and
      added a step asserting the two agreed; the review pointed out that a single source makes the
      drift unrepresentable instead of catching it one job later, and that the assertion had missed
      the `audit` job anyway. Deleted in favour of the simpler thing.
      **One cost, measured.** A local Node that is not 24 gets `npm warn EBADENGINE` on every
      install — a warning, the install succeeds, measured against Node 25.5.0. `engine-strict` is
      deliberately **not** set, which would turn that into a failed install on a working dev machine.
      **A second cost was written here and then withdrawn, and the withdrawal is the point.** The
      review observed that `engines.node` overrides the dashboard and therefore overrides whatever
      Vercel does to a project when it retires a major, and this entry wrote that up as "the build
      fails outright". That was taken on trust and is not supported: Vercel's Node version page
      describes no such failure, and the platform demonstrably keeps serving majors long past their
      upstream end — it still offers `20.x` today, four months after Node 20 went EOL on
      2026-04-30. Node 24 is supported upstream until **2028-04-30**. So the deadline is real,
      distant and soft, and `M1d-08` is the standing re-test that meets it. Recorded rather than
      deleted because it was written into a paragraph about being careful, on the same day as three
      other unchecked claims.
      **Why a pin rather than a range, which would sidestep the deadline entirely.** Vercel resolves
      any range to the newest major it offers — its own table maps `>=20.0.0` to "latest 24.x" — so
      `">=24"` would move production forward on its own. `setup-node` resolves the same string
      against every published Node, so CI would take 25 or 26 while Vercel stayed on its newest
      offered major. One declaration, two different answers, and the runtime CI tested would not be
      the runtime production ran. `"24.x"` is the spelling that makes both resolve identically, and
      today they provably do: CI logs `Resolved package.json as 24.x` and runs 24.19.0, and Vercel
      deploys the latest 24.x from the same field.
      **TypeScript 6 arrived through this hold and brought a compiler default with it (#31).**
      `versions: [">=7"]` let 6.0.3 through, CI passed it, and it is in. The narrow hold earned its
      keep here: a blanket major ignore — which is what the first draft wrote — would have blocked a
      working upgrade without ever measuring it.
      **TS 6 stopped auto-enumerating `@types/*`.** Measured with the same probe under both
      compilers, no `types` field set: 5.9.3 resolves `process` and `Buffer`, 6.0.3 answers
      `TS2591: Cannot find name 'process'`. The repo still typechecked anyway, which is the part
      worth knowing — Node globals were arriving through a
      `/// <reference types="node" preserve="true" />` inside `next/dist/types.d.ts`, reached via the
      `next-env.d.ts` that Next regenerates and that says it should not be edited. So the two `.mts`
      scripts under `scripts/` were typechecking on an implementation detail of a dependency, and any
      Next minor that moved that line would have failed `npm run typecheck` on files the offending PR
      had not touched. `tsconfig.json` now sets `"types": ["node"]` and the dependency is explicit.
      **A window nothing covers, recorded rather than closed.** `typescript` is `^6`, which spans up
      to 7.0.0, while `typescript-eslint@8.67.0` peers `<6.1.0` — so a 6.1.x would be allowed by the
      hold and unsupported by the linter. It is empty today and stays empty: stable 6.x is 6.0.2 and
      6.0.3 and there is no 6.1. Deliberately not closed by tightening the hold to `>=6.1`, because
      the hold's rule is to name the version **measured** to fail, and 7 is the only one that was —
      6.1 does not exist to test. If it ever ships, this is the note that says to test it first.
      **And TypeScript has now left automated maintenance entirely.** 6.0.3 is the newest version the
      hold permits, `latest` is 7.0.2, and 7 is held — so Dependabot cannot open another `typescript`
      PR at all. That is precisely the silence this task exists to break, arriving by a route the
      three checks above do not cover: they ask whether a hold can lift, not whether anything is
      still watching. Add it to the run.
      **Run 2026-08-24, the second — and it was five hours after the first, which is the first thing
      to say about it.** Nothing upstream can move in five hours, so "none of the three lifted" is
      true and worth nothing; what the run was good for is the fourth check and the one finding
      below. Read it as a same-night re-check rather than as a week of evidence.
      `eslint-plugin-react` still 7.37.5 peering `^9.7`, `eslint` at 10.9.0. `typescript-eslint`
      still 8.67.0 peering `<6.1.0`, and stable 6.x is still only 6.0.2 and 6.0.3 — the 6.1 window
      this entry says nothing covers is still empty, as predicted, so there is still nothing to
      test. `engines.node` still `24.x`, which is the whole of the `@types/node` question, against
      an `@types/node` latest of 26.2.0.
      **The first draft of this paragraph reported two of those as movement and neither had moved.**
      It said `eslint` "is now 10.9.0, so that gap is widening" and that `@types/node` "has moved to
      26.2.0, so the drift is two majors now rather than one". Publish times say otherwise:
      `eslint@10.9.0` landed 2026-08-21T13:07Z and `@types/node@26.2.0` on 2026-08-07T17:52Z, both
      _before_ run 1, and `@types/node@26.0.0` back on 2026-06-19 — so it was already two majors
      ahead when the hold was written. Nothing moved between the runs. Written down because it is
      the same error as the one M1d-07 made an hour earlier: a confident statement of change with
      the prior state never measured. **A run reports versions and publish dates, not verbs.**
      **The ESLint EOL exposure has not fired.** `npm audit` is clean today, with and without dev
      dependencies. That is the fact that keeps this a wait rather than a forced upgrade, and it is
      worth writing down each run precisely because the absence of news is what the hold is resting
      on.
      **The `next` group has been silent for three days, and "it is only the schedule" does not
      survive its own dates.** `next` and `eslint-config-next` are both a patch behind at 16.3.1
      against 16.3.2, with no Dependabot PR open and none ever opened for that group. The first
      draft explained that away as the weekly Monday schedule not having run yet, with 16.3.2
      "published shortly beforehand". Both halves are wrong (**one half is not**: the Monday
      schedule really had not run — see the 2026-08-24 update below, which changes nothing about the
      conclusion because the run that matters was off-schedule): both packages published **2026-08-21**
      at about 09:45Z, two and a half days earlier — and Dependabot ran in between, off schedule,
      when #30 changed `dependabot.yml`. That run opened #31 at 2026-08-23T20:57Z for the dev group
      "in the / directory", with zero PRs open and the limit of five nowhere near, and produced
      nothing for the `next` group. So the condition this entry wanted to defer to the next run has
      already been tested once, and came back silent.
      What cannot be settled from here is _why_, because Dependabot's job logs are not in the API —
      only the dashboard's "Last checked", under Insights → Dependency graph, can say whether the
      group was evaluated at all. **That is the next step, and it is available now rather than next
      week.** Phrase the check as "is the newest `next` offered at all", not "is 16.3.2 offered": by
      then a 16.3.3 may exist, Dependabot only ever offers the newest, and a test naming one version
      would answer ambiguously.
      **Run 2026-08-24. The schedule half is true and it does not answer the question**, which is
      the correction this update exists to make rather than the finding. `next@16.3.2` published
      `2026-08-21T09:54:02Z`, a **Friday** (`npm view next time`); the schedule is
      `weekly, day: monday`; the Monday before was the 17th, when 16.3.2 did not exist — so
      Monday 24 Aug was the first _scheduled_ run that could ever have offered it. That much is
      arithmetic and it checks out.
      **It explains nothing about the run that matters.** The paragraph above rejected "it is only
      the schedule" on the strength of the **off-schedule** run of 23 Aug, and a scheduled-window
      argument cannot touch an unscheduled run. So the position is unchanged: Dependabot evaluated
      this repo on the 23rd with zero PRs open and produced nothing for the `next` group, and why is
      still unknown. As of Mon 24 Aug 18:08 UTC no `next` PR had appeared. Whether that means the
      Monday window has _passed_ is not established and the first draft of this paragraph asserted
      that it had: `dependabot.yml` sets no `time:`, and GitHub's current options reference says the
      time is then assigned at random, while older Enterprise pages say 05:00 UTC — the docs
      disagree with each other. So: no PR by 18:08, and the run may or may not still be ahead. The
      dashboard check named above is what settles it either way.
      Recorded because of how it was nearly written instead: the run of 2026-08-24 re-derived the
      schedule explanation from scratch, cited #31 as proof Dependabot was healthy — #31 _is_ the
      off-schedule run, the counter-example — and drafted it into a different section of this file
      without reading forty lines further down the entry it was amending. An adversarial review
      caught it. That is the "gone stale" half of the bug AGENTS.md now has a grep for, committed in
      the very change that added the grep, which is the strongest argument for the grep on offer.
      One factual correction while here: `@types/react*` is in the `next` group's patterns, and
      `@types/react-dom` is 19.2.4 against 19.2.5, so `next` and `eslint-config-next` are not the
      only members of that group behind. `react` and `react-dom` are current at 19.2.8.
      **Run 2026-08-24, the third — and the `next` question is answered.** Not by reasoning about
      schedules: by reading the job log, which says in one line what four paragraphs above were
      inferring. Dependabot evaluated the group on both earlier runs and declined the update because
      **its own view of the registry was stale**.
      **The logs are reachable, and this entry said they were not.** "Dependabot's job logs are not
      in the API — only the dashboard's Last checked" is wrong. Insights → Dependency graph →
      Dependabot → Recent update jobs → _view logs_ lands on `/actions/runs/<run>/job/<job>`,
      because a Dependabot version-update job **is** an Actions job — so
      `gh api repos/AaronMullan/mister-tour/actions/jobs/<id>/logs` returns the whole thing as text.
      That is the tool this question needed for two days and the entry had ruled out.
      **What the logs say.** The Monday scheduled run (`job 1537733174`, started
      `2026-08-24T05:46:39Z`) ran `Starting update group for 'next'`, then
      `Checking if next 16.3.1 needs updating`, `HEAD .../next-16.3.2.tgz → 200`, and then
      **`Latest version is 16.3.1`** → `No update needed`. Same for `eslint-config-next`. So the
      group was evaluated by name, the newer tarball was fetched, and the updater still concluded
      the latest version was the one already installed — while npm's `dist-tags.latest` had been
      16.3.2 since 2026-08-21T09:54Z and it is not deprecated.
      **Every other explanation is separately falsified, and one of them was mine.** _Not the
      schedule_ — the Monday run happened and was silent. _Not the group_ — named in the log. _Not
      the exact pins_: `@types/react-dom` is `^19` and was equally invisible at 19.2.4 against a
      19.2.5 published eight hours before that run. _Not `engines.node`_ — the pre-`engines` run of
      23 Aug (`job 1536985083`, 20:57Z, the one that opened #31) declined `next` in identical words,
      and `engines.node` did not land until 21:31Z; the run that later **succeeded** emitted the
      same warning. _Not resolution_ — `npm install --dry-run next@16.3.2 eslint-config-next@16.3.2
@types/react-dom@19.2.5` resolves cleanly, six packages changed, no peer conflict.
      **It reproduces live, which is what makes this a finding rather than a story.** A manual
      _Check for updates_ at 20:51Z opened #38 for the `next` group — `Latest version is 16.3.2`,
      `Updating next from 16.3.1 to 16.3.2` — and **in the same run** reported
      `Latest version is 0.12.4` for `@supabase/ssr` and `2.112.3` for `@supabase/supabase-js`,
      whose 0.12.5 and 2.112.4 had published that morning at 11:35Z and 10:35Z. One run, one
      config: a package three days stale is now seen, and two packages ten hours stale are not.
      **UNVERIFIED: why the lag exists.** The job definition carries `"proxy-cached": true` and the
      run pulls `ghcr.io/dependabot/proxy`, so a cached registry response is the obvious guess and
      it is a guess — the cache is GitHub's and nothing here can see inside it. What is established
      is the behaviour and its shape, not the cause. Do not write the cause into this file until
      something measures it.
      **Two facts worth keeping on their own.** The weekly run fires at about **05:46 UTC**, so of
      the two conflicting docs the older "05:00 UTC" is much closer than "assigned at random" —
      one measurement, recorded as one. And `WARN Unrecognized constraint format for node: 24.x`
      appears in every run since M1d-08 added `engines.node`: **Dependabot cannot parse `24.x`** and
      is therefore ignoring the Node constraint when it picks versions. Not the cause of anything
      here, and deliberately not changed — `24.x` is the spelling that makes `setup-node` and Vercel
      resolve identically, which is the reason it was chosen and is worth more than a hint to
      Dependabot. Recorded so the next person does not rediscover it as a cause.
      **#38 is open and green** — `next` and `eslint-config-next` 16.3.1 → 16.3.2, all five checks
      passing. The `@supabase/*` bumps will arrive on their own once the lag clears; nothing needs
      doing about them.
      **The generalisable bit, and it is stronger than the version this entry had.** The old rule
      said a weekly schedule means a package published Tue–Sun waits, so "Dependabot has not offered
      X" is evidence of nothing until a scheduled run has passed and no off-schedule run has been
      silent. True, and insufficient: both of those conditions were met here and the config was
      still innocent, because Dependabot's own idea of the latest version can lag npm by days.
      So: **read the job log first.** It names the group it evaluated and states the version it
      believes is latest, which is the fact every theory above was trying to infer. Check the
      publish date and the run history too — but after, not instead, and check whether this entry
      already answered it.
      **A fourth hold since M1d-09, and not one Dependabot can see:** the Supabase CLI is pinned to
      2.115.0 in `ci.yml` because a newer `gen types` prints the checked-in types file unformatted.
      Re-test it with the three above.
- [x] **M1d-09** Two CI gates went red on `main`'s own state with no change on our side, so every
      PR failed them. Found on PR #103, which touches neither a dependency nor a migration.
      **Audit.** `npm audit --audit-level=high` reported five advisories on 2026-09-30: `next`
      16.2.0–16.3.5 critical (GHSA-vcvr-r3jv-pc5j, remote code execution in `next/og`
      `ImageResponse`), and `undici`, `sharp`, `brace-expansion` and `js-yaml` high. `next` and
      `eslint-config-next` go from 16.3.3 to 16.3.8 and `npm audit fix` moved the other four in the
      lockfile; the audit then reports 0. Nothing under `src/` imports `next/og`, by grep, so the
      critical one was probably not reachable here — a grep and not an analysis. Dependabot's open
      Next PR (#101) targets 16.3.4, which is inside the vulnerable range, so it would not have
      cleared this.
      **Generated types.** The Database job installed the Supabase CLI at `latest`, and the newer
      generator prints `database.types.ts` unformatted — read out of PR #103's job log: each
      `Row`/`Insert`/`Update` field list on one line, ragged indentation, mixed quoting. So the
      byte-for-byte diff failed while migrations, both SQL suites and the drift check passed. CI
      is pinned to 2.115.0, the version whose output was run against the local stack and matches
      the checked-in file exactly. The job log does not print what `latest` resolved to;
      `npm view supabase dist-tags` gives 2.119.0, published 2026-09-30T21:36Z, nine hours before
      that job ran. Which of 2.116–2.119 introduced it is not established.
      **The pin is CI's alone and nothing will propose moving it.** `npm run db:types` uses
      whatever CLI is on the PATH, so a local upgrade followed by a migration regenerates the file
      unformatted and CI refuses it; the error line names the pinned version now. Dependabot bumps
      `uses:` refs and not a `with: version:`, so M1d-08 owns re-testing this hold with the others.
      UNVERIFIED: whether the pin also holds back the Postgres image `supabase db start` pulls.
      **Reviewed adversarially (PR #104): no blocking defect, five findings.** Three fixed — the
      ci.yml comment and this entry described the format change wrongly, and the `UNVERIFIED` on
      the version was answerable. One deferred to M1d-08, above. One rejected: sixteen new `libc`
      fields on `@img/sharp-*` lockfile entries are metadata written by a newer npm, and CI's
      `npm ci` on Node 24 passed with them.
      **Run on the bumped tree:** format, lint, typecheck from a clean `.next`, `next build`,
      `probe:pure`, and a `next start` answering `/`, `/auth/sign-in` and `/s/bogus`. No screen was
      driven in a browser on 16.3.8.
- [ ] **M1d-10** Make the repo public as a portfolio piece without publishing the real tour. The
      plan and the audit are in [GOING_PUBLIC.md](./GOING_PUBLIC.md); this entry is the pointer.
      **Private because the real client tour is written through it** — the seed, 67 backlog lines,
      code comments, probes, design artboards, 16 commit messages and about twenty PR threads —
      and the audit found worse than the tour itself: a real airline reservation code and seat for
      the tour manager in M2-42, and where the party slept on which nights, read out of production,
      in M2-24, M2-45 and M2-46. gitleaks over the full history found no secrets.
      **Recommended: replace the real tour with a fictional one, rewrite all 98 commits with
      `git filter-repo`, publish as a new repo, and export the PR threads into it.** Keeps every
      commit message and the review record; this private repo stays as it is. Asking the artist's
      management is not an alternative, because consent does not cover the tour manager's own
      booking, which needs the same rewrite. Open questions for Aaron are at the end of the doc,
      and the doc itself is removed from the public history, since it names everything it removes.
- [ ] **M1d-11** A daily keep-alive so the Supabase project is not paused. The project is on the
      Free plan, which pauses after about seven days without database activity, and the tour ended
      in September, so traffic no longer guarantees a query a week; a paused project takes
      mistertour.app down until somebody resumes it by hand. `src/app/api/cron/keepalive/route.ts`
      runs `tour?select=id&limit=1` as `anon`, on a client with no session, once a day from the
      `keepalive` schedule in `vercel.json` at 12:00 UTC (Vercel's Schedules documentation says
      Hobby always applies 15 minutes of jitter). **A private function target, not a public route
      with a `CRON_SECRET`**: the `schedule/v1beta` trigger makes the function unroutable, measured
      on the PR's preview — GET `404`, and a POST, bare or with a complete set of schedule headers,
      answered by the not-found page. **`handleSchedule` is not authentication**: it checks that the
      CloudEvent headers are well-formed and nothing more, so where the route is reachable
      (`next start`) eleven headers typed into curl run it. The trigger is the gate. **`tour.id`,
      not `organization.id`** as first planned: measured against production with the publishable
      key, `tour` answers `200 []` because `anon` holds that column for Share Links (M1c-08) and RLS
      gives it no rows, while `organization` answers `401` with `42501`. **`/api/cron/keepalive` is
      a public prefix in `src/proxy.ts`**, one path rather than `/api/cron`, because against
      `next start` the signed-out gate answered the dispatch with a `307`; whether the proxy runs
      for a scheduler invocation on Vercel was not measured, and the entry makes that not matter.
      Measured on a production build at port 3197: a bare POST `400`, a GET `405`, a well-formed
      dispatch `200`, and the same dispatch with the query mutated to `organization` a `500` logging
      `42501`, so a failed run is recorded as failed. Vercel's documentation says function targets
      are not retried; the next day's run is the retry. After it ships, read the run history in
      Vercel → mister-tour → Schedules (the `vercel schedules` command is not in CLI 59.6.2, the
      version installed here) and check the project is still `ACTIVE_HEALTHY` a week later.
- [x] **M1d-12** The CI Audit gate went red on `main` again, for the same reason as M1d-09: new
      advisories against versions in use, with no change on our side. On 2026-12-02
      `npm audit --audit-level=high` reported 12 — a count of packages, not advisories: critical
      `next` and `cross-spawn`, high `zod`, `undici` and `source-map-js`, and seven moderate
      `typescript-eslint` packages plus `minimatch` (`npm audit --package-lock-only --json` on
      `main`'s lockfile, read in review after the first draft named two `next` advisories as "the
      two critical ones"). The two critical `next` advisories are GHSA-2464-fhr4-w9xw (RCE in the
      Image Optimization API through `sharp`) and GHSA-673q-mjm6-r5xr (RCE in `use cache`
      functions returning typed arrays), both fixed in
      16.4.1; GHSA-p3m5-59mp-jv5r (high, CPU exhaustion through Server Actions) is fixed there too,
      and six moderates up to 16.4.4 are fixed in 16.4.5. The ranges were read from the GitHub
      advisory database (`gh api /advisories -f affects=next@16.3.8`), not from audit's summary.
      **`next` and `eslint-config-next` go from 16.3.8 to 16.4.6, not 16.5.0**: 16.4.6 clears every
      advisory listed and had been published three weeks, and 16.5.0 was published the same day
      as this run. Dependabot's open Next PR (#110) targets 16.4.0, which is inside both critical
      ranges, so it would not have cleared this — the M1d-09 shape exactly. **`zod` 4.4.3 to
      4.6.7** for GHSA-mrhx-c7xc-m3w5 (high, memory exhaustion on oversized constrained
      collections, fixed in 4.6.6); Dependabot's #97 targets 4.5.4, also inside the range. `ai`
      peers `zod` at `^3.25.76 || ^4.1.8`, so 4.6.7 is inside it, and `src/lib/tour/extract.ts` is
      the one importer. **The `zod` bump changes the JSON Schema the model is sent**: converting
      the extraction schema under both versions, every nullable field went from
      `anyOf: [{type: "string"}, {type: "null"}]` to `type: ["string", "null"]`, ten places, and
      nothing else differed (measured in review). The two mean the same thing in JSON Schema, and
      the provider took the new form: `probe:extract` on the bumped tree, against the local stack
      on 2026-12-03, returned a Changeset of 7 items with 0 refused from one
      `anthropic/claude-opus-4.8` call, 9,185 input tokens. One run, so it shows the schema is
      accepted and not that extraction quality is unchanged; the cached-prefix token count in
      `extract.ts` was measured on the old form and was not re-measured. `npm audit fix` moved the
      rest within existing ranges: `undici` 7.30.0 to 7.30.3, `source-map-js` 1.2.1 to 1.3.0,
      `cross-spawn` 7.0.6 to 7.1.2 (GHSA-ghv9-86vm-4v8m, Windows-only), and `typescript-eslint`
      8.67.0 to 8.74.0, which brought `minimatch` 10 to 11 under its own `typescript-estree`. The
      audit then reports 0 at every severity. **For M1d-08:**
      `typescript-eslint@8.74.0` still peers `typescript` at `>=4.8.4 <6.1.0`, by
      `npm view typescript-eslint@8.74.0 peerDependencies`, so the `typescript >= 7` hold stands.
      **But the signal to watch has moved:** `@typescript-eslint/typescript-estree@8.74.0` now also
      peers `@typescript/native` at `npm:typescript@>=7.1.0-beta`, so TypeScript 7 support is
      arriving under that name, and a re-test that reads only the `typescript` peer will miss it.
      **How exposed production was, read from the code and not tested against it.** `use cache`
      and `unstable_cache` appear nowhere under `src/`, and `next.config.ts` turns on no cache
      components, by grep, so GHSA-673q was probably not reachable. GHSA-2464's advisory names
      `sharp` below 0.35.5 as the cause, and `main`'s lockfile already resolved `sharp` 0.35.5,
      so that one was closed on our side before this task.
      UNVERIFIED: whether Vercel's hosted image optimizer runs this app's `sharp` at all. The
      Server Actions DoS was reachable: ten files open with `"use server"` (seven more only mention
      it in comments), and every Server Function is invocable signed out (see "Signing in" in
      AGENTS.md). **`undici` is a production dependency**, of `@ai-sdk/provider-utils`, and its
      high advisories include a TLS certificate validation bypass. That package loads it in one
      place, `getDefaultDownloadFetch`, the SDK's fetch for downloading a URL; model calls use the
      global `fetch`, read from `dist/index.js`. UNVERIFIED: whether anything here reaches that
      download path. `cross-spawn` and `source-map-js` are build and dev tooling.
      **Run on the bumped tree:** format, lint, typecheck from a clean `.next`, `next build`, and
      `probe:pure`, `probe:dates`, `probe:travel`, `probe:readiness`, `probe:nights` and
      `probe:repair`, all passing. Against `next start` on port 3198: `/` answered `307` to
      `/auth/sign-in`, `/auth/sign-in` and `/s/bogus` answered `200`, and
      `/api/cron/keepalive` answered GET `405` and a bare POST `400`, the same as M1d-11 measured
      on 16.3.8. No screen was driven in a browser on 16.4.6. `probe:extract` ran once, above;
      it needs `PROBE_EMAIL` set to whichever local account is claimed, because its default
      `m1c09@example.test` was not, and then fails with "no readable tour".

---

## M2 — Chat ingestion

Do not start before M1a-08 and M1c-04. Extraction is graded against real existing records;
testing it against an empty database flatters it badly (ADR 0003).

- [x] **M2-01** `source` and `changeset` tables, plus `source_id` provenance columns on every
      extractable table. One migration.
      Three tables, not two. Per-item approve/reject (M2-05) and "apply approved items" (M2-06)
      both need a proposal to be an addressable row with its own decision on it, so
      `changeset_item` exists rather than a JSON blob on the Changeset.
      **The extractable set is seven tables** — `day`, `event`, `venue`, `accommodation`,
      `accommodation_booking`, `travel`, `person` — and it is written down twice on purpose: as
      the `changeset_target` enum and as the seven `source_id` columns, so a table joining one
      without the other does not compile against the other half. "Every written record retains a
      reference to its Source" does not mean every table; a `source_id` on `tour` or `act` is
      structure nothing can ever write. **`tour_person` is excluded and that is the load-bearing
      exclusion**: adding somebody to a Tour is granting them access to it, access is linked to a
      Person by an invite and by nothing else (ADR 0005), and a model that can propose a
      `tour_person` row can propose reading the tour to a stranger — which a tired admin
      approving twenty lines would not notice as the twenty-first.
      **Deleting a Source clears provenance, it does not delete records.** `on delete set null
(source_id)` on all seven. Cascade would mean deleting an email deletes the Days, flights
      and hotel bookings that came out of it, weeks later, from a tidy-up screen. Restrict would
      make a Source undeletable the moment anything was approved out of it, which is the opposite
      of ADR 0003's "individually deletable". Null says the true thing: the record stands, and
      where it came from is gone. `changeset` is the one exception and cascades, because it holds
      the Source's content restated as JSON — keeping it would defeat the delete.
      **Admin-only means TOUR admin, not organization admin**, unlike `person_invite`. An invite
      has to be mintable for a Person on no Tour yet; a Source always has one. The RLS suite has a
      second Tour in the same organization that nobody is on precisely to tell the two apart —
      without it every org-scoped policy passes the same assertions.
      **A Source has no update path at all**: no `updated_at`, no trigger, no grant, no policy. It
      is kept verbatim, and a Source that can be edited is not evidence.
      Deliberately absent, each for a reason rather than an oversight. **No confidence column** —
      ADR 0003 defers confidence-gating until there is a measured error rate, and a column here
      would be the guess. **No `unique (source_id)` on `changeset`** — re-extracting after a prompt
      change or a timeout must not overwrite a Changeset a human already decided on; which one is
      live is `status = 'proposed'` and the newest `created_at`, a question for M2-05's query.
      **No `previous` snapshot on an item** — M2-05's before/after reads the target live, which is
      more accurate than a snapshot taken hours earlier. **No summary/label on an item** — M2-05
      owns presentation and can render it from `proposed`; if it turns out a model-written line is
      wanted, that is M2-05's column to add.
      Handed to M2-04 and M2-06: `changeset_item.proposed` is column values for `target`, and how
      a value inside it names another item in the same Changeset — the booking that references the
      Day this Changeset also creates — is a JSON convention those two settle between them, not
      schema. `sort_order` is the apply order and `applied_id` is what a forward reference resolves
      to. Handed to M2-06 as well: `target_id` has no foreign key, because `target` decides the
      table, so a target row can be deleted between proposal and apply and applying an update is
      "0 rows" rather than an error.
      Two CHECKs are worth knowing about before writing M2-06:
      `changeset_item_applied_only_when_approved` makes ADR 0003's central sentence a database
      constraint, and `changeset_item_target_id_matches_operation` refuses a create that names a
      row or an update that names none.
      _Review triage (PR #21)._ Eleven findings, nine fixed, two rejected with reasons — the full
      list is in the PR. Three change what a later task must not assume.
      **A Source could propose an account relink, and now cannot.** `person` is an extractable
      target and `person.auth_user_id` is the column ADR 0005 says only an invite may write, so an
      approved Changeset item could have made that binding out of a forwarded email. Excluding
      `tour_person` from `changeset_target` stopped one column short of the stronger path.
      `changeset_item` now carries `changeset_item_proposes_no_reserved_columns`, refusing `id`,
      `organization_id`, `source_id`, `created_at`, `updated_at` and `auth_user_id` in `proposed`.
      M2-04 must not route around it; M2-06 writes provenance itself rather than taking it from a
      proposal.
      **`source` and `person` reference each other, so their PostgREST embed is ambiguous** —
      `source?select=id,person(full_name)` is PGRST201, not a result. M2-02 and M2-05 want "who
      dropped this Source" and need `person!source_created_by_fkey(full_name)`. Recorded in
      AGENTS.md beside the existing embed trap.
      **`changeset.applied_by` is best-effort, not a guarantee.** `changeset_applied_together`
      pairs `status` with `applied_at` and deliberately not with the actor, because
      `on delete set null` clears it and the service role has no Person. Anything that must answer
      "who applied this" authoritatively needs a trigger on the transition, not this CHECK.
      Rejected: making `applied_by` non-null (it has to clear when a Person is deleted), and a
      column-level grant to hide `source_id` from Share Link holders (narrowing a table grant to a
      column list makes every future column silently unreadable — a worse trade than an opaque
      uuid with no readable row behind it).
- [x] **M2-02** Private storage bucket for Sources, signed access, admin-only, per-Source delete.
      Creates Sources, so the one-writer constraint under M2-07 applies here too.
      **The path is the authorization claim, and that is the one design decision in the migration.**
      `storage.objects` carries no organization and no Tour — all it has is a text path — so
      `20260826120000_source_storage.sql` makes the first segment the Tour's uuid and the three
      policies resolve it and ask `private.is_tour_admin`, which is the identical question
      `source_select_admin` asks of the row. Two statements of one rule would be two rules.
      `private.source_object_tour` does the resolving and matches the strict uuid shape rather than
      splitting on the first slash and casting, which matters more than it looks: a cast of
      `'not-a-uuid/x'` raises `22P02`, and an error raised inside a policy expression is not a
      refusal — it fails the whole SELECT, so one oddly-named object would take down a legitimate
      reader's entire list. Null is the fail-closed answer, `is_tour_admin(null)` is false, and
      `rls.sql` asserts that path shape refuses rather than raises.
      **`source_storage_path_names_its_tour` makes the row agree with the object, and it caught
      something on its first run.** Nothing leaks without it — the policies read the path and not
      the row, so a `source` row naming another Tour's folder would simply be unreadable — but the
      row would be a dangling pointer that looks exactly like evidence, which is what M2-01's
      `source_content_matches_kind` exists to prevent. The CHECK immediately failed an assertion in
      `constraints.sql` that had written a PDF Source under `org_a::text || '/advance.pdf'`. Nothing
      was wrong with that line when it was written: the bucket did not exist, no convention had been
      chosen, and no code disagreed. That is the argument for the CHECK rather than a comment,
      restated in the fixture.
      **Deleting is row first, object second, and the argument is asymmetry rather than tidiness.**
      A `source` row whose `storage_path` names nothing is a Source that cannot be traced back to; an
      object with no row is unreachable garbage, because `storage_path` is the only index into this
      bucket and nothing in the app lists it. So the reachable half is destroyed first and the
      removal that may be left undone is the invisible one. The object removal is best-effort and
      logged; the reader is told the Source is gone, which is true.
      **Three policies, and the absent fourth is the point.** There is no `update` policy, exactly as
      there is no update grant on `source` (M2-01), so `upsert: true` on an upload fails — which is
      right, because every path carries a fresh uuid and an upload landing on an existing object
      would mean two Sources were about to claim one file.
      **The screen is `/sources`, which M2-07 said in as many words it was not building.** `/chat`
      caps its still-to-decide list at five and says "older ones aren't shown"; this is where they
      are, along with everything applied, everything discarded, and every Source whose extraction
      never came back. It is off the tab bar with a chevron back to `/chat`, following the day editor
      and the Changeset review rather than drawing `TourNav` with CHAT marked `aria-current="page"`
      on a page that is not `/chat`. `/chat` links to it, and only for `mayAdd === "yes"`: a Source is
      admin-only in full (ADR 0003), so a member following the link would arrive at a screen whose
      whole content is a sentence saying no.
      **Deleting is two presses and not a `confirm()`.** A modal is the wrong shape for the thing —
      what a reader needs before an irreversible delete is a sentence saying what survives, and a
      modal is where that goes unread — and this app is reviewed through browser automation, which a
      modal stops dead (AGENTS.md). The row says it in place and asks again.
      **A Changeset with no items at all is a fourth row state, and the first guess at what it meant
      was wrong.** The general sentence rendered it as "0 changes · all decided, none written yet",
      which reads as a queue somebody worked through. The obvious explanation is that the resolver
      threw every proposal out, and the twenty real ones on the local stack are the other case: zero
      items and zero refusals, because the model was shown a Source about a day that is not on the
      tour and proposed nothing, which is exactly the behaviour M2-14 built. Both are worth following
      the link for and they are not one sentence, so `InboxChangeset.refusals` exists to tell them
      apart — counted through `refusalsOf`, so what counts as a refusal worth showing is decided once,
      in the function the review screen renders from.
      **`npm run probe:storage` is how every claim above was measured**, because nothing in the
      product can put an object in the bucket yet: M2-08 and M2-09 own the uploaders, so
      `createFileSource` has no product caller, the same shape as `extractChangeset` shipping without
      one in M2-04. Twenty-six assertions through a real session client — every content type the app
      will send is accepted and three that it will not are refused, 11 MiB is refused, an unsupported
      type writes no row, the row and the object agree about the Tour, a signed URL serves the bytes
      back unchanged with the filename on it, the unsigned public route answers 400, a logged-out
      caller cannot sign anything, and a delete takes both halves.
      **It found a real bug on its first run, which is the return on writing it.** supabase-js sends a
      `Blob` as multipart and takes the content type from the Blob, ignoring the `contentType`
      option, so `new Blob([png])` was refused by the bucket as `application/octet-stream` — reading
      as the bucket rejecting a PNG. `createFileSource` sends `await file.arrayBuffer()` instead, and
      the better reason is not the bug: the content type is validated in TypeScript, stored on
      `source.mime_type` and enforced by the bucket, and all three have to be one string rather than
      three plus whatever the browser put on the `File`. In AGENTS.md, with the measurement.
      **Running a probe against a `server-only` module needs `--conditions=react-server`**, which
      nothing before this needed — `extract.ts`, `grounding.ts` and `changeset-review.ts` are all
      plain modules and `source.ts` is not. Without the flag the probe dies on its first import with
      "This module cannot be imported from a Client Component module", which reads as a bug in the
      probe rather than as a resolution condition. Also in AGENTS.md.
      **The `storage` schema is outside every gate this repo runs**, which is four holes and is the
      part of this task most likely to bite somebody later. `supabase db diff --local --schema
public,private` never looks at it, so a storage policy edited by hand is invisible to CI's drift
      check. A direct `delete from storage.objects` is refused for everybody by
      `storage.protect_delete` unless `storage.allow_delete_query` is set — so a delete assertion
      written the obvious way passes against a policy letting the whole world through, which is the
      "green for the wrong reason" hazard this repo keeps paying for; `rls.sql` sets the GUC first and
      asserts the admin's delete removing a row in the same block, so the pair means something.
      `create policy` on `storage.objects` works as `postgres` on production despite it owning
      nothing there and not being a superuser, measured in a rolled-back transaction on the deployed
      project, so a migration is the right place and no dashboard trip is needed. And `postgres` holds
      `bypassrls` on production too, which is what lets `rls.sql` write its fixtures. All four in
      AGENTS.md.
      **`rls.sql` 152 read + 171 write** (15 new, all of them storage — 14 as opened, plus the
      uppercase-path assertion the review earned), **`constraints.sql` 103** (two new plus the
      corrected fixture), `probe:storage` 26, `probe:dates` 47, `probe:repair` 14, `supabase db
diff` empty, generated types current, `npm audit` 0, `npm run build` clean. All of it green in CI
      on the rebased head as well as locally.
      _Measured in a browser against the local stack_, on a Tour holding sixty real eval Sources.
      The admin path: the list, an image Source created by hand through `createFileSource` showing
      `Image · Rae Okafor`, OPEN THE FILE and DELETE, and the two-press delete removing the `source`
      row and the `storage.objects` row together — checked in the database after, both zero. The cap
      boundary both ways: at a limit of 5 the list showed five rows and the line, and at a limit of
      exactly 60 it showed sixty and no line, so it fires at `limit + 1` and not at `limit`. The
      member path, by demoting the account in `tour_person` and restoring it: the sentence and an
      empty list, which is `source_select_admin` answering and not a filter on the screen. Both
      zero-item sentences, the second by writing one refusal onto a Changeset and taking it off again.
      The empty state, by pointing the query at a Tour with no Sources.
      **The widening grep found three sentences naming M2-02 as something it is not**, and all three
      were wrong on the facts rather than merely stale. `apply_changeset.sql` and AGENTS.md both said
      "M2-02's Person screen" — M2-02 is the bucket and creates no Person; the trap they describe is
      waiting for the PEOPLE screen nothing has built. `source_and_changeset.sql` said M2-02 added
      `venue_person` to `changeset_target`; M1c-07 did. Corrected in place rather than deleted, since
      each sentence's actual content is still true. Two forward references that this task satisfied
      were updated rather than left pointing at it — `extract.ts`'s refusal message no longer says a
      file Source "needs M2-02 storage", because it has it and what it lacks is vision, and
      `paste-box.tsx` now says which half of "paste an email, or drop an image" exists. (M2-08 made
      it both halves, and renamed that file `source-box.tsx`.)
      **`public/sw.js` widened again**, `NEVER_STORED` to four regexes. Same argument as M2-07's and
      one addition of its own: every signed URL on this screen is good for five minutes, which is
      shorter than any plausible gap between caching a page and reading it offline, so a cached copy
      offers OPEN THE FILE links that have all stopped working — beside a delete with no undo, listing
      Sources somebody may have deleted since.
      Deliberately absent. **No preview of an image or a PDF on the Changeset review screen**; that
      pane still says "held in private storage. Showing it here is not built yet", which is still
      true and is M2-08's to change, because until something uploads there is nothing to preview and
      the layout question is the vision task's. **No pagination on the inbox** — no artboard draws
      this screen, page controls are chrome to invent, and a Tour reaching a hundred Sources is the
      evidence to build them with; the cap says when it has dropped rows. **No orphan sweep.** The two
      windows that can leave an object with no row are both best-effort removals that log, and a
      sweep would need to list the bucket, which nothing else in the app does. **No de-duplication**,
      for `createTextSource`'s reason restated: the same photograph dropped twice is two Sources.
      **Pushed to production and verified in step with local**, which is M1c-08's precedent rather
      than a formality: `supabase db push` applied the one file, no seeds and no roles, and the
      before/after was read out of the database rather than taken from the exit code — 21 migrations
      to 22, the `source` bucket `public=false` at 10 MiB with the five content types, and exactly
      `delete:authenticated, insert:authenticated, select:authenticated` on `storage.objects`.
      **The narrowed helper is the one that landed**, checked because it is the whole of the review's
      sharpest finding: on production `private.source_object_tour` resolves a lowercase path and
      answers null for the same uuid uppercased and for junk. Two external checks in one request
      each, the shape M1c-08 used: the unsigned `/storage/v1/object/public/source/…` route answers
      **400**, so the bucket is genuinely private and no policy is being skipped, and
      `mistertour.app/sources` answers the app's own **307** to `/auth/sign-in`. Production holds a
      bucket with no objects and a tour with no Sources, which is the expected state until M2-08
      ships something that uploads.
      _Review triage (PR #59)._ Eleven findings, eight fixed, three deferred to M2-08, none rejected.
      Every mechanism was reproduced against the local stack before being believed, and two of the
      eight were the exact shape this repo keeps producing.
      **The download filename was never applied, under a comment saying it was.** `source-list.ts`
      said "the filename goes on as `download` so the browser names the file what it arrived as", and
      `createSignedUrls(paths, expiresIn)` two lines below passes no third argument. Measured through
      the real function with a labelled Source: `content-disposition` null. It cannot be made true as
      written either — `createSignedUrls` takes ONE `download` for the whole batch
      (`@supabase/storage-js` `StorageFileApi.ts:785`), so per-row names are N requests, which is
      exactly what the paragraph above it rejects. The comment now says that, and `signedSourceUrl` —
      which does carry the name and has no caller in `src/` — says so about itself rather than
      implying one. The probe's "names the file on the way out" assertion was passing against a path
      the product never runs.
      **The CHECK and the policy disagreed about uuid case, and the gap was writable.**
      `private.source_object_tour` matched `[0-9a-fA-F]` while
      `source_storage_path_names_its_tour` is a plain `starts_with` against `tour_id::text`, which
      Postgres renders lowercase. Measured: for `B1A5E000-…/x` the CHECK is false and the function
      resolved the Tour — so a Tour admin posting past the app could write an object the policies
      admit and then never record a `source` row for it. A readable object nothing points at, which
      is the one orphan class this design tolerates only because it is unreachable. Narrowed to
      `[0-9a-f]`, which is the fail-closed direction since `uuid::text` and `crypto.randomUUID` both
      render lowercase. `rls.sql` gained the assertion, and it was driven: against the old pattern it
      reports `refused / inserted` and fails.
      **`storage.remove()` reports nothing when it removes nothing, so both orphan logs were dead.**
      Measured three ways — a path that never existed, one in a Tour the caller does not administer,
      and one naming no Tour — all `{ error: null, data: [] }`, against `data.length === 1` for a
      real removal. `if (removed.error)` was therefore false in exactly the cases the log exists to
      catch. This is the same defect `deleteSource` corrects for the row delete three paragraphs
      above it in the same file, and the one M1c-07 found in the day editor. Counted now.
      **`sourceObjectPath` did not exist.** The migration explains its policies by saying that
      function builds the path; it was an inline template literal. Written rather than deleted,
      because the convention is load-bearing enough to have one name and both the migration and the
      CHECK point at it.
      **"is a superuser locally" is false, and it was the stated reason a fixture works.** `rolsuper`
      is FALSE for `postgres` on the local stack as well as on production — `rolbypassrls` and
      inherited role membership are what let `rls.sql` write its `storage.objects` rows. Corrected in
      `rls.sql` and in the AGENTS.md bullet, which said "not a superuser **either**" and so implied
      the opposite locally.
      **Two sentences on `/chat` were false on `unknown`, which is the state they exist to serve.**
      The comment said the inbox was "linked below whether or not this line appears" and the
      `open.older` copy said "all of them are in the sources below", while the link rendered for
      `mayAdd === "yes"` alone — so an admin whose `can_admin_tour` RPC blipped still saw the
      still-to-decide list, because `changeset_select_admin` had answered, and had no route to the
      rest. The link is drawn for `unknown` now and withheld only from a member, which is a real
      distinction rather than a wording fix: the box is withheld because it is a **write** that would
      be refused, and a navigation is not, and `/sources` answers all three states for itself.
      **`describe()` short-circuited on an empty Changeset before consulting its status**, so one
      somebody had deliberately discarded rendered "Read, and nothing to change" — losing the only
      decision anybody had made about it. Status first now.
      **The probe's mime-drift claim overstated itself**, saying it fails if the bucket disagrees
      "with either half". Narrowing below `SOURCE_MIME_TYPES` fails; widening past it is asserted by
      nothing, because the refused set is a literal in the probe. And the probe does not run in CI at
      all, needing a claimed account. Both stated where the list is, and handed to M2-08.
      **The stale `/chat` sentence in this file that the widening grep cannot see.** M2-07's entry
      still said "not a Sources inbox — that is M2-02 and needs the bucket", after the equivalent
      sentence in `changeset-list.ts` had been updated. `docs/BACKLOG.md` is in almost every commit
      here, so it is filtered out of the grep on almost every run — which AGENTS.md names as the
      known blind spot and which this is the first recorded instance of it actually hiding something.
      **Deferred to M2-08, all three because the fix is a new mechanism rather than a corrected
      line** — the expiring signed URL, the unbounded buffer before the bucket's ceiling, and
      `probe:storage` being outside CI. Written out in that entry.
      **Raised first by the review and still open: this PR is stacked on PR #58.** It targets `main`
      and carries M2-14's three commits, so GitHub's diff for it includes the extraction-prompt work
      that already had its own review and triage. The M2-02 slice is `974053a..HEAD`. Merge order is
      a decision, not a defect, and it is not this task's to make.
      Handed to M2-08 and M2-09: the path is `${tourId}/${crypto.randomUUID()}` with **no file
      extension**, because the bucket declares its content types, the upload sets the object's, and
      `source.mime_type` keeps it — an extension would be a fourth statement of one fact. What the
      file should be called on the way out is `source.label`, which is where that column finally
      earns its keep. `SOURCE_MIME_TYPES` and the bucket's `allowed_mime_types` are the same list
      stated twice and `probe:storage` is what stops them drifting — it uploads one of each and one
      of something else. **HEIC is in neither, and it is what an iPhone photograph is**: accepting a
      format the extraction call cannot read stores a Source that can never be extracted, which is
      worse than a refusal at the door because it arrives later as a failed model call. Converting,
      refusing in the browser, or widening both lists is M2-08's decision.
      **Three of those sentences M2-08 answered, and one it replaced.** It refuses HEIC and names it;
      it added `MAX_IMAGE_BYTES`, which is the model's limit and well under the bucket's; and
      `rls.sql` now asserts `allowed_mime_types` against a literal, so the direction `probe:storage`
      could never check fails CI. The replaced one is the filename: `createSignedUrl` is gone from
      this app entirely, and `source.label` rides on `content-disposition` from
      `/sources/[id]/file` instead. Everything below about signed URLs is what M2-02 built and is no
      longer what the app does.
- [x] **M2-03** Grounding context builder — the Tour's Days, Venues, Accommodations and People,
      shaped for the prompt. `src/lib/tour/grounding.ts`.
      **All eight `changeset_target` tables, not the four this line and ADR 0003 name.** A model
      that cannot see `event/4` cannot propose changing it, so "the set time moved to 21:30" comes
      back as a second Event beside the first — and a set time off by an hour is the exact error
      ADR 0003 was written about. The four in the ADR sentence are the entity-resolution surface
      (which room, which hotel, which person); the other four are what a Source most often
      _corrects_. `SECTION_ORDER` is `satisfies readonly ChangesetTarget[]` and a type-level
      assertion checks the other direction, so a ninth target fails `npm run typecheck` in that
      file until somebody has decided how it reads. Probed by deleting `person` from the list: it
      fails with TS2344, rather than being a claim that it would.
      **Records are named by handles — `day/3`, `venue/1` — and not by uuid.** This is downstream
      of M2-01 refusing a foreign key on `changeset_item.target_id`, which it had to: `target`
      decides the table, so no one constraint can point at eight of them. The consequence is that a
      uuid the model got _nearly_ right is accepted by the database and applies as "0 rows" at
      M2-06 — a silent no-op arriving weeks later on the record that mattered. A handle either
      names something in the index or it does not, and `resolve(handle, target)` says which before
      a `changeset_item` row is written. The prefix is the target value on purpose, so an item
      claiming `target: "venue"` with `target_id: day/2` is refused by the same call.
      **Venues and Accommodations are the organisation's whole library, not this Tour's slice** —
      which is not a widening the builder chose. `venue_select_org_member` and
      `accommodation_select_org_member` are org-scoped because, in the words of the migration that
      wrote them, "the point of keeping them is that the next tour benefits from the last one's
      notes". An advance naming a room the band played in 2024 has to resolve to that Venue rather
      than mint a second one. **People are narrower and the first version of this entry said
      otherwise** — see the triage below.
      **An empty section is written out rather than omitted**, which matters more here than it
      looks. Three of the eight are empty on the seeded tour — no Travel, no Accommodation, no
      bookings, because M1a-08 refused to invent any (ADR 0003) — and a missing heading tells the
      model this app has no concept of a hotel booking, so the first advance to arrive gets
      extracted into a Day note instead of the booking it describes.
      Deliberately absent. The six columns `changeset_item_proposes_no_reserved_columns` refuses
      (`id`, `organization_id`, `source_id`, `created_at`, `updated_at`, `auth_user_id`) — a model
      shown a column it may not write will eventually write it, and provenance is M2-06's to
      record. Also `person.phone` and `person.notes`, which is a judgement rather than a
      constraint: an email is the string that arrives in a forwarded header and a phone number
      almost never disambiguates two people, and a proposal restating a number already on file
      renders as an empty before/after in M2-05 rather than as a wrong write. So the crew's mobile
      numbers stay out of a request to a model provider and nothing downstream is worse off.
      **`groundingRows` throws where the read screens degrade**, and the difference is the point.
      `lastViewedAt` swallows an error because the page under it is readable without markers; a
      context missing its Venues does not produce a worse extraction, it produces a confident one.
      An ungrounded call is worse than no call.
      _Measured_, on the local stack with `supabase/fixtures/day-sheet.sql` loaded, read as a
      signed-in Tour admin through RLS (magic-link verify, then `claim_person_invite`, then the
      four queries as `authenticated`): 35 handles — 8 days, 10 events, 3 travel, 2 bookings, 5
      venues, 1 venue contact, 2 accommodations, 4 people — in 5,562 characters, about 1,390
      tokens. Built twice from the same rows it is byte-identical, which is why every sort ends in
      the row's `id` and compares code points rather than calling `localeCompare` — a handle that
      depends on the runtime's locale is one CI and a laptop can disagree about.
      **Nothing bounds the size and that is deferred, not solved.** `day.notes` and `venue.notes`
      are unbounded text and a 60-date tour is roughly eight times the above. Left whole because a
      truncated context is a context that silently stops mentioning records, which is the failure
      the empty-section decision above exists to avoid; if it bites, bounding it is M2-04's, and it
      has `counts` to log and decide from.
      Handed to M2-04: `groundingContext(rows, now).text` is the data block and nothing else — the
      instructions, CONTEXT.md's vocabulary and the output schema are the prompt's, deliberately
      not restated here, because the same sentence in two prompts drifts. `now` is passed in and is
      the instant the context was _built_, not the date on the email; how much to trust a relative
      date in a Source is the prompt's call. Handed to M2-05: `index.handleOf` renders a proposal
      back to a human. Handed to M2-10: `groundingContext` is pure over rows, so an eval builds one
      from a fixture with no database at all — which is how the empty-tour and no-Day-is-today
      branches were checked.
      `todayDayId` in `day-list.ts` was loosened from `TourDay[]` to a structural `DatedDay`, the
      same contract `NamedDay` signs: this builder selects Days for a prompt rather than for a
      screen and would otherwise carry `updated_at` and a Venue embed it never reads.
      _Review triage (PR #41)._ Thirteen findings, twelve acted on, one recorded — the full list is
      in the PR. Four change what a later task must not assume.
      **Two columns are `timestamp`, not `time`, and were rendered as raw ISO.**
      `accommodation_booking.check_in_local` and `check_out_local` arrive as
      `"2026-09-02T15:00:00"`, and `wallTimeLabel` matches `^HH:MM` and returns anything else
      unchanged by design — so the context printed an ISO instant two blocks under a legend saying
      times here are never instants, beside a `context_built_at` that genuinely is UTC and looks
      identical. **Neither fixture booking sets either column**, which is why the measurement above
      never showed it. `localDateTime` renders `2026-09-02 15:00` now, date included, because a
      check-out is routinely on a different date from the Day the booking hangs off.
      **Every field name is now the column name** — `day_type` not `type`, `starts_at_local` not
      `time`, `confirmation_code` not `conf`, twelve in all. `changeset_item.proposed` is column
      values for `target` (M2-01) and a model reuses the vocabulary it was shown, so short names
      were quietly asking M2-04 to translate them back. The two exceptions are named in the legend:
      `weekday` is derived from `date`, and `role_on_tour` is deliberately _not_ a column, because
      who is on a Tour is `tour_person` and that is the one thing M2-01 kept a Source away from.
      The first version also emitted `tour_access`, which is gone.
      **People are not the organisation's library.** `person` has no org-scoped select:
      `person_select_colleague` is `id = current_person_id() or shares_tour_with_person(id)`, plus
      `person_select_venue_contact`. Measured rather than reasoned — a Person inserted into the
      seeded organisation who is on no Tour and is nobody's venue contact does not come back from
      that select read as `authenticated` with the seeded admin's claims. **Handed to M2-05**: an
      admin who has added a Person but not yet put them on a Tour will see a duplicate proposed,
      because to this context they do not exist. Widening it needs a policy, which is ADR 0002's
      call and not this builder's.
      **Handed to M2-04, and it is the load-bearing one.** `groundingRows` takes any
      `SupabaseClient<Database>` and checks nothing. Handed the secret-key client — the one
      `scripts/invite.mts` already builds — the same four queries bypass RLS entirely and put every
      Venue, every Person with their email and every staff-only booking into a request to a model
      provider, with nothing on fire. M2-04 holds the session and must pass it. The comment that
      said the queries "go through `createServerSupabaseClient`" was a hope about a caller, not a
      property of the file.
      Also fixed. `ends_at_local` was hard-coded to `day_offset` 0, so a 00:30 van call ending at
      01:15 read as ending 23h15m before it started; there is one offset column and it covers both
      ends, so it is emitted once per record. A reference whose row did not come back now renders
      `unreadable` rather than vanishing — which mattered because
      `accommodation_booking.accommodation_id` is `not null`, so a booking printed with no
      Accommodation was a state the database cannot hold. The three library reads carry
      `count: "exact"` and say how many rows they did not return, because `max_rows` is 1000 in
      `supabase/config.toml` and a silent cap is the failure the empty-section decision exists to
      prevent. And the "sorted by name" keys joined a name to a uuid with no separator, so a space
      being below every hex character put `Chris` _after_ `Chris Turner`.
      Recorded rather than fixed. **"Code points rather than `localeCompare`" is true of seven
      sections, not eight.** `event` does not sort through `byText` at all — it delegates to
      `inScheduleOrder`, whose final tie-break is `a.id.localeCompare(b.id)`. One function deciding
      what order a night runs in, for this and for three screens, is worth more than a literally
      true sentence, and the tie-break fires only between two Events at the same instant with the
      same `sort_order`. M2-10 owns it if reproducibility ever bites.
- [x] **M2-04** Extraction call via AI Gateway — one call, union of proposed operations,
      referencing existing records by id. `src/lib/tour/extract.ts`.
      `anthropic/claude-opus-5` through Vercel AI Gateway, which is the model and the routing in one
      string — _M2-10 changed it to `anthropic/claude-opus-4.8`, at the same price, because the
      gateway refused opus-5 on 53 of 57 requests; the one-line claim below was tested by that and
      held_ —: the gateway is the AI SDK's default global provider, so no provider package is
      imported and changing model is one line. **AI SDK 7, and `generateObject` is deprecated rather
      than gone** — structured output is `generateText` + `Output.object({ schema })`, read from the
      docs bundled at `node_modules/ai/docs/` rather than from a training prior. The first version of
      this line said the function no longer exists, which is false: `require("ai").generateObject` is
      a function in 7.0.78 and the bundled migration guide says deprecated. Caught by the review, and
      it is the born-false shape exactly — written in the same breath as code that had just been made
      to work, about a package the sentence never checked.
      **The load-bearing handoff from M2-03 is now an assertion rather than a comment.**
      `groundingRows` takes any client and checks nothing, so the secret-key one would put every
      Venue, every Person's email and every staff-only booking into a request to a model provider
      with nothing on fire. `requireSessionClient` asks `getClaims` before a row is read; a
      secret-key client has no session, answers no `sub`, and throws. That is the same verification
      `requireSignedInPerson` and `src/proxy.ts` do, doing a narrower job here.
      **A Source may propose column values, and which columns is a schema.** Eight branches
      discriminated on `target`, each a `strictObject` of that table's writable columns. The six
      `changeset_item_proposes_no_reserved_columns` refuses are absent from every branch, so a model
      naming `auth_user_id` is a schema violation at parse time rather than a constraint violation at
      insert time — the same rule, stated where it fires. `_EveryTargetIsProposable` checks the other
      direction; probed by deleting `person` from the union, which fails with TS2344.
      **`tour_id` is absent too and is NOT in that CHECK.** A Day belongs to the Source's Tour and
      M2-06 sets it; a model that could propose one could propose a Day onto another Tour in the same
      organization, which an approver reads as a uuid meaning nothing. Closed by the strict schema
      rather than by widening M2-01's constraint, because this file is the only writer of
      `changeset_item`. **Handed to M2-06**: if a second writer ever exists, the CHECK is where this
      belongs.
      **The forward-reference convention M2-01 left to M2-04 and M2-06 is `item/<sort_order>`.** The
      grounding legend says never to write a handle for a record you are proposing to create, which
      is right; a single advance still books a hotel for a Day it also adds, so the reference lives in
      a namespace no `changeset_target` occupies. **The model counts its own list from 1 and M2-06
      only ever sees `sort_order`**, and those diverge the moment an item is refused — so the value is
      rewritten on the way in, never stored as the model wrote it. Caught by the probe, not by
      reading: ten items in, seven refused, and the third survivor carried `item/2` while the row it
      meant had landed at `sort_order` 1.
      **A refused item is returned, never dropped.** Nineteen good proposals should not be lost to a
      twentieth naming a Venue that was never in the context, but an item that silently disappears is
      a proposal the human never sees — the same failure as a context that quietly stops mentioning
      records. `resolveProposals` returns `{ items, refused }` and the caller must surface both.
      **Handed to M2-05**: `refused` carries a reason written for a human and has nowhere to live in
      the schema; until M2-05 renders it, `npm run probe:extract` prints it.
      _Both those sentences said `rejected` until M2-05_, which renamed the field and the type
      (`RefusedProposal`) because `'rejected'` is a value of `changeset_item_status` and means a
      human turned a proposal down — a different fact from one resolution would not write. Found by
      M2-05's widening grep rather than by reading, which is what that grep is for.
      _Measured_, twice and for different things.
      `npm run probe:resolve` costs nothing and drives ten hand-written proposals through a real
      grounding index: three written, seven refused — a forward reference to an item not yet
      proposed, `day/2` given as a Venue, a reference column pointing at the wrong target, a create
      missing `title`, a create naming an existing row, an update proposing no fields, and a handle
      that was never in the index. Each refused by name.
      `npm run probe:extract` is one real call. A revised advance for the Big Sur show — moving the
      set, restating a booking that has not changed, naming a Person already on file and one who is
      not, and turning an off Day into a press Day — returned **9 items, 0 refused, 7.4s, 7,955
      input + 589 output tokens, $0.055** at $5/$25 per MTok, on the post-triage prompt. Verified in
      the database rather than off the return value: nine `changeset_item` rows,
      `status = 'proposed'`, `sort_order` 0–8. The set moved as an **update to the existing Event**
      rather than a second Event beside it, which is ADR 0003's own example of a quiet error not
      happening; Dana, already on file, was not proposed again; and the unchanged booking got only
      its two NULL columns filled rather than a duplicate.
      **The input is mostly schema, which is worth knowing before bounding anything.** The grounding
      context is ~1,700 tokens and the instructions ~950, so roughly 5,000 of those 7,955 are the
      eight-branch JSON schema — a fixed cost per call that does not grow with the tour. M2-03 left
      bounding the context to this task on the strength of `counts`; on these numbers it is not
      what is worth bounding first. Deferred again, and now with a measurement under it.
      **Prompt observations, recorded rather than tuned, because tuning on one sample is the vibes
      M2-10 exists to replace.** The Source said "load out straight after" and the model proposed
      `22:05` — 20:45 plus the stated 80 minutes. That is arithmetic over stated facts, not
      invention, but it is a time the email does not contain and the instructions say not to write
      one. It appeared on **both** runs, so it is stable enough to be an eval case.
      **The second observation did not survive its own re-run, which is the more useful finding.**
      Two phoners "from the hotel" became `location: "Hotel"` on the first call — the word CONTEXT.md
      tells everyone to avoid, leaking from the glossary into data — and `location: "Riverbend Cottage
Inn"` on the second, correctly resolved. Nothing between the two runs was aimed at it. So a single
      call is not evidence about prompt behaviour at all, which is the argument for M2-10 stated
      better than the task's own line states it, and is why neither of these was fixed by editing
      the prompt. **Handed to M2-10**: both are eval cases, and the harness needs to run a case more
      than once before it reports anything.
      Deliberately absent. **No confidence and no per-item summary**, because M2-01 has neither
      column and both were reasoned about there. **No image or PDF path** — a Source whose `kind` is
      not `text` is refused by name, pointing at M2-02 for the bucket and M2-08/M2-09 for vision,
      rather than failing generically. **No caller**: M2-07 is what drops a Source, so nothing in the
      product reaches this yet and production behaviour is unchanged.
      **The probe harness is checked in, and it is the trick a pure lib module needs.**
      `scripts/at-alias.mjs` resolves `@/` and adds the extensions Node's ESM resolver refuses, so
      `npm run probe:*` runs the checked-in module unmodified — a probe against a rewritten copy
      measures the copy. `scripts/probe-session.ts` mints a magic link with the secret key and
      verifies it on a publishable-key client, which is the only way to get an `authenticated`
      session outside a request, since `createServerSupabaseClient` is `server-only` and reads
      `cookies()`. Two things it cost to learn: `moduleResolution: "bundler"` will not resolve an
      extensionless import to a `.mts` file, which is why the shared helper is a `.ts`; and
      `vercel env pull` overwrites `.env.local` with the deployed project's Supabase values, which
      is now in AGENTS.md beside the other ways gateway credentials fail.
      **Local credentials are a key, deployed ones are OIDC** (PR #44) — and the reason first given
      for that was wrong, which is the part worth keeping. **The OIDC token does not need
      re-pulling.** It lasts 12 hours and `@vercel/oidc` refreshes it itself from the CLI login plus
      `.vercel/project.json`; measured by unsetting `VERCEL_OIDC_TOKEN` entirely and calling
      `getVercelOidcToken()`, which returned a fresh token valid another 12 hours. The errand the
      key was introduced to end did not exist, and anyone able to run `vercel env pull` is by
      definition on a machine where the refresh works — so that rationale was close to
      self-defeating. **Two reasons survive**: the key carries a spend cap, and it works where the
      refresh cannot — a fresh clone, a `git worktree`, or CI, none of which have a
      `.vercel/project.json`. That is why it stayed.
      `vercel ai-gateway api-keys create` mints one from the CLI with no dashboard trip, carrying a
      **$20/month cap** with alerts at 75% and 100% — about 360 extractions at the measured $0.0545,
      which matches the gateway's own recorded spend to the cent. **Read the spend with `list -F
json`, never `inspect`**: `inspect` prints `budget none` for a key that has a $20 budget, so it
      reads as though no cap was ever set. Both measured against the live key.
      **The cap covers the laptop and not production.** `--budget` is per API key and production
      authenticates by OIDC, so that path is uncapped; `vercel ai-gateway budgets` is the scope-level
      mechanism and is deliberately not set here, because it is everybody's. **Handed to M2-07**,
      which is what first gives production a way to spend at all.
      **The key is deliberately not on the Vercel project**: a deployment mints an OIDC token per
      request and holds no long-lived gateway secret, so adding the key would trade that away for
      nothing. Precedence read from `@ai-sdk/gateway`'s `getGatewayAuthToken` rather than from an
      experiment — an earlier version of this entry claimed a negative control ("key removed plus a
      broken token raises `GatewayAuthenticationError`") that does not test what it said: a malformed
      string fails inside the token parser before the refresh path, and an _absent_ one refreshes and
      succeeds. The conclusion was right and the evidence for it was not.
      _Review triage (PR #43)._ Ten findings, ten acted on, none rejected — the full list is in the
      PR. Four change what a later task must not assume, and three of those were in code that had
      already been run end to end and looked right.
      **A forward reference was not checked against the target it must name.** The existing-record
      path goes through `index.resolve(value, target)` and checks it; the `item/<n>` path checked
      only that the item existed. Reproduced against a stub index before believing it: two items,
      the first creating a `venue`, the second an `accommodation_booking` carrying
      `day_id: "item/1"` — zero refusals, a Venue reference written into a Day column. Two comments
      in the same file asserted the opposite, which is what makes this the born-false shape rather
      than an oversight. `writtenAt` now carries the target beside the `sort_order`.
      **`person.email` was proposable on an update, which redirects the next invite.**
      `scripts/invite.mts` falls back to `person.email` when the command line gives no address, and
      `create_person_invite` coalesces to the same column — so one approved plausible line against
      an unclaimed Person sends their next invite elsewhere, and clicking it claims that Person and
      their `tour_person` access. That is the ADR 0005 binding made by a forwarded email, the thing
      `changeset_item_proposes_no_reserved_columns` exists to prevent for `auth_user_id`. **M2-01's
      own constraint comment names `email` as "the same class" and the CHECK does not list it.**
      Closed here as `CREATE_ONLY_COLUMNS`: allowed on a create, where the Person is on no Tour and
      claiming them grants nothing, refused on an update. **Handed to M2-06 and to whoever writes
      the admin screen**: the database still permits it, so a second writer of `changeset_item`
      needs the same rule or the CHECK needs widening.
      **A `not null default` is worse than a `not null`, and `REQUIRED_ON_CREATE` had only the
      second kind.** `day.day_type` defaults to `'show'` and `day.timezone` to `'UTC'`, so a Day
      created from a Source that says neither is written silently rather than refused — and
      `src/lib/tour/dates.ts` is explicit that the per-Day zone is what "today" resolves against, so
      a silently-UTC Day is a Day Sheet that flips date in California. Both are now required on a
      create and the instructions tell the model to infer the zone or leave it out and be refused.
      Also fixed. `result.output` is a getter that throws `NoOutputGeneratedError` — a different
      class from the `NoObjectGeneratedError` the handler matched — when the last step finished on
      anything but `stop`, and it was read outside the guarded block, so the one reachable case
      returned a bare SDK error. `maxOutputTokens` is set (the SDK defaults none, which is what made
      that reachable) and an optional `abortSignal` is threaded through for M2-07's Server Action.
      `requireSessionClient` now separates "could not verify" from "no session", because
      `src/app/layout.tsx` treats a `getClaims` error as a third state for a measured reason
      (M1d-07) and a JWKS blip must not abort an extraction blaming the caller. A failed item insert
      marks the Changeset `discarded` rather than leaving an empty one that M2-05's "newest
      proposed" query would select over a good retry — `changeset` grants no delete on purpose, so
      that is the only move available, and **a `security definer` function writing both in one
      transaction is the real fix and belongs with M2-06**, which needs one anyway. And the probes
      refuse a non-local Supabase URL unless `PROBE_ALLOW_REMOTE=1`, because the credential note
      added in this same PR sends people to `vercel env pull`, after which `npm run probe:extract`
      would delete and write against production.
      Two claims the review confirmed rather than broke, worth recording because they are the ones
      the task turns on. `requireSessionClient` does work: traced through auth-js 2.112.3,
      `getClaims` with no argument falls through to `getSession`, which answers `{session: null}` on
      a client that was never signed in, so `sub` is absent and it throws before `groundingRows`
      reads anything. **Be exact about what that proves, though** — a session is present, not that
      the client cannot bypass RLS; those coincide only because supabase-js prefers the session
      token over the constructed key in `Authorization`. And every column name in all eight branches
      matches the real `Insert` types, with all four enums matching value for value.
- [x] **M2-05** Changeset review UI — per-item approve/reject, entity resolution choice,
      before/after on edits. `/changeset/[id]`, `design/Changeset.dc.html`.
      **What this screen exists to prevent is a page of uuids.** `changeset_item.proposed` is column
      values for a table chosen at runtime — `{"day_id": "b1a5e000-…-0024", "starts_at_local":
"11:00"}` — and approving that is the one act ADR 0003 requires a human for. So an unreadable
      proposal is not a cosmetic problem, and most of `src/lib/tour/changeset-review.ts` is the three
      lookups that turn one into English: the record an update touches (read live, which is also
      the _before_ half), the reference columns inside `proposed` (`REFERENCE_COLUMNS` is now
      exported from `extract.ts` rather than restated), and `item/<n>`, which has no row to read and
      resolves against the other item's `proposed` — "Priya Raghunathan — new, from item 4".
      **Refusals live in `changeset.refused`, a jsonb array on the Changeset**
      (`20260825020000_changeset_refused.sql`). Three things decided that. A refusal is not
      addressable — nothing approves one, applies one or queries one alone — so a table would buy an
      id nothing references, three policies restating `can_admin_changeset`, and the five list-shaped
      `rls.sql` edits M2-11 measured, of which exactly one fails when you forget. A column inherits
      `changeset`'s policies and grants, which is what a fact belonging to the Changeset should do;
      verified rather than assumed — `anon` holds neither the table nor the column privilege, and
      `authenticated` holds select and update on it. And it cannot be a `changeset_item` row: the
      refusals most worth showing are frequently not legal ones ("a create names an existing record"
      is what `changeset_item_target_id_matches_operation` forbids), and `changeset_item_status`
      already spends the word `'rejected'` on the human's decision. Written in the same insert that
      creates the Changeset, because there is no transaction across the two writes and a refusal
      added afterwards is one a failure in between loses.
      **The word was renamed everywhere to match** — `RefusedProposal`, `{ items, refused }`. The
      collision was real: "rejected" was the model's proposal that never reached a human and the
      human's decision on one that did, in one file.
      **Entity resolution is shown, not offered, and that is the decision worth arguing with.**
      ADR 0003 says it "surfaces as a visible choice ('link to existing Accommodation' versus
      'create new')" and the artboard draws two radios that block approval — but nothing in the
      pipeline can produce an ambiguous item. `resolveProposals` either resolves a handle to a record
      or refuses the item, so every card already either edits a named record or creates a new one,
      and it says which in as many words. Offering the conversion needs a picker over every Venue the
      organization holds — the screen M1c-07 declined to invent for the same reason — and it is not
      free even then: converting a `person` create to an update has to drop `email`, which
      `CREATE_ONLY_COLUMNS` refuses on an update for the invite-redirect reason PR #43 found, and the
      remainder may be nothing. **Handed to M2-06**, below.
      **The duplicate Person is drawn as a caveat rather than left to be noticed.** Nothing scopes a
      Person to an organization, so somebody added but not yet put on a Tour is invisible to the
      grounding context and gets proposed again (ADR 0003 says so; M2-03 is where it comes from).
      Every `person` create carries the sentence saying so.
      **A rejected item that another item depends on says so on the dependent card.** Computed from
      `item/<n>` against the other item's status, and it is the one thing per-item review is worst at
      without help — the two cards are frequently not on screen together, so approving the second
      alone is silently incomplete. M2-06 owns what applying that actually does.
      **No `WRITE N CHANGES` button**, which the artboard draws. Applying is M2-06 and nothing in
      this repo writes an approved item to its table, so the footer says that in a sentence — the
      same call M1c-03 made on two dead tabs and M1c-07 made on ADD DAY.
      **Nothing links to the route**, deliberately. M2-07's paste box is what creates a Source, and
      the Tour view's artboard draws no banner, so this ships reachable by URL rather than inventing
      chrome on an approved screen for one milestone. _Answered by M2-07_, which redirects here after
      an extraction and lists the Changesets still to decide on `/chat` — this file was not touched.
      **Palette deviations from the artboard, both on purpose.** The badge is blue on every target
      rather than the artboard's mix, and the proposed value is semibold rather than orange — orange
      has three uses in this system (set time, van call, primary action) and "changed" is not one of
      them. The artboard's orange is right on its own card, where the value _is_ a set time, and does
      not generalise. Green stays where it means confirmed: the APPROVED chip.
      **`REJECT ALL` rejects only what is still undecided**, and the label says the number. Rejecting
      everything would silently undo approvals the reader had made and scrolled past. Asserted by
      pressing it on a queue holding one approval: eight rejected, the approval untouched.
      **Column names are spaced, not translated.** `starts_at_local` renders as `starts at`. A
      lookup table from sixty column names to sixty labels is the "that is a list, not a rule" hazard
      — a newly proposable column would render with no label at all, silently.
      **The Source is rendered verbatim and the artboard's highlighting is not built.** Marking which
      phrase each proposal came from needs character offsets the model does not return; searching the
      text for the proposed value would mark the wrong `20:00` on an email that says it twice, which
      is worse than no highlight on a screen whose whole job is checking.
      _Measured_, against the local stack and PR #43's real probe Changeset — nine items, one
      forward reference, three targets. Every state was driven in a browser rather than reasoned
      about: the `item/3` forward reference rendered as the Person from item 4; `venue_id` and
      `day_id` uuids rendered as `Juniper Ridge Memorial Library` and `Thu 3 Sep`; approve, reject and
      undo each wrote and re-rendered; rejecting the Person create made the dependency caveat appear
      on the `venue_person` card; `REJECT ALL` left the approval alone. The refusals block was driven
      by writing two rows into `changeset.refused` by hand, since the probe extraction refused
      nothing — both were removed afterwards, so the local Changeset is still exactly what the model
      produced. `rls.sql` 152 read + 138 write, `constraints.sql` 78 including two new ones for
      `changeset_refused_is_array`, `supabase db diff` empty, `npm run build` clean.
      **The one thing not exercised end to end**: `changeset.status = 'applied'` and
      `changeset_item.applied_at`. Both are rendered and neither is reachable, because M2-06 is what
      sets them.
      _Review triage (PR #46)._ Four findings, four acted on, none rejected. Two were code and both
      are the shape this repo keeps producing.
      **The _before_ half of a changed reference read "could not be read", under a comment saying
      that string means something else.** `referencedIds` collects ids from `changeset_item.proposed`
      and from `target_id`; the before half is the uuid sitting on the _target row_, which nothing had
      asked for. So an update proposing a new `venue_id` named the new Venue correctly and struck
      through "a venue that could not be read" beside it — while the file's own doc says that
      sentence means a record the reader cannot see or one deleted since the proposal. It meant
      neither. Six columns were affected. **Invisible to every measurement M2-05 made**, because the
      probe Changeset proposes no reference column on any update; found by reading the schema against
      the code. Fixed with a second read pass — what a row points at is not knowable until the row
      has been read — and reproduced afterwards by hand-writing an item that moves the 2 Sep Day to
      another Venue: `Juniper Ridge Memorial Library → Lantern Theatre`.
      **`refusalsOf` promised in prose exactly what it did not do.** Its comment says a `refused`
      array written by anything other than `resolveProposals` "must not take the screen down"; it
      validated `reason` and cast `target`, and the renderer called `.toLowerCase()` on the result.
      An element carrying a reason and no target threw during the Server Component render — and
      there is no `error.tsx` over this route, so the whole screen 500s and every item that was fine
      goes with it. That is the born-false shape with the falsifying sentence written directly above
      the bug. `target` is now checked against `CHANGESET_TARGETS`; an entry without one is dropped,
      the same rule already applied to a missing reason. `index` is not dropped for — it is a
      cross-reference rather than the content — and renders as nothing rather than as "the model's
      0", which read as an off-by-one. Driven with three malformed entries: no target, no index, and
      `index: 0`. Two rendered, one dropped, no 500.
      **And one comment that was simply false.** `rejectRemaining` said the zero-undecided state "is
      not a state the screen can reach: the button is not drawn when the count is zero". The button
      is not drawn _in the render the reader is looking at_, which is a different claim — two tabs,
      or two admins on one queue, produce it. The outcome was right anyway; the sentence was not.
      **A fifth thing, found after the merge and fixed in a follow-up: M2-03 had already diagnosed
      the bug this screen shipped.** `accommodation_booking.check_in_local` and `check_out_local`
      are `timestamp`, not `time`, so they arrive as `"2026-09-02T16:00:00"` — and `wallTimeLabel`
      returns anything that is not `HH:MM…` unchanged by design, so the review screen printed the
      raw ISO string. An ISO string with a `T` in it reads as a UTC instant, and these are local
      wall times that are never converted (docs/adr/0001). M2-03 hit this exact pair of columns in
      the grounding context, fixed it, and wrote down why the `T` had to go.
      **The reason it happened twice is where the fix lived.** `localDateTime` was a private
      function in `src/lib/tour/grounding.ts`, so the second caller could not find it — a fix nobody
      else can reach is a fix that gets made twice. It is now `matchLocalDateTime` in
      `src/lib/tour/dates.ts`, which is where AGENTS.md says date handling lives and where
      `wallTimeLabel` already was; the two are a pair, since the first one's "returns anything else
      unchanged" is precisely what makes the second one necessary. `grounding.ts` keeps a one-line
      wrapper for its own null handling and the regex moved character-identical.
      **The dispatch is on the value, not on a list of columns, and the first draft was the list.**
      That draft had `travel.depart_at_local` and `arrive_at_local` in it, which are `time` — a
      guess, checked against `information_schema` only afterwards, and wrong. Only the two booking
      columns are timestamps. That draft was replaced with a value-shaped rule, and **the rule was
      the wrong answer too, for the opposite reason** — the third review round measured it. A value
      does not carry enough to decide: `"2026-09-02T08:00"` is a perfectly good local date-time and
      a nonsense `starts_at_local`, so dispatching on it rendered a tidy `2026-09-02 08:00` for a
      column Postgres silently strips the date from, and a tidy `16:00` for a `timestamp` column
      Postgres refuses outright. Both are shown-and-stored divergence on the approval screen. The
      column decides what the value must be, so the dispatch is two explicit sets — checked against
      `information_schema`, with a seventh `*_local` column arriving unlisted falling through to
      plain text, which converts nothing and is the safe direction.
      **Swept for a third instance and there is not one.** Grepping every renderer of those two
      columns outside the two already fixed returns nothing, and `src/lib/tour/day-sheet.ts` — the
      one other file using `wallTimeLabel` — only ever puts `event.starts_at_local` through it,
      which is a `time` and correct. The Day Sheet does not print a check-in at all.
      **The follow-up's own review then found that the fix had shipped a worse bug than the one it
      fixed, which is the third time this distinction has been got wrong.** `LOCAL_DATE_TIME` was
      anchored only at the start and the function returns its two captured groups, so it truncated
      any string merely _beginning_ with a date: `"2026-09-02 16:00 lobby call, keys at the desk"`
      came back as `"2026-09-02 16:00"`. Harmless while the only caller passed two `timestamp`
      columns, and a real bug the moment the dispatch became value-shaped — every target in
      `COLUMNS` has a free-text `notes`, so an approver could be shown less than they approved, on
      the one screen whose entire purpose is showing them what they are approving. Reproduced before
      fixing. Anchored at both ends now, which also makes it decline a `timestamptz`: those used to
      match and render as `2026-09-02 16:00`, a UTC instant printed as though it were an unconverted
      wall time, which is what docs/adr/0001 exists to prevent. Nothing reaches it as one today; when
      something does it renders verbatim and looks wrong, which is the correct failure.
      **So the claim is executable now — `npm run probe:dates`, and it gates CI.** Thirty-three
      values through `renderValue` itself, asserting the text, the mono face and the unresolved
      flag. It is deliberately about **which renderer a value reaches** rather than about either
      function, because that is what broke every time. Confirmed by mutation rather than assumed:
      eight separate breakages of the real code — un-anchoring either pattern, deleting either
      column branch, swapping the two column sets, dropping entries from `MONO_COLUMNS`, and never
      flagging unresolved — each fail it and exit 1; restored, all pass and it exits 0. It
      needs no database and no network, which is why it could go straight into the `App` job. It is
      the only check here that runs a lib function and fails on the answer; the type-level
      assertions in `src/lib/supabase/types.ts` are the same idea at compile time, and the sibling
      probes print rather than exit non-zero.
      **The second review round found two more, and the second of those is the one worth carrying.**
      `wallTimeLabel` had the identical unanchored defect the whole time — `"20:45 doors 19:00"`
      rendered as `"20:45"`, and `"12:30-XYZ"`, an unremarkable `travel.reference`, as `"12:30"` —
      under a comment in the same commit asserting that both helpers return their input unchanged.
      Invisible while every caller passed a `time` column, and live the moment M2-05 put
      model-proposed text through it, since `extract.ts` types those values as bare strings.
      **And `npm run probe:dates`, built in that same commit to make the claim executable, could not
      have caught any of it.** It re-implemented the dispatch instead of calling it, under a
      docstring saying it "is that dispatch and not a paraphrase of it". Measured: deleting the whole
      date-time branch from `renderValue` left the probe reporting 13 passed, 0 failed, exit 0. It
      had also already drifted — it dropped the `mono` gate, so its headline case asserted against a
      path `notes` never take. **A check that copies the code it checks asserts nothing about the
      code it checks**, and this one was the mechanism built to stop exactly this recurring. It
      imports `renderValue` now, every case names a real column, and it fails on both defects.
      **"Returns its input unchanged" is not a decline signal, which is what made all of this
      expressible in the first place.** Both helpers echoed their input on a refusal, so every caller
      asking "did this convert?" compared strings — and `"20:45"` converts to itself, so a
      _successful_ match was indistinguishable from a refusal. The first attempt at flagging an
      unreadable time used that comparison and flagged every tidy `20:45`; the rebuilt probe caught
      it within a minute of being pointed at the real function. `matchWallTime` and
      `matchLocalDateTime` answer null for declined; `wallTimeLabel` stays as the echoing wrapper for
      the three display callers that are rendering rather than deciding.
      **A value neither matcher reads, on a `*_local` column, now renders unresolved.** A model can
      propose `"2026-09-02T15:00:00Z"` for `check_in_local` — a UTC instant in a column that holds
      none — and the approver sees amber rather than a plausible string. `*_local` is a naming
      convention the schema keeps for all six such columns, so it is a rule and not a list.
      **A fourth round, found by the author rather than a reviewer, and it is the sharpest instance
      of the same thing.** Both patterns checked the _shape_ of a time and not its _ranges_, so
      `\d{2}` accepted `25:00` and `20:60` — which Postgres refuses outright — and rendered them as
      clean readable times with no flag. The one that matters is `20:45:60`: Postgres rounds it up
      and stores **20:46:00**, while the renderer showed the truncated **20:45**. The approver reads
      one time and a different one is written, which is not a missing warning but a wrong answer
      presented confidently. Ranges are in both patterns now, `24:00` is refused as a judgement
      rather than a range (Postgres takes it as end-of-day; this app models after-midnight with
      `event.day_offset`, docs/adr/0001), and the **date half is validated by `parseCalendarDate`
      rather than by the pattern** — a regex bounding a month to 01–12 and a day to 01–31 still
      waves through `2026-02-31`, which Postgres rolls into 3 March. That is the silent-rollover
      trap `parseCalendarDate` was written for at the top of that file, arriving from a new
      direction. Nine more probe cases; thirty-three now.
      **The pattern across all six is one sentence.** Each was a correct fix that could not be
      reached — a private function, then a helper safe only because of who happened to call it.
      AGENTS.md names comments that are born false and comments that go stale; this is a third
      shape, where nothing is written wrong and the fix is simply somewhere the next caller will not
      look. A private function in the wrong file, a helper safe only because of who happened to call
      it, and a check that duplicated its own subject are all the same failure: the thing that would
      have caught it was not reachable from where the mistake was being made. Worth a line in
      AGENTS.md if it happens a sixth time; deliberately not added there yet, on the grounds that
      one more instance is what would tell a general rule from a run of bad luck.
      **And the desktop layout is no longer unverified.** M2-05's original measurements never saw
      the two-pane state — the browser window capped at 846 CSS px, below the `lg` breakpoint, so
      `lg:flex-row` never applied and only the stacked layout was ever on screen. Confirmed in the
      follow-up at a wider viewport: Source pane left, queue right, the blue rule under the header,
      as the artboard draws it.
      **What the review checked and did not find** is worth recording, because it is where the next
      author would otherwise look: the `changeset_item_status` values cannot be escalated through
      `decideItem`, the zero-row handling matches the day editor's measured shape on both writes,
      every `TARGET_READ` embed avoids the `source`/`person` ambiguous pair, `wallTimeLabel` is safe
      on the non-time columns in `MONO_COLUMNS`, and `rls.sql` really does assert admin = 1 against
      crew, stranger, outsider and all three Share Link populations = 0 on `changeset`.
- [x] **M2-06** Apply approved items transactionally, writing provenance.
      `20260825120000_apply_changeset.sql` — two functions, and `WRITE N CHANGES` on the review
      screen at last.
      **Both are `security invoker`, and that is the decision in this task.** Every other function
      this repo puts in `public` is `security definer` because each carries a rule no policy
      expresses — who may mint a Share Link, who may claim an invite. `apply_changeset` carries
      none: it writes eight tables whose write rules M1a-02 and M1a-03 already settled per table, so
      a definer function would bypass all sixteen policies and have to re-derive them, which is what
      ADR 0002 exists to stop. Note the asymmetry it would have had to re-derive, because it is not
      guessable: reviewing a Changeset is TOUR admin and writing a Venue, an Accommodation, a Person
      or a Venue contact is ORGANIZATION admin. Those coincide today only because `is_org_admin` is
      "administers at least one Tour in this organization" — a coincidence, hard-coded, is a
      security check derived from a helper two migrations away.
      **What invoker costs, both measured rather than reasoned about.** `private` is unreachable
      from a function _body_ even though a stored policy expression reaches it fine, so
      authorization here is not a helper call but the fact that the first `select` returns no row to
      a caller `changeset_select_admin` does not admit. And an `UPDATE` no policy admits matches
      zero rows and reports success, so every write counts its rows and raises. Both are in
      AGENTS.md now.
      **`insert … returning` is refused on `person` and the error names the wrong policy** — the
      hour this task lost. `RETURNING` is a read, `person_select_colleague` does not admit a Person
      created a second ago, and the failure arrives as `new row violates row-level security policy`,
      which is the WITH CHECK's message and the WITH CHECK passed. So a create generates its own
      `id` before inserting and an update takes `target_id`; nothing here uses `RETURNING` and both
      count rows instead. In AGENTS.md, because M2-02's Person screen walks into it next.
      **Which columns an item may write is a rule, not a list** — every column of the target table
      out of `pg_attribute`, minus the seven the CHECK refuses. Not a per-target allow-list restated
      from `COLUMNS` in `extract.ts`, which would make a newly proposable column silently
      unwritable. `pg_attribute` and not `information_schema.columns`, which shows only the columns
      the calling role holds a privilege on and would turn a missing grant into "no such column".
      **`item/<n>` is recognised by the column's type**, not by a copy of `REFERENCE_COLUMNS`: a
      uuid column cannot legitimately hold the string `item/4`, and a text column that does is
      somebody's notes. It resolves against what the named item actually wrote, so a reference to a
      rejected item raises rather than writing a dangling one.
      **Two columns joined the reserved list.** `tour_id`, handed here by M2-04, which had closed it
      in the Zod schema only — fine while `extract.ts` was the sole writer of `changeset_item`, and
      not fine once `apply_changeset` turns `proposed` into a write and `authenticated` holds an
      insert grant on the table. And `person.email` on an update, which is `CREATE_ONLY_COLUMNS`
      stated where every writer meets it. The two are deliberately said twice, in different
      registers: `extract.ts` refuses at resolution time with a sentence a human reads beside the
      email, the CHECK refuses at insert time and says nothing useful. Neither derives from the
      other, so each names the other.
      **Every item has to be decided before anything is written, and that is a product decision.**
      Writing the approved half and closing the Changeset would leave the undecided items
      unreachable forever — `status` is no longer `proposed`, so a later apply refuses and nothing
      else writes an item. A reader who approved three of nine would have silently lost six
      proposals they had not read. Leaving the Changeset open after a partial write is the other
      option and makes `applied` mean "some of this". So the queue must be finished first, which is
      what REJECT ALL was already for.
      **A deleted target is a refusal, not a skip.** M2-01 predicted the case in as many words —
      `target_id` has no foreign key, so the row can go away between proposal and apply. The whole
      transaction goes back and the message names the item to reject. Silently closing a Changeset
      with an approved item that never landed is the one outcome nobody would go looking for.
      **`source_id` is written on a create and left alone on an update**, which is the judgement
      here most worth arguing with. M2-01 gives null a meaning — "a human put this here" — and
      overwriting it on a one-field edit destroys that for the other nine fields of the row;
      `on delete set null` makes it worse, since deleting the newer Source would clear provenance
      the older one still justified. The exact record of an edit is `changeset_item.applied_id`,
      which M2-01 calls the other half of provenance and which is not lossy.
      **`create_changeset` is the fix M2-04 deferred.** Extraction wrote the Changeset and its items
      as two PostgREST statements and could not do otherwise, so a failure between them left an
      empty Changeset that won M2-05's live-Changeset query over the good one a retry would write.
      One transaction now, and the best-effort `discarded` fallback is gone with the statement that
      needed it — which also made the review screen's discarded banner stale, since it described
      that failure. Reworded to say what the state means rather than how a row got into it.
      **Refusals the reader should read are marked by the database.** Each deliberate `raise`
      carries `hint = 'safe to show the reader'` and the Server Function shows `error.message` only
      for those. A marker rather than a list of sqlstates because the codes do not discriminate:
      `23503` is raised by the forward-reference check _and_ by a real foreign key on the write two
      lines later, and nothing in a `PostgrestError` tells those apart.
      _Measured_, end to end against a production build on port 3199, on the real probe Changeset
      from PR #43 — nine items, four targets, one forward reference. Rejected the Person, approved
      the other eight, pressed WRITE, and the refusal came back naming the dependency with nothing
      written; undid it, approved all nine, and every item landed: two Events created on the press
      Day, a Person, a Venue contact whose `person_id` is the Person that item created, three Event
      edits, a booking and a Day type. Creates carry `source_id`, the edited Day (seeded by hand)
      still has none, and the Day Sheet for Thu 3 Sep now draws both phoners. `rls.sql` 152 read +
      150 write, `constraints.sql` 95, `supabase db diff` empty. The apply function's refusals were
      confirmed by mutation rather than assumed — removing the undecided guard, the
      forward-reference check, the zero-row raise, and adding `source_id` to the update each fail
      the suites.
      _Three things driving the screen found that reading it did not._
      **The database and the screen numbered the same item differently.** `changeset-review.ts`
      renders a forward reference as `from item ${sortOrder + 1}`, so the Person stored at
      `sort_order` 3 has always been "item 4" to a reader; the first refusal quoted storage and said
      "names item/3". Two sentences on one screen, same number, different cards. Every message in
      the function counts from 1 now; `applied_sort` in the returned table stays raw, because that
      is data a caller joins on rather than a sentence somebody reads.
      **A refusal outlived the thing it was about.** The apply button holds its own
      `useActionState`, which survives the re-render a decision causes — so "item 5 depends on item
      4, which was rejected" stayed under the button after the reader had gone back and approved
      item 4. Keyed on the decision counts now, since a changed count is exactly what makes a
      previous refusal stale.
      **And the applied state asserted something false.** The before half of a change is the _live_
      row, read now — M2-01 refused to snapshot it, rightly, while a proposal is still a proposal.
      Once applied, the live row IS the proposal, so the card drew `day type  press → press`, a
      strikethrough claiming to be what the record used to say over a value it says right now.
      There is no snapshot to fall back on, so an applied item renders the value alone.
      **Inherited from M2-05 and still not built: the entity-resolution conversion.** ADR 0003
      describes a visible choice between linking and creating; the screen shows which of the two an
      item is and offers no control to change it, because nothing upstream emits an ambiguous item
      and the picker has no artboard. If it is built, three things are known. It is an operation
      change, not a field edit — `changeset_item_target_id_matches_operation` makes create/update
      and `target_id` one fact. `CREATE_ONLY_COLUMNS` has to be applied on the way through, or
      converting a `person` create to an update carries `email` and redirects that Person's next
      invite — and that half is now a CHECK, so the database refuses it whatever the screen does.
      And an item left unchosen has to block approval, which is a state `changeset_item_status` does
      not have: a fourth status or a client-side rule, worth deciding before drawing it.
      **Also inherited, and now answered by the database.** Nothing refuses to move an item that has
      already been applied, and nothing needs to: an applied item moved back to `proposed` violates
      `changeset_item_applied_only_when_approved`. The screen stops drawing UNDO once the Changeset
      is applied, so only a stale tab reaches it, and `write` maps the CHECK's `23514` to refused
      rather than failed for that case.
      _Review triage (PR #49)._ Ten findings, ten acted on, none rejected. Four were code and the
      rest were sentences this task's own widening had falsified.
      **The caveat on a missing target told the approver the opposite of what this task decided.**
      "It may have been removed since this was proposed, in which case applying it would change
      nothing" — so a reader takes it as harmless, approves it, and `apply_changeset` refuses the
      whole nine-item queue. This same claim was corrected in `extract.ts`, `grounding.ts` and
      M2-01's migration comment _in this PR_, and the one copy a human actually reads was missed:
      `changeset-review.ts` is in the diff, forty lines from the change, so the widening grep cannot
      reach it by construction. That is the grep's known blind spot — "it filters any file the diff
      touched at all" — arriving on the file the widening was about.
      **The undecided guard was not atomic, and the comment beside it said the lock was "the whole
      concurrency story".** It is the whole story for two applies and not for an apply racing a
      decision: nothing in `decideItem` touches `changeset`, and READ COMMITTED gives each statement
      its own snapshot. So A presses WRITE with nothing undecided, B's tab presses UNDO in the gap,
      and the loop writes the still-approved items and closes the Changeset over one left
      `proposed` — unreachable forever, which is the exact outcome the guard exists to prevent, and
      `applyChangeset` reports it saved. The item rows are locked too now. Measured both ways with
      one session holding the locks for five seconds: through the Changeset lock alone the decision
      write completed in **2.4ms**; through both it blocked **4.0s**, until the apply committed.
      **An item proposing `{}` emitted invalid SQL.** `changeset_item_proposed_is_object` allows it
      and M2-05 renders it as "This proposes no fields" quite happily, so it only breaks at apply,
      where the column list comes out NULL and `format` writes `set () = (select  from …)` — a bare
      `42601` with no reader hint. Refused by name in the loop rather than by a CHECK on the column,
      because `{}` is legal everywhere else and a CHECK would also outlaw the `{}` filler several
      assertions in `constraints.sql` use as a payload they do not care about.
      **"Every approved item keeps a reference back to the source" is true of a create and false of
      an edit** — this task's own decision, contradicted by the sentence it put in the footer, and
      by the one `SourcePane` shows the reviewer before they decide. Both narrowed to creates.
      **`applyChangeset` collapsed failed into refused**, so a dropped connection told the reader to
      reload rather than to try again — the one thing that would have worked. Told apart now the way
      `write` in the same file tells them apart.
      **The rest were counts and cross-references the widening broke**: "the six columns" in two
      files where the CHECK now refuses seven, the three sentences in `extract.ts` explaining why
      `tour_id` was deliberately _not_ in that CHECK, "seven tables" where `changeset_target` has
      eight, and a cross-reference the migration made to `CREATE_ONLY_COLUMNS` that
      `CREATE_ONLY_COLUMNS` did not make back despite the migration claiming "each names the other".
      **Four refusals were asserted by nothing** and are now asserted: applying over an
      already-written item, an item proposing nothing, `create_changeset`'s two array guards, and a
      successful create on a table with no `tour_id` — every successful create in both suites until
      then was a `day` or an `event`, so the false branch of `if 'tour_id' = any(v_columns)` was
      never taken end to end.
      **And writing those assertions found the sharper thing.** The two array guards were asserted
      the obvious way — catch `invalid_parameter_value`, expect refused — both passed, and then
      _deleting the guard from the function left them passing_. Postgres refuses a non-array on its
      own two statements later: `jsonb_array_elements` on an object is the same condition, and a bad
      `p_refused` meets `changeset_refused_is_array`. So those guards add no refusal at all — inside
      a function every path rolls the whole thing back — and what they add is a sentence a caller
      can act on. The assertions read the message now, and fail on both mutations. **This is the
      "check that copies the code it checks" hazard in a new shape**: not a duplicated
      implementation this time, but an assertion aimed at an outcome the system produces by two
      routes, only one of which is the code under test. The test for it is the same — mutate the
      thing and see whether the assertion notices.
      **Five mutations, five failures**, after that correction: removing the already-written guard,
      the empty-proposal guard, or either array guard, and making the `tour_id` test unconditional.
      **What the review checked and did not find** is worth recording, because it is where the next
      author would otherwise look. Every attempt to reach a row across a Tour or an organization was
      refused with zero rows changed, including an admin updating a Day on a Tour in their own
      organization that they do not administer. The dynamic SQL is closed — identifiers come from
      `pg_attribute` and are `quote_ident`-ed, values ride as `$1` through `jsonb_populate_record`.
      Every writable uuid column on all eight targets has a foreign key, so a forward reference
      pointing at the wrong table's row is refused by the key rather than written. Two concurrent
      applies serialise correctly. And `update … set (one_col) = (select …)` parses on this
      Postgres version, which is a plausible-looking break that is not one.
      **Carried from M2-05 to M2-13, which closed it: `day.date` was unvalidated and not covered by
      the review screen's time checking** — "next Tuesday" rendered as ordinary text, and the value
      reaches `jsonb_populate_record`, which refuses it outright, so an approver read a plausible
      sentence and the whole apply failed on it. M2-13's entry has the decision and what it cost.
- [x] **M2-07** Paste text as a Source. `/chat`, and the door onto everything M2 already built.
      **One function inserts `source`, and this task is where that stops being free.** Grepping
      `src/` for a write to that table returned nothing before this — `extractChangeset` reads one,
      and the only writers anywhere were the probe scripts and the two SQL suites. So the app had no
      ingestion entry point, and constraining it to exactly one cost nothing then and is an audit
      later. It matters because ingestion is the only surface anything would ever be gated on (see
      Parked, below): a gate can only live where Sources are created, and three routes that create
      one is three places to forget it. `createTextSource` in `src/lib/tour/source.ts` is that
      function, and `grep -rn 'from("source")' src/` returns it and `extractChangeset`'s read and
      nothing else. Same applies to M2-02, which creates the other two kinds and adds its path
      **beside** `createTextSource` rather than inserting for itself.
      **The screen is the CHAT tab, which had been drawn dim and dead since M1c-03.** So no chrome
      was invented: the tab bar already had the affordance, and this filled it. `design/Changeset.dc.html`
      draws the box itself — in the footer of the Source pane, on a screen that by definition already
      has a Source in it — and that is the only drawing of it anywhere, so where the _first_ one
      comes from is a decision this task made. The frame is the Tour view's, unchanged.
      **The artboard's box is one line and this one is a textarea**, which is the deviation worth
      naming. The drawing is a follow-up field beside a Source already on screen; this is where a
      thirty-line forwarded advance arrives, and a single-line input would show the reader the last
      forty characters of the thing the whole screen is about.
      **It says "Paste an email…", not the artboard's "Paste an email, or drop an image…".** The
      bucket is M2-02 and vision is M2-08/M2-09; an affordance that does nothing is worse than an
      absent one, which is the call M1c-03 made on two dead tabs and M1c-07 on ADD DAY.
      **`/chat` also lists the Changesets still to decide, and that is an addition to the task as
      written.** M2-05 shipped `/changeset/[id]` reachable by URL and left "how anybody gets here" to
      this task in as many words, and the redirect after a paste answers only half of it: a Changeset
      is decided item by item over minutes, applying needs _every_ item decided (M2-06), and an
      approver who does three of nine and takes a phone call had no route back to the other six. Six
      lines of query and a list. It is deliberately **not** a Sources inbox — that was M2-02, which
      built `/sources` once it had the bucket, the signed reads and the per-Source delete — and it
      filters `status = 'proposed'`
      only, because an applied Changeset is a record rather than a task. Both directions measured:
      the eight-item Changeset appeared as `8 of 8 changes undecided` and vanished the moment it was
      applied.
      **`can_admin_tour`, a new `security definer` wrapper, because a screen must not re-derive an
      authorization rule.** `20260825200000_can_admin_tour.sql`, exactly as `can_admin_day` is for
      the day editor and for the reason written out there: `tour_person` is readable to anyone on the
      Tour, so the app _could_ work it out and would then own a second copy of the rule in a second
      language. It decides what to draw and never what to allow — the insert is still
      `source_insert_admin` answering. A member sees a sentence saying only a tour admin can add an
      email, and no box; `rls.sql` asserts the function four ways (admin yes, member no, the other
      Tour in the same organization no, a missing Tour false), and three of those four fail when the
      function is mutated to `select true`. Its `revoke … from public, anon` is the load-bearing line
      and is the one thing here **no check this repo runs can catch** — the local default ACL never
      gave `anon` the grant to lose, which is the two days `can_admin_day` spent open on production.
      **A paste has no label, and `source.label` stays null.** The column is "the filename it arrived
      as, or a subject line — never the content" (M2-01): taking the first line would be the content
      by another name, and an optional "what is this?" box is a field people leave blank. The review
      screen already renders null as "Pasted text". M2-08 and M2-09 are where the column earns its
      keep, because a dropped file has a name.
      **`source.created_by` is written for the first time**, from the Person the session resolved to
      rather than from anything the form posted. There is no column default doing it and there cannot
      be: a `default` expression runs as the inserting role, and `private` grants that role no USAGE,
      so `private.current_person_id()` in a default fails exactly as a `security invoker` body does.
      Verified in the database on the replayed run below — one Source, `created_by = Rae Okafor`,
      `label` null.
      **40,000 characters is a bound, not a considered number, and `src/lib/tour/paste.ts` says so.**
      What is measured is the cost of the alternative: a Source goes to the provider whole, English
      runs about four characters to the token, and M2-04 measured 7,955 input tokens on a real call —
      so a paste at the ceiling roughly doubles the largest input this app sends, and no ceiling makes
      one pasted mailbox export an unbounded bill. It is a character count and not a token count so
      the reader can be told the number before pressing anything. That module is separate from
      `source.ts` and deliberately **not** `server-only`, because the box in the browser counts
      against the same constant and a second copy of it is the drift this repo keeps paying for.
      **The button is disabled while a call is in flight and at no other time.** `PanelButton` has no
      disabled appearance and no artboard draws one, so a button greyed out by nothing but `disabled`
      is a full-strength orange primary action that does nothing when pressed — the
      affordance-that-does-nothing failure wearing the loudest colour in the system. Empty is refused
      by `required`, which is the sign-in field's own shape; too long is refused by the Server
      Function, which says by how much.
      **The textarea is controlled so a failure hands the paste back**, which is the one thing this
      screen must not lose: the email it came from is in another app, on a phone, in a dark room.
      Measured rather than reasoned about, on the real `not-read` failure below — the message
      appeared, the pasted text was still in the box, and focus had moved to the message.
      **Four states, and the fourth is the one that needed a word of its own.** `invalid` (nothing
      written), `refused` (the database said no and will again), `failed` (a blip), and **`not-read`
      — the Source is written and the reading is not**. Nothing deletes the Source to tidy up: the
      failure can land after `create_changeset` has committed and before its answer arrives, and
      deleting a Source cascades its Changesets (M2-01), so the tidy-up would sometimes destroy the
      proposal the reader was about to be shown. That is the other half of why the open-Changeset list
      is on this screen.
      **A 60-second deadline on the model call**, using the `abortSignal` M2-04 threaded through for
      this exact caller. An own `AbortController` rather than `AbortSignal.timeout`, so "did the
      deadline fire" is a boolean this function set and not a claim about which error class the SDK
      raises through the gateway.
      _Measured_, in a browser against the local stack. Two of the measurements were accidents worth
      more than the ones that were planned, and the headline one had to be thrown away and replayed
      — see the triage below.
      **The happy path, replayed against HEAD on a database freshly `db reset` to the seed.** The
      real advance for the 4 Sep Alder Creek show — moving the stage time, adding a van call,
      naming a hotel with a confirmation code and a site contact — came back as **8 items, 0 refused,
      9.2s, 6,776 input + 818 output tokens**, `model_call` `status = 'ok'` with the Changeset linked
      and the Source carrying `created_by`. Approving all eight wrote `17:30 Van call` and
      `20:00 Set` on the 4 Sep Day, Valley Oak Lodge booking against it — `SNM-4471`, 6 rooms, in
      at 15:00 on the 4th and out at 11:00 on the 5th — and Marisol Vance as the Venue's site
      contact. Every one of them carries `source_id`. That is the first record this product has created from
      a pasted email.
      _The input figure is lower than M2-04's 7,955 and that is the grounding context, not the
      prompt_: a reset database has fewer records to show the model than one that had already had an
      advance applied to it. Two runs of this email against differently-populated tours are not
      comparable on input tokens, which is worth knowing before reading either number as a trend.
      **The `not-read` path, unplanned.** A second paste hit a gateway 429 —
      `GatewayRateLimitError`, "No access to this model at this time" — after the SDK's two retries. The
      Source was written, the reader was told their text was saved, the box still held it — and
      `model_call` recorded `status = 'error'`, no tokens, 6,735ms, no Changeset. **That is the first
      time any failure status has been exercised end to end through `extractChangeset`**; M2-11
      shipped with only `ok` reachable and the other three asserted at the schema level. Nothing was
      mocked to get it.
      **The timeout path, forced.** With the deadline temporarily set to 1.5s: aborted at **1,476ms**,
      `AbortError: Delay was aborted` — note it landed inside the SDK's retry backoff rather than
      inside the request — the timeout message rendered, and `model_call` took its `error` row.
      Restored afterwards.
      **The refusals wrote nothing.** A 40,007-character paste: the live count said "That's 7
      characters too long" before submitting, the Server Function refused after, and `source` and
      `model_call` both still held exactly three rows. A member (self-demoted in `tour_person` and
      restored) got the sentence and no box, and an empty list — `changeset_select_admin` answering,
      not a filter written on the screen.
      **The three states added in triage, each driven rather than reasoned about.** Six hand-written
      open Changesets showed five rows and "Older ones aren't shown"; deleting one to leave exactly
      five removed the line, so the boundary fires at `limit + 1` and not at `limit`. Revoking
      `execute` on `can_admin_tour` from `authenticated` produced the `unknown` sentence with the
      still-to-decide list beside it intact — a different query, correctly unaffected — and the grant
      was restored.
      **`rls.sql` 152 read + 156 write, `constraints.sql` 100, `npm run probe:dates` 33,
      `supabase db diff` empty, `npm run build` clean.**
      **Production spend is uncapped and that is a decision.** The AI Gateway key's $20/month cap is
      the laptop's; production authenticates by OIDC and this task is what first gives it a way to
      spend. `vercel ai-gateway budgets` is the mechanism and is scope-level — everybody's projects,
      not this one's — so it is deliberately not set. What does bound a deployed press is the
      character ceiling and one model call per press; what does not bound it is the number of presses.
      **There is no rate limit and nothing counts presses per Person**, which is a different bound
      from the budget one and is recorded nowhere else — the Server Function behind the box (named
      `pasteSource` here and `readSource` since M2-08) is POST-able directly from any route, and
      `disabled={pending}` is a UI courtesy. Raised by review; parked rather than built,
      beside the ingestion gate under Parked, because a limit that counts anything is a pricing
      decision and this repo has none. AGENTS.md now says the budget half beside the key rather than
      pointing forward to this task.
      **`public/sw.js` widened, and this is a second-order change worth reading.** `EDITOR_PATH` — one
      regex for the day editor, served but never stored — is now `NEVER_STORED`, three regexes, adding
      `/chat` and `/changeset/[id]`. Same argument as M1d-05's: `fromNetworkFirst` stores every
      successful navigation, so offline a cached paste box is a button that cannot work, and a cached
      review queue is worse — it would show item statuses and a Source from whenever it was last
      online, inviting a reader to decide items somebody else has already applied. The Changeset half
      was reachable before this task and is fixed here because this task is what makes it reachable
      from the product.
      **Two prompt observations, recorded and not tuned** — M2-10 owns the tuning, and one sample is
      not evidence. The van call's `location` came back as `"Hotel"` from "van call 17:30 from the
      hotel", which is the glossary word leaking into data that M2-04 saw once and did not see on its
      re-run; a third sighting. And the sender's signature became a Venue contact: the
      `From:` header naming Nell Okafor at `gunbun.example` produced a `venue_person` for Nell
      alongside the Marisol Vance the email actually names as the site contact. **Both reproduced on
      the replay**, against a differently-populated tour, which makes them stable enough to be eval
      cases rather than one-offs — and the Nell row landed with a null `role` where Marisol's says
      "site contact", so the model itself had nothing to say about what she is.
      _Review triage (PR #50)._ Ten findings, nine acted on, one rejected with a reason. Four were
      code and the rest were sentences.
      **The headline measurement was made against code one commit older than the PR, and the entry
      said it had been verified.** This entry claimed `created_by` was "verified in the database —
      the Source from the browser carries `Rae Okafor`, the two from the probe script carry null",
      and the database said otherwise: there was one probe Source, not two, and the Source from the
      browser happy path — the one whose `model_call` row carries the 8,042/642/7,853ms this entry
      quoted — carried **null**. It predated `createTextSource` taking a `createdBy` at all. The two
      rows that did carry a Person were the two runs that _failed_. Nothing was wrong with the code;
      the sentence was invented, which is the born-false shape on a claim whose whole content is
      "this was checked". Fixed by `supabase db reset`, a fresh invite, and replaying the entire
      happy path against HEAD — which is why every number above changed.
      **A justification comment that a reviewer disproved with one request.**
      `changeset-list.ts` said `changeset_item(status)` was used rather than an aggregate "because
      PostgREST's `count` would answer only the first" of the two numbers wanted. It answers both:
      aliased embeds carry independent filters, so
      `total:changeset_item(count),open:changeset_item(count)&open.status=eq.proposed` returns them
      from one request and transfers no item rows. The implementation stayed and the reason was
      rewritten to the true and smaller one — the rule for "undecided" is written once in TypeScript
      beside the type that defines it — with the aggregate named as the move if either bound stops
      holding. **Not rewritten during triage**, deliberately: a working query replaced because its
      comment was wrong is how one round becomes four.
      **`/chat` had no error boundary, and it is the longer-exposure of the two write screens.**
      `useActionState` has no rejection path, so a dispatch that never reaches the server surfaces at
      the nearest boundary — and `src/app/day/[id]/edit/error.tsx` was the only one in the app, its
      own doc block admitting "every other screen is still unguarded". A paste holds the connection
      for the eight seconds an extraction takes and up to the sixty the deadline allows, on the
      connection docs/adr/0004 is about. `src/app/chat/error.tsx` is that file's shape, with one
      difference that is the whole point: it must not claim the text was lost **or** that it was
      saved, because a boundary cannot know which of the three writes it came after — so it points at
      the still-to-decide list instead of guessing, and offers no retry.
      **The box was seeded empty, which breaks the one path it claims to support.** `useState("")`
      plus a render-phase sync guarded on `answered !== state`: on a _first_ render of a mounted
      component those are the same object and the sync is skipped by design. That first render is
      exactly the no-JavaScript submission — the form posts for real, Next re-renders with a non-idle
      state — so the notice would have appeared over an empty box on the connection progressive
      enhancement exists for. Seeded from the state now.
      **An in-flight edit was silently replaced.** The textarea stayed editable during the wait and
      the failure path wrote back the _submitted_ string, so a reader who spotted a truncated line
      during the eight seconds and fixed it lost the fix when the gateway refused. `readOnly` while
      pending, not `disabled`, so the text stays selectable.
      **The cap dropped exactly the rows the list exists for.** `limit 5` on `created_at desc` puts
      the _oldest_ abandoned queue off the bottom first, and that is the one somebody has forgotten —
      a silent cap on this list is worse than on an ordinary one. It asks for `limit + 1` now and
      says when there are older ones.
      **A blip told a tour admin something false about their own access.** `canAdminTour` returned
      `false` on any RPC error, on `canAdminDay`'s fail-closed reasoning — and the two screens are not
      in the same position: `canAdminDay` false sends a reader to a Day Sheet and asserts nothing,
      while this screen _renders_ and what it rendered was "only a tour admin can add an email to this
      tour". Three answers now. `unknown` withholds the box exactly as `no` does, and says the check
      did not come back rather than saying who you are.
      **The two empty states disagreed about the tab bar.** `/`'s renders none — "the tabs are
      navigation, and there is nowhere to navigate" — and `/chat`'s rendered one, so a Person on no
      Tour could tap DAYS and land somewhere with no way back but the browser. `/chat` follows the
      existing rule.
      **Four sentences elsewhere that the diff could not show**, which is the widening grep's known
      blind spot arriving on files the diff _did_ touch: AGENTS.md's list of primitives in
      `src/components/` did not gain `PastedAt` when this PR moved it there; `PastedAt`'s own doc
      still named one screen; `tour-chrome.tsx` still said it was "kept here beside the screen that
      uses it" with two screens using it; and `sw.js`'s new paste-box bullet said `/chat`'s "whole
      content is one control", which stopped being true in the same commit that added the
      still-to-decide list.
      **Rejected, with a reason.** `TourTab` admits `"people"`, which no screen can pass, and the
      suggestion was to narrow it. It is derived from the `TABS` array with `as const` rather than
      written out, which is the "a rule, not a list" shape this repo prefers everywhere else — a
      hand-narrowed union is a second copy of the tab list that nothing keeps in step, and the cost of
      the third value is that a screen could name a tab with no `href`, which draws it dim exactly as
      it draws today.
      **Carried from M2-05 and M2-06 to M2-13, which closed it: `day.date` was unvalidated on the
      review screen.**
      Untouched here, and this task is what made it reachable — a person can paste "move it to next
      Tuesday" without a probe script.
- [x] **M2-08** Drop an image as a Source — vision extraction.
      The bucket, the signed read and `createFileSource` are M2-02 and this is what gives them a
      caller. `extract.ts` refused an image Source by name and now reads one.
      **The one design decision is that the ceiling is the model's, not the bucket's.** M2-02 left
      "what the browser should refuse before sending" open. The answer is `MAX_IMAGE_BYTES`, 3.5 MB,
      and it is derived rather than chosen: Claude states its per-image limit in **base64**, at 10 MB
      on the Claude API directly and **5 MB on Amazon Bedrock and Google Cloud** — and the gateway
      routes across a model's providers on its own, which M2-10 watched it do, so the number that has
      to hold is the strictest. Base64 costs four bytes for three, so 5 MB encoded is 3.75 MB of
      file. The bucket's 10 MiB is a different job — what a stranger with a session may push into
      storage — and leaving the app's ceiling at it would admit files that upload, store, and can
      never be extracted. That is the HEIC failure applied to size, arriving as a failed model call
      instead of a refusal at the door.
      **It costs less than the number reads.** The migration that made the bucket puts a phone
      photograph of a printed itinerary at two to five megabytes, so this refuses the top of that
      range — and what it refuses is bytes rather than detail, because an image is scaled to at most
      2,576 pixels on the long edge before it is read. The refusal says so, and says a screenshot
      reads just as well. **Nothing resizes to make that automatic**: a Source is kept verbatim
      (M2-01), and a photograph this app re-encoded is not the evidence an approver is checking a
      proposal against (ADR 0003).
      **HEIC is refused and named**, which is M2-02's third open decision. It is what an iPhone
      photograph is, so the generic "that isn't an image this can read" reads as a bug in the app
      rather than as something the reader can act on — `checkUpload` gives it its own answer and the
      sentence names Settings › Camera › Formats › Most Compatible. Converting in the browser and
      widening both lists were the alternatives; both were rejected for the verbatim rule above.
      **UNVERIFIED: whether an iPhone hands a web form HEIC at all**, or converts on the way — no
      iPhone was involved in any of this, and the refusal is what happens if it does.
      **`src/lib/tour/upload.ts` is new and is `paste.ts`'s argument for a file.** Not `server-only`,
      because three callers need it and two of them cannot import `source.ts`: the control in the
      browser builds its `accept` and refuses a file against the same list and number the Server
      Function does, and `extract.ts` needs the bucket name while still running under plain `node` in
      `probe:eval`. So `SOURCE_BUCKET`, `sourceObjectPath`, `SOURCE_MIME_TYPES` and
      `sourceKindForMimeType` moved there out of `source.ts`, which keeps the write.
      **The browser's copy of the check is not a courtesy, which is the difference from
      `checkPaste`.** `experimental.serverActions.bodySizeLimit` is set from `MAX_IMAGE_BYTES` in
      `next.config.ts` — derived, not typed out twice — so a form posting a file past the ceiling is
      refused by the framework before `readSource` runs, and that arrives at the error boundary as
      "something went wrong" rather than as a sentence about the photograph. The box refuses it where
      the reader is; `readSource` refuses it again for a POST that did not come through the box; the
      bucket refuses it for anything past that.
      **The signed URL is gone from the whole app**, which is M2-02's first deferral and the reason
      this task touched `/sources`. `/sources/[id]/file` is a Route Handler — the first in this app —
      that reads the row under the reader's session and streams the object through. It cannot expire
      while somebody reads the page, it puts nothing bearer-shaped in the HTML, and it carries
      `source.label` as the filename, which `createSignedUrls` structurally could not: that call
      takes one `download` for a whole batch. `signedSourceUrl` and `SIGNED_URL_SECONDS` were deleted
      rather than left with no caller. Two mechanisms for one job would have been worse than either.
      **Three refusals and a fourth that is not this app's.** `sourceObject` answers `found`,
      `missing` or `failed`, and the route turns them into 200, 404 and **503** — not 404 on a failed
      read, because telling somebody a Source is gone when the round trip merely blipped is the
      confident wrong answer. A non-uuid id is `22P02` and is `missing`, since it will fail
      identically forever. `src/proxy.ts` answers a signed-out request with its own 307 before any of
      this runs.
      **The content type is narrowed on the way out, and that is the security line.** This is the one
      route serving bytes somebody else uploaded from this app's own origin, so the type comes off
      the row through `sourceKindForMimeType` — five strings, none of them `image/svg+xml` or
      `text/html` — and anything else is served as `application/octet-stream`. `nosniff` is already
      global. The filename is RFC 6266-escaped rather than interpolated, because a label is a string
      a browser handed us and a quote in one is a response header the reader wrote.
      **The prompt gained a picture section, unconditionally, and the reason is the cache.** These
      instructions plus the schema are the cached prefix M2-12 measured; the prefix is global, so two
      variants would be two prefixes and every email extraction would pay a cache write it does not
      today. The section says to read only what is legibly written, to leave a field out where a
      digit is ambiguous or a line runs off the edge, and not to propose anything from what is
      incidentally in the picture.
      **The bytes go to the model, not a URL.** The AI SDK would accept a URL and let the provider
      fetch it, which for this bucket means minting a signed URL and handing a bearer token for an
      admin-only object to a third party — and it could not work anyway, because the bucket is
      private. `extract.ts` downloads through the reader's own client, so the storage policy answers
      exactly as it does for every other read.
      _Measured against `npm run build && npx next start`_, on the local stack with the day-sheet
      fixture, using a rendered "running order" for **Fri 4 Sep · Alder Creek** — a Day the seed
      has with no Events on it. One press produced **10 items and nothing refused**: every clock time
      right, `set` on the set and `van_call` on the van call and `kind` left out of the other seven,
      `location` split out of two lines, the Day resolved to 4 Sep rather than invented, the site
      contact created as a Person and linked to the Venue through `item/0`. The meter row:
      **10,018 input, 919 output, 11,214 ms**, `status = ok` — against a text extraction's ~7,900
      input, so the picture cost about 2,200 tokens, which is what 1000×1350 works out to in visual
      tokens. `cache_write_tokens` was 5,268 on that call; **the difference from M2-12's 4,657 is not
      this task's to claim** — M2-14 and M2-15 both edited the prompt in between, and the section
      added here is about 165 tokens by character count.
      The file route: **200 `image/png`, `content-disposition: inline; filename="advance.png";
filename*=UTF-8''advance.png`, `cache-control: private, no-store`, 111,896 bytes** — byte-identical
      to the file on disk — with a uuid that is not there and a non-uuid both **404**, and signed out
      **307**. Read with a session cookie rebuilt outside the browser; AGENTS.md says how, because
      browser automation refuses to hand back response headers.
      The box: the picker and a simulated drop both attach, and all four refusals fire before
      anything is sent and clear the input behind them — HEIC by name, 4.0 MB against 3.5, a PDF, and
      a zero-byte file. Both-at-once is said live while both are on screen and again by the server.
      **Two things the browser found that reading could not.**
      **A `Content-Security-Policy` set on a Route Handler's `Response` never reached the browser** —
      the catch-all `headers()` entry in `next.config.ts` replaced it with `frame-ancestors 'none'`.
      A second, more specific entry for `/sources/:id/file` serves all three directives, and the
      route now says where its CSP lives. In AGENTS.md, because the failure is silent and the header
      that survives looks deliberate.
      **React resets an uncontrolled form field when a Server Function answers**, so after any
      refusal the file input was empty while the chip on screen still named a file — a screen
      contradicting itself, and pressing again would have read the textarea instead. The chip is
      cleared in the same render-phase sync that refills the text. **This is also the measurement
      that settles a claim `source-box.tsx` has carried as `UNVERIFIED` since M2-07**: React does
      reset the form, which is why being controlled is what refills the box rather than a preference
      about character counts. A file input cannot be controlled, so it is the one place the reset is
      observable.
      **`probe:storage` stays out of CI, and the half that could move did.** It needs a claimed
      account and a live stack; `ci.yml` runs `probe:dates` and `probe:repair`, which need neither,
      and standing up auth, PostgREST and storage in the App job to run one probe is a lot of minutes
      for a check nothing else needs. What the probe structurally **could not** assert is now in
      `supabase/tests/rls.sql`, which does run on every pull request: the bucket's
      `allowed_mime_types` and `file_size_limit` against literals, so widening the list in a migration
      fails CI. That is the direction that matters — the four image types are exactly the four the
      model reads, so a fifth is a Source that stores and can never be extracted. Driven rather than
      assumed: against a list with `image/heic` added, the suite reports `refused / inserted` and
      fails. **What is still asserted by nothing** is a widening of `SOURCE_MIME_TYPES` in TypeScript
      with no migration behind it, whose symptom is an upload the bucket refuses — a visible failure
      rather than a quiet one.
      Deliberately absent. **No clipboard paste of an image** — ⌘V of a screenshot into the box is
      the obvious next affordance and the artboard says "drop", not "paste an image"; the picker is
      what a phone needs and the drop is what a desk needs, and a third path is a third thing to
      verify. **No resize, no HEIC conversion**, argued above. **No progress bar on the upload**:
      3.5 MB is the ceiling and the button already says READING for the eleven seconds that follow.
      **No PDF**, which is M2-09 — the picker's `accept` is built by filtering `SOURCE_MIME_TYPES` to
      the image kinds, so that filter is the line that changes, and `sourceAsPrompt` refuses a PDF by
      name in the meantime. **No eval case for an image**, because `probe:eval` replays text through
      `extractChangeset` and an image case needs a fixture object in the bucket plus a claimed
      account — real work, and M2-10's instrument is the right place for it rather than this one.
      _Review triage (PR #61)._ Eleven findings, ten fixed, one split — the narrow half fixed and the
      rest carried to M2-09. None rejected. Every mechanism was reproduced before it was believed.
      **The service worker stored the private file, under a comment in this same PR saying it could
      not.** `NEVER_STORED` held `/^\/sources\/?$/`, which does not match `/sources/<id>/file` — and
      both links to the route are `target="_blank"`, so they are top-level **navigations**, which is
      exactly what `fromNetworkFirst` caches. The comment reasoned about the `<img>`, which really
      does fall through to the network uncached, and stopped there. `Cache-Control: private,
no-store` says nothing to the Cache Storage API, so an admin pressing OPEN THE FILE put an
      admin-only photograph into a browser profile to be served back offline with no policy
      consulted. One regex, and both comments now say what was measured. **This is the born-false
      shape on a claim whose whole content is "this is safe"**, written in the same breath as the
      route.
      **`required={!attached}` made a file-only submit impossible before hydration.** `attached`
      comes from state the browser sets, so the server always renders `required` — measured, `GET
/chat` returns `<textarea name="text" rows="12" required="" …>` every time. On the connection the
      `<form action>` exists for, picking a photograph and pressing the button got "Please fill out
      this field" over an empty box. The attribute is gone; `readSource` already answers an empty
      submission with a sentence naming both ways in.
      **A multi-file drop posted every file and checked the first.** Assigning the `DataTransfer`'s
      own `FileList` puts all of them on the input — `multiple` does not filter the setter, measured
      in Chrome 149 — so three 1.5 MB photos posted 4.5 MB while the chip named one, meeting
      `bodySizeLimit` at the framework edge, which is the failure the browser-side check exists to
      prevent. Refused with a sentence rather than trimmed to the first: a Source is one thing, and
      which one was theirs to choose.
      **`sourceAsPrompt` handed the model whatever string was on the row**, where the file route
      narrows the same column through `sourceKindForMimeType` before putting it on `content-type`.
      An asymmetry rather than a hole, and the fix is one guard: a row stored as something no vision
      call reads now fails by name before the download, instead of as an opaque provider rejection
      on a call already paid for in latency. Driven — a row flipped to `application/pdf` throws
      `is stored as application/pdf, which no vision call can read`.
      **Carried to M2-09: nothing checks that the content type is true of the bytes.** Storage
      validates the _declared_ type and does not sniff, so a `.HEIC` renamed `.png` is waved through
      the picker, `checkUpload`, the bucket and the row, and fails at the provider — the precise
      shape the HEIC decision above says must not happen after the upload. Reading the magic number
      before the upload is what would settle it, and that is a new mechanism rather than a corrected
      line. M2-09 inherits the same gap for PDFs and is where both belong.
      **Two stale sentences in the storage migration, and the grep's known blind spot is why.**
      It still said everything is "reached by a signed URL minted for a reader the policies below
      have already admitted", and still pointed at `src/lib/tour/source.ts` for `sourceObjectPath`.
      The widening grep filters any file the diff touched, and this PR had touched that file one
      comment lower down — the caveat AGENTS.md states, biting on the first PR after it was written.
      Both corrected in place.
      **Four smaller ones.** `encodeURIComponent` is not an RFC 5987 `ext-value` — it leaves `'`,
      `(`, `)`, `!` and `*` raw, so `O'Brien (final).png` put an apostrophe inside the value after
      the two delimiters; not exploitable, and the comment claimed RFC escaping, so the encoding was
      made true rather than the comment made vaguer. The `frame-ancestors` doc block in
      `next.config.ts` had been orphaned onto the new `experimental` key and was moved back.
      `source-list.ts` said `sourceObject` was "the fourth `from("source")` in `src/`" when the grep
      it invites returns seven call sites — it is the fourth _read_, which is a claim shaped as
      mechanically checkable that the mechanical check contradicted. And the probe's new step built
      a path inline instead of calling `sourceObjectPath`, which is the exact born-false bug that
      function exists because of.
      **One accessibility fix.** The `sr-only` file input keeps focus once a file is attached, and
      its `<label>` is only rendered while nothing is — so it was a control announced as nothing.
      Named on the element.
      **It shipped with the paste box broken, and that is the defect worth reading this entry for.**
      An empty file input does not arrive at a Server Function as "a `File` with an empty name and
      zero bytes", which is what the comment beside the guard said and what the guard tested. It
      arrives as a **`File` named `"blob"`** with zero bytes — `"blob" !== ""`, so every submission
      looked like it carried a file, and pasting an email answered "One at a time: this reads either
      the text or the image" with no image on the form. Reported from production. Measured on a
      production build by logging the part inside `readSource`:
      `{"isFile":true,"name":"blob","size":0,"type":"application/octet-stream"}` — the placeholder
      `FormData` gives a `Blob` appended without a filename, which is what React's Server Function
      encoding round-trips an empty file input into. The guard asks the **size** now, which is the
      reader's own question rather than a fact about how React serializes a form.
      **The shape is the one this repo keeps paying for**: a sentence about behaviour outside its own
      file, written in the same breath as the code, asserting something nobody had run. Every
      measurement in this task was taken with a file attached, so the path with _no_ file — the
      primary one, the reason the screen exists — was the one nothing exercised. **Nothing asserts it
      now either**: there is no harness here that POSTs to a Server Function, so the replacement is
      the measurement in the comment, not a check.
      Fixed in PR #63, off `main` rather than folded into M2-09's open PR, so a production outage did
      not wait on a review of an unrelated change.
      _Review triage (PR #63)._ Five findings, all acted on, none rejected. **A stray probe script
      was committed with the fix** — a session helper that mints the reader's session cookie, named
      for M2-09 and referenced by nothing, with a `data.session!` that would have printed a
      well-formed cookie carrying no session at all. Removed rather than documented: it belongs to
      whoever needs it next. **The replacement comment was over-broad in the same way as the one it
      replaced**, asserting the `"blob"` name where the form has two submission paths that disagree —
      a native no-JS submit sends `filename=""`. Re-measured by parsing all four wire shapes through
      `Response.formData()`, and the table is now in the comment and in AGENTS.md; the fix was right
      for all four either way, which is the point of asking the size. **And a zero-byte file
      submitted alongside text is no longer refused as a pair** — it writes the text and ignores the
      file, reachable without JavaScript only. Kept rather than fixed, because an empty file carries
      no Source and so there was never a second thing to read, and said out loud on `ONE_AT_A_TIME`
      and `uploadMessage`, which a review found still claiming otherwise. Both of those are the
      widening grep's known blind spot again: `source-state.ts` was not in the diff.
      **Not pushed to production**, because nothing in this task is a migration: the bucket, its
      policies and its limits went out with M2-02 and are unchanged, and the only SQL edited here is
      `rls.sql`, which is a test. The comment in `20260826120000_source_storage.sql` that said the
      HEIC decision was M2-08's was updated in place to say what M2-08 decided — a comment, not a
      schema change, which is the same call M2-10 made about a dated line in an applied migration.
- [x] **M2-09** Drop a PDF as a Source.
      The picker offers all five content types now — `ACCEPTED_MIME_TYPES` replaced
      `IMAGE_MIME_TYPES`, which was the filter this entry said would change — `checkUpload` has a
      second ceiling, and `sourceAsPrompt` sends a PDF as the same file part it sends an image as.
      **The three questions handed here, answered.**
      **The bytes are checked against the declaration, in `createFileSource`.** `sniffMimeType`
      reads the first bytes and `checkBytes` compares them, so a HEIC renamed `.png` is refused
      before anything is uploaded and gets the sentence naming HEIC rather than a generic one.
      Measured on the real screen against a production build: a 4 KB file with `ftypheic` at offset 4
      and a `.png` name attached cleanly, and pressing READ THIS came back with "That's a HEIC photo,
      which this can't read", no `source` row and no object. **It needed a fourth answer from
      `createFileSource`**, because `refused` renders as "this tour isn't yours to add to" — a
      sentence about permission for a file that was simply wrong. `FileSourceCreation` is
      `SourceCreation` plus `unreadable`, carrying the same `UploadProblem` the box would have shown.
      **`inline`, and the sandbox was measured and does not do what the comment said.** In Chrome
      149, serving one 20 KB PDF and one HTML page from the same local server under the identical
      `frame-ancestors 'none'; default-src 'none'; sandbox`: the HTML document reads `origin` as
      `"null"` and its inline `<script>` does not run, and the PDF reads the real origin with
      `document.contentType` of `application/pdf` and Chrome's viewer instantiated. **CSP `sandbox`
      is not applied to a PDF at all**, so M2-08's "the one that will still hold when M2-09 serves a
      PDF" was born false — written a milestone before anything could run it. `inline` stays anyway,
      and the argument is that `attachment` moves the file rather than making it safer: the bytes
      land on a disk and open in Preview or Acrobat, which read more of a PDF than Chrome's viewer
      does, under no policy of ours. What actually holds is PDFium's script engine not being the web
      platform's, plus `nosniff` and a closed content-type list. In AGENTS.md with the measurement,
      **including that a screenshot cannot settle it** — the tooling's capture of a PDF tab is blank
      grey with or without a CSP, because it does not capture plugin content, and the DOM is what
      answers.
      **`MAX_PDF_BYTES` is 8 MB and is a second constant for a second reason.** An image is bounded
      per image in base64 (5 MB on the strictest provider); a PDF is bounded by the whole request, at
      32 MB on the Claude API, **20 MB on Bedrock and 30 MB on Google Cloud** — so 20 MB is what has
      to hold, and 8 MB of file is 10.7 MB encoded with room for the context. `bodySizeLimit` is
      derived from this one now rather than from `MAX_IMAGE_BYTES`, **which is a behaviour change
      worth naming**: an oversized image used to meet the framework and now reaches `readSource` and
      gets a sentence about itself, which is the better failure and is why the re-check there is not
      decoration.
      **What is not bounded is pages, and that is the one place the door-not-the-provider rule is
      knowingly broken.** Claude reads at most 600 pages a request, or 100 under a 1M context, and
      the documentation warns a dense document fills the context before either — every page is read
      as text _and_ as an image, at 1,500–3,000 text tokens plus the image cost. Counting them means
      parsing the PDF, and this app carries no parser; a page-count guard is M2-18. So a
      long document is refused by the provider after the upload, which is exactly the shape the HEIC
      and byte-ceiling decisions exist to avoid, and it is a gap rather than a decision that it does
      not matter. Also unenforced: a password-protected PDF, which the documentation refuses and
      nothing here detects.
      _Measured end to end, one run each, on the same advance as text and as a one-page PDF._ Text:
      4 items, 8,567 input tokens, 5.8s. PDF: 6 items, 10,160 input tokens, 8.8s — the same core
      proposals plus a load-out time and the accommodation booking, so a page costs roughly 1,600
      input tokens over its own text and three seconds. One run each and the model is not
      deterministic (M2-04), so that is a cost measurement and **not** a claim that a PDF extracts
      better. The 60-second deadline in `readSource` did not move: 8.8s for one page is well inside
      it, and a twenty-page advance is the shape that would test it and was not measured.
      _Measured on the real screens_, production build, signed in as the seeded Tour admin.
      `/chat` says CHOOSE AN IMAGE OR PDF, takes `advance.pdf`, shows the chip at 20 KB with the
      textarea read-only, and redirects to a Changeset of 6. The review pane draws the PDF branch —
      "This source is a PDF… Open it in a tab to read it beside these changes" — and the route serves
      it back with `content-type: application/pdf`, `content-disposition: inline` carrying the
      filename, `cache-control: private, no-store` and all 20,427 bytes unchanged. `/sources` lists
      it as `PDF · Rae Okafor`, added.
      **A PDF is not drawn in the review pane, which M2-09 decided rather than deferred.** An
      `<object>` needs `frame-ancestors` relaxed from `'none'` — a defence M1c-07 put there for
      clickjacking and nothing to do with Sources — and the measurement above says the `sandbox` that
      would sit under such a frame does not apply to a PDF, so the viewer would run with this app's
      origin around it. What a reader loses is the side by side; twenty pages do not fit in a
      448-pixel rail anyway. The argument is on the branch.
      **Three small things found while driving it.** The review pane said "pasted" over a filename
      and now says "added", which is `PastedAt`'s own prop being passed at last; `/chat`'s still-to-
      decide list did the same and now carries `source.kind` for that one word. And a PDF takes
      `MailIcon` — the artboard's Source mark — because `src/app/icons.tsx` is traced from the
      artboards and none draws a document, which is the call `/sources` already made.
      **The widening grep earned its place.** Widening what a Source may be falsified two sentences
      outside the diff: `paste.ts` said the file half of the browser check "is not a courtesy"
      because `bodySizeLimit` came from `MAX_IMAGE_BYTES`, and `rls.sql` explained the bucket's size
      limit against that one constant when there are two. Both corrected in place.
      _Review triage (PR #62)._ Six findings, five fixed, one accepted and recorded. None rejected,
      and no correctness defect in the shipped behaviour — the PDF path, the byte sniff, the two
      ceilings and the CSP change all do what the diff says.
      **Three stale sentences, two of them in files the widening grep cannot reach.** The
      `MAX_IMAGE_BYTES` docblock still ended "`bodySizeLimit` is set from this number, so the
      framework's own ceiling and this one cannot drift apart" — false as of this task, in the
      constant's own docblock, which is the one place a grep filtered on changed files can never
      help. `source.ts` still said the browser refuses against `MAX_IMAGE_BYTES` where it now
      refuses against `maxBytesForKind`. And `probe-storage.mts` cross-referenced "the loop in
      section 1" where section 1 has two loops and the second asserts the opposite.
      **`checkBytes` could not answer `empty`**, though its docstring said it answered
      `checkUpload`'s questions in `checkUpload`'s words. Reproduced against the checked-in module:
      zero bytes sniff as nothing, fall to the disagreement branch, and come back "That file's name
      says one thing and its contents say another" — false about an empty file and useless advice
      for one. Unreachable from `/chat`, reachable from every other caller of `createFileSource`,
      which is what that function is for. A guard, and an assertion in the probe.
      **The claim that an oversized image now gets a sentence about itself was true only in a range,
      and unmeasured.** Both measured on a production build by attaching a file without dispatching
      `change`, so the browser's own check never runs: **5 MB** reaches `readSource` and comes back
      "That image is 5.0 MB, and the most one can be is 3.5 MB…"; **9 MB** never reaches it and
      `/chat`'s error boundary renders instead, which is honest and says nothing about the size. The
      four places that carried the claim now carry the range, and `next.config.ts` carries the
      measurement.
      **Accepted: raising `bodySizeLimit` doubled what a signed-out caller can make this process
      buffer.** It is global rather than per action, and Next parses the body before any of our code
      — so moving `requireSignedInPerson` earlier does not help, which is the tempting wrong fix.
      Named on the config entry and recorded as **M2-19**, because the honest scope is that this app
      rate-limits nothing anywhere rather than that this one number is wrong.
      **No migration, so nothing was pushed to production.** The bucket has taken `application/pdf`
      since M2-02 and its limits are unchanged; `supabase db diff` is empty and the generated types
      are current. `rls.sql` 152 read + 173 write, `constraints.sql` 103, `probe:storage` 46 (18
      new), `probe:dates` 47, `probe:repair` 14, build clean, `npm audit` 0. **M2-08's entry records
      171 writes and the file gives 173 unchanged** — re-run on a clean checkout of its own merge
      commit to be sure, so that number was mis-transcribed rather than moved by anything here.
- [x] **M2-10** Extraction eval set — eight real emails with expected output, so changes to the
      prompt are measurable rather than vibes. `npm run probe:eval`.
      **Eight cases, three runs each, and the repetition is the point rather than thoroughness.**
      (Nine cases and five runs since M2-14, which also added the invariant assertions that decide a
      case on every run rather than on the majority. The reasoning below is unchanged and is why
      more than one run is taken at all.)
      M2-04 measured the reason in this codebase rather than in general: two phoners "from the hotel"
      became `location: "Hotel"` on one call and resolved correctly to `"Riverbend Cottage Inn"` on the
      next, with nothing changed in between. So a case is only a result when it has run more than
      once, the verdict is the majority of the runs that answered, and `--runs 1` reports and
      **refuses to conclude** — it exits 0 whatever the lines say.
      **Graded assertions, not exact matches, and mostly negative.** A Changeset is a union of
      proposed operations whose order carries no meaning beyond apply order, and half the fields are
      free text nobody can predict; exact-matching the JSON would fail on every rewording and say
      nothing about the errors that matter. ADR 0003 is about quiet errors, so the load-bearing
      assertions are `createsNo` and `leavesAlone` — "the set time moved" coming back as a second set
      beside the first is invisible to any check that only asks whether the right things are present.
      **Not in CI, and that is the same call `probe:dates` makes in the other direction.** That one
      gates the App job because it is free and needs nothing; this spends money per run and CI has no
      gateway credential by design (production authenticates by OIDC and the key is the laptop's). A
      check that spends on every pull request is a check somebody turns off.
      **Grounded on `supabase/fixtures/day-sheet.sql`, asserted as a precondition before a penny is
      spent.** ADR 0003 says an empty database flatters extraction badly, and every expectation names
      a record that fixture pins — so against a bare seed `set-time-moves` cannot pass however well
      the model behaves, and the report would be confident nonsense that cost about a dollar.
      `requireFixture`
      asks the _grounding index_ rather than the tables, so a record present in the database and
      missing from the context fails it too. Reused rather than given an eval fixture of its own,
      because a second fixture is a second thing to keep in step; the coupling is named in the file.
      **`EXTRACTION_MODEL` changed from `anthropic/claude-opus-5` to `anthropic/claude-opus-4.8`, and
      this task is where that happened for a reason that had nothing to do with extraction.** The
      gateway refused opus-5 on **53 of 57 requests over 19 minutes**, never twice in a row. It is
      not the key ($0.26 of $20, `/v1/credits` 200), not the burst rate, and not the provider —
      `status.claude.com` reported no incident and `vercel ai-gateway models endpoints` reported
      98.7–100% uptime on all four of opus-5's providers at the same moment. **The 429 body carries
      the diagnosis**: `totalProviderAttemptCount: 0`, so the gateway declined before contacting
      anybody, and forcing `providerOptions: {gateway: {only: ["anthropic"]}}` changed the resolved
      provider and nothing else. `opus-4.8` answered **8 of 8** in the same minutes, at **the same
      $5/$25 per MTok**, so nothing downstream had to be re-derived and M2-11's recorded rates stay
      correct. AGENTS.md has the measurement; **UNVERIFIED there and here: why the gateway refuses.**
      **One file was deliberately not rewritten and one had to be.** The `model_call` migration says
      "as of 2026-08-24" and then the old model and its rates, which is a dated statement that is
      still true, in a migration already applied to production — editing it to look current would
      falsify the date. **Twenty lines above it, the same file named the old model as the one in use
      "today", with no date at all**, which that argument does not cover and which a review caught by
      running the widening grep against the merge base. Corrected rather than defended: an undated
      "today" is the staleness AGENTS.md names, and a comment is not a schema change. M2-04's entry above records what M2-04 did and gets a cross-reference rather
      than a rewrite. The live pointer is the AGENTS.md environment table.
      **What the model change costs is unmeasured extraction quality, which is exactly why it landed
      here.** A different model is a different proposal and ADR 0003 exists because the wrong ones
      read plausibly. The instrument for judging that arrived in the same task, so the baseline below
      is on the model the product actually runs.
      _Measured_ — three full passes, 8 × 3, on `opus-4.8` against the day-sheet fixture. The third
      was taken after review, on the shipped instrument, and it changed the headline.
      **Per case across all three passes**, 9 runs each: `set-time-moves` 9/9, `person-not-on-file`
      9/9, `nothing-changed` 9/9, `day-with-no-schedule` 9/9, `sender-is-not-a-contact` 9/9,
      `person-already-on-file` 8/9, `hotel-word-leak` 8/9, `day-that-is-not-on-the-tour` 7/9.
      A pass measured **185,787 input and 3,661 output tokens, $1.00** at $5 and $25 per MTok — read
      off the meter rather than estimated. The one dollar thirty an earlier draft carried in three
      places was a guess the run itself contradicted.
      **The cache figure is 0 on every call and null on none of them**, which is M2-11's finding
      still standing and the next task's whole subject. The report now says how many runs reported it
      (24 of 24) rather than summing with `?? 0`, because that could not tell a measured zero from a
      row nobody read — and the meter's own migration is explicit about why it writes null.
      **The `"Hotel"` leak reproduced on the ninth run, and that is the most useful thing in this
      entry.** Both known gaps were promoted to ordinary cases on 6 of 6 across two passes. The third
      pass came back 2/3 on `hotel-word-leak`, with `location` set to the literal word again — so the
      behaviour is rarer on this model, not gone, and **the sentence this entry carried saying
      "neither behaviour reproduced" was false when written and is removed.** It is the file's own
      rule turned on its author: a case is only a result when it has run more than once, and six is
      still a small number. It stays an ordinary case rather than reverting to `known`, because
      something appearing one time in nine is not a gap this repo has failed to fix; the majority rule
      keeps the suite green and the instability flag says the runs disagree. **M2-14 measured that
      rate properly at twenty runs a side and it is 4 or 5 in 20, not 1 in 9** — so the sentence
      above is right about the mechanism keeping it green and wrong about the number, which is the
      fifth instance of this entry's own headline finding. The case carries the corrected figure.
      **Three headline revisions in one task, all in the same direction — concluding early from too
      few runs.** The eval's own subject matter, arrived at from the inside.
      **Two cases are unstable, and they differ in cause and in rate.** Roughly one run in four of
      `day-that-is-not-on-the-tour` invents **both a Day and an Event for the 8th** — a date the Tour
      does not have — while the rest correctly propose nothing. That is the dangerous shape: it
      applies cleanly and puts a 21:30 set on a night that does not exist. `hotel-word-leak` is the
      other, at one in nine — **re-measured by M2-14 at a fifth to a quarter** — and is a wrong value
      rather than an invented record. The Day figure held up: M2-14 read it at 5 of 20 before fixing
      it.
      **Schema violations are a third thing and their rate is about the source, not the case name.**
      The first two passes put `person-already-on-file` at 3 `schema_violation` in 8 calls — about
      38%, and an earlier draft of this entry called it "one run in six" by computing it from a 3/3
      the same entry calls false two paragraphs down. Review found that by reconstructing the passes
      out of `model_call`, using the input token count as a per-case fingerprint, which works because
      the prompt is fixed per case and makes even swept Sources attributable. **The figure describes
      a source text that no longer exists**: that case's email was rewritten in triage to close a
      vacuous pass, and the new one returned 3/3 with no violations. So the honest statement is that
      this model produced unusable output at a measurable rate on one particular prompt, and the
      current set has not reproduced it.
      _Three defects in the harness, all found by running it rather than by reading it._
      **A case whose every call was refused was reported as a failing case.** `passes * 2 > runsMade`
      is false for 0/0, so a case the gateway never answered printed "1 case(s) failing" directly
      beneath the line saying two calls never answered. The per-run code drew the distinction
      carefully and the verdict threw it away — the same collapse M2-06's triage found between
      refused and failed in `applyChangeset`. There is a third outcome now, `no result`, and it exits
      non-zero without claiming anything about a prompt.
      **Schema violations were being retried into invisibility, and this one changed a number.** The
      harness retries a run whose call never answered — which is right, and is not "retrying until it
      likes the answer", because a run that answered is kept whatever it says. But it was classing
      `NoObjectGeneratedError` as _never answered_, so a model returning garbage one time in ten
      would have reported a clean sweep. A schema violation is the model failing at the job: it
      counts as a run and fails the case, because a proposal nobody can parse is one an approver
      never sees. Told apart by the SDK's own classes off `error.cause` rather than by matching
      message text. **The fix immediately earned itself** — `person-already-on-file` went from 3/3 to
      2/3 on the second pass, which was the true number for the source text it had then.
      **A case that could fail on correct behaviour, fixed before it contaminated anything.**
      `day-that-is-not-on-the-tour` originally required that something be _refused_. A model that
      proposes nothing at all is behaving correctly there, leaving `resolveProposals` nothing to
      refuse — so the case would have failed on the best possible outcome. It asserts only that
      nothing is created now, whichever route the model takes to not creating it. The refusal
      machinery is asserted deterministically and for nothing by `npm run probe:resolve`, which is
      where a claim about it belongs.
      **Confirmed by mutation rather than assumed.** Changing `set-time-moves` to expect a time the
      email does not contain gives `FAIL 0/2`, names the assertion that did not hold, and exits 1.
      Without that, a green report would assert nothing about the code under it — the hazard
      `probe:dates` was rebuilt for.
      **Handed on: the prompt cache, still untouched — _taken up by M2-12, which cached the
      global half and left the `context_built_at` move alone; see there for why._** `heading()` emits `context_built_at` near the
      top of the grounding block, so a per-call-unique byte sits ahead of the ~5,000 tokens of fixed
      JSON schema that dominate every request. Moving it down beside the Source makes everything
      above it a stable per-Tour prefix. This task deliberately did not do it: it is a prompt change,
      and the whole argument for building the instrument first is that a prompt change made without
      one is a guess. `cache_read_tokens` staying at zero across a pass is what would say it had not
      worked, and there are now three passes of baseline saying it is zero today, on every call and
      null on none.
      **Also handed on: the instabilities want more runs than three.** One in nine is not a number
      three runs can produce — `hotel-word-leak` looked clean for six runs and reproduced on the
      ninth — and every one of them was found by having passes to compare rather than by any single
      one. `--runs` takes an argument for this.
      _Review triage (PR #51)._ Seventeen findings, sixteen acted on, one rejected. Three were holes
      in the cases that let a broken pipeline score green, and the rest were claims.
      **The unhedged claim, and the review found it by checking the write-up against the database
      rather than against the prose.** It reconstructed both passes out of `model_call`, using the
      input token count as a per-case fingerprint, and showed that "roughly one run in six" was
      computed from a number this entry itself calls false. See the schema-violation paragraph above.
      **`day-with-no-schedule` never checked which Day the set landed on.** `resolveProposals`
      rewrites an existing-record handle to a uuid inside `proposed`, so a set created against the
      *2 Sep* Day resolves cleanly, applies cleanly, and satisfied both `kind` and `starts_at_local`
      — putting a 20:00 set on the wrong night, which is exactly the failure its sibling case's own
      text names. `day_id` is asserted now. It has been passing on the merits: 3/3 with the stronger
      assertion.
      **`person-already-on-file` passed vacuously.** Both assertions were true of an empty proposal
      list, so a total extraction failure scored a pass on the case whose entire subject is entity
      resolution. Its email now carries a change a correct extraction must act on.
      **`refused` was plumbed through the whole file and read by nothing**, which made `proposes(0)`
      half a claim: a run where the model invents five proposals and `resolveProposals` refuses every
      one has no items and passed — while `extractChangeset` writes them to `changeset.refused` and
      M2-05's screen shows them, so the approver is handed exactly the invented busywork the case
      exists to prevent. `refusesNothing` is the other half.
      **Four harness defects, each contained to one function.** No `abortSignal`, so an unattended
      pass had no upper bound on a single call — `extract.ts` takes one for exactly this reason and
      M2-07 passes one. The `broke` bucket was retrying calls that had already been *answered and
      billed*: `extractChangeset` re-throws a `writeChangeset` failure raw, so a transient PostgREST
      blip cost two more paid calls and then reported "NO ANSWER" about a model that answered three
      times — the refused/failed collapse running the other way, and this one spends money. `?? 0` on
      the cache figure could not tell a measured zero from a row nobody read, on the one number the
      next task is argued from. And an `unusable` run's tokens were never counted, though `extract.ts`
      preserves `usage` on that path precisely because a failed call is a paid call.
      **Two smaller ones.** A typo in one of several case ids ran the rest and reported green about a
      case that never existed; every named id is checked now. And `model_call`'s SELECT is gated on
      **organization** admin while its INSERT is gated on **tour** admin (M2-11, deliberately), so a
      `PROBE_EMAIL` who is one and not the other writes the meter, cannot read it back, and gets a
      report full of zeroes with no error. Latent — the seeded Person is both — and now logged.
      **Four sentences that were simply false, two of them added by this task's own corrections.**
      "The only check in this repo that costs money" — `scripts/probe-extract.mts` says "Costs a model
      call." in its second line and has since M2-04. "$1.30", in three places, against a measured
      $1.01. "The SDK's three retries" — `maxRetries` defaults to **2**, so three requests, and a
      reader sizing `ATTEMPTS_PER_RUN` against it computes twelve where there are nine. And the
      availability figure appeared as three different denominators across three files, which are
      nested windows on one run and said so nowhere.
      **Rejected, with a reason.** `nobodyWrites` is documented as containment and implemented as
      equality, so `"the hotel"`, `"Hotel lobby"` and `"Hotel (Riverbend Cottage Inn)"` all pass a guard
      whose case is about that word reaching data. `.includes` is not the fix: every target carries a
      free-text `notes`, and a correct quote of the source — "do them from the hotel" — would trip it,
      trading a miss for a false alarm on the one field a model is right to fill in. Kept as equality
      with the limit written into the docstring.
- [x] **M2-11** `model_call` — what each request to a model provider cost, kept.
      `20260824230000_model_call.sql`, written on every call whether or not it succeeded.
      **Why now, with no billing anywhere in sight.** A token count is not backfillable: a call that
      has already happened cannot be re-measured, and M2-04 shipped the first thing in this repo
      that costs money per invocation while returning `usage` to its caller and writing it nowhere.
      The window is before M2-05 and M2-07 put a chat box in front of it. It also earns its place
      without a price on anything — M2-10 needs exactly this row to tell "that prompt change made
      extraction worse" from "that prompt change made extraction more expensive", and neither half
      is answerable from a Changeset.
      **This is not a billing table and deliberately holds no plan, limit or entitlement check.**
      What that would take is in "Monetization, when it happens" under Parked, kept there rather
      than half-built here, because every one of those columns encodes a pricing decision nobody has
      made.
      **The meter is on the call and not on `changeset`**, for three reasons any one of which
      decides it. A Source can be extracted more than once — M2-01 refused `unique (source_id)` on
      `changeset` precisely so a re-run cannot overwrite a Changeset somebody already decided on, so
      calls outnumber Changesets by design. A failed call writes no Changeset at all, and those are
      the rows most worth having: a proposal that ran past `maxOutputTokens` was billed for all
      16,000 of them and produced nothing. And `changeset` cascades from `source`, so usage columns
      there would mean tidying an inbox erases what it cost.
      **Read by ORGANIZATION admin, where a Source is read by TOUR admin, and the two sit next to
      each other on purpose.** A Source is content — a forwarded email in full, carrying a
      guarantee and a promoter's mobile — which is why ADR 0003 keeps an admin on Tour A out of Tour
      B's advances. A `model_call` row is an invoice line with no tour content in it, and spending
      is the organisation's question. Asserted rather than claimed: the fixture admin reads **one
      Source and two model calls**, and those two numbers in `rls.sql`'s expectations table are the
      decision. Confirmed by falsification — flipping the 2 to a 1 fails the suite and exits
      non-zero.
      **Six token columns, not two, and all of them nullable.** They mirror `LanguageModelUsage` in
      `node_modules/ai/dist/index.d.ts` at ai@7.0.78, where `inputTokenDetails` carries
      `cacheReadTokens` and `cacheWriteTokens`. Cached input is priced an order of magnitude away
      from fresh input in both directions, so a single `input_tokens` figure cannot be turned into
      money once caching is on and cannot be split apart afterwards. Nullable because every field of
      that type is `number | undefined` — what a provider reports is the provider's business, and a
      `0` written where the gateway said nothing is a figure somebody has to explain later.
      **No `cost_micros` and no `rate_version`.** Money is reconstructible from `model`, the tokens
      and `created_at` for as long as the historical rate list survives, so the migration header
      writes today's rates down instead of adding columns nobody can fill in yet. Stamping a cost
      per row is right the moment anyone is charged, because a rate that changed must not silently
      reprice history.
      **`tour_id` is nullable and `on delete set null`**, unlike every other tour-scoped table here.
      A meter a delete can zero is not a meter. The insert policy requires a Tour, so null only ever
      arrives afterwards — both halves asserted, including that an admin cannot write a row naming
      no Tour.
      **No update grant and no delete grant, for either role.** A correction to a meter cannot be
      told apart from an erasure; the honest move is a second row. Stronger than `changeset`'s
      no-delete, which still grants update so a Changeset can be discarded.
      **Measured, not estimated.** One real extraction against the local stack:
      7,955 input, 589 output, 8,544 total, 8,428 ms, `status = 'ok'`, Changeset linked — about
      **5.5 cents** at the rates in the migration header. `status = 'ok'` is the only code path
      exercised end to end; the three failure statuses are asserted at the schema level by the
      fixture's `truncated` row and are not yet reproduced through `extractChangeset`.
      **Handed to whoever reads this table to decide anything, and it is the one that matters.**
      `authenticated` holds the insert grant, so the row is written by the same session client that
      made the call, which means an admin can insert `model_call` rows through PostgREST describing
      calls that never happened. Safe only while nothing reads the table to make a decision — today
      the forgery inflates a number the forger is the sole reader of. The moment a limit or a bill
      is computed from these rows the grant is wrong, and the write moves behind a trigger or a
      `security definer` function, exactly as `mark_day_viewed` did (M1c-09).
      **No `created_by`, and this is a decision rather than an omission — recorded here because
      PR #45's review raised it and the answer only lived in a merged PR comment.** `source`,
      `share_link` and `person_invite` all record who acted; `model_call` does not, on a table its
      own migration calls forgeable by the admin it would bill. Deliberate, for as long as the table
      gates nothing: an actor column would say who a row _claims_ to be from, which is a weaker fact
      than the row itself and reads as a stronger one. What decides it is that the column cannot be
      added later without lying — a backfill writes null over exactly the rows M2-11 exists to
      capture, which is the same "a call cannot be re-measured" argument that put this table in
      before anything needed it. So the honest reading is that both moves have a cost and the cheap
      one was taken. **Whoever moves the write behind a trigger or a `security definer` function —
      which is what reading this table to decide anything requires — adds `created_by` in the same
      migration**, because at that point the function knows the caller and the value stops being a
      claim. Doing it before then buys a column nobody can trust.
      **`no_cache_tokens` is deliberately absent and the migration says why in the wrong place.**
      `input_tokens` is inclusive of `cache_read_tokens` and `cache_write_tokens` — the AI SDK's
      `asLanguageModelUsage` sets it from `usage.inputTokens.total` — so fresh input is a
      subtraction, and anyone reconstructing money by multiplying `input_tokens` by the input rate
      overcharges every cached call. The migration comment calls the column "the obvious later fix"
      and ties it to no task, which is how a real hazard becomes nobody's. It is tied to the
      monetization block under Parked, beside `cost_micros` and `rate_version`, because that is who
      gets bitten: the value is derivable today and adding the column now would be a column M2-11
      cannot fill retroactively either.
      **It also cost a decision in `src/lib/supabase/types.ts`, made by the typecheck rather than by
      anyone remembering.** `model_call.source_id` made `_EveryProvenanceIsATarget` fail with no
      human in the loop; the answer is that a meter is not a record extracted out of an email, so it
      joins `changeset` in the exclusion. That is the second time that assertion has caught
      something (M1c-07 was the first).

- [x] **M2-12** Cache the stable half of the extraction prompt. One breakpoint in
      `src/lib/tour/extract.ts`.
      **Handed here by M2-11 and confirmed by M2-10's baseline**: `cache_read_tokens` was 0 on every
      one of 52 calls, and null on none of them, because nothing set `cache_control` at all. The
      prompt cache was not in play, not misconfigured.
      **What it buys, measured.** Anthropic caches by prefix in the order tools, then system, then
      messages, so a breakpoint at the end of the system message covers the eight-branch JSON schema
      too. Two consecutive calls on one Source: the first wrote `cache_write_tokens = 4657` and read
      0; the second read **4,657 of its 7,769 input tokens** and wrote 0. Sixty per cent of every
      request, and it is the sixty per cent that is byte-identical for everybody.
      **Whether the gateway forwards `providerOptions.anthropic` was the open question**, and it is
      not answerable from `@ai-sdk/gateway`, which passes provider options through opaquely. Those
      two rows are the answer. It also bounds the change: this survives a new `EXTRACTION_MODEL` only
      as far as the next model is an Anthropic one, and a non-Anthropic one would ignore the key
      silently rather than fail. `cache_read_tokens` returning to zero is what would say so, and
      `npm run probe:eval` **fails** on it — see below.
      **The check is an assertion now rather than a printed number, which is a review finding and a
      good one.** `providerOptions` is typed `Record<string, JSONObject>` the whole way down, and
      there is no `@ai-sdk/anthropic` installed to narrow against because the gateway is the
      provider — so misspelling `anthropic` or `cacheControl` compiles, lints, builds, and silently
      doubles the bill. Proved by mutation: one character (`anthropik`) passed `npm run typecheck`,
      passed lint, passed the build, and both eval runs still **passed on the merits**, because
      extraction works perfectly well uncached. The only thing that noticed was the new check, which
      exits 1 when more than one run answered and not one token came back from cache. More than one
      run, because the first call of a cold pass writes and reads nothing; and no threshold on how
      much, because that figure moves with the schema and the tour, and a check that guesses at a
      number fails on a good day.
      **`system` became `instructions`** on the way past, which AI SDK 7 renamed and which the
      bundled migration guide documents. Not cosmetic: a cache breakpoint attaches to a message, and
      a bare string has nowhere to put one.
      **The economics do not favour caching automatically, which is why this needed measuring rather
      than assuming.** Anthropic charges 1.25x to write an entry and 0.1x to read one. At 4,657
      cached of 7,769, a call that writes and is never read costs about **15% more**; the next call
      within the window costs about **54% less**. Break-even is under two calls.
      **What makes it a good bet is that the prefix is global rather than per-Tour.** It is the schema
      and the instructions, identical for every organization — so any two calls anywhere in the app
      within the window share it, not one tour manager pasting twice. More traffic makes it strictly
      better, and the downside is bounded at 15% of a four-cent call.
      **Measured over a full eval pass**: 24 calls, 185,787 input tokens, **111,768 read from cache,
      and zero written** — the entry from an earlier two-call check stayed warm for the whole pass,
      because Anthropic refreshes the window on a hit. A sustained run pays the write premium once
      and never again. **$0.53 against $1.03, about 49% cheaper.**
      **That 49% is measured on a workload that is not production's, and the headline should not be
      read as a production saving.** Twenty-four back-to-back eval calls keep one entry warm end to
      end because a read refreshes the five-minute window. A tour manager pasting an advance is one
      call, and the next one is very often more than five minutes later — which is the **+15%
      write-premium arm**, not the −54% arm. Nobody has measured the real interval between pastes,
      because until M2-07 there was no way to make one. What bounds the downside is the globality
      argument: the prefix is shared across organizations, so the window has every user in it rather
      than one.
      **Not evaluated, and the obvious next question: the one-hour cache.** Anthropic offers a longer
      window at 2x to write and the same 0.1x to read, which is the variant suited to a sporadic
      workload — break-even around 2.1 calls an hour rather than 1.28 in five minutes. Left alone
      deliberately: adding a second unmeasured variable to the PR that measured the first is how one
      round becomes four, and `probe:eval` can answer it in one pass whenever somebody wants it.
      **A quality scare that turned out to be noise, and the way it was settled is the point.** The
      cached pass returned `day-that-is-not-on-the-tour` at 1/3 where three earlier passes had it at
      2/3, 3/3, 2/3, and a first controlled comparison read **9/9 cache off against 7/9 cache on** —
      which looks like a regression in the one case whose failure mode is the dangerous kind, a Day
      and an Event invented for a date the Tour does not have. Doubling both arms settled it:
      **15/18 off against 14/18 on**, the second cache-off set landing 6/9. No difference. Caching is
      semantically transparent here, the case is unstable at roughly one run in four, and the first
      comparison was a good streak against a bad one.
      That is the fourth time in two tasks that a conclusion drawn from a single small sample was
      wrong, and the first time the doubling happened before the claim rather than after it. The
      instrument M2-10 built is what made a $0.45 answer available to a question that would otherwise
      have been settled by argument.
      _Review triage (PR #52)._ Seven findings, seven acted on, none rejected. **No correctness bug** —
      the review verified all three claims it was pointed at: `instructions` as a `SystemModelMessage`
      is right for AI SDK 7 (the SDK's own doc comment names caching as the reason it accepts one),
      the cost arithmetic is right to the cent, and the cached prefix really is global — `INSTRUCTIONS`
      is module-level literals and the zod schema is static over static `COLUMNS`, with every
      tour-specific byte in the user message after the breakpoint. It also confirmed
      `input_tokens` is inclusive of the cache columns two independent ways, which is what the
      subtraction in this entry rests on.
      **The finding worth the round is that nothing asserted any of it**, covered above: a printed
      number where the data for a real check was already in hand.
      **Three sentences outside the diff that this change falsified**, all found by the widening grep
      pinned to the merge base rather than to `main`. `probe-eval.mts` still told the next person a
      pass costs $1.01, which is the header that exists to say what running it costs and was 2x high
      the moment this merged. The `model_call` migration sent a reader to M2-10 as the owner of the
      prompt change, which M2-10 explicitly declined and handed on. And AGENTS.md's "roughly 360
      extractions" at a single per-call price is now a range, because a cold call and a warm one differ by nearly half.
      **Two claims in this task's own comments that overstated what was measured.** "60% of every
      request is now cached" — the cached region is a fixed 4,657 tokens and the denominator is not
      fixed, so on the sixty-date run this file's own header posits it is under a quarter. And the
      note at the top of `extract.ts` had put the schema at "roughly 5,000" tokens by subtraction, a
      figure that had quietly swallowed the Source text; measuring the prefix at 4,657 makes it
      ~3,700.
      **One unverified behaviour claim, now measured.** "A non-Anthropic model would ignore it
      silently rather than fail" is the half of that paragraph telling the next person a model swap
      is safe, and it was asserted from structure. `google/gemini-2.5-flash-lite`, handed this exact
      `providerOptions`, answered normally with no error — so a swap degrades to uncached and keeps
      working.
      **And the entry was in the wrong place.** Inserted between M2-10 and M2-11, in a file where
      every other entry is in ID order. Moved.
      **Deliberately not done: moving `context_built_at`.** M2-10 handed over a second breakpoint —
      the grounding block would become a stable per-Tour prefix if `heading()` stopped emitting a
      per-call-unique timestamp near the top of it. Worth roughly 1,700 more tokens a call. Not
      taken here for three reasons: it is per-Tour where this one is global, it is a **prompt**
      change where this one is not, and the model reading "today" before the data it dates has a
      real argument for its current position. It is now cheap to evaluate rather than argue about,
      which it was not before M2-10.
      _Verified on production after merge, which is where M2-14 and M2-15 below came from._
      Production had never had a paste through it — `source`, `changeset` and `model_call` were all
      at zero — so this was the first real extraction on the deployed path, and the first on
      `opus-4.8` anywhere but a probe. One advance email for the 2 Sep Big Sur Day. **The
      `model_call` row reads `anthropic/claude-opus-4.8`, `cache_write_tokens = 4657`,
      `cache_read_tokens = 0`** — the identical 4,657 measured locally, cold-written on the first
      call. So the gateway forwards `providerOptions.anthropic` on the **OIDC** path too, not only
      the API-key one, which this task measured but could not have shown for production. 6,796 input
      and 859 output tokens. **A cold call of this size costs about $0.061**, not the ~$0.049
      AGENTS.md quotes generically — that figure is for a different token count and the review caught
      it being carried across. At $5/MTok in and $25/MTok out with Anthropic's 1.25x write premium,
      and `input_tokens` inclusive of the cached region: (6796−4657)×$5 + 4657×$6.25 + 859×$25 per
      MTok = $0.061. Sanity check on the direction — the uncached equivalent is $0.0555, and this
      entry says a cold call runs ~15% _above_ uncached, so any figure below that is impossible.
      **What it also did was find two defects the eval set cannot see**, both recorded as M2-14 and
      M2-15. Neither is about caching. **The first draft of this paragraph said the eval never
      exercises the `create` path, and that is false** — `day-with-no-schedule` grades against the
      empty 4 Sep Sonoma Day and asserts a created Event on it, as do `person-not-on-file` and
      `sender-is-not-a-contact`. It also contradicted M2-14 thirty lines below, which gives the
      correct diagnosis and measures against that very Day. Acting on the wrong sentence would mean
      adding a case that already exists.
      **The true statement is narrower and is M2-14's**: no case is a _full running order_, so the
      many-Events-at-once create is unexercised, and that is the shape where `kind` goes wrong. The
      generalisable half is about volume rather than about creates — a case with one created Event
      cannot show a defect that only appears when five are proposed together.
      **Nothing was written to the Tour, and the Source has since been deleted.** The Changeset was
      never approved, so no Tour table ever carried its provenance — checked, zero referencing rows
      on all eight targets — and deleting the Source cascaded the Changeset and its seven items.
      Production is back to the bare seed it was before: 8 Days, 0 Events, 1 Person, 5 Venues.
      **The `model_call` row survives the delete, and that is the schema doing the right thing on
      purpose.** `model_call.source_id` is `on delete set null` where `changeset.source_id` is
      `on delete cascade`, so removing the content keeps the measurement and clears only the link to
      it. That is M2-11's "a call that has happened cannot be re-measured" holding up against the
      first real deletion, rather than being a sentence nobody had tested. The figures quoted above
      are read from that row and are still readable.

- [x] **M2-13** Validate `day.date` on the review screen. A third matcher in `renderValue`, and a
      decision about what a calendar date may look like.
      **Carried three times without an ID, which is why it had one** — M2-05 recorded it, M2-06
      recorded it as "more pointed than before", M2-07 recorded it again. Three carries is how
      something becomes nobody's.
      **What was wrong.** `renderValue` in `src/lib/tour/changeset-review.ts` had exactly two
      matchers, `DATE_TIME_COLUMNS` and `WALL_TIME_COLUMNS`, and both are time-shaped; `day.date` was
      in neither, so it fell through to plain text. (An earlier draft of this entry said the two
      matchers were "times and uuids", which is wrong and would send the implementer looking for
      something that is not there — uuid rendering is `renderReference`, a different function reached
      by a different branch in the caller. The "third matcher" count was right; the description of
      the first two was not.)
      **Two failure modes, and the dangerous one is not the one this was filed under.** Re-measured
      on the local stack, whose `DateStyle` is `ISO, MDY`: `next Tuesday` is rejected outright,
      `Sep 4 2026` parses correctly to `2026-09-04`, `2026-9-4` also parses correctly, and
      **`04/09/2026` parses to `2026-04-09`** — nine April. The loud mode is prose: it reaches
      `jsonb_populate_record` in `public.apply_changeset`, which refuses it, and there is no
      `exception` handler, so the whole transaction aborts and every other item in the queue goes
      with it. The silent one is an ambiguous date that parses — `04/09/2026` is the ordinary way a
      European promoter writes 4 September and Postgres stores 9 April without complaint. That
      applies cleanly onto the wrong day, which is ADR 0003's exact shape. **An earlier draft said
      "not a silent bad write", which was wrong**, and a screen built to that sentence would have
      caught only "next Tuesday".
      **The decision: `YYYY-MM-DD` and nothing else, narrower than Postgres on purpose.**
      `parseCalendarDate` is the third matcher and it was already written — it takes that shape only
      and rejects the rollovers `Date.UTC` waves through. "Would Postgres take it" is the obvious
      rule and is the wrong one, because Postgres takes the value that does the damage. So
      `Sep 4 2026` is declined even though Postgres reads it correctly, and **`2026-9-4` is a known
      false decline**: stored correctly by Postgres, refused here, costing an amber chip on a value
      the model is told not to produce. That is the price of the rule and it is written down beside
      it rather than discovered later. A stored value never takes the decline — PostgREST serialises
      a `date` column as `YYYY-MM-DD`, which is what `dateLabel` and every date on the Day Sheet
      already rest on.
      **The second decision, which the task did not ask for and is the one that catches the
      remaining failure: the value renders as `Fri 4 Sep 2026`, not as the ISO echoed back.** The
      matcher closes `04/09/2026`; it cannot close a date that is well-formed and simply wrong, and
      `2026-04-09` for a 4 September show is exactly that. A weekday is what a reader checks against
      the email open beside them and a bare `2026-04-09` is not. `design/Changeset.dc.html` writes
      dates this way throughout — including in the mono face at line 87 — so `date`'s place in
      `MONO_COLUMNS` stands. `calendarDateLabel` in `dates.ts` is the new formatter; the year is
      there because a proposal is not necessarily in the tour's year, where the screens drawing dates
      out of the database say `Wed 2 Sep` and the page supplies the year.
      **One column, checked rather than assumed.** `information_schema` returns exactly three `date`
      columns in `public` — `day.date`, `tour.starts_on`, `tour.ends_on` — and `tour` is not a
      `changeset_target`, so nothing can propose to the other two. `date` is not a column name on any
      of the other seven targets, so the bare name in `CALENDAR_DATE_COLUMNS` is unambiguous.
      **A caveat naming both failure modes, not the one that prompted it.** The amber chip needed a
      sentence, and the first draft asserted `04/09/2026 is stored as 9 April` as though it described
      the value — which reads as a lie under `next Tuesday`. It is quoted as an example now, and the
      refusal half is named alongside it, because a flagged value is either one and the sentence
      cannot tell which.
      **Eleven cases in `npm run probe:dates`, and the branch was deleted to check they fail.** Ten
      of the eleven fail without it and the eleventh — a date on `notes` — correctly does not. That
      check is this repo's standing answer to a probe that re-implements what it tests: PR #47's
      review found the previous version passing 13 of 13 against a `renderValue` with its date-time
      branch removed.
      **The widening is `parseCalendarDate`'s, and this entry said it was safe, and it was not.**
      It gained a caller passing model-written text where every previous caller passed a `date`
      column — the `wallTimeLabel` hazard AGENTS.md names — and the first draft here reasoned from
      the anchored pattern to "nothing was latent". PR #57's review found the counter-example:
      JavaScript has a year zero and Postgres does not, so `0000-01-01` passed every check in that
      function and rendered as a clean `Sat 1 Jan 1` for a value `select '0000-01-01'::date` refuses
      with `date/time field value out of range`. Unreachable while every caller passed a column
      Postgres could not have put a year zero in; live the moment a model could type one. The fix is
      a bound in `parseCalendarDate` and a probe case, because AGENTS.md asks for a check rather
      than a comment — and the lesson is that "I reasoned about the pattern" is not the same
      evidence as "I ran the values", which is what the widening rule has been saying all along.
      **Eight further findings from that review, triaged.** Two were code and are fixed. **An empty
      string on a temporal column rendered as `cleared` in ordinary ink with no caveat** — nothing
      prunes `""` between the model and `proposed` (bare `z.string()`, and `resolveProposals` tests
      a required column with `=== undefined`), `renderValue` returned null before reaching any
      matcher, and `describeItem`'s `?? "cleared"` fallback drew the English word for a value
      `jsonb_populate_record` refuses outright. It now reads `(empty)` and is flagged, on all seven
      temporal columns rather than on `date` alone, because the mechanism and the abort are
      identical on the other six. **And the caveat asserted a dichotomy this screen's own cases
      falsify**: it told the approver a flagged value is either refused or stored as a different
      day, when `Sep 4 2026` and `2026-9-4` are both declined here and both stored correctly — so on
      the documented false decline it argued for rejecting a good proposal. It explains the rule now
      instead of classifying the value.
      **Two were prose asserting the wrong mechanism, which is the bug this repo keeps finding.**
      `npm run probe:dates` said `2026-02-31` is a day "Postgres rolls into 3 March" — measured,
      Postgres refuses it with `date/time field value out of range`; the 3 March rollover is
      `Date.UTC`'s, correctly attributed in `dates.ts` and miscopied into the probe, in the one file
      whose purpose is asserting rather than claiming. Fixed there and in the pre-existing twin on
      `check_in_local` that it was copied from. And the comment defending `Fri 4 Sep 2026` cited
      `design/Changeset.dc.html` for the whole format when no date on that artboard carries a year —
      the artboard's authority covers weekday-day-month and the mono face, and the year is this
      screen's own decision. Both now say which.
      **Four were rejected with reasons.** The card's headline says `Fri 4 Sep` where the field says
      `Fri 4 Sep 2026`: making them agree means either the year on every date label in the app or a
      second formatter for one card, and the headline names a record while the field is the value
      under scrutiny. A create whose date will not parse is headlined with the raw string: that is
      what was proposed, sitting directly above an amber row and a caveat, and inventing a name for
      a record that has none is worse. `0001-01-01` renders its year as `1` because `Intl` drops
      leading zeros — true, and a tour in year 1 is not a case this app has. The plural branch in
      the date caveat is unreachable while `CALENDAR_DATE_COLUMNS` has one member: kept for symmetry
      with `unreadableTimes` beside it, since the set is a list and lists here grow.
      **The diff did not grow in shape between rounds**, which is the PR #47 tell AGENTS.md names:
      every fix corrected a line or a sentence, and none of them redesigned the matcher.

- [x] **M2-14** Extraction proposes records the Tour cannot have. Two behaviours, one prompt, one
      instrument.
      **The instrument was the task, and the entry named the wrong half of it.** This opened saying
      the run count was the first decision to make, because the `kind` behaviour at about 7% is
      invisible to three runs. That is true and it is not the blocker. `probe-eval.mts` judged a case
      on `passes * 2 > runsMade`, and **a majority cannot be lost by a behaviour that occurs on a
      quarter of runs at any run count** — `--runs 50` reports it green exactly as `--runs 3` does.
      So raising the number sharpens an estimate nothing reads and leaves the verdict untouched.
      Measured, and this is the whole argument in two lines: `day-that-is-not-on-the-tour` scored
      **15/20** and `running-order` **18/20** before the fix, both comfortable majorities, both
      reporting `pass`, while violating their invariants on 5 and 2 runs.
      **So assertions have two kinds now.** An `Assertion` carries an optional `never`, and
      `never(...)` in `eval-cases.ts` marks one: a single answered run that violates it fails the
      case, whatever the others said. Everything else keeps the majority rule. The two answer
      different questions — "does the model usually resolve the right venue" is a tendency and one
      bad roll is not news; "does the model ever invent a Day the Tour does not have" is not.
      `hotel-word-leak` had been saying this from the other side since M2-10: its own case text
      credits the majority rule with keeping it green.
      **`DEFAULT_RUNS` went 3 → 5, and the honest part is the footer rather than the number.** No
      affordable default measures a rare defect: five runs cost about a dollar for the whole set and
      bound a clean invariant below roughly 45%. The report now prints the rule of three on every
      run — zero occurrences in N runs is consistent with any rate under about 3/N — so a page of
      ticks says what it could not have seen instead of reading as proof. At the old default that
      sentence reads "cannot bound below 100%", which is the correct verdict on every clean report
      this harness has ever produced.
      **The invented Day: 5 of 20 before, 0 of 20 after, and 0 of 20 again after the review triage
      edited the prompt a second time.** A 25% rate producing zero in twenty runs has probability
      0.3%, so this one is established.
      **`kind`: 2 of 20 before, 0 of 40 after**, and the second twenty was run precisely because the
      first was not a result. Zero in 20 is consistent with the 10% the before-runs measured; zero in
      40 puts it under about 7%. A further 0 of 20 after the triage's prompt edits, counted
      separately rather than pooled with the 40 — a different prompt is a different measurement. The entry's inherited figure of 1 in 14 came from an ad-hoc run
      against a different Day and is superseded by the case's own numbers.
      **The fourth mechanism, which this entry did not have and which is probably the largest.** It
      named three contributors for `kind` and none for the invented Day — but the prompt _taught_
      Day creation. `INSTRUCTIONS` carried a "# a new Day needs three things" section on how to
      create one, and the worked example for forward references was a booking whose `item/1` created
      the Day. The model inventing a Day for the 8th was the prompt working as written. Both are
      gone: a "# the Tour's dates are not yours to change" section says never to create a Day and
      names the failure — not the Day, not the Event hung off it, and above all not that Event moved
      onto some other Day so it has somewhere to go — and the example now creates an Accommodation.
      **Mechanism 2 was weaker than stated and is deliberately not fixed.** The entry said the
      grounding context never demonstrates `kind` absent, so the null convention is invisible.
      `HOW_TO_READ` in `grounding.ts` already states it in words: "A field that is missing from a
      line has no value on that record." So the convention is stated and merely not exemplified, and
      the fix on offer — making `field()` emit empty pairs — would spend a token on every empty
      field of every row, forever, to re-say a sentence already in the prompt. The two that were
      fixed are cheap by comparison: `EVENT_KIND` gained a `.describe()` saying absent is the normal
      answer, and `kind` got its own prompt section explaining that it decides one thing, whether the
      Day Sheet prints the line orange, so five orange lines destroy the only signal the mark
      carries.
      **`REQUIRED_ON_CREATE.day` stays**, and the split is deliberate: the prompt is where the policy
      lives and the resolver is where the table's floor lives. A guard that only holds while the
      prompt is obeyed is not a guard.
      **Prompt edits cost a re-cache and not an ongoing increase**, which is worth knowing before
      flinching at one. M2-12's breakpoint sits at the end of `INSTRUCTIONS`, so a change re-writes
      that prefix once — the full-set pass after this read 226,035 of 365,130 input tokens from
      cache, in line with before.
      **No collateral damage: nine cases, five runs each, all passing.**
      **And a fifth wrong conclusion from a small sample, found inside the case that warns about
      them.** `hotel-word-leak` reported 3/5 on that pass against its recorded 8 of 9, which is a
      plausible-looking regression and a specific suspect — the rewritten example is the sentence
      containing the word "hotel", in the case about that word reaching data. Measured rather than
      argued, twenty runs each side of the change: **4 of 20 before, 5 of 20 after.** One run apart,
      so nothing regressed; what is wrong is the recorded figure. The rate is a fifth to a quarter
      rather than a ninth, and the nine-run estimate that said otherwise is corrected in the case.
      It stays a tendency: writing the literal word into `location` is wrong, visible, and rejected
      by the approver the design puts in the loop, which is not what `never` is for.
      **A third measurement, from the triage, closes the question of whether the prompt's own use of
      the word is the cause: it is not.** The review found the instructions saying "Say Accommodation
      and not Hotel" and then writing "hotel" twice, and one of the two had to be edited anyway for a
      missing `day_id`, so both went. The word is now absent from `INSTRUCTIONS` entirely and the
      case reads **3 of 20** — against 4 before M2-14 and 5 after it, three figures a run or two
      apart and none of them distinguishable from the others. So the leak comes from somewhere that
      is not the prompt's vocabulary, it is the worst-behaved case in the set at one in five to one
      in seven, and M2-17 owns finding out why.
      **Handed on: three enums still carry no description.** `DAY_TYPE`, `TRAVEL_MODE` and
      `VISIBILITY` are bare `z.enum()`, and `visibility` decides whether a record is staff-only, so
      it is at least as unguessable as `kind` was. Left alone on purpose — describing three more
      enums in the change that measures `kind` is how a before-and-after stops meaning anything. It
      is cheap now that the set has invariants and a running-order case to hang it off.
      **Also handed on: the prompt contradicts its own glossary.** It says "Say Accommodation and not
      Hotel" and then writes "hotel" twice, once in the resolve-don't-duplicate paragraph and once in
      the forward-reference example. Not touched here for the same reason as the enums — it is an
      unmeasured prompt change, and the measurement above says the current wording is not what makes
      `hotel-word-leak` fail at a quarter. It belongs with whatever takes that case on.

- [x] **M2-15** Extraction returns unparseable output on about one call in five. Decide whether
      that is a retry, a repair, or a prompt fix.
      **A repair: `repairDoubleEncodedProposals` in `src/lib/tour/extract.ts`.** One layer of double
      encoding unwrapped inside the `catch` that was already there, handed to the same
      `PROPOSALS.safeParse` the SDK ran, and reported as a fifth `model_call` status so the rate
      stays countable. A retry spends a second call to re-answer a question already answered
      correctly, doubles the wait on a screen somebody is watching, and rolls the same dice again. A
      prompt change cannot reach zero, costs the cached prefix M2-12 measured, and asks the model to
      stop doing something it is not doing deliberately. This costs nothing, runs in microseconds and
      is exact.
      **Reproduced, and the raw text is exactly what this entry predicted.**
      `{"items":"{\"items\":[\n  {\"target\":\"person\", …"`, `finishReason: "stop"`, 2,316 output
      tokens, 6,050 characters, unwrapping to **27 proposals that validate against `PROPOSALS`
      untouched**. Envelope, not comprehension, confirmed on the artifact rather than from the error
      message.
      **What did not survive is the rate, and the top line of this entry should never have been a
      percentage.** Four sources against the same Tour, same prompt, same model, counted by
      `model_call.status`:

  | source                                 | output tokens | violations  |
  | -------------------------------------- | ------------- | ----------- |
  | M2-12's, now deleted                   | ~450          | **4 of 18** |
  | a plain running order, 10–12 proposals | ~860          | **0 of 18** |
  | a full advance, 23–27 proposals        | ~2,400        | **1 of 18** |
  | a two-city advance, 38–41 proposals    | ~3,700        | **4 of 10** |

  Nought to forty per cent, and **not monotonic in size** — the smallest answers of the four
  failed at 22%. The first draft of this paragraph said volume was the driver, which fits the
  middle two rows and the last one and flatly contradicts the first. It is not established what
  the driver is. It also does not need to be, and that is an argument _for_ the repair rather
  than a gap in it: a prompt fix would have to be graded against a rate that moves by a factor of
  seven between payloads, which is not a measurement anyone can afford to take. The repair is
  indifferent to the rate.
  **The 4-of-10 batch is the one worth reading**, because it is where the money is: those are
  38-item Changesets, the largest and most useful extractions this app produces, and before this
  change four of ten of them reached the reader as M2-07's `not-read` state having been paid for
  in full. All four now write their Changeset — 38, 39, 38 and 41 items, refusals in the same
  range as the six clean runs beside them, and 3,091 to 3,786 output tokens recorded against each
  because `NoObjectGeneratedError` carries its own usage.
  **The meter cannot tell you what a past failure looked like, which is why this had to be
  re-reproduced from scratch.** M2-12's four `schema_violation` rows are still on the local stack
  and still say what they cost, but `source_id` is null — the Source was swept — and no column
  ever held the response. M2-11's "a call that has happened cannot be re-measured" holds for
  money and does not hold for shape. Not worth a column: storing model output would put an
  unreviewed paste in a table nothing filters. Worth knowing before planning a session around
  diagnosing an old row.
  **You cannot provoke it on demand, so the check is built round a capture.** Two calls whose
  Source text ended in an explicit instruction to serialise the envelope to a string and return
  that both came back with a correct envelope — the schema wins over the paste, which is
  reassuring about the paste box and unhelpful here. The verbatim failing response is checked in
  at `scripts/fixtures/m2-15-double-encoded-response.txt` and `npm run probe:repair` asserts
  against it in CI beside `probe:dates`: fourteen cases, no database, no network, no model call.
  **Eleven are refusals**, because the risk in this function is not that today's unwrap is wrong —
  it is that somebody later swaps the validation for a cast and an extraction starts proposing
  whatever the model emitted. Falsified the way `probe-dates.mts` says to: replacing
  `PROPOSALS.safeParse` with `unwrapped as Proposals` turns four cases red — the bare inner array,
  an unknown `target`, a `proposed` naming `organization_id`, and an extra key on the inner
  envelope.
  **Four, not eleven, and the file said eleven until PR #55's review counted them.** The other
  seven refusals return null on the shape test before any validation is reached, so they survive
  the cast — they guard a different regression and are worth having, but "every negative case fails
  the moment the validation stops being real" was a claim about this file written without running
  the thing it describes. The two files carrying it are the two whose whole purpose is
  non-vacuity, which is the joke. Both now name the four.
  **Not provider routing, which was the first hypothesis and is worth recording as dead.**
  `providerMetadata.gateway.routing` was read on every call of one batch: the gateway routed
  between `anthropic` and `claudeaws` inside a single run of eight and both returned clean
  envelopes. What the failing call was routed to is unknown and stayed unknown — **the error
  carries `response`, `text`, `usage` and `finishReason` and does not carry `providerMetadata`**,
  so the field M2-10 leans on to diagnose a 429 is not available on this one.
  **The fifth status is the point of the task, not bookkeeping.** M2-15 exists because
  `schema_violation` rows were countable; a repair reporting `ok` deletes the only evidence that
  the model is still doing this, and the next person to ask "how often, and has it got worse?"
  pays for the answer again. `select status, count(*) from public.model_call group by 1` is the
  instrument. A status rather than a boolean beside `ok`, so the values stay mutually exclusive
  and no row says `error` and `repaired` at once; and `model_call_changeset_only_when_ok` had to
  be widened to admit it, since a repaired call does produce a Changeset. `constraints.sql`
  asserts both directions of that CHECK.
  **Two things about the migration that will cost somebody an hour**, both now in AGENTS.md.
  Adding an enum value and using it in a CHECK cannot be one file — measured, `supabase migration
up --local` refuses the lot with `55P04 unsafe use of new value "repaired"`, naming the CHECK.
  And PostgREST accepts the new value with no schema reload, checked by inserting a `repaired`
  row through the session client rather than assumed, because `recordModelCall` swallows its own
  failures by construction (M2-11) and a rejection there would have surfaced as a meter that
  quietly stopped counting.
  **Both were pushed to production ahead of the merge, deliberately.** The migration is
  backward-compatible with the code already deployed, where the reverse order is not: `main` ships
  on merge, so app code that writes `repaired` against the four-value enum would have lost exactly
  the rows this task added them for. Verified on production rather than assumed — five labels with
  `repaired` second, the widened CHECK, both versions in `schema_migrations`, and the one existing
  `model_call` row untouched. PostgREST there was already serving all five, read out of its OpenAPI
  document, so the no-reload finding holds on the deployed stack and not only locally.
  **What this does not fix, and it is the half of the original cost that survives.** An
  unrepairable failure still shows M2-07's `not-read` state with no explanation of why, and still
  leaves a duplicate `source` row for the same text on every retry. Both were listed here as the
  real cost and both are still true; this removes the case that was producing them most often,
  not the handling. If either earns a task it is a screen change and belongs with M2-07's
  successors, not here.
  **What the harness already got right stayed load-bearing.** M2-10 made
  `NoObjectGeneratedError` count as a run that failed rather than as a call that never answered.
  Without that this would report as a clean sweep — which is exactly what it did before that fix,
  and is how it stayed invisible until a production paste found it.
  _Review triage (PR #55)._ Twelve findings, eleven acted on, one rejected. **No runtime
  correctness bug**, and the review verified the safety argument rather than taking it: it ran the
  falsification itself, and probed the repair with triple encoding, trailing garbage, `__proto__`
  smuggling and `items: "null"`, all refused.
  **One behaviour change came out of it.** The repair did not check the outer envelope for extra
  keys, so `{"items":"{\"items\":[]}","junk":1}` repaired where the SDK had rejected the identical
  response. The value was still schema-valid so nothing unsafe could reach an approver, but the
  probe had a case for a second key on the _inner_ envelope and none on the outer, which is the
  asymmetry that let it through. Now exactly one key, with a case for it.
  **The rest were claims, and three of them were mine about my own checks** — the vacuity count
  above, `ONE_ITEM` never being asserted to validate at all (so both load-bearing refusals could
  have gone quietly vacuous), and a doc comment naming `person/1` over an object with no such
  value. **A fourth was operational and is the one that would have cost a real afternoon**: no
  `if not exists` on the enum add, which with the two-file split leaves a widened enum and an
  unwidened CHECK reachable on a retried push — every repair then showing a Changeset while its
  meter row is silently refused. Fixed in the migration.
  **The rejected one.** The fixture was said to be 6,053 characters plus a trailing newline against
  this entry's 6,050. Measured: 6,050 characters, 6,054 bytes, no trailing newline — the gap is
  UTF-8 versus UTF-16 on the em-dashes, not a discrepancy. The figure stands.

- [x] **M2-17** The prompt's enums say nothing, and the prompt contradicts its own glossary. Two
      small prompt jobs that share an instrument, split out of M2-14 so each is measured.
      **Three enums carry no `.describe()`.** `DAY_TYPE`, `TRAVEL_MODE` and `VISIBILITY` in
      `src/lib/tour/extract.ts` are bare `z.enum()`, where `WALL_TIME` directly below them carries a
      description — so the enums as a class tell the model nothing beyond their values.
      **`visibility` is the one that matters**: it decides whether a record is readable by Tour
      admins only or by everyone on the Tour, which is at least as unguessable as `kind` was and has
      a worse failure — a hotel booking proposed `tour` when it should be `staff` is a disclosure,
      not a rendering bug. M2-14 fixed `kind` this way and measured 2 of 20 → 0 of 40, so the shape
      of the fix is known; what is not known is the rate for any of these three, and nothing in the
      eval set asserts `visibility` at all today.
      **Left out of M2-14 deliberately**, and the reason is the method rather than the effort:
      describing three more enums inside the change that measures `kind` is how a before-and-after
      stops meaning anything.
      **And the prompt tells the model to say Accommodation and not Hotel, then says "hotel".** It
      did so twice — once in the resolve-don't-duplicate paragraph, once in the forward-reference
      example — in a repo whose `hotel-word-leak` case exists because that word reaches data.
      **Both were fixed in M2-14's review triage** rather than here, because the example had to be
      edited anyway for a missing `day_id`, and re-measuring was cheaper than a half-fixed prompt.
      **So what this task inherits is the open question, not the edit**: `hotel-word-leak` reads 4, 5
      and 3 of 20 across the three prompts M2-14 measured, the last of them with the word "hotel"
      absent from the instructions altogether — three figures within two runs of each other, so
      removing it moved nothing measurable. The cause is somewhere else, and it is worth
      finding — a case failing one time in four is the worst-behaved thing in the set.
      **The instrument is ready**, which is most of why these are cheap now: invariant assertions,
      the exact-bound footer, and a running-order case to hang a `visibility` assertion off.
      **Done. The headline is a fact about the instrument rather than about either enum: a
      `.describe()` can stop the model doing something and cannot make it start.** M2-17 ran the
      `visibility` change in two halves against a new case, twenty calls, and the split is clean.
      The description alone — the one this entry was opened to write — moved **0 of 10 to 0 of 10**,
      with `visibility` absent on every record that can carry one both times — **20 of 20 across the
      10 runs**, not the thirty an earlier draft counted, since each run's third record is an
      `accommodation` and has no `visibility` column — and the input up for nothing.
      **The "424 tokens" this sentence used to give is wrong, and M2-25 measured the real one: 238.**
      Stated here as a measurement and it cannot have been one — 424 tokens for the 662 characters
      that are the entire difference between the two prompts is 1.56 characters a token, which no
      tokenizer does to English prose; 238 is 2.78 and is ordinary. Corrected at the point the
      number was made rather than only where it was quoted, because that is where a reader lands.
      Both raised by PR #67's review. Adding a `# who may read a booking or a flight` section to `INSTRUCTIONS` took
      the same case to **10 of 10**, and 4 of 5 more on the regression sweep, so 14 of 15 overall.
      **The reason is that `INSTRUCTIONS` outranks the schema, and it had a rule pointed straight at
      this**: "Never fill a field with a plausible value the Source does not contain". A field
      description is not where an exception to a prompt rule can be made — it reads like one and
      loses. `EVENT_KIND` looks like a counter-example and is not: `kind` was being filled in _too
      often_ and its description tells the model to leave it out, which is suppression. Nothing in
      this schema has ever been _started_ by a `.describe()`. Written up on `VISIBILITY` and pointed
      at from the `INSTRUCTIONS` docstring, because the next person to reach for a description will
      be looking at one of those two.
      **The tie-break that ships is a policy and was the user's call, not a derivation.** Where the
      Source does not say who may read a record — which is nearly every Source — the answer is
      `staff`, on both tables. It is not derivable from the schema, which says the opposite: both
      columns are `not null default 'tour'`, so the database's own answer to silence is to publish.
      The argument is the asymmetry ADR 0002 is built on — a record wrongly `staff` is a gap
      somebody reports, and a record wrongly readable is a disclosure nobody reports.
      **The version of that argument this entry shipped with said "and an admin opens it in one
      tap", and PR #65's review measured it false.** The STAFF ONLY toggle is booking-only _and_
      first-booking-only — `edit/page.tsx:117` sorts a Day's bookings and takes `[0]` — and nothing
      in `src/` writes `travel` at all, which is M2-22, added by this same task. So a Travel leg's
      visibility cannot be changed from any screen, in either direction. The tie-break survives and
      its reasoning changes: not "one error is cheaper to undo", because for Travel neither is, but
      "one error is worse". **The cost is now stated without the false comfort**: an extracted crew
      van run lands staff-only and stays there until somebody writes the screen M2-22 needs.
      `where-the-party-sleeps` asserts `staff` on a booking and on a Travel leg as two separate
      assertions precisely so the two can be moved apart if that is the wrong trade.
      **The review screen rendered it as the bare word `staff` in ordinary ink** — past tense since
      M2-24, which fixed it; the paragraph is kept because it is the finding, not the state.
      `renderValue` in `src/lib/tour/changeset-review.ts` had no branch for `visibility`, so a string
      that is not a time, a date or a reference fell through to `{ text: trimmed, mono }`. Legible
      and not wrong, and not the green STAFF ONLY badge the Day Sheet draws for the same fact — so
      the one field on the card whose wrong value is a disclosure read exactly like the free text
      beside it. (It said "renders" in the present, badged "checked rather than assumed", for as
      long as it took M2-24 to ship and PR #67's review to notice — the _gone stale_ half of the
      comment bug, in the file that describes it.) Cosmetic rather than a defect, and carried as
      **M2-24** rather than left as a sentence inside a finished task, which is where it sat until
      somebody asked whether the backlog had it.
      **Production had the defect live while this was being measured**, which is the corroboration
      the eval case cannot give: a booking applied at 19:51 on 2026-08-26 — The Kelp Line Hotel, Santa
      Cruz, confirmation code and all — carries no `visibility` on the item and is therefore `tour`,
      readable by everyone on the Tour. Read out of the deployed database rather than inferred. Three
      flight proposals from the same afternoon _do_ carry `visibility: staff` unprompted, and the
      difference is instructive: that Source is a personal itinerary naming a passenger and a seat,
      so it implies an answer, where six rooms and a van run do not. The eval case measures the
      silent Source on purpose, because that is the one that defaults to publishing.
      **`DAY_TYPE` is described and unmeasured; `TRAVEL_MODE` has an assertion riding on it.** This
      paragraph lumped the two together until PR #65's review separated them, and the correction went
      into `extract.ts` and not into this entry — so it stood here, stale, for exactly as long as it
      took somebody to ask whether the backlog had caught up. `where-the-party-sleeps` asserts
      `creates("travel", { mode: "drive", day_id: FIXTURE.sonomaDay })` against a Source reading
      "Van out of Redwood Hollow", which is the van-is-a-drive line that description draws — a
      **conjunction**, so the assertion cannot isolate `mode` even in principle. **Read back per
      record rather than off the report**, because `probe-eval.mts` scores a case with
      `held.every(Boolean)`, so its pass rate is six assertions at once: the ten surviving runs of
      the shipped prompt in `changeset_item.proposed` are `mode` = `drive` and `day_id` = the Sonoma
      Day on **10 of 10**. The earlier fifteen were swept by the next pass and survive only as a
      case rate of 14 of 15, which bounds this assertion at no worse and does not isolate it. A
      guard rather than a before-and-after, since no run was made against the bare enum.
      `DAY_TYPE` is asserted by nothing at all: no case in the set proposes a `day_type`, writing
      one would have cost another 20-run pass, and the budget was gone. Its description is ordinary
      definitional prose, so on the finding above it is as likely to be inert as the `visibility`
      one was on its own. Nothing here
      claims it moved anything.
      **The arm that would settle it was never run, and three comments in `extract.ts` said this
      entry carried its cost when it did not.** Those comments call it "the third arm" and it is a
      fourth: the three that ran are neither, the description alone, and the two together. That is
      the born-false shape, shipped by the task whose subject was born-false claims, and found by
      being asked rather than by any check. The un-run arm is the `# who may read a booking or a
flight` section **without** the `VISIBILITY` description, which is what would say whether that
      description does anything at all in combination — it is known inert alone (0 of 10) and
      unmeasured alongside the section. **10 calls, about $0.26**, against a key that now has $50
      rather than $0.23. Until somebody runs it, the shipped description is carried for its meaning
      and not for a measured effect. **M2-25 owns it**, rather than being left as a sentence in a
      finished entry — which is the mistake this paragraph is about.
      **The inherited open question is answered, and the answer was free.** `probe-eval.mts` sweeps
      its Sources at the _start_ of a pass, so M2-14's last twenty `hotel-word-leak` runs were still
      in the local database three sessions later. Reading them back rather than re-running them:
      **0 of 20 resolved "the hotel" to the Riverbend Cottage Inn.** Twelve left `location` out entirely,
      three wrote the word into `location` — the 3 of 20 the case reports — and five put "From the
      hotel" into `notes`, where `nobodyWrites` does not look because it compares by equality and
      its own docstring says so. So the case was never measuring the resolution its text is about;
      it was measuring which of two ways of not resolving the model happened to pick, and the word
      reached data on 8 runs of 20 rather than 3.
      **The mechanism is that nothing ever asked for the dereference.** `location` was a bare
      `z.string()`, and the only resolution rule in the instructions is about handles — "resolve it
      to that handle" — which `location` cannot hold, being free text on a table with no
      `accommodation_id`. Against that silence the model applied the rule it did have, the
      never-invent one, and either omitted the field or copied the Source's own word into it. Both
      are that rule being obeyed, which is why three prompts' worth of vocabulary edits moved
      nothing: the word was never the mechanism.
      **One sentence in `# referring to records` fixed it — and that edit shipped alongside the
      `event.location` description, so neither can be credited alone.** PR #65's review caught this
      attribution and `extract.ts` carries the caveat; it is repeated here because a reader of this
      paragraph is not reading that file. **The number that argues for the change is not the case's
      own.** Twenty runs after: **15 resolved to "Riverbend Cottage Inn"**, 4 left the
      field out, 1 wrote the word, 0 put it in `notes`. The leak went 3 of 20 to 1 of 20 — two runs
      apart and not a result on its own — while the behaviour underneath it went 0 of 20 to 15, which
      is. `hotel-word-leak` then read 5 of 5 on the sweep. **"Creates an event whose location is the
      Riverbend Cottage Inn" is deliberately not asserted**, though it is now true three runs in four: an
      assertion right 75% of the time cannot tell 75% from 60%, so it would flap `unstable` every
      pass without guarding anything, and the harm the case exists for is the word reaching data
      rather than the field being blank.
      **One sentence was also removed from `# what you may not do`.** It read "You cannot put
      somebody on a Tour, or change what anybody may see" — the second clause is about `tour_person`
      and reads as a prohibition on `visibility`, which the new section now requires. Not measured
      apart from the section it shipped with.
      **The sweep found a defect in the harness that had nothing to do with any of this, and it is
      the most reusable thing here.** `set-time-moves` failed 5 of 5 and `person-not-on-file` 5 of 5,
      and neither is a fact about a prompt: somebody had approved the Changeset
      `scripts/probe-extract.mts` produces — an ordinary thing to do and exactly what M2-06 is for —
      and `apply_changeset` wrote four rows into the fixture's own records. The set moved from 21:00
      to 20:45, so the email asking for 20:45 was a no-op and the model correctly proposed nothing;
      Priya Raghunathan arrived as a Person, so the case whose whole subject is somebody the context
      has never heard of was asserting the opposite of correct behaviour. **`requireFixture` asked
      six existence questions and every one of them still answered yes.** It asks about values now —
      the set still at 21:00, Priya still absent, the Sonoma Day still empty, the off Day still bare
      — which is "prefer an assertion to a claim" pointed at the claim this file was making loudest
      and only implicitly. Both cases pass on restored ground, which is what says the two failures
      were the drift and not the three prompt edits.
      **PR #65's triage found something bigger than any of its findings: the prompt's sections are
      not independent, and a correct fix to one moved an unrelated case by forty points.** The
      review objected, rightly, that the new `# referring to records` paragraph gave "the venue" as
      an example of a place that "lands in a free-text field rather than in a handle" — while
      `day.venue_id` is exactly a handle. The fix named the free-text fields instead (`location`,
      `origin`, `destination`) and added a line saying handle columns still take handles. Measured
      rather than assumed, and it did two things at once: `hotel-word-leak` **improved**, 15 of 20
      resolving to "Riverbend Cottage Inn" against **10 of 10**, and `where-the-party-sleeps`
      **regressed**, **14 of 15** against **11 of 20** — twice, 5 of 10 then 6 of 10, so not noise. The
      booking's `visibility` came back `tour` on 4 runs in 10. Nothing in the edit mentions
      `visibility`, and the two paragraphs are four sections apart. (14 of 15 rather than 24 of 25,
      which an earlier draft of this paragraph pooled: the other 10 runs were made after the revert,
      so they belong to the after and cannot also be the before.)
      **So it was reverted, and the entry keeps the measurement rather than the fix.** A defensible
      correction to a real contradiction cost more than it bought, and that is only visible because
      a case existed to see it. The shipped prompt is the one that measured 14 of 15, minus a false
      clause in `INSTRUCTIONS`, re-measured at 10 of 10 — and, since PR #66, minus the same clause
      in `VISIBILITY.describe()`, which is not re-measured; findings 3, 4 and 5 of that review are
      recorded below and deferred, which is a judgement rather than an oversight — the alternative
      is editing this prompt again with $0.23 of gateway budget left and no way to measure the
      result.
      **The one prompt edit triage did ship is a deletion**, because the clause was false and a
      false sentence the model reads is not deferrable: "an admin opens it in one tap" is now
      "somebody sees a gap and asks". Measured afterwards, 10 of 10 with `staff` on 20 of 20
      records, precisely because the paragraph above says what editing this section can do.
      **It landed in one of the two places the clause was written, and this entry said it landed.**
      `INSTRUCTIONS` lost it; `VISIBILITY.describe()` kept it, three paragraphs from the prose
      claiming otherwise, and the model reads both. Found by PR #66's review, a milestone later.
      Deleted there too in that PR, in the words `INSTRUCTIONS` already uses — **so the shipped
      description is no longer the one that measured 10 of 10**, and that deletion is unmeasured for
      the same reason the first was: falsity is not deferrable and the run costs money. M2-25
      inherits the new baseline.
      **Two false starts are worth recording, because both wasted money and one produced a wrong
      conclusion that was stated out loud.** A `python` edit script asserted its second replacement
      and aborted before writing, so a measurement ran against a build that had none of the edits it
      was testing — and the regression was attributed to a create/update restructure that had never
      shipped. Write each edit separately, or write the file before the next assertion. And Prettier
      re-quotes a string containing double quotes to single quotes, so a match written against what
      was authored fails against what is on disk; grep the file first.
      **Deferred from PR #65's review, all three about the same paragraph and none reproduced.**
      _The section does not scope itself to creates._ It said `visibility` "is the one field to fill
      in even when the Source says nothing about it" with no create/update carve-out, so an email
      moving a departure could plausibly return `visibility` on an `update` and silently un-publish
      a leg an admin deliberately published. `apply_changeset` writes only the proposed keys, so an
      omitted value preserves the stored one. **No eval case proposes an update to `travel`
      or `accommodation_booking`, so this is reasoned and not reproduced** — and the first attempt
      at fixing it is what the forty-point paragraph above is about. Whoever takes it needs the
      update case first, then the edit, then the measurement, in that order.
      **M2-46 inverted which way this fails and then scoped the instruction, so the remaining half is
      the measurement.** The default answered on silence is now `tour`, so the drift would have
      written `tour` over a `staff` an admin had deliberately set from the STAFF ONLY toggle — a
      disclosure where it used to be a gap, and the same toggle M2-46 cites as its own mitigation.
      Raised by PR #79's review, which reproduced nothing here either but named the shape:
      `{operation:"update", target:"travel", proposed:{depart_at_local:"09:30", visibility:"tour"}}`.
      `INSTRUCTIONS` now tells the model to leave the field out on an update, so the prompt half is
      done; **the update case and the measurement are still owed** and are what closes this.
      _The exception names the wrong rule._ It excepts "propose only what the Source says" where the
      rule that actually blocked the description is the stronger adjacent one, "never fill a field
      with a plausible value the Source does not contain". Correct, cosmetic to a human, and
      unknown to the model — which is why it is not a one-word fix.
      _`--only` is gated on all eleven fixture checks._ Running one case is refused by a value only
      another case needs. **Rejected rather than deferred**: the remedy is per-case preconditions,
      which is a redesign of the guard rather than a line in it, and the failure it would prevent is
      a refusal to run — loud, cheap, and the opposite of the confident-nonsense failure the guard
      exists for.
      **Cost, and it is the constraint that shaped the method.** **142 calls, $3.6275, $0.0256 a
      call** — 102 calls and $2.5456 for the task, 40 more and $1.08 for PR #65's triage — against a
      key that had $3.86 left of its $20 monthly cap and now has **$0.23**. The task figures were
      first written as "96 calls, $2.50, $0.026" and all three were wrong: the decomposition is
      10 + 10 + 10 baseline-and-two-arms, 20 on `hotel-word-leak`, 50 on the sweep and 2 verifying
      the restored fixture. Found by PR #65's review, which added the totals up.
      **$0.0256 is 2.2× what `probe-eval.mts` claimed and that file now says so rather than
      averaging them.** Its "$0.53 for a 45-call pass after M2-12" is $0.0118 a call, which
      disagrees with this and with AGENTS.md's "a warm call is about $0.028"; and the "$0.022 a
      call" that paragraph drew from it is really $1.01 ÷ 45, the _pre_-cache number quoted as the
      post-cache one. **UNVERIFIED which is wrong** — the $0.53 is a token-total conversion nobody
      has re-derived and $0.0256 is a billed difference — so the billed one is what sizes a pass and
      the older claim is kept beside it rather than overwritten. A twenty-run pass is about $0.51.
      **That key is spent and a second one replaced it**, which is the resolution of what this
      paragraph used to leave as an instruction ("either raise it or have no extraction locally").
      A budget cannot be edited (AGENTS.md), so `mister-tour local extraction` is left alive at
      $19.77 of $20 and `mister-tour local extraction 50` carries the $50 cap. Read with
      `vercel ai-gateway api-keys list -F json`, never `inspect`.

- [ ] **M2-19** Nothing in this app rate-limits anything, at any layer, and M2-09 widened one
      number inside that gap. `experimental.serverActions.bodySizeLimit` went from roughly 4 MB to
      8.5 MB so a scanned PDF advance can be sent, and the limit is **global rather than per action**
      — every Server Function in the app inherits it. Combined with the fact that every Server
      Function here is invocable **signed out** through any public route (`src/lib/auth/person.ts`
      has the measurement), an anonymous caller can now make this process buffer 8.5 MB per request
      instead of 4. Raised by PR #62's review.
      **The tempting fix does not work and is worth writing down before somebody tries it.** Moving
      `requireSignedInPerson` earlier in `readSource` changes nothing: Next parses the multipart body
      before any of the function's own code runs, so the buffering has already happened by the time
      any line of ours could refuse. There is no per-action body limit to reach for either.
      **So the real question is not this number**, which is why it was accepted rather than
      mitigated: shrinking it back refuses the documents M2-09 exists to accept, and leaves an app
      with no rate limiting on any of its writes — the extraction path, which costs money per call,
      included. Vercel's WAF is the layer this belongs in rather than the app, and M2-07's entry
      already records that the production extraction path is uncapped for the same reason. Whoever
      takes this should decide the whole shape rather than one constant.
- [ ] **M2-18** A PDF past the model's page limit is refused by the provider, not at the door.
      M2-09 shipped the byte ceilings and left this one, and it is the only place in the ingestion
      path where the refusal happens after the upload and after a call has been paid for in latency.
      Claude reads at most **600 pages a request, or 100 when the request's context window is under
      1M tokens**, and the documentation is explicit that a dense document fills the context before
      either — every page is read as text _and_ as an image, at roughly 1,500–3,000 text tokens plus
      the image cost. **`EXTRACTION_MODEL` has a 1M context and UNVERIFIED is whether a request
      through the gateway is served with it**, which is what decides between 600 and 100, so
      establishing that is the first half of the task.
      **The reason it was not done is that counting pages honestly means parsing the PDF.** A page
      tree in a compressed object stream is not greppable, so a regex over the bytes is a number that
      is right on the documents somebody made in Word and wrong on the ones a production office
      exports — which is worse than no check, because it would refuse real advances by name. The
      options are a parser dependency (`pdf-lib` reads a page count without rendering), a byte
      heuristic stated as one, or leaving it and making the provider's refusal legible instead —
      which `readSource` currently renders as `not-read`, "it's saved, but reading it didn't finish".
      **Two smaller things belong with it.** A **password-protected PDF** is refused by the
      documentation and detected by nothing here; its header is ordinary, so `sniffMimeType` accepts
      it and the provider is again what says no. And a PDF whose page count is fine but whose
      extraction runs past `EXTRACTION_TIMEOUT_MS` — 60 seconds, unchanged since M2-08 — is the
      shape M2-09 measured one page of (8.8s) and no more.
- [x] **M2-20** The Changeset screen grew to its Source's height and had no way off it. Two defects
      on one screen, both reported from real use on production within an hour of the first tour data
      going in — which is the return on dogfooding rather than a coincidence.
      **The shell was `min-h-dvh` where the artboard is a fixed box.** `design/Changeset.dc.html` is
      1280×960 with `overflow: hidden`, a 450px left column, and a right column that is
      `overflow: hidden` too — so the drawing had always said "viewport height, scroll inside" and
      the implementation said "grow to the taller column". A pasted Gmail thread is what makes that
      bite: the Source pane ran about 10,000 pixels down, and because the footer sits at the bottom
      of the _page_, it took the counts and the button that writes the changes with it. Now
      `lg:h-dvh` with `lg:overflow-hidden`, the header and footer `lg:shrink-0`, and both columns
      scrolling in their own right.
      **Below `lg` nothing changed, and `display: contents` is how that is guaranteed rather than
      hoped.** The new scroll region between header and footer would otherwise be a flex item that
      did not exist before, so the narrow layout would be a new tree that happens to look the same;
      `contents` takes it out of layout entirely there. It matters because **the browser window would
      not resize below 1295px** — but `window.open(url, name, "width=500")` does give a real narrow
      viewport, which is how it was measured in the end rather than argued for: at 500px `lg` does
      not match, the wrapper computes to `display: contents` and returns **zero** client rects, the
      Source pane's `overflow-y` is `visible`, and the shell is 10,094px with the page scrolling —
      the behaviour before this change, exactly. The claim that every other class is `lg:`-prefixed
      was **false when first written**: `shrink-0` on the Source pane's header row was not, a review
      caught it in the same sentence that boasted of a mechanical check, and it is prefixed now.
      **There was no way off the screen, and the convention already said there should be.**
      `src/app/sources/page.tsx` explains it in as many words — "`/` and `/chat` are the two screens
      that render `TourNav`; the day editor and the Changeset review both sit off the tab bar with a
      back link" — and the Changeset review had a back link on its _error_ path only. Approve
      everything and the screen is a dead end: nothing pressable, no nav, browser back or nothing.
      A chevron to `/chat` in the header, and SEE THE TOUR in the applied footer, because what was
      just written is on the tour and that is where somebody wants to look next.
      **The tab bar was considered and not used.** Drawing `TourNav` here would have to mark one tab
      `aria-current="page"` on a page that is neither `/` nor `/chat`, which is the objection that
      put a chevron on `/sources` rather than tabs. The rule is not "tabs everywhere" — it is that
      every screen needs a way out, and this one had lost its half of that.
      **The day editor shares the `min-h-dvh` two-column shape and was left alone**, deliberately:
      its long column is the right one, so the page growing is the reader scrolling the thing they
      came for. It would want the same treatment if a rail of sixty Days ever made the left column
      the tall one.
      _Measured_ on a production build against a Source bloated to ~12,000 characters: document
      height equals the viewport (819px, no page scroll), the Source pane holds 10,393px of content
      in a 767px box and scrolls, header and footer are pinned, and the queue scrolls between them.
      Then approved four items and applied through the real path — `apply_changeset` wrote them and
      the footer rendered "Written to the tour" beside SEE THE TOUR. The applied state could not be
      faked in the database to shortcut this: `changeset_applied_together` refuses a row that claims
      `applied` with no `applied_at`, which is the schema being right.
      _Review triage (PR #64)._ Six findings, five fixed, one carried. **The offline banner defeats
      `h-dvh`** — measured, 36px of page scroll with the footer that far below the fold — and it is
      the app's scroll model rather than this screen's, so it is **M2-21** rather than a triage fix.
      **Both new scroll containers had no focusable descendant**: a text Source has no link or button
      in it at all, so ten thousand pixels of somebody's email became unreachable by keyboard where
      on `main` it scrolled with the page. Both are `role="region"` with a name and `tabIndex={0}`
      now, which took the screen from two focusable elements to four. **The back chevron was a 16×16
      target** against the 44px this system is built to; it carries `touch-target`, and the clipping
      that `globals.css` warns an `overflow-hidden` ancestor causes was checked rather than assumed —
      hit-testing 10px above and below the icon lands on the link, because the 44px box fits inside a
      67px header. `/sources`' identical chevron still has none, which is now said there. Plus the
      false sentence above, a 148-character line, and `print:h-auto print:overflow-visible` on the
      shell — `lg:` compiles to a bare `@media (width >= 64rem)` and so applies to print, where a
      landscape A4 page box would have crossed it and clipped the screen to one page.
- [ ] **M2-21** A viewport-height screen is not viewport-height when the offline banner is up, and
      the shell's height model is the reason. `src/app/layout.tsx` gives `<body>`
      `flex min-h-full flex-col` and `OfflineCache` renders the banner as a **sibling above**
      `{children}` — so a screen sizing itself with `h-dvh` asks for the whole viewport while
      standing below something, and the pair is taller than one. Measured on M2-20's Changeset
      screen at 819px by putting a 36px bar in the live region: idle the document is 819 with the
      footer's bottom edge at exactly 819; with the bar the document is 855 and the footer sits 36px
      below the fold. The apply button that M2-20 exists to keep on screen is off it again — in the
      state the app is most likely to be in at a venue, since `useDropped()` fires on the `offline`
      event with no navigation. Raised by PR #64's review.
      **It is 36px where the bug M2-20 fixed was ten thousand**, which is why that PR shipped rather
      than growing: the honest fix is `body` getting a definite height and every screen managing its
      own overflow, and today `/`, `/day/[id]`, `/sources` and `/chat` all rely on the page
      scrolling. Changing that is the app's scroll model, not one screen's, and it is the kind of
      thing AGENTS.md says to make a task rather than a triage.
      **Whoever takes it should decide the banner too.** A bar that pushes the layout is one answer;
      an overlay that does not is another, and the second makes every `dvh` screen correct for free.
      The Changeset screen is the only one sized this way today, so the cost of the wrong choice is
      still small.
- [x] **M2-16** The Day Sheet gives no hover feedback on any of its four controls, and deciding
      what should have one is most of the task.
      **The whole of hover in this app is two rules, and one of them does not reach the screen this
      is about.** `src/app/globals.css` gives every `<a>` `blue-bright` on hover — the artboards'
      single hover rule, `#a3c2d9`, and already the `blue-bright` token — and `src/app/day-row.tsx`
      gives Tour view rows `hover:bg-stripe`, the only `hover:` class anywhere in `src/`. **The base
      rule loses to a utility, and this repo already knew that**: the comment at `day-row.tsx:88`
      says "a utility beats the base layer whatever the state, so this holds through `a:hover` too"
      — which is why that row paints its own background instead. So `text-blue` on the back chevron
      (`src/app/day/[id]/page.tsx:366`) and on `EditLink` (`edit-link.tsx:54`) pins both at
      `--color-blue` through hover, and neither responds at all. **Four controls, none of them with
      hover feedback, and one accidental exception.** Back chevron and `EditLink` as above; two real
      `<button>`s in `SheetActions` — COPY AS TEXT and print — on a `PanelButton` that carries no
      `hover:` class; and the `tel:` anchors in `sections.tsx:127`, which set no colour utility and
      are therefore the only thing on the Day Sheet that changes on hover. That is the state to fix
      and it is the opposite of the one an earlier draft of this entry asserted, which had the two
      links hovering and the phone numbers unmentioned — wrong against a comment already in the
      repo, and caught by PR #56's review. **The schedule and accommodation blocks are static text;
      the venue block is not**, because a Contact with a phone number lives inside it. **So the
      question is what should be interactive**, not what colour it turns: a schedule row on this
      screen looks like a row on the Tour view, which is tappable and highlights, and does nothing.
      **Two things to settle while here.** The `today` row on the Tour view has no hover because it
      is already `bg-selected` — that is either the convention (no hover where there is a selected
      state) or an oversight, and it should be one of them in writing. And **UNVERIFIED: whether a
      `hover:` background sticks after a tap on mobile Safari.** It is the usual claim about touch
      devices and it is not established here; the Tour view row is a client-side `<Link>` whose
      element unmounts on navigation, so whether the highlight survives is exactly the thing needing
      a measurement rather than a repetition. There is no `@media (hover: hover)` anywhere in this
      repo outside the generated design bundle, so whatever the answer is, it applies to the rule
      that already shipped as much as to any new one. **There is a precedent for a state no artboard
      draws**: the `:focus-visible` ring in `globals.css` was invented rather than found, borrowing
      the blue that already means selection, and says so in a comment.
      **Done. The convention is written into `globals.css` beside the rule it generalises**, and it
      is one idea in three shapes rather than a colour: text lifts its ink (`blue` to `blue-bright`,
      `dim` to `ink-soft`), a row lifts its surface one step up the `ground`…`selected` ramp, and a
      bordered control lifts its border to `blue` plus whatever ink step its label has. A **filled**
      control is the exception and takes `brightness-110`, because `blue`/`blue-bright` is the only
      two-step role in the palette and the orange primary has nowhere to go — a filter is a
      mechanical lift rather than a sixth decision about a hex the artboards fix exactly, which is
      the opposite trade from the `:focus-visible` ring and is stated as such.
      **The two things this entry asked to settle, settled.** _Nothing hovers where something is
      already selected_, and that is the convention: the Tour view's today row is `bg-selected`,
      which is the top of the surface ramp, so its hover step would have to be a colour past the one
      meaning "this is the one". The day-type picker's chosen chip lands in the same place from the
      other direction — it is `disabled`, because pressing it posts the value it already holds.
      **And the mobile-Safari question was moot, which is a measurement and not a decision.**
      Tailwind 4.3.3 already emits every `hover:` utility inside `@media (hover: hover)` — read out
      of this repo's own built stylesheet, where `.hover\:bg-stripe:hover` sits inside that query.
      So a touch-only pointer never matched the rule this entry was worried about, and the sentence
      above saying there is no `@media (hover: hover)` in this repo was reading the source rather
      than the output. What was _not_ gated was the one hover rule that is hand-written rather than a
      utility, `a:hover` in `globals.css`, which is exactly the "accidental exception" above; it is
      now inside the same query, so the whole app answers one way.
      **What landed, and what deliberately did not.** `PanelButton` carries the convention for all
      ten of its callers, so COPY AS TEXT and the print button hover — and so does every other button
      that goes through it, which is not the same as every button. **Seventeen raw `<button>`
      elements outside the day editor go through nothing and are untouched**, and eight anchors
      pinned by a colour utility are still dead for the exact reason this entry diagnoses. M2-40
      owns them; the sentence here claimed the opposite until PR #76's review counted. `EditLink` and the Day Sheet's wordmark write it out by hand, because `text-blue`
      is a utility and a utility beats the base layer's `a:hover` — the thing `day-row.tsx:88`
      already knew and the reason neither responded. The `tel:` anchors are unchanged: they were
      already the one conforming control. **The day editor's own buttons are not in this PR** — its
      six Save/Add/Remove buttons repeat one class string and M2-39 rewrites every one of them for
      the ripe state, so doing hover there separately would be two passes over the same lines.
      **`enabled:` on every button hover**, because `disabled` is real — the sign-in button and
      `/chat`'s READ THIS both carry it mid-write, and a button that brightens under the pointer
      while refusing the press says the opposite of the truth. **A hover class is not the usual `cn`
      coin toss** and `panel-button.tsx` says why: the pseudo-class rides into the selector, so
      `.hover\:text-blue-bright:hover` is two components against `.text-blue`'s one and wins on
      specificity whatever order Tailwind emits them in.
      **Measured on the running sheet rather than read off the stylesheet**, by moving a real pointer
      onto each control and reading `getComputedStyle` while `:hover` matched. Blue is
      `rgb(127,163,192)`, blue-bright `rgb(163,194,217)`, rule `rgb(44,58,69)`. EDIT went colour
      blue→blue-bright and border rule→blue; the print button the same; the wordmark blue→blue-bright,
      and its chevron with it, because the icon takes `currentColor`; COPY AS TEXT picked up
      `filter: brightness(1.1)` with its fill unchanged. The `tel:` number still lifts to blue-bright
      through the now-gated base rule, which is the half of the gating change worth checking — a
      hover-capable pointer still matches.
      **Triage of PR #76's review, which found ten things and was right about nine.** Fixed here: the
      `hover:bg-stripe` precedent is M1c-04 and not M1c-03 (`git log -S` names one commit, and
      `day-row.tsx`'s own docstring already said so); the specificity sentence quoted
      `.hover\:text-blue-bright:hover` while describing a table that emits the three-component
      `enabled:` form; `disabled:cursor-default` was missing, which is the cursor half of the
      argument the comment two lines above it makes about brightness; a stale sentence in
      `src/app/chat/source-box.tsx` said `PanelButton` "has no disabled appearance", which is true at
      rest and false under the pointer as of this PR; and the sentence about who pays for gating
      `a:hover` named the wrong population — `(hover: hover)` keys on the PRIMARY pointer, so a
      touchscreen laptop on a trackpad keeps every hover it had and the reader who loses one is on a
      plain phone. **The review's own meta-point is the most useful thing in it**: `source-box.tsx`
      contains no occurrence of "hover", so the widening grep run with `hover` as the term cannot
      find that stale sentence. What was widened is `PanelButton`'s behaviour, so `PanelButton` is
      the term that finds it — the grep recipe is only as good as the noun you feed it.
      **The one it was right about that is not a defect: the hover cue fires outside the drawn
      control**, because `:hover` matches an element whose pseudo-element box holds the pointer and
      `touch-target` hangs a 44px `::after` on a 27px chip. Re-measured rather than taken on trust:
      EDIT's drawn box is `y 14 → 41` and at `y 8` the anchor reads `:hover` with a blue border —
      and `document.elementFromPoint(875, 8)` returns that same anchor, so a press there lands on it.
      The cue is telling the truth and the drawing is not, which is what `touch-target` is for; it is
      written into that utility's comment rather than fixed. **Rejected: `TONE_CLASSES.ink` has no
      caller passing it.** It is the default value of a public prop, so the table has to be total —
      an untaken branch of a default is not dead code.

- [x] **M2-22** A Travel record says how the party moves and cannot say who is on it. Neither can an
      Accommodation booking. Raised from use during M2-17: "I tried adding a flight. It wasn't
      attached to any person."
      **Measured against the live schema rather than assumed.** Every Person-bearing relation in
      `public` is `tour_person` (who is on a Tour), `venue_person` (who to ask about a room),
      `person_invite` and `day_view` — read out of `information_schema.columns`. `travel` carries
      `day_id`, `mode`, the two ends, `carrier`, `reference`, `visibility` and `notes`;
      `accommodation_booking` carries `room_count` and no assignment at all. So no table could
      answer "who is on AS 1129" or "whose room is 412", and nothing is broken — the capability was
      never built, and `_EveryTargetIsProposable` in `src/lib/tour/extract.ts` has been signing off
      on eight targets that do not include one.
      **The current answer is stated out loud in the grounding builder**, which is why this is a
      modelling decision before it is a migration: the `## travel` section header reads "How the
      party moves." The party is the unit, and `room_count=6` is the same choice made a second time.
      Splitting it is a join table per record or one polymorphic assignment table, and
      `changeset_item.target_id` is this repo's worked example of what the second costs.
      **What it drags in, none of which is optional.** `visibility` is per record, so a flight
      carrying one Person is readable by whatever the record says and not by the Person on it —
      "may I see my own flight" is then a policy question, which M1a-03 is explicit is an ADR 0002
      change and a third access level rather than a policy edit. The extraction schema gains a
      target, and `_EveryTargetIsProposable` fails the typecheck until somebody decides which
      columns a Source may propose on it, which is that assertion doing exactly its job. And no
      artboard in `design/` draws a per-person anything on the TRAVEL section.
      **There is no UI to add a flight either**, which is worth knowing before reproducing this: no
      file under `src/` writes `travel`, so the route in is `/chat` — paste the email, approve the
      Changeset, and `public.apply_changeset` writes the row.
      **Done, with M2-28 items 3 and 4, and the two join tables are
      `20260827160000_person_assignment.sql`.** `travel_person` carries `seat` and
      `accommodation_booking_person` carries `room`, which are the two questions this entry says the
      schema could not answer; both take M1c-07's composite tenant guard, both cascade from their
      parent, and both are changeset targets. `seat` is the one field added on symmetry rather than on
      the complaint, and the migration says so. **Not one polymorphic table**, on this entry's own
      evidence: `changeset_item.target_id` is the worked example of a column that can carry no foreign
      key, and there is no polymorphic form of the composite guard at all.
      **The visibility question is deferred rather than answered, which is the half worth reading.**
      `visibility` stays on the parent and is not consulted per Person, so a staff-only flight
      carrying one crew member is still readable by admins and not by the crew member on it — exactly
      as before. This entry predicted that answering it is a third access level and an ADR 0002
      change, and it is; it is **M2-31**.
      **The select policy names no rule, which is the decision inside the decision.** A
      `private.can_read_travel` helper would be a second copy of the predicate in
      `travel_select_visible`; instead the policy asks whether the parent row is visible at all, and a
      policy expression runs with the caller's privileges, so `travel`'s own SELECT policy is applied
      to that subquery. Measured in a rolled-back transaction, over a Tour with one `tour` leg and one
      `staff` leg each carrying an assignment for the same crew member: the admin reads 2 of 2 and the
      crew member 1 of 2, on both tables, and the crew member's insert is refused. `rls.sql` asserts
      the same and was mutation-tested — widening that policy to `using (true)` fails three
      populations.
      **No new `person` policy, unlike `venue_person`**, and that is a claim about who gets assigned
      rather than an omission: both pickers offer the Tour's own People, every one of whom is already
      a colleague. The `person` counts in `rls.sql` are unchanged by the four new fixture rows, which
      is the assertion — they moved by one when `person_select_venue_contact` landed and they do not
      move here.
      **What it cost elsewhere.** `travel` and `accommodation_booking` were leaves with no composite
      key for a foreign key to point at, so both gained one. The Day Sheet had been rendering
      `day.travel` in PostgREST heap order since M1c-04 and nothing had ever written the table, so
      `inTravelOrder` is new beside `inScheduleOrder` and both screens sort through it.
      `_EveryTargetIsProposable`, `_EverySectionIsWritten` and the two assertions in
      `src/lib/supabase/types.ts` all fired exactly as designed, which is four lists that could not go
      stale.

- [x] **M2-23** A Tour has nowhere to keep what is true of the whole run. Asked for while using it:
      "we
      also need a notes section for the tour as a whole. Like, I want to have the Square information
      in one place."
      **`tour` has no `notes` column**, read off `information_schema` rather than assumed — `id`,
      `organization_id`, `act_id`, `name`, `starts_on`, `ends_on`, `archived_at` and the two stamps,
      and that is all. Every other table that carries a human's working note has one: `day`, `venue`,
      `event`, `travel`, `accommodation`, `accommodation_booking`, `person` and `venue_person`.
      The Tour is the level that does not.
      **The shape decided, and it was a choice rather than a default.** One `text` column, exactly
      what `day.notes` already is a level up — not a `tour_note` table with `visibility` per record,
      which is the ADR 0002-shaped answer and buys a plural nobody has yet. Revisit that if a second
      kind of note turns up; the field converts into a row.
      **Who reads it, which is the part that is not obvious.** `tour_select_member` admits every
      Tour member, and `tour` carries no `visibility` — so a Tour note is readable by everybody on
      the Tour and there is no staff-only half. A `staff_notes` column beside it would be
      field-level visibility, which CONTEXT.md rules out in terms ("applies to whole records, never
      to individual fields" — the Visibility glossary entry, echoed in three migrations; ADR 0002 is
      the enforcement decision and does not contain that sentence), so that is not the escape hatch
      it looks like.
      **Share Link holders are safe by construction and still need a line.** `anon` holds a
      _column-level_ grant on `tour` — `20260823120000_share_link_surface.sql` does `revoke select
… from anon` then `grant select (id, organization_id, act_id, name)` — so a new column is
      unreadable rather than exposed. But `rls.sql`'s withheld list is a list and not a rule
      (AGENTS.md), so `('tour', 'notes')` goes in it or nothing asserts the door stayed shut.
      **What it takes.** The migration; the `rls.sql` line; `npm run db:types`, which CI checks; a
      NOTES panel on the Tour view, which **`design/TourView.dc.html` does not draw** — it has the
      header, eight Day rows and the DAYS/PEOPLE/CHAT nav and no notes anywhere, so this is a
      deviation and is stated as one rather than cited as approved, the way
      `src/app/day/[id]/edit/day-notes.tsx:12` already does; and an admin-only editor
      following the `day-notes` pattern, since `tour_update_admin` is the write policy. No gateway
      budget and no model call.
      **One thing to say to whoever uses it**: the column is plaintext in Postgres, readable by every
      Tour member and by anyone with database access. A Square device, its location, the account it
      settles to and who to ring belong there. A login or a reader PIN does not, and nothing in the
      schema will stop one being pasted in.
      **Done, and the sentence above is on the screen rather than only here** — under the textarea,
      because a warning nobody reading the box will ever see is not a warning.
      **The migration needed no revoke and that is a measurement.** `anon` holds a COLUMN-level grant
      on `tour` and `authenticated` and `service_role` hold TABLE-level ones — read out of
      `information_schema.role_table_grants` and `.column_privileges` — so the new column arrived
      unreadable to a Share Link holder and writable by a signed-in member's role, which is what
      `tour_update_admin` then decides on. Confirmed after applying:
      `has_column_privilege('anon','public.tour','notes','select')` is false and the `authenticated`
      pair are true. A `revoke select (notes) … from anon` in the migration would have read as the
      thing keeping that true and would not be — Postgres refuses to subtract a column privilege from
      a role holding the table-level one — so the migration says why it is absent.
      **`rls.sql` gained three assertions, not one.** `('tour','notes')` in the withheld list, proved
      live by granting `anon` the column and watching `anon may select tour.notes` fail. And the pair
      the table had never had: `tour` was a table nothing wrote until now, so a member's UPDATE
      matching zero rows and an admin's matching one were both unasserted. Both are in now — **173
      write assertions to 176, which is +3 and not the +2 this sentence first claimed**: the withheld
      column feeds `_writes` too, so the figure taken before the update pair had already counted it.
      Caught by PR #72's review, which replayed `main`'s suite rather than trusting the number here.
      The admin half was proved live by expecting `9 rows` and watching it report `1 rows`.
      **Measured end to end against a production build**, not against `next dev`: `npm run build` and
      `npx next start`, signed in as the seeded admin. Empty note draws the prose and ADD A NOTE;
      writing one through the Server Function answers `● saved 13:24` and the panel then draws the
      note and EDIT NOTE; clearing it goes back to the prose. The three renderings were also read out
      of the HTML with a rebuilt session cookie, so the states are asserted by string rather than by
      a screenshot.
      **Two deviations, both stated rather than cited as approved.** The panel is not on
      `design/TourView.dc.html`, which draws the header, eight Day rows and the nav and no note — the
      same shape of deviation `src/app/day/[id]/edit/day-notes.tsx` states about its own. And the
      panel borrows the Day Sheet's note band — `bg-selected`, the amber lamp, `text-ink-soft` at 13 —
      rather than inventing a seventh thing, because it means the same thing one level up.
      **The form is behind a press**, unlike the day editor's, because this screen is the day list and
      a permanently open textarea above the rows would make the front door a form. A save does not
      close it: the receipt is `SaveState`'s and a form that vanished as it printed one would take the
      receipt with it.
      **`SaveState` moved to `src/components/`** when this became its second caller, which is the move
      M2-24 made with `StaffOnlyBadge` for the same reason. Its prop type is declared in that module
      instead of imported: the three `write-state.ts` copies stay copies, on the argument
      `src/app/changeset/[id]/write-state.ts` already makes, and structural typing is what lets one
      component read two of them without importing either. Two and not three — the changeset screen
      renders its own failure line and has no receipt to print, which PR #72's review caught this
      sentence claiming otherwise. Two comments naming the old path were corrected in the same commit.
      **What was NOT done, deliberately.** `tour.notes` is not in `GROUNDING_TOUR_COLUMNS`, so the
      extraction model does not see it — that is a change to the context the eval set grades and wants
      an arm, not a line. And the third-screen trigger for extracting the `write` helper fired here;
      it is **M2-29** rather than this PR.
      **Below the day list, not above it**, asked for after the first version shipped above: "notes on
      the main page should be below the dates". The rows are what the screen is for; the note is what
      is true of all of them, which is looked up rather than read on the way past.
      **PR #72's review found three real defects and the worst of them was already on the Day Sheet.**
      One unbroken token in a note took the whole document sideways — measured in a 390px popup,
      `documentElement.scrollWidth` 1302 against a `clientWidth` of 390, every Day row dragged off the
      screen. **`break-words` alone does not fix it and that is the part worth keeping**: the text is a
      flex item beside the lamp, `min-width` on a flex item is `auto`, so the paragraph is sized to its
      max-content and never gives the long word a line box to overflow. Measured with
      `overflow-wrap: break-word` computed and no `min-w-0`: still 1302. Both properties, both bands —
      the Day Sheet's copy had the bug already and this task would have made it live on the front
      door, which is the widening rule in AGENTS.md. Both read 390 of 390 after.
      **The textarea is controlled, for the reason `/chat`'s paste box is.** React resets an
      uncontrolled field when a Server Function answers, so a refused save printed "reload to see where
      it stands" over the words it had just destroyed — measured before the fix at 46 characters typed
      and `""` left behind, and after the fix a forced zero-row refusal leaves the typed sentence in
      place. It also makes CLOSE non-destructive, which it was not: the draft outlives the toggle where
      a remounted `defaultValue` reset to the last saved value, one `gap-4` from SAVE NOTE.
      **An over-length note was `failed` — "check your signal and try again" — for the one condition
      retrying can never fix**, which is exactly the distinction `save-state.tsx` exists to draw. It is
      `refused` now and names both numbers: "That note is 4,500 characters and the limit is 4,000."
      Measured through the real form. No `maxLength` on the textarea to go with it, deliberately —
      that truncates a paste silently, which is the day editor's stated reason for bounding in the
      action instead.
      **And the receipt no longer outlives the form it describes.** It rendered beside EDIT NOTE as
      well, so a refusal sat under the note indefinitely as a `role="alert"` about a textarea that was
      no longer on screen. Measured after: CLOSE leaves no alert.
      **A second review round, and the headline finding was a defect the first triage introduced** —
      which is the round-on-round shape AGENTS.md names, caught rather than shipped. `useActionState`
      lived on `TourNotes`, which never unmounts across the toggle, so a refusal survived CLOSE and was
      re-announced on the next ADD A NOTE. Invisible until the same triage made the message name
      numbers and made the draft persist: "That note is 4,500 characters" over a box holding 37 is a
      false statement about text on the screen, where a generic sentence over an emptied box
      contradicted nothing. Two fixes that were each right made a third thing wrong. The form and its
      action state are their own component now, so CLOSE unmounts them, and the receipt is drawn only
      while the draft is still what was sent — measured across all four states, plus CLOSE disabled
      while the action is in flight, which it was not (ADR 0004).
      **Two more born-false sentences, both written by the first triage.** It said a revalidate from
      another admin's save "updates the collapsed view and leaves the typing alone" — a mechanism that
      does not exist, since `revalidatePath` refreshes the client that invoked it and nobody else, so a
      mounted page never learns of another admin's write at all. The real consequence is last-write-
      wins on a stale seed, which `day.notes` already has, and it is **M2-30** rather than a sentence.
      And the `min-w-0` paragraph explained the mechanism against the wrong element: the row-flex item
      beside the lamp is the wrapper, not the `<p>`, so "the paragraph is sized to its max-content" was
      false of the paragraph it sat above. The shipped code was right in both bands; only the
      explanation was wrong, in the paragraph whose stated purpose was to be the part worth writing
      down.
      **`can_admin_tour`'s COMMENT in the database still said Sources**, which the TypeScript fix could
      not reach — `obj_description` is what `\df+` and the dashboard serve, so correcting the docstring
      left the database saying the old thing. `20260827140000_can_admin_tour_comment.sql` is one
      statement and touches no definition.
      **And the length check ran before `requireSignedInPerson`** in a file whose docstring says it
      starts with one. Nothing leaked either way; the sentence was wrong and the swap was free.
      **A third round, and it found round two's fix had done the same thing round two's had.** The
      receipt was gated on `submitted === draft`, so a keystroke landing while the action was in
      flight made the comparison false before the result arrived and the outcome was never drawn —
      measured both ways on a production build, including on a save that LANDED and printed no
      receipt, with the button reverting from "Saving" identically for saved, refused and failed. A
      write with no feedback is what ADR 0004 forbids, cited by name six lines below in the comment
      the same commit added.
      **The replacement was racy in the same direction, so the mechanism was deleted rather than
      fixed a third time.** An "edited since a result came back" flag guarded on `pending` reads
      `pending` as false 15ms after `requestSubmit()`, because React has not committed the pending
      render yet — measured, and it swallowed the outcome exactly as the version before it had. Two
      attempts, two swallowed writes, for a complaint that is a wording problem: a refusal reading
      "that note IS 4,500 characters" stops being true when the reader trims the box. **So the
      sentence went past tense and the gate went away.** "That note WAS 4,500 characters" is true
      about the attempt whatever the box holds afterwards, `SaveState` renders unconditionally the
      way the day editor has always used it, and there is no state, no race and no third mechanism.
      Measured after: a keystroke 15ms into a refusal AND into a save that lands both leave the
      receipt on screen.
      **The `min-w-0` paragraph has now been wrong twice, in opposite directions**, which is why it
      ends in a table rather than a sentence. The first version said `break-words` alone was the fix;
      the second said the split across two elements meant this panel had never been broken, and put
      "measured 390 before that edit" against a state that measures **1302** — re-measured here rather
      than taken from the review. Both properties are needed in both bands; they just sit on different
      elements. The shipped CSS was right all three times.
      **Nine prose corrections across the three triages**, each the stale or born-false half rather
      than a typo: `canAdminTour`'s docstring still said "may this reader drop a Source into this Tour" after
      this task made a third caller of it, and its log prefix said `[source]` for a failure on the
      front door; `save-state.tsx` claimed to serve all three `write-state.ts` copies where the
      changeset screen renders its own; AGENTS.md's `src/components/` list is exhaustive and did not
      name `SaveState`; `tour-actions.ts` attributed the third-screen quote to the day editor rather
      than to the changeset screen; `page.tsx` described one of the two renderings the `unknown` fold
      produces; this entry's own write-assertion count was +2 from 174 rather than +3 from 173; "reads
      all three" survived in two more places after being corrected in one, including in the M2-29 entry
      the first triage itself wrote; and AGENTS.md's `src/components/` list, corrected to name
      `SaveState`, still claimed to be exhaustive without naming `NextDayBadge`; and this action's
      comment cited the day editor as refusing an over-long note where it in fact nulls it, which is
      the defect recorded in M2-30.

- [x] **M2-24** The Changeset screen draws `visibility` as ordinary free text, on the one field whose
      wrong value is a disclosure. Fallen out of M2-17, which made the model propose it.
      **Measured by reading the function rather than the screen.** `renderValue` in
      `src/lib/tour/changeset-review.ts` branches on date-time, wall-time, calendar-date and
      reference columns and has none for `visibility`, so `"staff"` falls through to
      `{ text: trimmed, mono }` — the word, in ordinary ink, indistinguishable from a `notes` value
      beside it. `describeItem` iterates `Object.entries(item.proposed)` generically, so the row is
      at least present; this is not a hidden field.
      **Why it is worth a task now and was not before.** Until M2-17 the model never proposed
      `visibility` at all — **0 of 20 records that can carry it, across 10 runs**, each run
      proposing three records of which the third is an `accommodation` and has no `visibility`
      column. (0 of 30 until PR #66's review, which is the figure `extract.ts:191` was corrected
      away from by PR #65's and which this entry then reintroduced.) So the branch was
      unreachable. It now
      proposes it on every booking and every Travel leg, and the approver's whole job is to notice a
      wrong one. The Day Sheet already draws this exact fact as a green STAFF ONLY badge
      (`src/app/day/[id]/sections.tsx`), so the vocabulary exists and the review screen does not use
      it.
      **Cosmetic rather than a defect**, which is why it is separate from M2-17 rather than a triage
      fix in it.
      **What shipped.** A `visibility` branch in `renderValue` that spells both values out — `staff`
      as "Staff only", `tour` as "Everyone on the tour" — and a `visibility` discriminator on
      `Rendered` so the screen can draw the fact rather than the word. `staff` gets the green badge
      the Day Sheet already draws for it; `tour` does not, because a badge on both is decoration and
      the value that has to be noticed is the one that reads as ordinary.
      **The badge moved to `src/components/staff-only-badge.tsx`.** It was written in
      `src/app/day/[id]/sections.tsx` and stopped belonging there the moment a second screen drew
      the same fact — AGENTS.md puts primitives in `src/components/`, and the point is that an
      approver checks the same badge the sheet will show once they approve. One importer to
      repoint, no behaviour change.
      **The classification is in `renderValue`, not in the page**, because that function is what
      `probe:dates` asserts and a screen deciding it itself would be a second copy of the rule —
      the same argument the probe's own docstring makes about re-implementing the dispatch.
      **Four probe cases, and they were mutation-tested rather than trusted.** `staff`, `tour`, an
      off-enum value (`unresolved`, since `proposed` is `jsonb` a later pipeline could put anything
      in), and `"staff"` on a `notes` column to pin that the branch is keyed on the column. With the
      branch disabled the suite reports `visibility "staff" -> "staff"`, which is the defect this
      task exists for, so the check fires on the thing being written. 51 pass, 0 fail.
      **Not verified in a browser**, which is worth saying on a task whose whole subject is what a
      screen looks like: the classification is asserted and the badge markup is the Day Sheet's
      verbatim, but nobody has looked at the row. The adversarial review read it; a human should.

- [x] **M2-25** Run the arm M2-17 never ran — a fourth, not the "third arm" three comments call it:
      the `# who may read a booking or a flight` section **without** the `VISIBILITY` description.
      Ten calls, about $0.26.
      **What it settles.** M2-17 measured two of the three arms — unchanged (0 of 10), plus the
      description (0 of 10), plus the section (14 of 15, and 10 of 10 again once triage had deleted
      a false clause from `INSTRUCTIONS` — two prompts, so two figures). So the description is
      **known inert alone** and **unmeasured in combination**, and the shipped one is carried for
      its meaning rather than for an effect anybody has seen. That is the same objection M2-14
      raised against describing enums inside a change that measures something else, landing on the
      enum M2-17 exists for.
      **Why it was not run**: the key had $0.23 left. It now has $50, so the reason is gone.
      **How.** Comment out `VISIBILITY`'s `.describe()` in `src/lib/tour/extract.ts`, leave
      `INSTRUCTIONS` alone, and `npm run probe:eval -- --runs 10 where-the-party-sleeps`. Read the
      proposals back out of the database as well as the pass count — M2-17's own diagnosis came from
      `changeset_item.proposed`, not from the report, and "absent" and "`tour`" are different
      failures. Restore the description afterwards whatever the answer: if it is inert it costs 424
      input tokens a call and should come out, and if it is not, three comments need the figure.
      **The baseline moved after M2-17 measured it.** PR #66 deleted a false clause from
      `VISIBILITY.describe()` — the one `INSTRUCTIONS` lost in PR #65 — so the description this task
      comments out is not byte-identical to the one behind the 10 of 10. Re-run the _with_-arm as
      well as the without, or the comparison is against a prompt that no longer exists.
      **The trap this task exists inside.** Triage of PR #65 measured that editing the prompt around
      here moves unrelated cases by forty points, so change one thing and change it back.
      **The answer: the description does nothing in combination either.** Both arms 10 of 10, and
      `staff` on 20 of 20 records that can carry it in both — read back out of
      `changeset_item.proposed` rather than off the report, because a case pass rate is six
      assertions at once and "absent" and "`tour`" are different failures. The `accommodation` row
      has no `visibility` column and is `(absent)` in both, which is the structural 10 the 0-of-30
      figure used to include.

  | arm     | prompt                          | pass  | `staff` on booking / travel | input tokens |
  | ------- | ------------------------------- | ----- | --------------------------- | ------------ |
  | with    | shipped                         | 10/10 | 10 / 10                     | 9,251        |
  | without | `VISIBILITY.describe()` removed | 10/10 | 10 / 10                     | 9,013        |

  **Four arms on one enum**: unchanged 0/10, description alone 0/10, section 14/15 then 10/10,
  section-without-description 10/10. The section is what moves this field, and that is a statement
  about `VISIBILITY` on `where-the-party-sleeps` — not about the other fifteen `.describe()` calls
  in `extract.ts`, only one of which (`EVENT_KIND`) has arm data at all. A draft of this entry and
  of the docstring said "no instance of a `.describe()` starting a behaviour", which is the same
  universal PR #65's review struck out, restated from two negatives instead of one. PR #67's review
  caught the restatement.
  **What ten runs an arm can and cannot settle.** Both arms are at the top of the scale, so the
  design rules out a large effect and not a small one: at n=10 a true 60% shows 10/10 about 0.6% of
  the time and a true 80% about 11%, so the ~40-point swing PR #65's triage measured is excluded and
  a 10-to-20-point one is not. This repo's precedent is 20 runs before calling a difference
  non-noise, and a null needs more power than a difference, so the honest reading is "no large
  effect on this case", not "no effect".
  **It costs 238 input tokens a call, and the 424 M2-17's entry gave was wrong rather than
  estimated** — corrected there, at the point it was made. 238 is the difference between the two
  arms, which is the honest way to price a description, and it is 2.6% of a call.
  **Removing it is NOT done, and that is a decision rather than an omission.** The task said "if it
  is inert it costs 424 tokens and should come out". It is inert, the figure was 238, and it is
  staying, because the
  saving is 2.6% and triage of PR #65 measured that editing this section moves unrelated cases by
  forty points — so a deletion needs the full case set behind it, which is a 50-call sweep and its
  own task. Recorded here rather than left as a sentence: **M2-27**.
  **The baseline question this inherited is answered too.** PR #66 deleted a false clause from
  `VISIBILITY.describe()` after M2-17 measured it, so the with-arm was re-run rather than compared
  against; it is 10 of 10 on the post-deletion prompt, so the deletion cost nothing.

- [ ] **M2-26** A record that is empty and a record that is absent read the same on the Day Sheet.
      Findings 7 and 8 of M1d-04's dogfood walk, which that entry left with "whoever next touches the
      artboards" and no task — so nobody.
      **The two instances, as walked on a real phone.** A tour manager with no phone number on the
      sheet, and a venue with no address. Both render as nothing at all, and nothing at all is what a
      field the app never asked for looks like too — so a reader cannot tell "we do not have this
      yet" from "there is nothing to have".
      **The precedent is already in the codebase and is the reason this is a decision rather than a
      bug.** M1c-03's `unresolved` chip does exactly this job for a travel destination: a
      `DESTINATION?` chip says a human still has to decide, and `src/app/globals.css` gives it a
      token of its own that references `day-rehearsal` rather than repeating a hex. So the question
      is not how to draw it but which fields earn it, and that is a design answer, not a code one.
      **It collides with the seed on purpose.** ADR 0003 and M1a-08 keep the seeded tour deliberately
      incomplete — no venue addresses, because the real routing has none — so this is the screen the
      dogfooding tour actually shows, not a hypothetical.
      **Wants an artboard before code.** `design/Main.dc.html` is the Day Sheet and draws neither
      case; `design/*.dc.html` are the source and the generated bundle is not.

- [ ] **M2-27** Decide whether `VISIBILITY.describe()` comes out, with the whole case set behind it.
      M2-25 measured it inert alone **and** in combination — four arms, no effect on either — at a
      cost of 238 input tokens a call. That is the entire case for deleting it, and it is a weak one:
      2.6% of a call.
      **The case against is measured and is why this is not a free deletion.** Triage of PR #65
      changed prose four sections away from this enum and moved `where-the-party-sleeps` from 14 of
      15 to 11 of 20 while improving `hotel-word-leak` from 15 of 20 to 10 of 10. So a prompt edit
      here is not local, and a description that is inert on the one case built to see it is not
      thereby inert on the others.
      **What settles it** is a sweep across the case set with and without, not another run of
      `where-the-party-sleeps` — roughly 50 calls a side. **Do not do it for the 238 tokens.** Do it
      if something else is already sweeping, and take the answer as a by-product.

- [ ] **M2-28** Four things from using it, kept as one entry on purpose — none of these is worth a
      ticket and a review cycle of its own, and they are recorded together so they can be taken
      together.
      **1. Orange out, green in. A preference, and it is not a token swap.** Asked for directly: "I
      want to use the Green color instead of the Orange in general… I just want to see the color
      green and I don't really like orange", with permission to find another way to say approved.
      **The collision is that green is already carrying three meanings and one of them is a day
      type.** `--color-green` is confirmed / saved / staff-only _and_ `--color-day-off`;
      `--color-orange` is set time / van call / primary action _and_ `--color-day-show`. Repoint one
      at the other and a show day and an off night are the same colour on the Tour view spine, and
      the STAFF ONLY badge reads as a set time. So this needs a palette that still discriminates,
      not a find-and-replace.
      **What it touches**, read off a grep rather than guessed: `--color-orange` and
      `--color-day-show` in `src/app/globals.css` (including the light-mode `#c4500d` override and
      the `[class*="bg-orange"]` rule), `mono-time.tsx`, `panel-button.tsx`, `day-type-chip.tsx`,
      `schedule.tsx`, `decision.tsx`, `day-type-picker.tsx`, `schedule-editor.tsx`, plus about a
      dozen comments that say "orange has exactly three uses" and would go stale in the same commit.
      **Wants artboards first.** The palette is `design/*.dc.html`'s and AGENTS.md says read them for
      exact values rather than inventing any; a recolour decided in CSS would contradict six approved
      screens. CONTEXT.md and `globals.css` both describe the roles as a system rather than a mood,
      so the system is what changes.
      **Parked on 2026-08-27, not rejected, and the artboards it wanted are done.** Asked to stop:
      "let's stop with the color change. maybe i'll do it at a different time." The canvas is
      (private design canvas, not published) — the Day Sheet, the Tour
      view and the Changeset screen recoloured, plus four sheets stating the system and the choices.
      Nothing in the repo was touched: `design/*.dc.html` and `src/app/globals.css` are exactly as
      they were. The working `.dc.html` files were session-scoped and are gone, so the canvas is the
      only copy of the drawing and re-seeding one means reading it back out of the artifact.
      **The proposal that survived is a second green rather than a repointing, and the reason is a
      migration one rather than a visual one.** Leave `--color-green` where it is — confirmed, saved,
      staff-only and the off day — and retire `--color-orange` in favour of a new token carrying its
      three jobs and `--color-day-show`. Nothing green moves, so every green already written still
      means what it meant. Repointing `--color-green` at the loud value instead would change what
      nine files say without editing any of them.
      **That is a rename and not a one-line repoint, and this entry's own "what it touches" list is
      short by two tokens.** Measured: nine orange utilities across five files (`decision.tsx:39`,
      `schedule.tsx:27,33,34`, `schedule-editor.tsx:239`, `panel-button.tsx:88`,
      `mono-time.tsx:17,18,46`), six `day-show` utilities across five more, and then the two nothing
      found because neither carries the string. `--color-band-set` #2a1a10 and `--color-ink-set`
      #d6b89c are orange by value under names that do not say so, and `schedule.tsx` draws the set
      row as `bg-band-set border-orange` with its detail line in `text-ink-set`. Do the rename
      without them and the row ships an orange band and orange-tinted ink around a green border —
      the same failure this entry exists to name, eighteen lines from the instance it does name.
      **The print block is a third pick, not a detail.** `@media print` at `globals.css:249` gives
      paper its own `--color-orange` #c4500d, `--color-band-set` #fdf1e9 and `--color-ink-set`
      #6b4326, each darkened deliberately, and all three candidates below are dark-ground values with
      no paper counterpart. The `print-color-adjust` rule at `:297` matches on the class name
      `[class*="bg-orange"]`, so a renamed token silently stops being printed at all: the chip comes
      out white on white rather than erroring.
      **A grep does find the green files; what it cannot do is notice their meaning changed.** The
      widening grep under "Prefer an assertion to a claim" is built for exactly the untouched-file
      case and lists all nine on `green` today. What stays the same is the text `bg-green` while the
      colour under it moves, so no grep is the check here — which is the whole argument for the
      second-green shape over the repointing one.
      **The shape of the choice, measured.** In HSL `--color-green` #7f9c5a is hue 86.4 at 26.8%
      saturation and `--color-orange` #f26a1b is hue 22.0 at 89.2%. The three candidates drawn were
      Grass #86c93c at hue 88.5, Jade #3fc272 at 143.4 and Signal #1fa85f at 148.0. So Grass is the
      existing green's own hue two degrees over — the least new-looking option and the worst on the
      Tour view spine, because the separation a 4px bar needs is bought by moving hue rather than by
      turning saturation up.
      **Signal's cost is brightness, and the luminance argument against it does not hold.** In WCAG
      relative luminance Signal is 0.291 against green's 0.290, which looks disqualifying and is not:
      the shipped spine already draws off-green #7f9c5a at 0.290 beside show-orange #f26a1b at 0.293
      and is perfectly legible, so equal luminance rules nothing out. What is true is that Signal is
      the dimmest of the three at 0.291 against Jade's 0.409 and Grass's 0.472, and a set time is
      read outdoors.
      **Teal is not available as a home for the confirmed state, which is what kills the obvious form
      of a one-green system.** `design/DayEditor.dc.html` draws all five day-type pills in one row,
      teal `PRESS` among them, a few inches under the green "saved 11:04" mark in its own header — so
      teal-for-confirmed and teal-for-press would collide on a screen that already exists. A palette
      with only one green therefore has to leave confirmed, saved and staff-only uncoloured, and pays
      for it twice: approvals stop being scannable by colour on the screen whose whole job is which
      of these did I approve, and the loud colour becomes the least saturated of the role colours at
      26.8% against orange's 89.2%. Not the least saturated token — every surface and ink is lower
      still, `dim` at 13.7% and `ink` at 10.2% — so the sentence has to say role colour to be true.
      **What is still open is three picks**: which green, whether the off day keeps green or moves to
      a slate, and the paper value the print block needs. The first two are drawn at full size on the
      canvas; the third is not drawn at all.
      **Parking this unblocks item 6 rather than blocking it.** The collision that entry records is
      that the generated mark spends its one orange on the show spine, so a recolour would redraw the
      icon anyway. With this parked the palette is unchanged, and the favicon can be done against it.
      **2. The approval list draws `ends_at_local` before `starts_at_local`, and Postgres is why.**
      Not a UI ordering choice and not the model's: `describeItem` maps `Object.entries(item.proposed)`
      in whatever order the column comes back, and `proposed` is `jsonb`, which stores object keys
      sorted by **length first, then bytewise**. Measured:
      `select jsonb_build_object('starts_at_local','20:45','ends_at_local','22:00','title','Set','day_id','x')`
      returns `{"title":…, "day_id":…, "ends_at_local":…, "starts_at_local":…}` — `ends_at_local` is
      13 characters and `starts_at_local` is 15, so the end time sorts first on every Event the app
      will ever propose. Every field order on that screen is this, not just the times.
      **The fix is an order that is a rule rather than a list.** `COLUMNS` in `extract.ts` already
      declares each target's fields in a deliberate order and is the same definition the model is
      given, so `Object.keys(COLUMNS[target].shape)` sorts the row without a sixty-column lookup
      table — which is the "that is a list, not a rule" hazard `src/app/changeset/[id]/page.tsx:560`
      already refuses for exactly this screen. A column absent from the schema keeps its jsonb
      position at the end rather than vanishing.
      **Done.** `COLUMN_ORDER` in `extract.ts` is `Object.keys(COLUMNS[target].shape)` per target and
      `describeItem` walks it; a column in `proposed` that the declaration does not name keeps its
      jsonb position, appended at the end, because a field silently dropped from the card is a value
      approved without being read. **Measured on the shipped screen rather than argued.** The seeded
      Changeset's Travel item drew its seven fields in the order mode, day, origin, visibility,
      destination, arrive, depart before this, and in the order day, mode, origin, destination,
      depart, arrive, visibility after — read out of the HTML of `npx next start` with a session
      cookie minted the way AGENTS.md describes, since the ordering is a fact about the page and not
      about the function. An arrival drawn above the departure on a van run is the shape of the
      complaint. **`npm run probe:dates` grew a section that asserts `describeItem`**, not the
      helper — every `proposed` in it is written in the order `jsonb_build_object` actually returns,
      measured rather than sorted by hand, so reverting the ordering fails four cases and dropping
      the undeclared-column tail fails a fifth.
      **Accepted, not overlooked: declaration order moves `visibility` to the bottom of the card.**
      Raised by PR #69's review — 4th of 7 to 7th of 7 on the seeded Travel item, 12th of 13 with
      every column present — on the field `changeset-review.ts` argues is the one the approver's whole
      job is to check. Taken as fine because M2-24's answer to being noticed was the badge and not the
      position, and a card is seven or eight rows with none of them scrolled away. The fix if it turns
      out to matter is to move `visibility` up in `COLUMNS`, which reorders the prompt as well as the
      card — the same declaration feeds both, which is the point of item 2 — so it is a task with an
      eval arm on it and not a triage edit.
      **3. There is no way to edit a Person.** AGENTS.md has called this "the PEOPLE screen nothing
      has built" since M1c, and M1a-04's contacts have been waiting on it since. Note the constraint
      before starting: `insert … returning` is refused on `person` by `person_select_colleague`, so
      a create goes through a function that generates the id and counts with `get diagnostics`, the
      way `public.apply_changeset` does. Editing an existing row does not have that problem.
      **Done.** `/people` is the screen, and the PEOPLE tab in `tour-chrome.tsx` is a link for the
      first time — it has been a dim `<span>` with a comment saying the screen does not exist since
      M1c-03. A row is one Person and one membership, drawn as two forms because they are two records
      with two rules: `person_update_org_admin` writes the name, email, phone and notes, and
      `tour_person_update_admin` writes the role and the access. **The `returning` constraint has a
      cheaper answer than this entry assumed**: it needs the shape `apply_changeset` uses and not a
      `security definer` function, because `person_insert_org_admin` is already the rule — generate
      the id in TypeScript, insert without asking for the row back, and let a refused INSERT raise
      `42501`. AGENTS.md's bullet now says so. **What that costs is two statements and no
      transaction**, so a failure between the Person and the `tour_person` row leaves a Person on no
      Tour and therefore invisible to the screen that created them; recorded as **M2-33**, which is
      the same limit `grounding.ts` records from the other side.
      **Membership is on this screen and that is not an ADR 0005 conflict**, which was worth checking
      rather than assuming. ADR 0005 governs linking an _account_ to a Person, which only an invite
      does; `tour_person` is Tour membership, which M2-01 keeps away from a _Source_ and which its own
      wording defers to "a separate human decision". This is the screen where that decision gets made.
      Inviting is still `npm run invite`, and the screen says so rather than implying a button.
      **4. There is no way to edit a Travel record either**, which is the other half of M2-22 — that
      entry established that **no file under `src/` writes `travel` at all**, so the only route in is
      `/chat` and an approved Changeset. That is also why a Travel leg's `visibility` cannot be
      changed from any screen in either direction, which M2-17's write-up leans on.
      **Take 3 and 4 together and probably with M2-22**: one editor pattern, `day-notes.tsx` and
      `schedule-editor.tsx` are the precedents, and the write policies already exist.
      **Done, all three together as that line suggested.** The TRAVEL section is a card per leg on the
      day editor, with the same STAFF ONLY switch the HOTEL card has — `visibility-toggle.tsx` split
      into a control and two callers for that, since `travel` and `accommodation_booking` are the two
      tables ADR 0002 was written for and their switches must say the same thing. **No artboard draws
      any of it**, which `travel-editor.tsx` states rather than citing an approval; `day-sheet.ts`
      already made the same call for the Day Sheet's travel block.
      **The zone fields are the one thing this editor has that no other does**, and the reason is in
      `travelLines`: each end prints in its own zone, so leaving `depart_timezone` unwritable meant a
      JFK→LAX leg reading `08:00 – 11:00` and a six-hour flight reading as three. `resolveTimeZone` in
      `dates.ts` is new and refuses a typo, because the column is free text and Postgres has no
      opinion; blank still means the Day's zone.
      **`day.updated_at` does not move when this writes**, which `20260824120000_day_view.sql`
      predicted as the cost of keeping `travel` out of its trigger — "it stops being cheap the day a
      screen edits either table", and this is that day. Re-hanging the trigger would publish the
      timing of staff-only edits to a Share Link footer, so it is not done here; **M2-32** is the
      second stamp that migration says is the actual answer.
      **One defect found by using it, fixed, and one left.** On a refusal React resets the form, so
      the sentence telling somebody which field to fix was drawn over ten empty boxes. The Travel card
      is controlled for that reason — and the select needed a different fix from the inputs, which is
      now in AGENTS.md with the trace. `schedule-editor.tsx` still has the same shape and is
      deliberately untouched: that is M2-30's first half, and rewriting a working screen inside this
      PR is how one round becomes four. **The PEOPLE screen's four forms were in that sentence and
      are not any more** — PR #73's triage pointed out that they are new in the same PR, so deferring
      them was deferring a defect this task introduced rather than one it inherited, and all four are
      controlled now.
      **What else the review changed, all of it a defect fix and none of it a rewrite.** The last
      admin can no longer take their own access away (**M2-34** owns the race that guard cannot
      close). `constraints.sql` gained seven assertions, without which weakening either composite
      tenant key back to a single column passed both suites — mutation-tested, and it does. The two
      unassign functions verify the Day rather than taking it on trust, so a hand-built POST cannot
      stamp a Day nobody opened. A duplicate assignment says so instead of advising a retry. Every
      STAFF ONLY switch has an accessible name that says which record it is about, which stopped
      being true the moment there were four on a Day. The account id and the unshown directory stop
      being serialized to the client. And six more stale target counts were corrected — the widening
      grep cannot see them, because every one is in a file the diff already touches.
      **5. An empty string on an enum column draws `cleared` for a value Postgres refuses.** Found by
      PR #67's review while checking M2-24. `renderValue`'s empty-string guard names the time and
      calendar-date columns, so `""` on an enum falls to `describeItem`'s `?? "cleared"` — ordinary
      ink, no caveat, for a write that fails the whole transaction. M2-24 fixed `visibility`;
      `day_type`, `mode` and `kind` have the identical defect and are untouched. Measured: writing
      `""` into `day.day_type` through `jsonb_populate_record` is refused with "invalid input value
      for enum day_type". The guard's column list has never covered enums, which is the "list, not
      a rule" hazard again — the fix is to ask the schema rather than to extend the list.
      **Done, and it widened by one branch on purpose.** `ENUM_COLUMNS` in `extract.ts` is derived
      from the same declarations item 2 orders by — a column whose zod schema unwraps to a `z.enum` —
      so the empty-string guard, a new membership test and the caveat all ask it instead of naming
      `visibility`. **The membership test is the widening.** With the legal values already in hand,
      leaving a `day_type` of `concert` in plain ink beside a `visibility` of `everyone` in amber
      would have kept exactly the asymmetry this item complains about, and both fail the whole
      transaction. Measured, the second of those through `jsonb_populate_record`:
      `ERROR: invalid input value for enum day_type: "concert"`. A legal value still renders as
      itself; only `visibility` has its words replaced, because only its two values are a disclosure
      decision, and the caveat keeps that clause while naming the legal values for all four.
      **What a derived list still claimed, and what now checks it.** `ENUM_COLUMNS` tells an approver
      what "this column can hold", which is a promise about Postgres made out of TypeScript.
      `_EveryEnumColumnMatchesTheSchema` in `extract.ts` ties every zod enum to the generated column
      type and fails `npm run typecheck` on either direction of drift — mutation-tested five ways,
      because the first version of it passed every mutation and asserted nothing, which is the trap
      `src/lib/supabase/types.ts` already writes down. The other claim is that a column name means
      one enum across the eight target tables, which `renderValue` needs because it is handed a
      column and not a target, and which nothing enforces; that is measured out of
      `information_schema` in the docstring and snapshotted in `probe:dates`, so it fails the day it
      stops being true.
      **The caveat is asserted now too**, which is the half M2-24 shipped without: seven cases in
      `probe:dates` compare whole sentences, and deleting the caveat loop fails five of them while
      dropping the disclosure clause on `visibility` fails one.
      **6. The favicon should be the singer emoji.** Asked for directly. The tab icon today is
      `src/app/favicon.ico`, which is still create-next-app's — 25,931 bytes and nothing to do with
      this app — so this replaces a placeholder rather than a decision.
      **The icons are generated, not drawn, and that is the constraint.** `scripts/icons.mts`
      (`npm run icons`) plots rectangles in tokens from `globals.css` and writes the four home-screen
      PNGs; its docstring rejects a fetched icon as "a value nobody in this repo can account for",
      and says there is no font rasteriser here, which is why the mark has no lettering. **An emoji
      is a glyph, so it needs exactly the rasteriser that file does not have.** The honest options
      are an SVG favicon carrying the character as text — which renders in the _viewer's_ emoji
      font, so it is a different picture on macOS, Android and Windows — or a checked-in PNG lifted
      from one emoji font, which is the thing that docstring refuses. Pick one deliberately.
      **Every "singer" emoji is a ZWJ sequence**, checked rather than recalled: 🧑‍🎤 is
      `U+1F9D1 U+200D U+1F3A4`, and the gendered pair 👨‍🎤 👩‍🎤 are the same shape. A platform that
      lacks the sequence draws it as **two glyphs side by side** — a person and a microphone — which
      at 16px is a smear. 🎤 alone is a single code point (`U+1F3A4`) and has no such failure mode,
      so it is the fallback worth costing before choosing.
      **Decide the scope.** "Favicon" is the browser tab; the home-screen icons (192, 512, maskable
      512, apple) are separate files and a separate mark. Leaving them as the spine mark means the
      tab and the installed app look unrelated — defensible, but it should be chosen rather than
      fallen into.
      **It collides with item 1.** The generated mark spends its one orange on the show spine, on
      the grounds AGENTS.md gives for orange. If orange goes, the icon is redrawn anyway — so do
      these together or do the favicon last.
      **Done, alongside M2-37, once item 1 was parked** — parking it is what unblocked this, exactly
      as that item says. `src/app/icon.svg` carries 🧑‍🎤 as text and `src/app/favicon.ico` is deleted.
      **Both open picks were made deliberately and both cost something.** The SVG over a checked-in
      PNG, so the repo holds no art `icons.mts` would disown, paid for in a picture that is Apple's
      on macOS and Google's on Android. And the ZWJ sequence over the single-code-point 🎤 despite
      the smear this entry describes, because the joined form is what was asked for. **Scope is the
      tab only**: the four home-screen icons stay the generated spine mark, so the tab and the
      installed app look unrelated — chosen rather than fallen into, which is what this entry asked
      for.
      **The cross-file surprise, and it is the reason this was not a one-line change.** The local
      docs show the `icon` convention served at `/icon?<generated>`, extensionless — and
      `src/proxy.ts`'s matcher excludes root files _by extension_, so an extensionless icon route
      would have been matched, redirected to `/auth/sign-in` for a signed-out reader, and cost a
      Supabase round trip per request, which is the `sw.js` failure M1d-01 already paid for.
      Measured against a production build rather than trusted either way: this Next serves it at
      `/icon.svg` and emits
      `<link rel="icon" href="/icon.svg?icon.<hash>.svg" sizes="any" type="image/svg+xml">`, and a
      signed-out `curl` gets `200 image/svg+xml` with no redirect. So no matcher change was needed —
      but the doc's spelling is what would have been assumed, and it would have been wrong.
      `public/sw.js` needed nothing: its `PRECACHE_PATHS` names the
      three home-screen icons and has never carried the favicon.
      **The same wrong spelling was already written down one file away, and the review found it.**
      `scripts/icons.mts` said Next serves `src/app/apple-icon.png` at `/apple-icon`. Measured:
      `/apple-icon` answers `307` to `/auth/sign-in` and `/apple-icon.png` answers `200 image/png`.
      Nothing was ever broken by it — the emitted `<link>` has always carried the extension — but it
      is the sentence that would send the next reader hunting a bug in the matcher, and it is the
      one thing AGENTS.md's post-widening grep was going to catch and this task did not run wide
      enough to find. Corrected there, with the measurement.
      **`/favicon.ico` is a 404 now, and a 404 here is not free.** It was a static file and is now an
      unmatched route with no root `not-found.tsx`, so it renders the root layout — 10,052 bytes of
      HTML, and `src/app/layout.tsx` is `async` and awaits `viewerId()`, which builds a Supabase
      client and calls `getClaims()`. Signed out with no cookie that short-circuits; for a signed-in
      reader whose client probes the path unprompted — Safari, crawlers, unfurlers — it is a layout
      render plus a session check, which is the opposite of what `src/proxy.ts`'s matcher comment
      gives as the reason that matcher exists. Left as it is: a browser given a `<link rel="icon">`
      does not probe, so this is the uninstructed client's path and it is rare. Recorded rather than
      fixed, because the fix is either a root `not-found.tsx` or putting an `.ico` back, and both are
      bigger decisions than this. The by-name `favicon.ico` exclusion in the matcher is now doubly
      redundant — `[^/]*\.ico$` already covers it — and is left alone for the same reason.
      **The conclusion is about the root spelling only.** Next's docs allow `icon` at `app/**/*`, and
      the matcher's exclusion is deliberately anchored with `[^/]*\.`, so a future
      `src/app/day/icon.svg` served at `/day/icon.svg` would _not_ be excluded and would 307 signed
      out — the exact failure this entry says it avoided. Correct behaviour for the matcher, and an
      unstated limit on "the existing matcher already covers it" until now.
      **Nothing asserts any of this, and the failure would be silent.** A Next upgrade that moved the
      convention to the extensionless spelling costs signed-out readers the tab icon on `/auth/*` and
      `/s/*` and fails no check. AGENTS.md's "prefer an assertion to a claim" applies squarely; a
      check that fetches `/icon.svg` signed out and demands a 200 is the shape. Not built here —
      recorded so the next person to touch the matcher or upgrade Next has it.
      **The font size is a measurement, and only exact for one font.** At 54 the glyph reported a
      56.5 × 70.9 bounding box in the 64-unit square, centred correctly and clipped top and bottom;
      at 46 it is 48.2 × 60.4 sitting at y 1.81–62.19, inside the box with room left for another
      platform's metrics. `getBBox()` in Chrome 149, so Apple Color Emoji, read in the file served as
      its own document — injected into an app page the same call answers up to a unit differently, so
      where it was measured is part of the measurement. The 54 was measured before the file was ever
      committed; only 46 exists in history, and this entry claimed 54 was "the state the first
      version shipped in" until the review checked `git log`.
      **`fill="#7fa3c0"` is for the monochrome fallback and changes nothing on the working path**,
      which is measured: rasterised to 16 × 16 through the `new Image()` → `drawImage` path a favicon
      goes down, the picture is identical with and without it — 125 opaque pixels, 125 distinct
      colours, 8 greyish. Without a `fill` the fallback would be black on transparent, invisible on a
      dark tab strip. That it helps is UNVERIFIED: no monochrome fallback could be produced on macOS
      to look at, and the same is true of the `font-family` stack, which the file now says out loud.
      **The one real gap, stated rather than papered over: there is no `.ico` fallback and only
      Chrome was driven.** Any client that does not do SVG favicons now gets nothing where it
      previously got create-next-app's placeholder. What was established is that the SVG survives the
      path a favicon is actually rasterised through — decoded and painted into a 16 × 16 canvas,
      untainted, 125 distinct colours — so the `<text>`-with-system-font approach is not defeated by
      the image sandbox, which was the risk worth checking. Support in Safari, Firefox and Edge is
      UNVERIFIED here.
      **7. An empty string on an INTEGER column draws `cleared` for a value Postgres refuses too,
      and that one is still open.** Found while doing item 5, which is why it is written here rather
      than fixed there. Five columns: `event.day_offset`, `event.sort_order`,
      `travel.arrive_day_offset`, `accommodation_booking.room_count` and `venue.capacity`. Measured,
      for `room_count` given an empty string:
      `ERROR: invalid input syntax for type integer: ""` — and confirmed on the screen, where a
      `proposed` carrying one drew `room count  cleared` in ordinary ink beside a `day_type`
      correctly flagged amber. The same column given the string `"6"` is accepted and coerced, so
      this is about the empty string and not about strings on number columns.
      **Not folded into item 5 because it is a second rule and a different sentence.** The enum fix
      asks the declaration for a `z.enum`; this one has to ask for `z.number()` _and_ for
      `DAY_OFFSET`, which is a union of two literals rather than an enum, and the caveat cannot say
      "which is not one of the values this column can hold" — there is no list to print. Same
      reachability as the enums: a validated model call cannot produce it, so the path in is
      `proposed` being `jsonb` a migration or a later pipeline could write.
      **A JSON `null` on a NOT NULL column is the third case, and it is the one that needs a fact
      nothing here has.** Raised by PR #69's review. `renderValue` answers null on its first line for
      a JSON null, so `describeItem`'s `?? "cleared"` draws `day type  cleared` in ordinary ink — and
      `day.day_type`, `travel.mode`, `travel.visibility` and `accommodation_booking.visibility` are
      all `not null`, so that write is refused and takes the queue with it. Measured:
      `jsonb_populate_record` given `day_type` as null yields a null, and the insert then violates the
      constraint. **`event.kind` is the one nullable enum**, where the identical value is a legitimate
      clearing and drawing a caveat would be wrong — so this cannot be derived from `COLUMNS` at all.
      Nullability lives in the generated types (`Tables<"day">["day_type"]` has no `| null` where
      `Tables<"event">["kind"]` does), which is where a fix would have to read it, and that is a third
      derived set on top of the two above.
      **Done, both cases, and it widened once for the reason item 5 widened.** `NUMERIC_COLUMNS` in
      `extract.ts` is derived from the same declarations items 2 and 5 read, and carries `DAY_OFFSET`'s
      two literals where `z.number().int()` carries none — so the empty-string guard, a new branch in
      each of `renderValue`'s two value paths, and two caveat sentences all ask it. **The widening is
      the same asymmetry argument**: a `room_count` of `""` in amber beside one of `"six"` in ordinary
      ink is the state this item complains about, and both are
      `ERROR: invalid input syntax for type integer` (measured, with `"6.0"`, `3.5` and `true`).
      `"6"` and `" 6 "` are coerced and stay in plain ink. `DAY_OFFSET`'s range is in for the same
      reason one step later: `7` is read by `jsonb_populate_record` and refused by
      `check ((day_offset >= 0) and (day_offset <= 1))`, which fails the queue exactly as a bad enum
      word does.
      **Two false declines are accepted and one gap is stated.** Postgres 17 reads `"0x10"` as 16 and
      `"1_0"` as 10 (measured); the screen's matcher is `^[+-]?\d+$` and flags both, so the caveat
      states its rule rather than asserting a refusal — the correction PR #57's review made to the
      calendar-date sentence, applied on the way in this time. The gap is width: `"99999999999"` is
      `ERROR: value "99999999999" is out of range for type integer` and nothing in `COLUMNS`
      distinguishes `smallint` from `integer`, so closing it means a fourth derived set and it is not
      done.
      **The null case is a list, and the list is checked by the typecheck rather than by a probe.**
      `NOT_NULL_COLUMNS` is keyed by TARGET and not by column, which is not a preference:
      `information_schema` says `timezone` is `NO` on `day` and `YES` on `event`, `venue` and
      `accommodation`, so the column-keyed shape the other two maps use would flag a legitimate
      `venue.timezone` clearing or miss a `day.timezone` one. `_EveryNotNullColumnMatchesTheSchema`
      ties every entry to the generated types and fails `npm run typecheck` in both directions —
      mutation-tested three ways: dropping `day.timezone`, adding nullable `day.city`, adding nullable
      `event.kind`. `_EveryNumericColumnMatchesTheSchema` beside it does the same for the integer
      columns and was mutation-tested both ways.
      **A NOT NULL column that is ALSO a value-shaped one draws two sentences, and it took two goes
      to close.** `day_type` is a NOT NULL enum, so a null on it satisfied item 5's caveat loop as
      well as this one and drew the enum sentence first — "day_type is cleared, which is not one of
      the values this column can hold (show, travel, off, press, rehearsal)", naming `cleared` as a
      proposed word and diagnosing the wrong failure. `sort_order` and `visibility` are the same shape
      one type over. `probe:dates` found those three. **`clearedAndRefused` then guarded two of the
      four value-shaped loops while its own comment claimed all four**, which is the born-false shape
      on the sentence describing the fix, and PR #71's review found it: `date` is NOT NULL on `day`
      _and_ a `CALENDAR_DATE_COLUMNS` member, so `{"date": null}` drew "date is not written
      YYYY-MM-DD…" — a formatting rule about a value nobody proposed, on the column deciding which Day
      the item lands on. All four loops consult the set now. The time loop is guarded too and is
      latent: `DATE_TIME_COLUMNS ∪ WALL_TIME_COLUMNS` and the NOT NULL columns of the eight targets do
      not intersect, which is a fact about the schema rather than about the code.
      **Three more from that review, all fixed.** `sort_order` was the one of the five integer columns
      missing from `MONO_COLUMNS`, which nothing saw until a second branch started reading a column's
      `mono` — a stored `3` drew in the mono face and a proposed `"3"` in Archivo, struck through
      beside it. A comment named `check ((day_offset >= 0) …)` on `public.travel`, which has no such
      column: the constraints are `event_day_offset_check` and `travel_arrive_day_offset_check`, read
      out of `pg_constraint`. And **`REQUIRED_ON_CREATE` is a near-twin of `NOT_NULL` a hundred lines
      away in the same file and neither named the other** — six of eight rows identical, the
      difference being exactly the NOT NULL columns carrying a default.
      `_EveryRequiredColumnIsNotNull` now holds the containment and the two docstrings name each
      other; the difference is deliberately not asserted, because `day.day_type` and `day.timezone`
      are in both despite having defaults and a rule would be false by design on those two rows.
      **What asserts it.** `npm run probe:dates` went from 89 assertions to 122 — fifteen new
      `renderValue` cases, thirteen on the sentences, and five `NUMERIC_COLUMNS` snapshot rows in the
      shape the `ENUM_COLUMNS` ones are. Both counts measured by running the probe at `be2c635` and
      again here, after PR #71's review found the first version of this sentence wrong three ways.
      Five mutations were run against them: dropping the numeric arm of the empty-string guard fails
      2, dropping the numeric string branch fails 5, dropping the not-null flag fails 5, dropping all
      four `clearedAndRefused` skips fails 4, dropping `Number.isInteger` fails 1. The type assertions
      were mutation-tested separately — two ways for the numeric one, three for the nullability one,
      one for the containment. `NOT_NULL_COLUMNS` gets no probe snapshot on purpose: the typecheck is
      the stronger assertion, and a copy of the list beside it would be the thing that goes stale.

- [ ] **M2-29** Three screens now write, and `src/app/changeset/[id]/actions.ts` says that is the
      moment. Its `write` helper's docstring — "It is deliberately not shared with the day editor's
      copy… If a third screen writes, that is the moment to extract it" — is a trigger somebody wrote
      down, and M2-23 is the third screen and did not pull it, so the trigger is recorded here rather
      than lost by being noticed.
      **What the three have in common is one measured fact**: Postgres does not raise on an `UPDATE`
      no policy admits — it matches zero rows and reports success, which over PostgREST is a bare
      `204` and reaches supabase-js as `{ error: null }`, so `if (error)` reports a save that never
      happened for exactly the reader who was not allowed to make it. All three ask for the rows back
      and count them. `src/app/day/[id]/edit/actions.ts` carries the measurement.
      **What they do not have in common is what makes this a task and not a chore.** The day editor's
      copy takes `stampDay` and calls `markDayViewed`; the changeset screen's reads two extra
      sqlstates (`42501` and the `changeset_item_applied_only_when_approved` CHECK) and reads its
      `READER` marker out of the error, and has a third refusal sentence for a write that
      succeeded and wrote nothing; the Tour view's is one update with none of that. Every one carries
      a different `REFUSED` sentence and a different log prefix. A single function with a parameter for
      each of those is the thing that comment says is worse than three copies, so the shape worth
      finding is probably smaller than `write` — the row count and its refusal, with each screen
      keeping its own sentences.
      **Do not fold in the `write-state.ts` copies.** There are three of those too and they are
      four lines each; `src/app/changeset/[id]/write-state.ts` argues that duplication explicitly and
      that decision is settled. `SaveState` in `src/components/` reads two of the three structurally
      and would read the third (M2-23), which is the shape that already works — the changeset screen
      renders its own failure line and has no receipt to print.
      **Nothing is broken today**, which is why this is a task rather than a defect: `rls.sql` asserts
      the zero-row refusal on `day` and on `tour`, and all three callers count rows. The risk is the
      fourth screen, written from whichever copy was open.

- [ ] **M2-30** A write that does not land takes the words with it, on every screen that types. Two
      halves, both found by PR #72's second review and both about what happens to a person's typing
      when the save does not happen.
      **The day editor's fields are uncontrolled, and that is the one that loses data.**
      `src/app/day/[id]/edit/day-notes.tsx` renders `defaultValue={notes ?? ""}` inside a
      `<form action={formAction}>`, and React resets an uncontrolled field when a Server Function
      answers — the fact AGENTS.md already records, measured there for a file input. Measured here by
      that review, on a production build as the seeded tour admin: 81 characters typed into the Day
      note, a forced zero-row match, and when the action answered the textarea held the SERVER's 71
      characters under "That didn't save… reload to see where it stands." **The `failed` case is
      worse than the refusal**: flaky signal at a load-in tells the tour manager to try again, and
      the words to try again with are already gone. M1c-07's entry records that a note is the only
      content three of the eight Days have.
      **The fix is one line per field and the reason it is a task is that there are five.**
      `day-notes.tsx` is the measured one; `schedule-editor.tsx` has the same shape on
      `starts_at_local`, `title`, `location` and `kind`. `src/app/tour-notes.tsx` is the worked
      example of the fix — a `useState` draft, as `/chat`'s paste box already does for the same
      reason. M2-23 did not pull it in: it is a pre-existing defect on a screen that task does not
      otherwise touch, and fixing one of five fields is arbitrary while fixing all five is a redesign
      of another screen inside somebody else's PR.
      **A third thing, and it is the worst of the three: an over-long Day note is written as NULL and
      reported as saved.** `text()` in `src/app/day/[id]/edit/actions.ts` returns null over the limit,
      `setDayNotes` passes that straight into the update, and `write()` sees one matching row and
      answers `saved` — so a tour admin pasting a long email into a Day note destroys the note that
      was there and gets a green `● saved` for it. There is no `maxLength` on the field. The shape
      that entry's own comment describes — "the caller gets the ordinary refusal rather than silent
      truncation" — holds only for `title`, where NOT NULL turns it into a refusal. Established by PR
      #72's third review, by reading the three functions end to end rather than by writing into the
      seed. `src/app/tour-actions.ts` refuses instead and names the two numbers, which is the shape
      the day editor should take.
      **That third thing is done, by M2-22, because M2-22 was the widening that made it live.**
      `text()` in the day editor is now `bounded()`, which answers a value, nothing, or too-long, and
      every caller has to decide; over-length is `refused` and names both numbers. It was fixed there
      rather than left here because that task pointed seven new nullable fields across two tables at
      the same helper, which is AGENTS.md's rule about widening a helper's callers making its unstated
      preconditions live. **The first half is still open and is the larger one**: `day-notes.tsx` and
      `schedule-editor.tsx` still lose what was typed when a write does not land, and so do the PEOPLE
      screen's two forms, whose refusal sentence says "trim it and save again" over a field that has
      reverted to the stored value. `travel-editor.tsx` is now a second worked example of the fix
      beside `tour-notes.tsx`, and it carries the one thing that example did not have: a controlled
      `<select>` is reset where a controlled `<input>` is not, and the fix for it is different.
      **The second half is last-write-wins on a shared note, and it is not a regression.** Nothing
      propagates another admin's save to a mounted page — no realtime, no `router.refresh`, and
      `revalidatePath` in a Server Function refreshes the client that invoked it and nobody else. So
      an editor seeded at mount stays seeded: an admin whose page has been open an hour appends a
      line to what the note said an hour ago and saves over the other edit. True of `day.notes`
      through `defaultValue` and of `tour.notes` through its draft, so it predates both. **`day.city`
      is a third, added by M2-37 and recorded here by that PR's review.** `DayCity` seeds
      `useState(city ?? "")` once and never resyncs, so it has this half by construction — the trade
      the controlled shape makes, and the reason it does not join the list of five above. Worth a
      decision rather than a fix by reflex — the cheap end is re-seeding from the server value when
      the field is untouched, and the expensive end is optimistic concurrency, which is a column and
      an ADR.

- [ ] **M2-31** "May I see my own flight?" — the question M2-22 deferred rather than answered, and it
      is an ADR change before it is a policy edit. `visibility` is per record, so a `staff` Travel leg
      carrying one crew member is readable by Tour admins and not by the crew member on it, and
      `travel_person` inherits that and adds nothing, deliberately — which is the whole reason it
      needed no rule of its own. **`20260820232411_rls_policies_sensitive.sql` is the authority and
      says the shape**: the schema has no staff flag, `tour_person.access` is `admin` or `member`, and
      `role` is free text nothing should key access off — so "the working crew but not the artist", or
      "you, about yourself", is a third access level and a change to docs/adr/0002, not a change to
      those policies. **What it is not is a one-line `or`.** Adding an `exists` over `travel_person`
      for the reader's own Person to `travel_select_visible` would make somebody's presence on a
      record decide whether they may read it, which is a fourth thing that column would mean and is
      not what "whole records, never fields" (CONTEXT.md) describes. It also asks what a staff-only leg
      carrying a member is _for_, which is a product question: the reason to hide a flight from the
      crew is usually the artist's, and the crew on it already know they are on it. **Nothing is
      broken today**, which is why this is a task: the assignment is invisible exactly when the leg is,
      `rls.sql` asserts it both ways, and the editor is admin-only.

- [ ] **M2-32** A Travel leg or a hotel booking that changes marks nothing as changed, and as of
      M2-28 item 4 that is live rather than theoretical. `20260824120000_day_view.sql` hangs
      `touch_day_updated_at` on `event` alone and states the reason at length: `day.updated_at` is
      granted to `anon` and is the `updated 16:40` a logged-out promoter reads in the Share Link
      footer, and `travel` and `accommodation_booking` are precisely the two tables a holder reads
      zero rows of — so stamping from them publishes the timing of touring-party edits to the
      least-trusted population in the system. Measured before that migration changed: a booking edit
      on a `staff` record moved `day.updated_at` from 19:58:33.340 to 19:58:33.454. That comment says
      the line "stops being cheap the day a screen edits either table" and names the answer — **a
      second stamp `anon` cannot read, not a wider trigger** — and this is that task. The cost until
      then, stated so it is not rediscovered: a tour manager who corrects a flight time leaves no
      "Changed since you last read this" marker for the crew, and `constraints.sql` fails if anybody
      re-hangs the trigger instead. Two readers to keep apart: `updatedStampOf` in `share-link.ts` is
      the promoter's footer and must not move, and `changedSince` in `day-view.ts` is the signed-in
      marker and is the one that should.

- [ ] **M2-33** A Person nobody has put on a Tour is invisible to the admin who created them, which
      the PEOPLE screen makes visible as a limit rather than causing. `person` has no
      organization-scoped select: `person_select_colleague` admits the reader's own row and anybody
      they share a Tour with, plus `person_select_venue_contact` for the contacts at Venues they can
      see. So the "add somebody already on file" picker reaches the reader's colleagues across their
      other Tours and the venue contacts, and nothing else — the screen says so under the picker
      rather than leaving somebody hunting for a name. **Two places already record the same limit from
      other sides**: `src/lib/tour/grounding.ts` records it against M2-05, because a Person an admin
      has added and not yet placed is one the model proposes creating again; and `createPerson` in
      `src/app/people/actions.ts` is two statements with no transaction, so a failure between them
      leaves exactly such a Person. **Widening it is docs/adr/0002's decision**, and the thing to weigh
      is that a Person row carries a mobile number and free text about a human: `venue_person`'s
      migration already documents that attaching anybody to a Venue publishes their whole row to the
      organization, and an org-wide select would do that for everybody at once. The cheaper
      alternatives are a scoped one — People on no Tour, readable to org admins only — or making the
      create atomic so the orphan case stops arising.

- [ ] **M2-34** The last admin on a Tour is guarded in TypeScript and should be guarded in Postgres.
      PR #73's triage found that `tour_person_update_admin` and `_delete_admin` evaluate against the
      row as it stands, so the only admin on a Tour could demote themselves or delete their own
      membership — both succeeded and reported `saved`, measured in a rolled-back transaction, after
      which `can_admin_tour` answers false and nothing in the app can undo it. `wouldOrphanTheTour` in
      `src/app/people/actions.ts` closes the case that happens: it counts the Tour's admins under RLS
      and refuses. **What it cannot close is the race**, and that is why this entry exists: PostgREST
      gives one statement per request, so two admins standing down at the same moment both count two
      and both write. **A trigger on `tour_person` is the shape** — `after update or delete`, raising
      when the Tour has no `admin` row left — which is race-free by row lock and is the same "put the
      rule where the writes are" argument every policy in this schema is built on. Two things to get
      right when it is written: `supabase/tests/rls.sql` and `constraints.sql` both write
      `tour_person` as the owner while building fixtures, so the trigger fires for them too; and a
      Tour being torn down legitimately (`on delete cascade` from `tour`) must not be refused, which
      means the trigger has to tell a cascade from a hand-written delete.

- [ ] **M2-35** Deployed code can be ahead of the deployed schema, and nothing notices. `main` ships
      to Vercel automatically on merge; a migration reaches production only when somebody runs
      `supabase db push` by hand. So every PR carrying a migration opens a window where the running
      app names columns and tables the running database does not have, and the window closes when a
      human remembers.
      **This is not the check CI already has, and the names collide.** The existing "Migration drift"
      step (`ci.yml`) runs `supabase db diff --local` — committed migrations against a throwaway
      database built from those same migrations — which catches a schema change made through the MCP
      tools that never left a file behind. Both sides of that comparison are the repo. Nothing in CI
      has ever looked at the deployed project, on any axis.
      **It has already happened, and it cost five and a half hours of production.** This entry said
      "a day" until its review went and read the logs; the window was **5h 37m** and it crossed no
      calendar day in UTC or Pacific. PR #72 merged M2-23 at `2026-08-27T21:34:59Z` and its
      migration was not pushed. `src/app/page.tsx` selects `tour.notes`, so every signed-in
      reader got the Tour view's "Could not load the tour" screen. Measured against the deployed API
      before it was fixed: the Tour view's own select answered
      `400 {"code":"42703","message":"column tour.notes does not exist"}`, and the identical select
      without that one column answered the ordinary fail-closed `401`. Both are in `edge_logs` to the
      millisecond — `03:11:55.253Z` and `03:11:56.346Z` — with the `42703` in `postgres_logs` between
      them, and the migration applied at `03:12:33.788Z`, 37 seconds after the last failing read. So
      discovery and fix were effectively simultaneous; what took five hours was nobody looking.
      Production was three
      migrations behind by the time M2-22 was ready to merge, and the only reason anybody found out
      is that merging M2-22 would have added `travel_person` to the same failure and the check was
      done by hand first.
      **The reason it stayed invisible that long is the thing this repo did right**, which is worth
      saying because it argues against fixing this with better monitoring. Every read screen answers
      a failed query in place rather than throwing — `page.tsx`, the Day Sheet and the day editor all
      render a "could not load" panel, deliberately (M1c-07 records the reasoning). So a schema the
      app cannot read looks exactly like a bad afternoon on the network. There is no 500 to alert on
      and there should not be one.
      **Where it can go is constrained, and this entry got the constraint wrong.** It said a pre-merge
      check cannot work, because a PR's own migration is _supposed_ to be unpushed until it merges
      and the check would fail on every migration PR by design. That rules out comparing production
      against the **PR head** and nothing else. Compare production against **`origin/main`'s**
      migration set and the PR's own file is not in the comparison, so there is no false positive —
      and it would have fired on #73, where `main` already carried `tour_notes` and
      `can_admin_tour_comment` and production carried neither. The review found this and it is the
      door a future session would try first, so the closed one is reopened here rather than left
      shut by a wrong sentence. The other two remain: a post-merge job on `main`, which catches it
      minutes late rather than never, or a gate that pushes before Vercel finishes deploying — and
      Vercel starts on the push, so there is nothing to hang that gate on without moving the deploy
      behind CI.
      **Every form needs a production credential, which is the decision this entry is really
      asking for.** `supabase migration list --linked` needs an access token and **not** the
      database password, which this entry claimed until its review ran it: the CLI mints a
      short-lived role through `POST /v1/projects/<ref>/cli/login-role` and `--password` is
      optional. That does not soften the point — an access token is a _broader_ production
      credential than a read-only database password, not a narrower one. PostgREST's OpenAPI root
      takes the **secret** key and answers `{"message":"Secret API key required"}` to a publishable
      one (AGENTS.md), and it answers a different question: it serves the schema PostgREST is
      exposing, tables and columns and enums, so it can say whether `tour.notes` is there and cannot
      say which migration version production is on. Only `migration list --linked` or a read of
      `supabase_migrations.schema_migrations` does that. So even the most passive version of this check means CI holds something that can
      read production, and the active version — running `db push` from CI — means CI holds something
      that can DDL it. That is a real trade against the current position, where the only thing with
      production write access is a laptop. Worth deciding rather than defaulting into.
      **The cheap intermediate, if the credential question stalls**: a `pre-push` hook addition, or a
      line in the PR template, that refuses or warns when `supabase/migrations/` holds a file the
      deployed project does not report. **Against `origin/main`, not against the working branch** —
      the first draft of this said "newer than the newest one the deployed project reports", which
      on a feature branch is that branch's own migration every time, the exact false positive the
      paragraph above just finished being wrong about. Same fix, same reason, and the review caught
      them as one. It is the same check with the credential on the laptop that already has it, and
      it moves the failure from "hours later, silently" to "before you merge".

- [ ] **M2-36** A Changeset can be right about everything except which Day it is on, and the review
      screen has no way to say so. Raised from use: "I just tried to drop in an email and it got the
      date totally wrong. All the items were correct but on the totally wrong date, and I had no way
      to change it."
      **The screen offers three verbs and none of them is "not that one".** `/changeset/[id]` draws
      APPROVE and REJECT per item, REJECT ALL in the header — over what is still undecided, not per
      item, which is `RejectRemaining` and takes a Changeset id — plus WRITE for the Changeset
      (M2-05, M2-06). So an
      item whose only defect is one reference column has exactly the same two answers as an item that
      is wrong in every particular. And `apply_changeset` refuses while anything is undecided, so a
      queue where every item carries the same wrong `day_id` is a queue that has to be rejected
      whole — which costs another model call to redo and may make the same mistake again.
      **The database already permits the edit; only the screen does not.** `changeset_item.proposed`
      is `jsonb` and `changeset_item_update_admin` admits any Tour admin, so correcting a value is a
      PostgREST call a reviewer could make today by hand. The two guards that matter hold whichever
      way it is written, because both are CHECKs rather than screen logic:
      `changeset_item_proposes_no_reserved_columns` still refuses `tour_id` and `auth_user_id`, and
      `changeset_item_proposes_no_create_only_columns` still refuses `person.email` on an update.
      That is worth knowing before designing anything — this is a UI gap, not a schema one.
      **The suite already measures the wrong-existing-Day landing, and this entry said it did not
      until its own review checked.** That was the entry's stated half-to-fix-first and it was
      false: `scripts/eval-cases.ts` asserts `day_id` in four places across three cases — `:479` and
      `:525` against `FIXTURE.sonomaDay`, `:661` and `:663` on `accommodation_booking` and `travel`
      — and `says()` is string equality against the resolved uuid, so an item on the wrong existing
      Day fails. The comment at `:470` says outright that leaving `day_id` out "was the hole a review
      found", so this was found and closed once already and the entry proposed rediscovering it.
      `day-that-is-not-on-the-tour` is the one case where the reading looked right and is not: its
      Source describes a show on the 8th, a date the Tour does not have, so an Event on _any_
      existing Day is a `create` and the `never` invariant catches it. Its own `about` says so.
      **What is genuinely missing is narrower, and it is this Source rather than a whole arm.** The
      suite grades wrong-Day landings on sources it already has; it has no case shaped like the one
      that produced this bug — a Source whose dates the model resolved to the wrong existing Day of
      a Tour that _does_ have them. M2-14 measured the invention half at 5 of 20 before its prompt
      fix and 0 of 20 after; that is the arm this would extend, not open.
      **And the Source that produced this one is still on disk.** ADR
      0003 keeps a Source verbatim and M2-01 built the table for it, so the email is recoverable and
      this is reproducible rather than anecdotal — `source.content` for a paste, the bucket object
      for a file. **What went wrong is not yet known** and the case is what would establish it: a
      relative date the model resolved against the wrong anchor, an ambiguous one, a Source with no
      date where it guessed, or a misread handle in the grounding context are four different bugs
      with four different fixes, and one of them is a prompt change rather than a screen.
      **Three shapes for the screen, and the ask names the third.** _Edit the value in place_ is the
      smallest and reuses the card that already renders before-and-after. _A Day picker on the
      reference column_ is narrower still and fits this bug exactly, since the defect is one column
      and not the item; it is close kin to the entity-resolution conversion M2-05 asked for and
      M2-06 still records as not built, and inherits the three constraints M2-06 sets out. Not
      M2-24, which this entry cited until its review checked and which is about `visibility` drawn
      as free text. _A chat on the
      Changeset_ is what was asked for and is the one that matches "chat-first data entry", the
      sentence AGENTS.md opens its own description with — `AGENTS.md:13`, because lines 1-9 are the
      injected Next.js block and this entry said "first line" until its review resolved the
      pointer.
      **What the chat drags in, none of it a reason not to build it.** It is a model call per turn,
      on the one path in this app that costs money — and the deployed path is uncapped, because the
      $50 key covers the laptop and production authenticates by OIDC (M2-07 records that as a
      deliberate call). It needs the same grounding context the extraction had, or a correcting turn
      re-invents the Days the prompt was taught not to create. It is a second model surface with no
      eval arm, where the first one has ten cases and a probe. And it needs an answer to the
      provenance question the other two shapes need as well.
      **That question is the one thing here that is not a matter of taste.** `apply_changeset` writes
      `source_id` from the Source for every create, and M2-01's own words are that null there means
      "a human put this here" rather than missing data. A value a human corrected on the review
      screen is neither: the record came out of the email and that field did not. Three answers are
      available and none is obviously right — leave `source_id` alone and accept that it now means
      "mostly from here", clear it and lose the trace on the eight fields that were right, or record
      the correction on `changeset_item` where `applied_id` already lives, which is where M2-01 puts
      "the other half of provenance". **The middle one may not be available**, which the review
      raised and did not settle: ADR 0003 says "every written record retains a reference to its
      Source, so any field can be traced back to the email or image behind it", and whether that is
      a hard invariant or a design intent decides whether clearing `source_id` is a choice at all.
      Read the ADR before counting to three. Decide it before drawing anything, because all three
      shapes hit it.

- [x] **M2-37** The unresolved chip asks a question the app has no way to answer. Reported while
      using it, against 31 Aug on the deployed tour: "it displays 'Desination?' and i don't see any
      way to change that."
      **The chip is derived, and the column behind it had no control anywhere.** `unresolvedLabel` in
      `src/lib/tour/day-list.ts` asks `placeOf`, which reads the linked Venue's name and then
      `day.city` — so a travel Day with neither draws `DESTINATION?` on the Tour view and on the Day
      Sheet, which is M1c-03 working as designed and only works if a human can reach the field. They
      could not. Grepped rather than recalled: `day_type` and `notes` were the only
      `from("day").update` calls under `src/`, and the day editor's Venue card is read-only by the
      call M1c-07 recorded — a Venue means a picker over every Venue the organization holds and that
      screen does not exist. `day` is a Changeset target with `city` among its extractable columns
      (`src/lib/tour/extract.ts`), so the one path that worked was to paste something into `/chat` and
      approve the proposal. That is a fine way to enter an advance and no way to type in a city
      somebody has just decided on.
      **The trap underneath it, which is why the field ships with a hint rather than bare.** The
      editor's TRAVEL section has had a `Destination` box since M2-28 item 4 and it writes
      `travel.destination` — a leg of a journey, not the Day. Filling it in does not touch the chip.
      Visible on the seeded 31 Aug on the local stack, whose leg already reads `JFK → LAX` under a Day
      still asking for a destination: one word, two fields, one screen.
      **What was built.** `DayCity` (`src/app/day/[id]/edit/day-city.tsx`) under the day type picker
      and above SCHEDULE — the two together are what the chip is derived from, the type deciding which
      question is asked and this being the Day's half of the answer — and `setDayCity` beside the
      other two `day` writers in that route's `actions.ts`, through the same `write` helper, `bounded`
      at the default 200, `revalidate` and `stampDay` like every other action there. No migration: the
      column has existed since `20260820190000_core_schema.sql`. It is a deviation from
      `design/DayEditor.dc.html`, which draws no city control, stated in the file the way
      `day-notes.tsx` states its own.
      **Measured on the local stack as the seeded tour admin, not reasoned about.** Saving `Burbank`
      against `…0021` cleared the chip on the Day Sheet and on the Tour view and renamed the Day in
      the editor's own rail — `titleOf` and `unresolvedLabel` are one implementation, so all three
      moved together. Saving three spaces wrote NULL, read back out of Postgres, and the chip came
      back. 201 characters was refused with "That city was 201 characters and the limit is 200", and
      the row was untouched.
      **Built controlled, and that is the one deliberate difference from the note below it.** Measured
      both ways in the same pass: uncontrolled, the 201-character refusal reset the box to the
      11-character city the server had rendered, so the reader was told to trim text that was no
      longer on the screen — M2-30's first half exactly, on a field that had not shipped yet.
      Controlled, the 201 characters were still there. It therefore does not join that entry's list of
      five, which stands as it was. What it costs is cosmetic and is written beside the code: after a
      save the box holds what was typed and the row holds what `bounded` trimmed, so those three
      spaces stayed on screen against a NULL until the next load.
      **What it deliberately does not do.** A show, press or rehearsal Day's chip asks for a _Venue_,
      and a city on one of those will not clear it — the hint says so rather than leaving it to be
      found. Answering that one is the Venue picker, which is still not built and is still the same
      call as ADD DAY.
      **Reviewed adversarially by a fresh-context agent before merge (AGENTS.md). Four findings;
      three fixed here, one recorded against M2-30.** Two were the same defect from opposite ends and
      both were the comment bug this repo keeps paying for. **The hint and the doc comment both said a
      city on a show Day "prints under the venue name"** — true of a show Day that _has_ a Venue,
      which is exactly the Day that has no chip, so the sentence was false for every reader it was
      written for. With no Venue, `placeDetailOf` returns null and `titleOf` falls through to
      `placeOf`, so the city becomes the Day's headline. **And the editor's own VENUE card could never
      say what the new field had just written**: `placeDetailOf(day) ?? "Nowhere named yet."` sits in
      the branch that only renders when the Day has no Venue, and `placeDetailOf` returns null the
      moment `venueOf` does — so the left side was unreachable and the card always read "Nowhere named
      yet.". Latent while nothing could write `day.city`, live the moment this task could, which is
      AGENTS.md's widening rule landing two sections down the same screen. It is `placeOf` now, and
      the rail's docstring lost a `placeDetailOf` it never called. The fourth is the stale-seed half of
      M2-30, which the controlled shape buys into deliberately.
- [ ] **M2-38** Half the day editor's fields explain themselves only to a screen reader, and the
      `+1` box is the worst of them. Raised from use: "what does this do", about a checkbox whose
      whole meaning — an Event after midnight belongs to the Day it followed, ADR 0001 — is carried
      by an `sr-only` span reading "Happens after midnight" and a two-character label a sighted
      reader has no way to expand.
      **`DayCity` is the precedent and the shape is settled**: a `text-dim text-13 text-pretty`
      paragraph under the control, three sentences, each about a different way the field is easy to
      get wrong. `day-city.tsx:91` is the worked example and its docstring argues the sentences.
      **One paragraph per section rather than one per field**, because the schedule is a six-track
      grid and the `+1` column is 52px — a per-column hint means a second grid row that has to agree
      with `GRID`, which is the arithmetic-in-two-places failure that file already records about its
      last track. So SCHEDULE gets one paragraph and the travel card gets one.
      **What has no visible explanation today**, read off the two editors rather than guessed: `+1`
      on both, in `schedule-editor.tsx:241` and `travel-editor.tsx:396`; the KIND select, where
      choosing `Set` is what makes the Day Sheet draw that row in orange and nothing says so; the two
      zone boxes on a Travel leg, where blank means the Day's own zone and the placeholder is the
      only hint; and the time fields, whose format lives in a `title` attribute, which is a tooltip
      and therefore invisible on the phone this app is read on.
      **Not a tooltip and not a `title`**, for that reason. **And not a change to any `sr-only`
      text** — those are correct, and a visible paragraph is additional to them rather than a
      replacement, so a reader working by ear does not lose the shorter sentence.
- [ ] **M2-39** Seven Save buttons on the day editor look identical whether or not there is anything
      to save. Raised from use alongside M2-38: a button that is always ripe tells a tour manager
      nothing about whether the thing they typed is in the database, on the one screen where that is
      the whole question.
      **The treatment is decided**: clean is `text-faint` on `border-rule-soft` — the token is
      already documented in `globals.css` as "placeholder and not-yet-actionable text" — and ripe is
      today's `text-blue` plus a `border-blue`. **Pressable either way, not `disabled`**, because a
      bug in the dirty check would then lock an admin out of saving at a load-in, and this app's
      whole posture is that a write fails loudly rather than silently not happening (ADR 0004).
      **Not orange.** Orange has three uses and one primary action to a screen, so seven orange
      buttons would spend the colour the set time depends on.
      **It closes the first half of M2-30 rather than working around it.** Knowing whether a field is
      dirty means holding what was typed, which is the `useState` draft M2-30 asks for on
      `day-notes.tsx` and on `schedule-editor.tsx`'s four fields — so the same change answers both,
      and `travel-editor.tsx` is already the worked example including the thing that example alone
      carries: a controlled `<select>` is reset where a controlled `<input>` is not, and the fix for
      it is different. Doing ripeness by reading `value` against `defaultValue` on an input event
      would leave M2-30 open and give the screen two mechanisms.
      **M2-16's hover convention lands on these buttons here**, deliberately deferred from that PR:
      the six Save/Add/Remove buttons repeat one class string that this task rewrites anyway, so
      hovering them separately would be two passes over the same lines. Bordered control, so it is
      the border-to-`blue` step, which has to be chosen from the same table as the ripe state rather
      than layered on it — `cn` joins and does not resolve.
      **What is NOT a Save button and should not grow one**: the day-type chips and the two STAFF
      ONLY switches post on press and hold no draft, so there is nothing for them to be ripe about.
- [ ] **M2-40** M2-16 declared a hover convention app-wide and applied it to two screens, and about
      twenty-six controls across five screens still do not follow it. Found by PR #76's review, which
      is the right outcome: the rule is written down in `globals.css` and the sweep that makes it
      true everywhere is a task rather than a paragraph in somebody else's PR.
      **Eight anchors pinned by a colour utility**, which is the exact defect M2-16 diagnosed on the
      Day Sheet and did not sweep: `changeset/[id]/page.tsx:177` and `:322`, `sources/page.tsx:102`
      and `:149`, `sources/source-row.tsx:72`, `chat/page.tsx:216`,
      `day/[id]/edit/assignment-list.tsx:121`, and `day/[id]/edit/page.tsx:283` — the day editor's
      own back chevron. **That last one is outside M2-39's deferral and this entry exists partly to
      say so**: M2-39 covers the editor's six Save/Add/Remove buttons, and a chevron is an anchor.
      `day/[id]/edit/page.tsx:168`, PREVIEW SHEET, is the same miss from the other side — a
      `border-rule text-ink` control, which is precisely the "a bordered control lifts its border to
      blue" shape the convention describes.
      **Seventeen raw `<button>` elements that never go through `PanelButton`**: six in
      `people-list.tsx`, three each in `tour-notes.tsx`, `sources/source-row.tsx` and
      `changeset/[id]/decision.tsx`, two in `chat/source-box.tsx`. `grep -c hover` is 0 in all of
      them.
      **The sharpest one is a second hand-rolled orange primary.** `changeset/[id]/decision.tsx:39`
      is `bg-orange text-ground` written out rather than a `PanelButton`, so after M2-16 the
      Changeset review can show two filled primaries side by side that behave differently under the
      pointer — one lifting, one not. `decision.tsx:35` is a filled **green** control, which is the
      case `globals.css` names when it says there is no brighter orange or green and which no code
      handles either way. **Whether these become `PanelButton`s or keep their own classes is the
      decision this task owns**, and it is a real one: a filled green variant is a fourth entry in a
      table that has two, and `panel-button.tsx` already argues that its size and variant are not
      independent.
- [x] **M2-41** The TRAVEL block on the Day Sheet answered "which aircraft type" more loudly than
      "is this mine". Raised from use against a Day of three flights and a van: "the visual
      information hierarchy in this area is not good. The main concern is who? Each person needs to
      know what is happening to them."
      **What was actually wrong, read off the screen rather than inferred.** The block drew route →
      paperwork → who → note, so a name sat at `text-13 ink-soft` _beneath_ a full-width `text-14`
      mono line carrying the carrier, "(operated by Alaska Airlines)" and a record locator — the longest
      and loudest line in the block, and the one nobody needs at 05:00. The name shared its exact
      treatment with the note under it, so the two read as one paragraph.
      **Grouped by the passenger SET, not by person, and that is the decision the whole thing turns
      on.** Filing each leg under everybody on it is two lines from the same starting point and
      prints the shared van twice — the shape the request explicitly ruled out ("Rae with his
      flights, Mari with his, then all of them with the van"). A set has one home, so a leg is drawn
      once whatever the size of the group. `scripts/probe-travel.mts` asserts exactly that as a
      property — four legs in, four legs out — and it was falsified before being believed: the
      broken implementation was written, run, and failed seven of the twenty checks including that
      one, with `shared` appearing twice in the id list.
      **A Day with no assignments grows no heading it has no answer for**, which mattered more than it
      looks. M2-22 shipped assignment a fortnight ago and most legs on the real tour still carry
      nobody, so a version heading every one of them "Not assigned" would have made the common Day
      worse in order to improve the rare one. The bucket earns its label only when some other group
      has one, and it sorts last however early its legs depart — housekeeping does not interrupt two
      people's mornings.
      **A name is content and `Not assigned` is a label, so they are not drawn alike.** Every
      uppercase tracked string in this app is a label — SCHEDULE, PRODUCTION, STAFF ONLY — and a
      person is not one; `Contact` has printed names in body face since M1c-04. So a name takes body
      face at the block's top ink with a hairline running off it, and the bucket takes the label
      idiom. That is a deviation with nothing to deviate from: **TRAVEL has no artboard**, which
      `day-sheet.ts` and `travel-editor.tsx` both already state from their own ends.
      **The time came out of `meta` and travels with the route**, because it was the third thing
      joined into that mono line and therefore the part that wrapped. A time is the second question
      anybody asks of a leg, after whose it is.
      **The plain-text export follows, and it is where "who" matters most rather than least** — the
      point of it is that the crew read the sheet in a group chat, and "who is on the 06:40" is
      exactly what gets asked there. One correction fell out of building it: the group heading
      carried a STAFF ONLY marker at first, which put `(STAFF ONLY)` on four consecutive lines for a
      single leg. The screen draws one badge per record, so the export does too; a group is a
      heading over records and not a record.
      **THE FIRST VERSION NEVER GROUPED ANYTHING, and the probe passed 20 of 20 against it.** Found
      twice over — once while preparing the `Everyone` change, once by PR #77's review, which reached
      it from the other end. The key was built from the JUNCTION row's id, which is a fresh uuid per
      assignment; so two legs carrying the same person could never share a key, and the Day that
      raised this task drew one heading per flight with the same name over each — worse than what it
      replaced, because the repeated thing is now the loudest. Measured before it was believed:
      two groups, headed "Rae Okafor" and "Rae Okafor".
      **The probe was blind to it because every fixture had a distinct passenger set**, so four legs
      in and four legs out was satisfied by any one-leg-one-group mapping — including one that merges
      nothing. It caught the wrong implementation that was tried and missed the one that shipped,
      which is AGENTS.md's PR #47 lesson landing on the other side of the same file. The property is
      asserted directly now — the same person on two legs, the same pair on two legs, and fewer
      groups than legs — and those cases were written first and watched fail.
      **`Everyone` when the leg carries the whole party**, asked for from use once the block was
      readable. The roster is `day.tour.tour_person`, already in `DAY_SHEET_COLUMNS` because CONTACTS
      renders it, so it costs no second query — and the same `person_id` that fixes the key is what
      makes the comparison possible at all. **Set equality, never a count match**: three riders one of
      whom is not on the roster is not everyone even where the roster is three. **And never for a
      group of one** — on a solo tour the single Person is technically the whole party, and the word
      is strictly less useful than their name. An unreadable roster never answers it.
      **A leg whose riders all fail to resolve is NOT a leg nobody is on**, and it was about to be
      labelled as one. `person` is nullable because the embed is, so RLS dropping every rider left the
      leg in the empty bucket under the "Not assigned" label — turning an absence of information into
      an affirmative false claim, on a screen whose whole job is telling people what is true. It keys
      separately now and stays headingless, which is what the block drew before this task.
      **The second review found that the first fix for that had made things worse, and the third
      version is simpler than either.** Round two gave a leg whose riders all fail to resolve a
      headingless bucket of its own — which was emitted directly after the last named group with no
      separator at all in the export and 6px on screen, so those legs read as belonging to the person
      named above them. A stronger false claim than the "Not assigned" it replaced. Both buckets
      carry a label now and neither label is a claim about people: "Not assigned" says the rows are
      not there, "Nobody named" says they are there and could not be read. **One rule decides
      whether a bucket is labelled at all — unless it is the only group on the Day** — which replaces
      two rules that between them produced a headingless group in the middle of the block.
      **And a leg is filed under its passenger set only if EVERY rider resolves.** Round two fixed
      the all-null case and left the partial one, so a leg carrying three riders one of whom was
      orphaned came out headed by the two that did resolve — a set that is wrong rather than
      incomplete, merged with a genuinely different leg carrying only those two. The cost is stated
      rather than hidden: such a leg loses its seat line as well. **Not "because the app cannot say
      whose seat it is", which is what this said and is false** — on a leg carrying one rider who
      resolved and one who did not, it can and it knows. It is a policy: the app will not attribute a
      leg it cannot fully read. Whether that is the right policy is M2-43, raised by PR #77's third
      review rather than answered inside it, because every alternative is a new shape and this is the
      third round on one block. **This is reachable rather than theoretical** — `travel_person_insert_admin` needs
      only `can_admin_day` and does not require the Person be on the Tour, and `/chat` can propose a
      `person` and a `travel_person` together, so an orphaned rider resolves for nobody including the
      admin who created them.
      **Two Persons sharing a `full_name` split one passenger set into two identically-headed
      groups**, which is the junction-versus-Person confusion surviving in the sort tiebreak: names
      tie, the tiebreak falls to the junction row's id, that differs per leg, and the key was the join
      of ids in that order. The key sorts the ids now, so it cannot depend on how the names read.
      **HOTEL is untouched by the restructure and IS touched in one place**, which is the honest
      version of a sentence that said "deliberately untouched" flat. `peopleOn` dropping a blank
      `full_name` reaches `assignmentLabels`, so a blank-named guest in room 412 no longer prints as a
      bare `412` on the hotel card — a room number with nobody against it, which is the labelled blank
      that function's docstring already says it drops. Measured both ways by PR #77's fourth review.
      `room_count` is a separate fact in `meta`, so the booking still says how many rooms there are.
      **The restructure itself stops at TRAVEL.** `bookingLines` still returns
      `people` and the card still prints `Rae Okafor 412` under the confirmation code. One booking to
      a Day is the ordinary case, so the hierarchy problem this task fixes does not arise there yet —
      and pulling it in would mean rewriting a second block inside a PR that already rewrites one,
      which is how one round becomes four.
- [ ] **M2-43** A Travel leg with one unreadable rider tells the reader less than the app knows.
      Raised by PR #77's third review, which recommended recording it rather than fixing it inside a
      PR already on its third round — the reasoning is AGENTS.md's, that a triage which changes the
      approach is a new task.
      **What happens today.** `travelGroups` files a leg under its passenger set only if every rider
      resolves; otherwise the leg goes to the `Nobody named` bucket and its `details` are dropped. So
      a leg carrying Rae in 3C and one orphaned rider renders with no name and no seat, where before
      M2-41 it printed `Rae Okafor 3C`. Three things fall out and none is obviously right.
      **The label is a policy wearing a fact's clothes.** `Nobody named` reads as "the app could not
      read who", and on this leg it read one of them fine. The comment in `day-sheet.ts` says so now,
      which is honest and is not the same as being good.
      **Real data disappears.** The seat is the one thing on a travel line a crew member is looking
      for at 05:00, and it is dropped to avoid making a claim about the set.
      **Different sets are merged.** Every partially-read leg and every wholly-unread leg on a Day
      land in one bucket, so three genuinely different passenger sets draw as one group. Round two of
      that PR objected to a partial leg merging with one other leg; this merges it with all of them.
      **The alternatives are all new shapes**, which is why none was taken: a per-leg bucket key, a
      heading that names who it can and marks the rest (`Rae Okafor +1`), or refusing to draw the leg
      at all. Each is a decision about what the sheet promises, not a line to correct.
      **An arrival with no departure renders as if it were a departure**, which is the one thing in
      this entry that could mislead somebody standing in an airport. `joinParts` drops the missing
      half and leaves a bare `11:00`, so a leg that only knows when it lands reads exactly like a leg
      that leaves then. Pre-existing — `travelLines` has joined the two ends since M1c-04 — and M2-41
      made it louder by pulling the time out of the mono line into the block's brightest ink. It is a
      `probe:travel` case (`an arrival alone is indistinguishable`), so whoever takes this has a
      check to turn green rather than a sentence to trust. Raised by PR #77's fourth review, which
      reached it by reading; the assertion is what settled it.
      **Two smaller things belong here.** The plain-text export throws `heading.kind` away, so `Rae:`
      and `Nobody named:` are formally identical there while the whole argument on the screen is that
      a name and a label are not drawn alike — the export already has a label idiom (`TRAVEL`,
      `(STAFF ONLY)` are uppercase) and the field is sitting there. And the reachability that makes
      all of this live is worth closing at the source: `travel_person_insert_admin` requires only
      `can_admin_day` and does not require the Person be on the Tour, so `/chat` can propose a
      `person` and a `travel_person` together and produce a rider `person_select_colleague` admits
      for nobody — including the admin who created them.
- [ ] **M2-42** The model writes the whole confirmation email into `travel.notes`, so the Day Sheet
      prints the same facts twice. Seen on production while M2-41 was being drawn, and it is an
      extraction problem wearing a layout problem's clothes — no arrangement of the block fixes it.
      **The instance.** A leg whose `people` line reads `Rae Okafor 14C` carries a note reading
      "Rae Anne Okafor. Seat 14C. Reservation code QZRTWM. Embraer EMB 175. Economy." —
      the name a second time in a longer form, the seat a second time, and a reservation code that
      has a column of its own in `reference`. Another on the same Day restates the departure
      terminal, the frequent flyer number and the reservation code twice within one sentence.
      **So the question is what `notes` is FOR**, and the answer the extraction prompt is giving is
      "everything I read", which makes it a transcript rather than a note. `day-notes.tsx` has the
      opposite and correct model for the Day's own note — the tour manager's own words. The fix is
      most likely in `src/lib/tour/extract.ts`'s column description rather than anywhere on a screen,
      and it wants a case in `scripts/eval-cases.ts` so it stays fixed.
      **Worth knowing before starting: this is grading model output, so `npm run probe:eval` is the
      instrument** and it costs about fifty cents a pass against a gateway key with a $50 monthly
      cap (AGENTS.md). Do not go at it by rewriting the prompt and reading one flight.
- [x] **M2-44** The Tour view says what each Day is and never whether it is ready, so the screen a
      tour manager opens twenty times a day cannot answer the question they are opening it with:
      what is still missing. Designed and not built — the canvas is at
      (private design canvas, not published) and carries seven
      artboards: the screen, the state matrix, the six travel modes, admin-versus-crew, and the two
      placements this one was chosen over.
      **Five requirements, in five fixed slots, in this order** — travel, accommodation, schedule,
      venue, assigned. Each is a question the schema can already answer. Travel is a `travel` row on
      a travel Day. Accommodation is an `accommodation_booking` on every Day but the last. Schedule
      is an `event` carrying `kind = 'set'` on a show Day. Venue is `day.venue_id` plus
      `venue.address` plus a `venue_person` to ring. Assigned is `travel_person` and
      `accommodation_booking_person` on any Day holding a Travel or a booking. **A requirement that
      does not apply draws nothing and keeps its slot**, which is the whole of what makes the column
      readable down eight rows.
      **Three states, and no new colour, because the palette already had all three.** `green` is
      confirmed, `unresolved` is a human still has to decide this — the same amber as the chip
      already on that screen — and `faint` is not-yet-actionable. Missing and partial are the hollow
      glyph in those two colours; done is a filled silhouette in green. **Done knocks its interior
      detail out in the row's own surface** rather than in a second stroke colour, so one mark reads
      the same on `ground`, on `stripe` and on today's `selected` row. That is the trick the TODAY
      badge and the Changeset's APPROVED tick already use, and it is what stops this needing a
      surface-aware icon component.
      **Placement is direction A: a trailing cluster, right edge on the gutter.** It costs the venue
      name 94px — `Alder Creek Estate Winery` is about the longest that still fits — and it buys a
      column of glyphs that runs dead straight, which is the only reason a gap is findable without
      reading. **Today's row stacks the TODAY badge above the cluster instead of beside it**: side by
      side the two want 160px and the venue name truncates to three words, stacked they want 94px and
      the cluster's right edge stays on the gutter, so the column runs straight through the one row
      the screen draws differently. The two rejected placements are on the canvas with their costs
      written on them rather than described here.
      **The travel slot draws the Travel record's own `mode`**, six glyphs, and the artboard shows
      each at 22px and again at the 14px that ships. `travel.mode` is `not null default 'flight'`, so
      the plane is the schema's own default rather than a fallback the design invented — and it is
      what the missing state draws too, because a Day with no Travel row has no mode to read.
      **A Day can hold several Travel records** and the design draws the first by departure time; a
      flight and the drive from the airport is the ordinary case, so this is a call worth confirming
      rather than a fact.
      **Admin only, gated on `canAdminTour`** — which this page already calls for the note panel, so
      it costs no query. Fold its third answer to false the way the page already does: the reader who
      cannot be confirmed as an admin gets the row exactly as it is today, which asserts nothing.
      **Three things the design deliberately did not settle.** Accommodation is drawn as not
      applicable on the final travel-out Day, because the party goes home — wrong if anybody
      overnights before an early flight. Travel is required on travel Days only, so a show Day with a
      four-hour drive shows an empty slot; requiring it everywhere would put a permanent gap on five
      of eight rows. And the partial thresholds are prose on the artboard rather than anything the
      schema enforces — a booking with no `confirmation_code`, a Travel with no times, a Venue with
      no contact — so whoever builds this is choosing them, not reading them.
      **The real cost is queries, and it should be designed before a line of this is written.** The
      page makes two reads today: the Tour's Days, and Events for today alone. Readiness asks about
      `event`, `travel`, `accommodation_booking`, `travel_person`, `accommodation_booking_person` and
      `venue` across the whole routing. Prefer embeds on the `day` select already there over six more
      round trips, remembering that a PostgREST embed is named after the table and that M1a-09's
      composite keys are why `venue:venue_id(...)` returns PGRST200. RLS answers every one of them,
      so there is no filter to write and an empty result is an answer (ADR 0002).
      **Accessibility is a decision here and `src/app/icons.tsx` does not already answer it.** Every
      glyph in that file is `aria-hidden` because it sits beside its own label; these five sit beside
      nothing, inside a link whose accessible name is already the day, the place and the day type.
      Naming all five makes that name fifteen words on every row; hiding all five puts the
      information nowhere for a reader who cannot see it. The likely shape is one `sr-only` sentence
      per row naming only what is not done, which is also the only part worth saying aloud.
      **Print is probably `print:hidden`**, on the changed dot's argument: a printed tour list has no
      reader who can act on a gap. Same call, one line, worth making deliberately rather than by
      omission.
      **On the seeded tour every mark is missing, and that is correct rather than broken.** The seed
      holds no Travel, no bookings, no Events and no venue addresses on purpose (ADR 0003), so a
      local run of this screen is a wall of `faint` glyphs. `supabase/fixtures/` exists for exactly
      this and does not run here — the docker form in AGENTS.md does. The canvas says the same thing
      in an annotation, because the states drawn on its rows are illustrative and its venue names,
      dates and day types are the seed's.
      **The artboards are not in `design/`.** They are the canvas linked above, which is not one of
      the six approved screens. `src/app/icons.tsx` opens by saying every path in it is traced from
      an artboard, so either the `.dc.html` files come into `design/` with this task or that file's
      comment says where these five came from instead. Do not let it say "traced from an artboard"
      about something nobody can open.
      **The accommodation slot cannot see a stay that spans nights, which is M2-45.** A booking
      hangs off one `day_id`, so the Hotel Saltgrass's two nights in Ventura draw as a gap on 1 Sep,
      the show Day the party sleeps through. Build this first if you like, but say in the code which
      of the two claims the slot is making.
      **Built as designed, and these are the calls the build had to make that the design handed it.**
      Direction A, five slots, three states, admin only. `src/lib/tour/readiness.ts` is the logic,
      `src/app/readiness-marks.tsx` the glyphs, and `npm run probe:readiness` is thirty-seven cases
      over the thresholds — which is where the settling is recorded, because a wrong threshold is the
      one thing here that fails silently.
      **The thresholds, each the weaker of the two available claims.** A booking is amber on a
      missing `confirmation_code`, and the artboard's "fewer rooms than people" is not implemented:
      `room_count` counts rooms and nothing in the schema says how many people sleep in one, so the
      test needs a party size and an occupancy rule, both invented. The schedule is green on a `set`
      carrying a time, and the artboard's "and a van call to end the night" is not required — a van
      call is not a thing every Day has, and requiring it would draw amber on four of the five show
      Days here for something that is often not a gap. Assigned is about records rather than people,
      green when every Travel and every booking on the Day carries somebody, for the same reason:
      "everyone travelling" needs a party size, and `tour_person` counts the whole party including
      the people not on this leg. And the accommodation slot draws M2-45's weaker claim — a booking
      filed against this Day, not a bed tonight — which `accommodationState` says out loud.
      **Two mixtures, and they take opposite rules on purpose.** Travel takes the WORST of its legs —
      a complete flight beside an untimed drive is amber, because judging only the first would let
      the flight hide the drive on the screen whose whole job is finding it. Assigned takes the
      MIXTURE — a flight with the band on it beside a van with nobody is amber rather than grey,
      because grey on that row reads as nobody being on anything. The glyph still draws the earliest
      leg by departure, as the canvas says; an untimed leg sorts last, so an empty record cannot
      choose the glyph for a flight that is fully booked.
      **Admin-only is load-bearing rather than a permission tidy-up, and that is worth knowing before
      anybody widens it.** `travel_select_visible` and `accommodation_booking_select_visible` are
      `can_admin_day(day_id) OR (visibility = 'tour' AND can_read_day(day_id))` — read out of
      `pg_policies` — so a crew reader is answered with the subset marked `tour`, and a Day whose only
      booking is staff-only comes back to them with no bookings at all. Drawn for them, this cluster
      would say a booked Day has nowhere to sleep. An admin sees every row, which is the only footing
      a completeness claim can stand on.
      **The queries: one extra round trip, for admins only, and the page got shallower.**
      `DAY_READINESS_COLUMNS` is a second `day` select carrying `travel`, `accommodation_booking`,
      `event` and `venue` as nested embeds — measured against the local stack as the seeded admin, it
      answers `error: null` with `travel_person` inside `travel`. A second select rather than embeds
      on `TOUR_DAY_COLUMNS`, so a crew reader does not pay for rows they will not be shown and the
      day editor's rail does not grow four embeds it never reads. `canAdminTour` moved up a wave to
      sit beside the Days, since the readiness read is gated on it; the page is now three round trips
      deep rather than four, for everybody.
      **`DAY_READINESS_COLUMNS` is one long line over the print width and has to be** — supabase-js
      reads the select string as a LITERAL type to work out what comes back, and the readable
      `[…].join(", ")` costs the rows their type. **PR #78's review measured what that actually does
      and this entry had it wrong**: it fails loudly, not silently. Written as a `.join` and run
      through `npm run typecheck`, `page.tsx` answers `TS2339` at the call site, naming
      `GenericStringError` — so the drift check `ReadinessDay` exists to be is not lost, it is the
      error. What the error does not do is name the string or the fix. The claim it replaces was
      reasoned from the widening rather than run, which is the born-false shape this repo keeps
      catching.
      **The travel glyph sorts by instant, through `inTravelOrder`.** Also PR #78's review: the
      first version compared `depart_at_local` as text, under a comment claiming a Day is one date
      in one zone — which `travel.depart_timezone` exists to contradict, and which `day-sheet.ts`
      had settled for the Day Sheet's own list one commit earlier (M2-28 item 4). Two
      implementations of "which leg is first" is one more than this app should have; the readiness
      query now selects what that helper needs and calls it, so an untimed leg sorts last and the
      final tie breaks on the id rather than on PostgREST's heap order.
      **Done knocks its detail out with an SVG mask, not with a stroke in the surface's colour.** The
      canvas draws those seams in flat hex per artboard, which is the only means a static artboard
      has; copied, it would need the glyph to know which surface it sits on, and would still be wrong
      on hover, where the row changes surface and the glyph does not. Measured rather than reasoned:
      painting one row's background red in the DOM turned that row's bed seam and clock hands red.
      Each mask id is built from the Day and the slot, so it is unique in the document without a
      shared `<defs>` block for the marks to depend on being rendered.
      **A correction to this entry's own measurement.** "It costs the venue name 94px —
      `Alder Creek Estate Winery` is about the longest that still fits" is six pixels optimistic. Built
      and measured in a 390px window: the cluster is exactly 94px with its right edge on the gutter at
      372, no horizontal overflow, and the title column is 180px — where that name needs 186, so it
      truncates, as `Juniper Ridge Memorial Library` (193) already did before this task. Left alone:
      the row has truncated long venue names since M1c-03 and the canvas writes "Juniper Ridge Mem.
      Library" on its own today row, so this is the cost direction A was chosen knowing about, six
      pixels deeper than it was written down.
      **The glyphs took the second half of the either/or above.** They are not in `design/`; the
      header of `src/app/readiness-marks.tsx` says they are traced from this entry's canvas and names
      it, so nothing in the repo says "traced from an artboard" about a file nobody can open.
      **Said aloud, only where there is something to say.** One `sr-only` sentence per row naming the
      gaps and nothing else — "Missing: accommodation and schedule. Half done: venue." — and silence
      on a Day with none, which is the same answer the changed dot gives. "Assignments" is
      `CONTEXT.md`'s word and the one that survives being put in a list. `print:hidden` on the whole
      cluster, sentence included, on the changed dot's argument.
      **Three things stay open**, the canvas's two and a third found while building. Accommodation is
      still not asked on the last Day, and travel still only on travel Days. And venue and schedule
      are asked on show Days only, which is narrower than the amber chip on the same row:
      `unresolvedLabel` asks a press or a rehearsal Day for a Venue too. They answer different
      questions — the chip asks whether the Day knows where it is, the cluster whether it is ready to
      be worked — so widening one to the other is a design call rather than a consistency fix.
      **On the seeded tour every mark is grey or absent, as this entry predicted.** The states above
      were read against a local stack carrying earlier probes' leftovers — three legs and a booking on
      31 Aug, ten Events and an addressed Venue on 2 Sep — which is what a tour with something in it
      looks like and is not what `supabase db reset` gives you.
- [x] **M2-45** An Accommodation booking that spans nights can only sit on one Day, so the other
      night's Day Sheet shows no bed. `accommodation_booking.day_id` is `not null` and singular,
      and every read in the app goes through the Day embed — `src/lib/tour/day-editor.ts`, the Day
      Sheet, and `DAY_READINESS_COLUMNS` in `src/lib/tour/readiness.ts`. Nothing anywhere asks
      which booking covers a given night.
      **The instance, found on production while checking M2-44's data.** The Hotel Saltgrass in
      Ventura is one booking over two nights, 31 Aug to 2 Sep, and the whole party lands at SBA on
      the 31st. Hung on the 1st it left the arrival Day blank; anchored at check-in on the 31st —
      which is where it now is — it leaves the show Day blank. Both are wrong and the row cannot be
      made right, which is what makes this a task rather than a data correction.
      **The columns already answer it.** Run against production across all eight Days, the predicate
      `ab.check_in_local::date <= d.date and d.date < ab.check_out_local::date` returned the Saltgrass
      on both 31 Aug and 1 Sep, the Kelp Line Hotel on 6 Sep alone, and nothing on the four uncovered
      nights. So this is about where the question is asked and not about facts nobody has.
      **Two shapes were on the table and the first was taken: read by interval, `day_id` stays the
      anchor, no schema change at all.** The link table would have made coverage a row and kept the
      Day embeds working, and it was rejected on cost — a new table means a migration, a trigger to
      keep it true, and four separate lists in `rls.sql` that AGENTS.md warns go on silently not
      asserting it. What was needed instead was one pure function and two second queries.
      **`coversNight` is a half-open interval on calendar dates and the ends are not symmetric**:
      `check_in::date <= date` and `date < check_out::date`, because you sleep on the night you
      arrive and not on the night you leave. A `<=` at both ends would have claimed 5 Sep —
      Sacramento, genuinely unbooked — was covered.
      **A booking with no dates falls back to its anchor, and that is the common shape rather than a
      defensive branch.** Measured on both databases while this was built: all three bookings on
      production carry both timestamps and both bookings in `supabase/fixtures/` carried neither —
      true when this was written; M2-48 later gave the Ventura one a spanning interval, leaving the
      Riverbend Cottage Inn as the only undated stay.
      Without the fallback that booking would draw nothing at all — a screen going blank
      because a column nobody fills in is null, which is the worse of the two failures and the one
      nothing would have reported. One end alone is not half an interval and falls back too: reading
      a check-in with no check-out as "one night" is a guess about where a party sleeps, which is
      what ADR 0003 refuses.
      **The dates are compared as `YYYY-MM-DD` text and never through a `Date`.** PostgREST serialises
      the column as `2026-09-03T15:00:00`, so the first ten characters are the answer, and
      `new Date(...)` would read it in the server's zone — UTC in a deployment, eight hours off the
      hotel. `dates.ts` opens with that failure and this is the same one wearing a different hat.
      **Two surfaces changed and two deliberately did not.** The Day Sheet and the readiness column
      both ask the night question now; the Day Sheet does it by replacing `SheetDay`'s
      `accommodation_booking` with the covering set before anything reads it, so `bookingLines` and
      `day-sheet-text.ts` both got the change with no signature between them. **The editor still keys
      on `day_id` on purpose** — you edit a record where it is filed, and an editor offering to change
      a booking anchored on another Day is a worse screen. **`grounding.ts` still keys on `day_id`
      too, and that one is a gap rather than a decision**: the extraction context for 4 Sep says no
      accommodation while the party is in a booked room, so a model could propose a duplicate. It
      wants the same treatment and is the obvious next thing.
      **PR #81's review found a regression this shipped with, and it is the reason the fallback has a
      third clause.** A degenerate interval — check-out before check-in, or in and out on the same day
      — satisfies the half-open test on no date at all, so such a booking covered **no night including
      its own anchor**: gone from the Day Sheet, `missing` on the readiness column, which is the exact
      failure this task exists to remove arriving on a different input. Nothing stops the record
      existing (no CHECK constraint on the pair, no editor writing those columns, a model proposal
      where both are free strings), so it would also have been unfixable from the app. Reproduced
      before it was believed and again after the fix.
      **A second review, a second vacuous case.** The malformed-timestamp case used `"not-a-date"`,
      which sorts above any real date and therefore returned `false` with or without the regex guard
      it exists to test — mutation-tested by the reviewer, who found the guard's deletion left 13 of
      13 green. `"1999"` discriminates. **That is twice in two PRs**, and the lesson is the same one
      M2-47 recorded: a case has to be shown to fail against the thing it forbids.
      **The `assigned` slot changed too and only the `accommodation` one was described.** Both read
      the same list, so a two-night stay with nobody in it now marks assigned on both nights. Intended
      and now written down.
      **What is asserted and what is not.** `npm run probe:nights` is 15 cases over the pure function
      and mutation-tests clean; `probe:readiness` gained a case where a booking anchored on another
      Day marks this one. **The wiring itself is asserted by nothing** — that the two pages call
      `bookingsForNight` and hand the result on is checked nowhere, and the honest check is an
      integration test this repo has no shape for. Recorded rather than closed.
      **Three smaller things from the same review, all measured.** `?? ""` as a tour id was a
      guaranteed-failing round trip (`22P02 invalid input syntax for type uuid`), now a ternary that
      skips the query. Neither fallback set is "the narrower true answer" and both comments said so —
      a booking anchored here whose interval covers other nights is in the embed and not in the
      covering set, so the fallback is a _different_ answer. And both tour-wide selects now
      `.order("created_at")`, because a Day can hold several covering bookings and PostgREST heap
      order moves when any row is updated (M1c-07).
      **`npm run probe:nights`, 15 cases, no database and no network.** Every fixture is a shape that
      exists in one of the two databases rather than an invented one. Both PostgREST embed shapes were
      also read back off the running stack before being believed — `day!inner(tour_id)` resolves and
      does not hit the composite-key PGRST200 trap M1a-09 left.
      **It lands on M2-44, whose accommodation slot is specified as a booking on every Day but the
      last.** That rule is unanswerable from `day_id` alone, so until this is done the slot draws
      missing on a Day whose party is asleep in a booked room — which is 1 Sep on the real tour,
      today. Building M2-44 first is fine; it should know it is drawing the weaker claim and say so.
      **The dates were invented, which is how this surfaced and is a second defect.** The Saltgrass
      source carries no dates at all — only "Check-in time is 3 PM." and "Check-out time is 12
      Noon." — and the model supplied 1 Sep to 2 Sep and hung the booking on the 1st. The times are
      the document's; the dates were not, and a fabricated one reads as sourced on the screen whose
      job is showing an approver what they are approving. Same family as M2-42, and it wants a case
      in `scripts/eval-cases.ts`: a booking whose source states no dates should propose none rather
      than guess, which is ADR 0003 applied to a column instead of to a record.
- [x] **M2-46** The extraction marked every booking and every Travel leg `staff` where the Source
      said nothing, so a crew member could not read their own room or their own flight. Reversed:
      `staff` is now proposed only where the Source restricts the record, and silence answers
      `tour`. Shipped as `dc1732f` (PR #79); the production sweep it owed was run on 31 Aug.
      **The three facts under the reversal, each measured rather than argued.** `travel` and
      `accommodation_booking` carry **no `anon` policy at all** — four policies each, every one
      `{authenticated}`, read out of `pg_policies` on the local stack and on the deployed project,
      which agree — and `SHARE_SHEET_COLUMNS` names neither table. So ADR 0002's named failure, "a
      promoter quietly seeing which hotel the band is sleeping in", is prevented by the missing
      policy and never by this default; what the column actually chooses is Tour admins versus
      everyone holding an account on this Tour. Second, `supabase/seed.sql` already documents the
      friction — it makes the Act an `admin` rather than a `member`, in as many words, because
      `staff` would otherwise leave the artist unable to read his own bookings, and that workaround
      only scales to a party small enough to make everybody an admin. Third, both records now have a
      working STAFF ONLY toggle, so an over-wide record is one press to close.
      **A stale claim was load-bearing and is corrected in place rather than deleted.** `extract.ts`
      said in bold that nothing in `src/` writes `travel` at all and that a leg's visibility could
      not be changed from any screen in either direction, then rebuilt the tie-break on it. M2-28
      item 4 added `setTravelVisibility`, whose own docstring says it is answering that very
      sentence. Gone-stale rather than born-false: nobody wrote anything wrong and the keyboard was
      in a different file. One limit survives — the HOTEL card renders `[0]` of a Day's bookings, so
      on a Day with two only the first can be toggled.
      **The field is still an exception to "propose only what the Source says", and the first draft of
      this entry and of the comment both claimed it had stopped being one.** False where it stood:
      `# what to propose` still forbids filling a field the Source does not contain, and answering
      `tour` on silence is filling one. Deleting the clause instead — letting `not null default
'tour'` answer silence — would have made the prose true and put nothing on the approver's
      screen, because `apply_changeset` writes only proposed keys and the Changeset review draws only
      proposed fields; that is the harm M2-24 exists for. So the clause stays, the exception is named
      rather than denied, and the instruction is **scoped to creates** so an update cannot overwrite a
      readership somebody chose on a screen. All three caught by PR #79's review.
      **The eval case is asserted from both sides and needed a new helper.** `where-the-party-sleeps`
      asserted `visibility = 'staff'` on both records; the negative `createsNoneSaying` now catches a
      record shut without cause, and a positive `creates(…, { visibility: 'tour' })` beside it
      catches the field going missing — which is its own harm, and which also stops the negative
      passing vacuously on a run that created nothing. `never()` does not express the negation: it
      marks an assertion an invariant. **The 20-of-20 omission figure does not apply here**, and the
      first draft cited it: M2-17 measured that WITHOUT the `# who may read a booking or a flight`
      section, and with the section the rate was 10 of 10 filled in. The section still ships, so the
      positive assertion measures the ordinary case rather than assuming it. **And a new case,
      `a-room-held-back`, carries a Source that restricts one record and not another** — the
      actionable half of the instruction, which nothing asserted until PR #79's review said so.
      **`npm run probe:eval` after the triage: 11 of 11 cases green, exit 0.** The measurement that
      matters is `where-the-party-sleeps` at **5/5 including the positive assertion**, which settles
      the open question rather than reasoning about it: the model still proposes `visibility`
      explicitly under this prompt, so the record carries `tour` and the approver reads "Everyone on
      the tour" — not an omitted field landing on the column default with nothing drawn. **That
      refutes what the first draft of this entry inferred** from M2-17's 20-of-20 omission figure,
      which was measured against a prompt without the section and does not apply here.
      `a-room-held-back` came in **4/5**, and the failing run missed the van (`mode = drive,
visibility = tour`) rather than the room — the restricted room came back `staff` on all five,
      so the actionable half of the instruction works and the wobble is on the ordinary record beside
      it. `hotel-word-leak` came in 4/5 flagged unstable, against its recorded 8 of 9 and prior passes
      at 2/3 and 3/5 — its normal band, not a regression signal.
      **The scoping change is unmeasured on the update path, and that is stated rather than implied.**
      No eval case proposes an update to either table, so "leave `visibility` out on an update" is
      reasoned from `apply_changeset` writing only proposed keys, not run. The update case is owed and
      is recorded against the deferred PR #65 entry above.
      **Live data cannot be corrected ahead of the merge and stay corrected**, which PR #79's review
      demonstrated rather than argued: one booking and five Travel legs were set to `tour` during this
      session, and a fresh `staff` booking (Vineyard Court Inn, 3 Sep) arrived an hour later from
      production still running `main`'s prompt. It was corrected too. **Re-check at merge**; the
      sweep is not durable until this ships.
      **The re-check ran on 31 Aug and found nothing to correct**, reading `changeset_item.proposed`
      and both tables out of the deployed project. Zero `staff` rows — four `accommodation_booking`,
      eight `travel`. **Seven records had to hold and all seven did**: the five Travel legs and the
      Saltgrass corrected on 28 Aug between 16:13Z and 20:15Z, and the Vineyard Court Inn at 21:21Z. Every
      one still reads `tour` three days on.
      **The proposals are the durable evidence and the row values are not**, because the row values
      were set by hand and prove only that nobody undid them. Fourteen proposals have ever been made
      against these two tables. **Thirteen predate the deploy.** Of those thirteen, ten carried a
      `visibility` key and all ten said `staff`: the seven that applied and are the seven above,
      plus three rejected in one changeset on 26 Aug that never reached a row — which is the whole
      of the distance between ten and seven, and is worth writing down because a reader who
      subtracts is otherwise left with a gap and no answer. The remaining three omitted the key and
      landed on the column default, which is `'tour'::visibility` on both tables and always was.
      Read out of `changeset_item` on the deployed project, which the sweep beside it could not
      have told you: that looked for `staff` ROWS, and a rejected item never became one.
      **The fourteenth is the one that matters, and the times are deploy times rather than commit
      times.** `dc1732f` was READY at 21:55:45Z, 31 seconds after the commit at 21:55:14Z, and served
      production until `c1e6f72` at 22:46:13Z. The Lone Pine Mission Inn was proposed at 22:11:48Z —
      sixteen minutes into that window — with `visibility` of `tour`, and applied with
      `updated_at = created_at`. Both tables carry a `BEFORE UPDATE` trigger running
      `private.set_updated_at()` unconditionally, so equal stamps mean the row was never rewritten.
      **The Vineyard Court Inn is the control and is 44 minutes the other side of that line**, proposed
      `staff` at 21:11:54Z. It was the old prompt rather than a survival of the new one. Measure it
      against the commit instead of the deploy and it reads 43, which is the arithmetic PR #89's
      review did and the reason these are deploy times.
      **What is NOT established, stated rather than implied.** One post-deploy extraction is a
      demonstration and not a measurement, and it is on `accommodation_booking` — production has
      proposed no Travel leg since, so the half of the change that touches `travel` is unexercised on
      live data. (One Travel leg has been CREATED since, on 31 Aug, but by hand in the editor with a
      null `source_id`, so it exercises the column default and not the prompt.) The eval suite is
      where that belongs rather than the tour, and the update-path case this entry already owes to
      the deferred PR #65 entry is the same gap seen from the other side. The box is ticked on the
      sweep being clean and the correction being durable, not on the prompt being proven.
- [x] **M2-47** The Day Sheet's TRAVEL block ordered every named group by its earliest leg, so on
      31 Aug the tour manager's 05:07 and 07:31 drew above the Act's 08:49 — the screen opening with
      the one person it is not opened for. A group carrying the Act now goes first. Shipped as
      `98c3d6e` (PR #80).
      **It is a deliberate break with M2-41's "a Day Sheet is a timeline before it is a directory".**
      Chronology still orders the legs inside a group and still orders the groups within each of the
      two bands, so the only order this changes is between an Act group and a non-Act one. **The
      Act's groups can therefore be non-contiguous with the rest of the morning**: the shared van at
      10:00 carries the Act, so it floats too and lands above the manager's 05:07. That is the
      intended reading — everything the Act is on, first — and it is the cost of the trade rather
      than a bug in it. Both are pinned in `npm run probe:travel` rather than asserted in prose,
      which is the correction PR #77's fourth review earned.
      **The probe case guarding the equality match was vacuous when this was written, and PR #80's
      review caught it.** The `artist manager` fixture put the lookalike Role on the person whose
      leg was already first, so floating that group was a no-op and the case held under equality and
      under containment alike — a case passing against the exact implementation it exists to rule
      out, under a comment claiming it failed, and repeated as fact in the PR body and in this
      entry. The manager now holds the later leg, and it is measured both ways: a
      `.includes("artist")` build
      reports `["later","early"]` and fails; the shipped build passes. **The lesson is the cheap one
      and worth keeping: a negative case has to be shown to fail against the thing it forbids**, or
      it is decoration.
      **"Everything the Act is on, first" is true of groups this function can name, and not of every
      leg.** A leg the Act is on whose riders do not all resolve is filed under `unnamed` (M2-43) and
      lands in the housekeeping bucket at the bottom, below a group the Act is not on. The bucket rule
      predates this task; what this task added was a sentence overclaiming against it, in two places.
      Now asserted rather than described.
      **The Act is read off `tour_person.role`, which is free text, and that is the weak joint.**
      CONTEXT.md's word is Act and puts "Artist" on the _Avoid_ line, but `role` is what the seed and
      the real Tour both carry and the string in both is `artist`. Matched against a small closed set
      by equality after a trim and a lowercase — **not containment**, because `artist manager` and
      `artist liaison` are ordinary crew roles that would otherwise float to the top of every travel
      Day, and there is a probe case that fails on exactly that. Reading the Act's name off `act`
      instead does not work: a band is one Act and four Persons and none of their names is the Act's.
      **The limit is real**: a band whose members are on the Tour as `guitar` and `drums` matches
      nothing and gets no float. Role is free text, so no list is complete — if this starts mattering
      the fix is a column that says who the Act's people are, not a longer list. **Four of the five
      entries in that set — `act`, `performer`, `band`, `band member` — are exercised by nothing**:
      not the seed, not the real Tour, not a probe case. PR #80's review was right that this
      undercuts the "small, careful closed set" framing, and they are left in as the spellings a
      tour manager is most likely to type rather than removed, which is a guess and is recorded as
      one.
      **`probe:travel` goes 45 to 52.** Seven checks, not the four an earlier draft of this entry and
      the PR body both claimed.
- [x] **M2-48** The grounding context asked "is a booking filed on this Day" and called it "which
      nights the party sleeps where". Those are the same question only for a one-night stay, so the
      section blurb was false of every night after the first of a spanning stay. The booking row now
      carries `covers`, emitted only where it differs from `day_id` — the way `day_offset` and
      `zoneUnless` already are — so one-night stays stay quiet and a spanning one is visible.
      **The premise this task opened with is wrong, and that is the result rather than a footnote.**
      It was written against a duplicate booking: a model told a Day has nowhere to sleep, handed a
      Source naming the hotel the party is already in, proposing a second room. **That does not
      reproduce over 18 runs on `opus-4.8`.** `check_in_local` and `check_out_local` were always in
      the context and the model reads them. A two-by-two of 12 — a leading Source saying "nothing to
      do" and a neutral one reading as an instruction, each against a build carrying `covers` and a
      build with it stripped — declined the duplicate in all four cells, 3 of 3 each.
      **PR #91's review found the confound, and removing it did not change the answer.** The Source
      quoted `8830-VB`, which is the existing booking's own confirmation code and is printed in the
      context, so an exact string match explained all twelve runs without any date reasoning.
      Dropping the code: 3 of 3, field stripped. Then the discriminating arm the confound suggested
      — asking for the SAME hotel on a night the stay does NOT cover — **produced the booking**, 3
      of 3, field stripped. So the model is reading the interval per night rather than matching a
      hotel by name, and the claim survives an experiment that could have killed it.
      **Both arms are written down rather than only described**, because they are the half that
      rules out string-matching and nothing checked in would let a later session re-run them. Strip
      the field by returning null at the top of `nightsCovered`. Arm one is the shipped Source with
      `six rooms, 8830-VB` deleted from the Ventura line. Arm two replaces that line with `The off
night, the 3rd: Seaward Beach Hotel.` and swaps the Ventura `createsNoneSaying` for a
      `creates` on `FIXTURE.offDay`. **The shipped Source is arm one**: a second review pointed out
      that measuring a confound away argues for removing it rather than keeping it, so `8830-VB` —
      the existing booking's own confirmation code, printed in the context — is gone, and the case
      answered 2 of 2 after the cut.
      **What shipped is therefore the implicit made explicit and a false blurb made true, not a bug
      fix**, and the comments in `grounding.ts` and `nights.ts` say so rather than repeating the
      opening claim. The legend gained a paragraph for `covers` in the same review round: without it
      a one-night stay emits no `covers` at all, and `HOW_TO_READ`'s own "a field that is missing has
      no value on that record" made that read as covering nothing — the same meaning as the explicit
      `covers=none`, rendered identically. `covers` also joined the legend's list of derived fields,
      which had been a closed list of two.
      **`already-booked-that-night` is therefore a behavioural guard and not evidence for the
      field**, and its `about` says that in as many words. It guards the regression — a model that
      starts duplicating a covered night — and it passes identically with the field stripped, so
      anybody citing it as proof that `covers` works is citing a case that never discriminated. The
      Source kept is the neutral one; the first draft said "nothing to do", which is answerable from
      the prose without reading the context at all.
      **Two hotels in one email is what stops the negative half passing vacuously.** Ventura on the
      1st is already covered and must not be re-booked; Sacramento on the 5th is genuinely unbooked
      in the seed and on the real routing, and must be. A model that books everything fails the
      first, a model that has learnt to propose nothing fails the second.
      **The fixture had no spanning stay anywhere, which is why this sat unseen.** Both bookings in
      `supabase/fixtures/day-sheet.sql` carried null timestamps and fell back to their anchors, so
      nothing in the repo exercised the covering read M2-45 shipped. The Ventura stay now runs
      31 Aug to 2 Sep, mirroring the real tour's Saltgrass booking that M2-45 was raised from, and
      covers the travel-in Day and the Ventura show Day. **Deliberately not the 3rd**: two eval cases
      book Redwood Hollow that night and a covered 3rd would move the ground under both.
      **The harness asserts the stay still spans before it spends anything, and asserts it as
      coverage rather than as two timestamps** — a `check_out` moved back a day leaves both columns
      populated and would make the case silently vacuous. Verified by shrinking it in the database:
      the harness refuses and names it.
      **`nightsOfBooking` is the inverse of `bookingsForNight` over the same predicate**, in
      `nights.ts` rather than in the render, so the substantive half — which nights — can be
      asserted without a database. `probe:nights` goes 15 to 19, and the spanning case was
      mutation-tested against the implementation it forbids: anchor-only, which is exactly the
      pre-M2-48 behaviour,
      fails 2 of the 4 new cases. `coversNight` is untouched.
      **The full eval set ran clean once the gateway account was topped up: 12 cases, 2 of 2 each.**
      An earlier attempt died part way through — the account balance went negative mid-run
      (`/v1/credits` read `-0.0249704` against `total_used: 25`), which is account-level rather than
      the key cap and so was refusing production extraction by the same token. On that run ten cases
      answered 2 of 2, `hotel-word-leak` came in 1 of 2 inside the unstable band its own entry
      records, one case got no answer and the new case lost a run. After the top-up every case
      including `hotel-word-leak` answered 2 of 2.
      **Four fixture values are asserted as COVERAGE before a penny is spent, where the first draft
      asserted one and asked it the wrong way.** The case leans on the Ventura stay spanning, the 5
      Sep Day being unbooked and the Capitol Row Hotel being absent — and the positive half requires the
      model to CREATE the last two, so a tour where somebody has booked the 5th fails the case for a
      model behaving correctly. Raised by PR #91's first review; a second review then demonstrated
      that two of the three were fail-open, and that is the more interesting half. They asked
      `day.accommodation_booking`, which is the embed and answers which bookings are FILED on a Day
      — the exact question M2-48 exists to stop asking, made in the guard for M2-48's own case.
      Proved rather than argued: a stay anchored on the Sonoma Day running 4 to 6 Sep genuinely
      covers the 5th, and the check still reported it unbooked, so the case would have failed a
      model that correctly declined to book it twice with the harness green. Both now go through
      `bookingsForNight`. **A fourth check was added for the 3rd, because this entry stated that
      hazard and asserted nothing.** "Deliberately not the 3rd" was true and unenforced: moving the
      Ventura `check_out` to 4 Sep covers the off Day and every precondition still held, so
      `where-the-party-sleeps` and `a-room-held-back` would both have run against an already-booked
      night. The hazard is new — before M2-48 no fixture booking carried dates, so nothing could
      span. All four were verified to fire by making each false in the database. **The legend needed
      a second correction too.** The paragraph added for `covers` said it appears only where a
      booking covers MORE than one Day; `nightsCovered` writes it wherever the covered set DIFFERS
      from the anchor, so a stay filed on the wrong Day renders `covers=day/2` — one Day — and the
      empty case renders `covers=none`, both of which that sentence said could not happen. A legend
      written to stop the model misreading the format was itself wrong about the format.
      **Left for later.** The Ventura assertions are all `create`-shaped, so a model proposing an
      UPDATE to the existing booking — the plausible non-ideal answer to a Source restating that
      booking's own details — passes every one of them. `leavesAlone` is the file's own helper for
      that, used twice already; using it here wants the booking id in `FIXTURE`. Recorded rather
      than changed, because it alters what the case asserts rather than correcting it.
- [x] **M2-49** A Venue cannot be edited directly from anywhere in the app, so an address a human
      simply knows has to travel through an extraction or through SQL. Raised from use: the Tidewater
      Music Hall address was in somebody's head, and what put it on the tour was a hand-written
      `UPDATE` against production — so production's `venue` row now differs from `supabase/seed.sql`,
      which inserts that Venue with a null `address` on purpose, and nothing in the repo records the
      divergence. What to do about that is part of this task and not a footnote to it.
      **The extraction route does work today, and the first draft of this entry denied it.** `venue`
      is a Changeset target with all seven of its columns extractable (`src/lib/tour/extract.ts`), so
      pasting the address into `/chat` and approving the proposal does reach the column. **M2-37 is
      the same shape one table over** and says what is wrong with it: that is a fine way to enter an
      advance and no way to type in something a human has just decided. M2-37 is also the worked
      example to copy — `DayCity`, the `write` helper, the bounded field, the stamp — and this entry
      cited neither until PR #82's review.
      **Nothing in `src/` writes `venue` DIRECTLY** — `grep -rn 'from("venue")' src/` returns one row
      and it is a `select` in `grounding.ts`. The one write path is `apply_changeset`, called from
      `src/app/changeset/[id]/actions.ts` when somebody approves a proposal, and it writes `venue`
      and `venue_person` alike. `venue_person` has no direct write either, so a venue contact's LINK
      — the row, its `role`, its `notes` — cannot be added or removed by hand. The contact's own name
      and phone can: that is `person`, and `savePerson` in `src/app/people/actions.ts` already
      writes it.
      **"No policy to write and no schema decision left" was this entry's load-bearing claim and it
      is false.** `venue_insert_org_admin`, `venue_update_org_admin` and `venue_delete_org_admin` are
      on the table for `authenticated` and `venue_person` carries the matching four, so the WRITE
      rule is settled. Deciding what to DRAW is not: all six test `private.is_org_admin`, `private`
      grants no USAGE to `authenticated` and is not a PostgREST schema, and the only `public`
      wrappers are `can_admin_day` and `can_admin_tour` — both a strictly narrower question, admin of
      THIS Day's Tour rather than of any Tour in the organization. So this task either adds a
      `security definer` wrapper in `public` with its grant and its `rls.sql` assertion, the way
      `20260825200000_can_admin_tour.sql` did, or decides in writing to accept the narrower question
      and hide the control from somebody the policy would admit. M1c-07 wrote `can_admin_day` for
      exactly this reason: a refused write matches zero rows and reports `{ error: null }`, so the
      guard has to be in front of the control.
      **Seven columns, not the four an earlier draft listed** — `name`, `city`, `country`, `address`,
      `capacity`, `notes`, `timezone`. `timezone` is the one with reach: it is in
      `GROUNDING_VENUE_COLUMNS` and the model may propose it, so an editor scoped to the obvious four
      leaves a field a model can write and a human cannot correct, which is the failure this entry is
      raised from. `DAY_EDITOR_COLUMNS` embeds `venue(id, name, city, address, notes)` and would
      widen. `venue.source_id` wants a decision the day editor's precedent answers by leaving it
      alone, so a hand-corrected address keeps pointing at the Source that proposed the wrong one.
      **Attaching a Person to a Venue publishes their whole row to the organization**, which M1c-07
      recorded and `rls.sql` asserts — a `stranger` sharing no Tour reads the contact. That is the
      schema as it stands rather than something this task introduces, and it is why the contact half
      is the larger half. Adding a NEW contact is larger still: a venue contact is deliberately a
      Person on no Tour, the only creation path is `createPerson`, which writes a `tour_person` row
      unconditionally, and M2-33 already owns that limit.
      **`rls.sql` asserts no `venue` WRITE at all** — its venue-side write assertions are on
      `venue_person`. "The rule is already in the database" leans on a rule the suite never
      exercises, so this task adds the admin-writes and member-does-not pair.
      **A Venue outlives the Tour, which is the argument for doing it and the reason to be careful.**
      `supabase/seed.sql` says so in as many words — the next run inherits whatever is typed here,
      and so does every advance the extraction matches against it — so a fat-fingered address is a
      driver's problem next year. That argues for the day editor's shape, inline and one field at a
      time with a `SaveState`, rather than a form that writes seven columns at once.
      **The payoff is larger than one address.** `venueState` in `src/lib/tour/readiness.ts` scores a
      show Day `done` only when the address is present AND the Venue has a contact, so this is the
      only human route to M2-44's readiness marks going green.
      **Three things it should not quietly become.** It is not the Venue picker, which is still
      absent and still wants its own artboard. It is not a Venues index screen; the entry point is
      the venue card on the Day, which is where somebody is standing when they notice the address is
      wrong. And it does not get to invent that card's controls either — `design/DayEditor.dc.html`
      draws the VENUE block with a name, a LINKED badge, an address and notes and no control at all,
      and M1c-07 declined to invent one. That affordance is an artboard decision, and an earlier
      draft of this entry read as though it were settled.
      **Two smaller ones.** `venue_person_unique_per_venue` makes a second role for the same human an
      edit rather than a row, so the screen has a `23505` to draw. And `anon` reads `name`, `address`
      and `city` by column grant, so a Venue edit moves the logged-out promoter's Share Link footer
      through `updatedStampOf`, while `changedSince` reads `day.updated_at`, stamped by a trigger on
      `event` alone, and does not move for the crew. That is M2-32's defect with its two readers the
      wrong way round.
      **What shipped.** The VENUE card on the day editor is typeable: `saveVenue` writes `address`,
      `capacity`, `timezone` and `notes`, and `addVenueContact` and `removeVenueContact` write the
      `venue_person` link. The affordance is M2-51's DAY EDITOR GAPS artboard, which draws this card
      with an ADDRESS field and a CONTACT row carrying ADD; CHANGE beside the LINKED badge is the
      Venue picker and is still not built or raised.
      **Four columns and not the seven this entry argued for.** `name`, `city` and `country` say
      which Venue this is, and renaming an organization-wide record from one Day's editor is a
      heavier act than the card implies; they belong to the picker's NEW VENUE branch. The four that
      shipped are every column extraction can propose that is not identity, which is the test this
      entry set, so `timezone` and `capacity` are no longer writable by a model and uncorrectable by
      a human.
      **One form and one Save, where this entry argued for a field at a time.** Care is bought by
      validating every field before anything is written, so a refusal writes none of them. Driven in
      a browser against `next dev` as the seeded Tour admin: a capacity of `about 600` and a zone of
      `Pacific Time` were each refused with the row's `updated_at` unmoved and all four boxes still
      holding what was typed, and a valid save wrote all four.
      **No wrapper function was needed, which corrects this entry.** `can_admin_day` is admin of
      this Day's Tour, `is_org_admin` is admin of at least one Tour in the organization, and
      `day_venue_id_fkey` is composite on `organization_id`, so the narrower question implies the
      wider one and the editor's existing gate is sufficient. `rls.sql` asserts the `venue` write
      pair for the first time — a crew UPDATE and DELETE matching zero rows, a crew INSERT refused,
      an admin UPDATE reaching both fixture Venues — and goes to 189 write assertions.
      **`rls.sql` had an assertion that could not fail, and this task found it by mutating it.**
      `crew adds a Venue contact` read a temp table inside its own `set local role authenticated`,
      which raises the same `42501` its handler catches, so it reported `refused` with the JWT
      pointed at the admin the policy admits. The ids are read into variables first now.
      **The forms carry no venue id.** `venueOfDay` derives the Venue from the Day under RLS,
      because an org admin may write every Venue in the organization and a POST naming another one
      would be written rather than refused.
      **One cosmetic divergence, the same one `day-city.tsx` records.** The boxes are controlled, so
      after a save they hold what was typed and not what was stored: `america/los_angeles` was
      written as `America/Los_Angeles` and the box kept the lower-case spelling until the next load.
      **The seed divergence is left standing, on purpose.** Read from production on 2026-09-30: it
      is not one address. Three Venues carry an address, Alder Creek carries notes, four carry
      contacts and a sixth Venue, Folktale Winery, exists with a `source_id` — most of it from
      approved extractions, which is the route `supabase/seed.sql` says these columns fill in by.
      So the seed is the routing as it stood before any advance and production is the living
      record; back-filling the seed would put recalled addresses into the grounding context ADR
      0003 keeps clean. What this task changes is that the next hand-known address is typed into
      the card rather than written as SQL.
      **Deferred.** A CHECK on `capacity` is M2-52. A role cannot be edited in place — remove the
      contact and add them again — and creating a contact who is on no Tour is still M2-33.
      **Reviewed adversarially by a fresh-context agent (PR #103): ten findings, seven fixed, two
      deferred, one recorded.** No RLS hole. It mutated each venue policy to `true` and watched the
      matching crew assertion go red, so the new `rls.sql` cases discriminate.
      Fixed: `counted` handed the raw text to `Number`, so `1e3`, `0x10` and `+5` were stored as
      1000, 16 and 5 — digits only now. `removeVenueContact` deleted by `id` alone after a separate
      compare; the delete carries `venue_id` too. Two `rls.sql` comments were false or overclaimed
      and say what was run now: the fixed contact assertion aborts on a `23505` for an admitted
      INSERT rather than reporting `inserted`, and both fixture Venues sit on the admin's own Tour,
      so the 2-row case cannot tell an org-wide rule from a Tour-wide one. A comment cited a
      `VenueEditor.dc.html` that is not in `design/`. And the header comment in `actions.ts` read
      as though the page gate guarded a POST; it says now that the venue policy alone does.
      `page.tsx` called a venue contact somebody on no Tour "by construction"; it is a convention.
      Deferred to M2-53: a stale editor reverts columns nobody touched. Reproduced by the review —
      page loaded, `notes` and `capacity` written in SQL, an address typed and saved, and both came
      back NULL under `saved`. `saveTravel` has the same shape with eleven columns, so the fix is a
      decision about every whole-record form here and not a line in this one.
      Deferred to M2-54: `resolveTimeZone` accepts `EST` and stores `America/Panama`.
      Recorded: adding a crew colleague as a contact makes their `person` row readable across the
      organization, which the top of this entry already says of any contact and the picker now
      makes one click. The picker offers colleagues deliberately; a warning under it is M2-33's to
      weigh with the rest of the contact-creation limit. And the artboard names cited in comments
      live on M2-51's canvas, which the review could not read from the repo.
- [x] **M2-50** `npm run probe:nights` ran in no gate. `.github/workflows/ci.yml` listed
      `probe:dates`, `probe:repair`, `probe:travel` and `probe:readiness`; M2-45 added a fifth probe
      and never added the line, which PR #87's review found.
      **The open question was whether to add the line or end the recurrence, and it ended it.** The
      comment above that list already recorded the same miss twice — `probe:dates` went on because
      nothing ran it, and PR #78's review found `probe:readiness` written and not wired up — so
      `probe:nights` was the third, and a fourth `- run:` would have paid it down rather than fixed
      it. `scripts/probe-pure.mjs` now reads `package.json` and runs every `probe:*` that does not
      load credentials. CI runs that one script. **A new pure probe is gated by being written.**
      **The discriminator is a fact rather than a convention, which is why this was cheaper than the
      entry expected.** This entry assumed a naming convention would have to carry the split; it does
      not, because a probe that reaches a stack or the gateway already says so — it loads
      `--env-file-if-exists=.env.local`, and a pure one has nothing to load. Measured across all ten
      probes: the flag is on exactly `grounding`, `resolve`, `extract`, `storage` and `eval`, and
      absent on exactly `dates`, `travel`, `readiness`, `nights` and `repair`. No probe had to be
      renamed and no list was invented.
      **The one way it can still fail quietly is named and made visible.** A pure probe that carries
      the env flag out of habit would be skipped forever, so the runner prints both sets every run —
      what it ran and what it skipped and why — and that line is in the CI log. Silence was the
      whole bug; this refuses to be silent about the thing it did not do.
      **Mutation-tested, per AGENTS.md, and the first draft failed two of its own tests.** A fake
      `probe:fake` in `package.json` alone is discovered and run with no `ci.yml` change; made to
      exit 1 it takes `probe:pure` to exit 1 and names it in a `::error::` annotation; and a probe
      given `--env-file-if-exists` moves to the skipped list and is named there. **The two that
      failed were both regexes and both found by running the test rather than by reading it.** The
      source lookup matched `scripts/at-register.mjs` — every probe command names that loader
      FIRST — so `probe:eval` stripped of its flag was classified pure and would have run a
      $0.50-a-pass model call in CI. And the orphan check flagged `probe-session.ts`, which is a
      helper the credentialed probes import and nothing runs, so a clean tree exited 1.
      **`--env-file` detects a CREDENTIAL, which is not the claim "pure", and PR #92's review named
      both directions.** A credentialed probe written without the flag is classified pure and fails
      LOUD — `probe-session.ts` calls `.replace()` on an undefined `NEXT_PUBLIC_SUPABASE_URL` and CI
      goes red on the TypeError. A probe that LOSES its flag is the expensive one, so the import of
      `probe-session` is read as a second, independent signal and either alone keeps a probe out.
      **A probe is gated by being REGISTERED, not by being written**, which this entry claimed and
      the review corrected: discovery reads `package.json`, so a `probe-venue.mts` with no npm entry
      runs in no gate — the same miss moved one file over. That is now asserted rather than hoped:
      the runner compares `scripts/probe-*.mts` against the registered commands and fails naming any
      orphan. It costs nothing today, ten files against ten scripts, and fires the first time the
      miss recurs. `probe-session.ts` is excluded by asking whether anything imports it, which is a
      fact about the file, rather than by its extension, which is an accident.
      **Every probe runs even after one fails**, and the failing names go in a `::error::`
      annotation so they reach the PR summary. That is what the four separate `ci.yml` steps gave
      for free and what one step would otherwise have cost — the whole set is under a second, so
      reporting one failure of three and buying two more rounds was the worse trade.
      **Left for a later task: `.githooks/pre-push` runs format, lint and typecheck and no probes.**
      `probe:pure` is 0.89s measured, so the cost is not the objection. M2-50 ends the "forgot the
      `ci.yml` line" recurrence; a broken probe still travels as far as CI rather than stopping at
      the push, and moving that is a change to the hook's contract rather than to this one.

- [x] **M2-51** The readiness cluster says a Day is not ready and never what is wrong with it, so
      the screen that finally answers "what is still missing" answers it five glyphs at a time and
      no further. Designed on the canvas at
      (private design canvas, not published), which carries six
      artboards: the phone Tour view with the sheet open, the wide-screen placement, the day
      editor's banner and field marks, the Venue picker, the booking editor, and the grammar sheet
      the other five are drawn against. This entry owns the first artboard only; the editor half is
      M2-49 and the two pickers are not yet raised.
      **Tapping the cluster opens a sheet naming all five requirements, the done ones included.**
      Not a tooltip per glyph, which was the shape asked for and is the wrong one twice over: a
      14px mark is well under the 44px this app is built to, and five of them would put five hit
      areas inside a row that is already one link. One target, one sheet, five rows.
      **A reading is a label rather than a sentence** — `Missing: Contact`, `Set 21:00`,
      `Not asked · show days`. **They are NOT `readinessSentence`'s words and this entry claimed they
      were**, which PR #93's review caught against the probe's own checked-in expectations: that
      helper names REQUIREMENTS, lowercase, across `Missing:` and `Half done:`, and these name FIELDS
      under `Missing:` alone. The difference is granularity and is the point of the sheet — but it
      costs something real and unresolved: a screen reader hears "Half done: venue" on the button and
      "Missing: Contact" in the row it opens. Reconciling them means changing what
      `readinessSentence` says, which is a task of its own.
      **The sheet exists because grey is ambiguous and cannot stop being.** `missing` is `faint` and
      `partial` is `unresolved`, which M2-44 settled; at 14px that grey cannot say whether it is a
      gap or a requirement that does not apply, and the cluster deliberately draws nothing for the
      second. So the sheet draws no glyph either where nothing was asked, and the grey glyph means
      exactly one thing on both surfaces.
      **The cluster has to leave the anchor, and that is the structural cost.** A button inside an
      `<a>` is invalid and browsers disagree about it, so the trailing column becomes a sibling of
      the link and the row's surface, border and padding move up to the `<li>`. `day-row.tsx` says
      the anchor wraps the row's contents so "each item holds exactly one thing to press"; that
      sentence stops being true here and is corrected rather than left. Hover moves with it —
      `has-[a:hover]` on the row, so the tint still means the link and not the cluster.
      **One column widens: `accommodation(name)`.** The hotel reading names the place, which is the
      one detail on the sheet that is not already in the two readiness selects. Nothing else does —
      the venue reading says which field is missing rather than who to ring, so `person` stays
      unembedded and the constraint-name problem `source` and `person` share (M2-01) stays out.
      **The wide screen gets a bottom sheet with a max width, not the row-anchored popover the
      artboard draws.** Anchoring wants a measured position per row and is a second layout; the
      artboard keeps it and this does not build it. Recorded rather than quietly dropped.
      **PR #93's review found the touch target and it was the expensive one.** Lifting `px-gutter`
      and `py-3` from the link to the `<li>` takes the padding out of the ANCHOR's box, and
      `items-stretch` stretches a flex child to the container's CONTENT box — the box the padding
      just left. The anchor became 248×37 inside a 390×61 row: the gutters and the bands above and
      below every row stopped navigating, and 37px is under the 44px floor. It shipped under a
      comment of mine saying the touch target had followed, and my own measurement missed it because
      every figure I took was a WIDTH. The padding is now split across the two children instead.
      **Four other corrections.** `wallTimeLabel` no longer matches `HH:MM` as a prefix — PR #47
      anchored the regex at both ends — so a comment warning about truncation described a hazard the
      repo had retired. The schedule reading called `events.find` over an embed with no `.order()`,
      which is heap order, while the same screen's today row resolves the first set by INSTANT
      through `setTimeOf`; two implementations of "which set is first" is one more than this app
      should have, so it calls that helper, which is PR #78's conclusion about `firstMode` one
      requirement over. The backdrop test closed the dialog on a keyboard-activated click, which
      reports `clientX/clientY` of 0,0. And the trigger was 26px in a file whose own argument is that
      14px is too small; it takes `globals.css`'s `touch-target`, which overhangs rather than
      occupying layout.
      **`probe:readiness` goes 55 to 57**, and the two new cases are the ordering ones. Mutation
      tested: restoring the `find` reports 55 passed, 2 failed, and the two are exactly those.
      **The three questions M2-44 left open are untouched** — accommodation not asked on the last
      Day, travel asked on travel Days only, venue and schedule on show Days only. The sheet now
      states each of them out loud where the cluster only implied them, which makes them easier to
      argue with and is not an argument.
- [ ] **M2-52** No numeric column extraction can write carries a lower bound, so a model may
      propose a `capacity` of `0` or a negative `room_count` and `apply_changeset` will write it.
      Raised by M2-49, whose day-editor guard (`counted` in `src/app/day/[id]/edit/actions.ts`)
      refuses anything under 1 for `venue.capacity` and is the app's rule rather than the
      database's: `extract.ts` types the field as `z.number().int()` with no minimum and the column
      has no CHECK. The fix is one pass over every such column — `venue.capacity`,
      `accommodation_booking.room_count`, `sort_order`, `day_offset`, `arrive_day_offset` — and not
      one screen's worth, which is why M2-49 did not take it. `day_offset` and `arrive_day_offset`
      already carry a CHECK, so read those two before writing a third.
- [x] **M2-53** A whole-record form on the day editor writes every column it holds, from state
      seeded when the page loaded, so saving one field reverts the others to what the page last
      saw. Reproduced on `saveVenue` by PR #103's review: with the editor open, `notes` and
      `capacity` were written in SQL — standing in for an approved Changeset or a second tab — then
      an address was typed and saved, and the row came back with both NULL under `saved`.
      Extraction writing a Venue while a human has its Day open is the ordinary case and not a race
      to shrug at. `saveTravel` is the same shape with eleven columns. Two fixes and they are
      different decisions: write only the fields that changed, or carry `updated_at` and refuse a
      save over a row that has moved. Read by the same review and not run: `bounded` maps a field
      missing from the POST to `null`, so a request that omits `notes` clears it.
      **Decided: write only the fields that changed, over refusing a save against a moved row.**
      Refusing loses what was typed on a reload, and extraction landing while a Day is open would
      make it the usual answer rather than the rare one. The cost was accepted knowingly: two people
      changing the _same_ field is last-write-wins under `saved`, and the stored row can be a merge
      nobody saw whole. A per-field guard that refuses that collision was the third option and was
      not taken.
      **Three forms and not the two named** — `saveEvent` has the same shape with five columns.
      Each form posts a hidden `changed` naming the fields touched since its last save (`touched.ts`
      beside the forms), and `changedOnly` in `src/lib/tour/changed-fields.ts` keeps only those
      columns for an UPDATE; an INSERT still writes them all. A request with no `changed` writes
      nothing. A request that names nothing, or carries no `changed` at all, is refused before it
      reaches the database: "nothing was written", and for the second, "reload".
      Driven on `next dev` (16.3.8) against the local stack, once per form: with the editor open, a
      Venue's `notes` and `capacity`, an Event's `location` and `kind`, and a leg's `mode`,
      `reference`, `notes` and arrival time were written in SQL; one other field was then saved from
      the page, and every one of those columns read back unchanged beside the new value.
      `npm run probe:changed` is six cases; making an absent `changed` mean every column turns the
      one case about that red. Not run: a production build, and a schedule row's refusal path.
      **Reviewed adversarially by a fresh-context agent (PR #107): ten findings, six fixed, three
      deferred to M2-56, one rejected.** Fixed: a field typed into and put back stayed named, so
      the page-load value was written over whatever had landed underneath — a name is dropped now
      when the box returns to what it held at focus. A no-op press went through `write`, stamped
      the Day as viewed and answered `saved` to anybody who could read the row; it is a refusal
      that touches nothing. A request with no `changed` was told `saved`. The probe's negative case
      compared through `JSON.stringify`, which drops an `undefined` key, so it passed against a
      build that walks the names — the review ran that mutant and got 6 passed; compared by key it
      is 5 and 1. Two comments in `travel-editor.tsx` went stale, and three new sentences said
      nothing about what was run. Rejected: folding the three actions' guard into one helper beyond
      `nothingToWrite`, which is a refactor of a working screen.
- [ ] **M2-56** What M2-53 left on the day editor's whole-record forms, from PR #107's review.
      **The boxes still show what the page loaded**, so a field changed underneath is kept in the
      database and not drawn until a reload. **Every posted field is validated, touched or not**,
      so a value somebody else stored that the form's own rules refuse blocks a save that would
      not have written it. Read and not run. **A schedule row's fields are uncontrolled**, so a
      value that reaches the box with no change event — typed before hydration, restored by the
      browser — is posted and not named; since the review that press answers "nothing was written"
      where it would have answered `saved`, which is loud and still not a save. Not reproduced.
      And `schedule-editor.tsx` says resetting the form element "would miss" fields attached by
      `form=`, which the review's scratch-DOM run in Chrome 153 contradicts.
- [ ] **M2-54** `resolveTimeZone` accepts anything `Intl` accepts and that includes abbreviations.
      Run on Node 26.7 by PR #103's review: `EST` resolves to `America/Panama`, which has no
      daylight saving, `PST` to `America/Los_Angeles`, and `Europe/Kyiv` to `Europe/Kiev`. The
      function's own comment in `src/lib/tour/dates.ts` says it is a typo check and not a claim
      that the value names a region, so this is a known limit with a sharper example. It matters
      more since M2-49, because a Venue's zone is organization-wide and outlives the Tour, and the
      box keeps showing what was typed. UNVERIFIED: what the deployed runtime resolves.
- [x] **M2-55** There is no way to reach a second Tour, and a second Tour now exists. M1c-03 left
      this alone "the first time a second Tour exists"; one was inserted in October 2026 in both
      databases, and while it is current or upcoming `chooseCurrentTour` answers with it on `/`,
      `/chat`, `/people` and `/sources`, so Coast Road Solo 2026 cannot be opened from any screen.
      There is no artboard, so this is a design proposal first and a build second: where the
      switcher sits, how the choice is carried between the four screens that each call
      `chooseCurrentTour`, and what the offline worker's crawl does when the Tour it warms is no
      longer the only one (ADR 0004 caches "the current Tour").
      **Built as proposed and approved in session.** A SWITCH TOUR control under the Tour's name on
      `/`, drawn only for a reader on more than one Tour. The choice is a cookie, chosen over a
      `/tour/[id]` route, and `tourToOpen` looks its id up among the Tours each screen read under
      RLS, so it is a hint and never an authority; all four screens open through it.
      Driven on `next dev` (16.3.8) with the seeded admin on two Tours: the press redrew `/` on the
      other Tour with its Days, and `/people`, `/chat` and `/sources` fetched afterwards named it.
      **Reviewed adversarially by a fresh-context agent (PR #108): ten findings, eight fixed, one
      deferred, one rejected.** The cookie lived a year and beat `chooseCurrentTour` throughout, so
      a finished run looked up once would still be where `/chat` filed a Source when the next one
      started; it lives twelve hours. `signOut` did not clear it. The list stayed open after a
      press — reproduced, then keyed on the Tour and watched close. The `<h1>` sat inside
      `<summary>`. The probe's fallback case had not been mutated: a build that trusts the cookie
      now gives 2 passed, 2 failed. Three comments claimed what nobody ran, one doc comment was
      orphaned, and M1c-03's entry still said nothing owned this.
      Rejected: sharing the uuid pattern with the two files that hold their own copy.
      **Deferred, and nothing owns it: switching does not refresh the offline cache.** Read from
      `public/sw.js` by the review and not run — `warm()` returns early inside its ten-minute
      interval, so offline shortly after a switch `/` is the Tour left behind. Not run either:
      a production build, and `signOut` clearing the cookie.
      **Known limit:** a Day opened by direct link on the Tour that is not chosen links back to
      `/`, which opens the chosen one.

---

## Deliberately not doing

Recorded so they don't get re-proposed. Guest lists, set lists, accounting and settlement,
tasks, advance templates, tour books, in-app messaging, push notifications, `.ics` import,
structured passport/visa/medical fields, and local-first offline editing (ADR 0004).

## Parked

- **Monetization, when it happens** — everything downstream of a pricing decision nobody has made.
  Parked rather than tasked, on purpose: each item below encodes an answer to a question that is
  open, and half-building one now would be a guess with a migration attached.
  **The measurement half is already done and is not parked.** M2-11 records tokens per call because
  a call that has happened cannot be re-measured; it deliberately records no money and gates
  nothing. Do not read it to decide anything without first moving the write behind a trigger or a
  `security definer` function — `authenticated` holds the insert grant today, so these rows are
  forgeable by the admin they would bill. That is written in the migration and in M2-11 and is the single most
  likely thing to be missed here.
  **The one architectural constraint that is already true, and is worth keeping true.** Ingestion is
  the only surface anything would ever be gated on. No read path — Day Sheet, Tour view, Share Link,
  plain-text export — consults an organisation's plan, ever. That is what makes the failure mode
  acceptable: a card declining on a Wednesday in Portland must not cost the crew that night's set
  time, so an unpaid organisation loses the chat box and keeps every screen it already had. It is
  also why M2-07's one-writer note matters — a gate can only live where Sources are created.
  **What it would take**, each blocked on the question beside it.
  - `subscription` table, `plan` and `subscription_status` enums — blocked on what the plans are.
  - `private.org_may_ingest(org)` and an amended `source_insert_admin` — blocked on whether the
    limit counts Tours, Days or extractions. The gate belongs on the `source` insert policy rather
    than in a Server Function or in React: it stops a call before any tokens are spent, it is
    testable in `rls.sql`, and ADR 0002 already puts this kind of answer in a policy.
  - `cost_micros` and `rate_version` on `model_call` — blocked on whether usage is billed at all.
    Two columns and a migration; the rates in the M2-11 migration header are what history would be
    reconstructed from until then. **`no_cache_tokens` is the third**, and it is the one that will
    bite first: `input_tokens` already _includes_ `cache_read_tokens` and `cache_write_tokens`, so
    fresh input is a subtraction and multiplying `input_tokens` by the input rate overcharges every
    cached call. Derivable today, which is why it was not added — but the first code that turns
    these rows into money is where the derivation has to be written down, and this is the line that
    says so.
  - Period accounting — blocked on the per-Tour versus per-month choice, which is the pricing
    decision and not a schema one. Touring is seasonal, so a subscription that pauses in November
    and resumes in March is the normal case rather than churn, and per-active-Tour handles that
    natively where per-month does not.
  - A billing webhook writing `subscription` with the secret key — blocked on the provider, which
    goes through the Vercel marketplace when there is something to install. Not chosen now.
  - Plan-state UI, grace behaviour, pause — product decisions, not schema.
  - **ADR 0007**, entitlement enforced on the write path — blocked on all of the above. It extends
    ADR 0002's shape rather than contradicting it and should say so.
    **Do not stub any of it.** Specifically, no `org_may_ingest()` that returns true and no `plan`
    column defaulting to `'free'` "to wire it up early". A gate that always passes, with an `rls.sql`
    assertion confirming it passes, is a claim the code does not honour — it reads as gated to the
    next person and to a review, which is the born-false comment bug with a function signature on it.
    Nothing there and this entry saying so is the better state.

- **Accommodation and Travel by hand** — an editor for a booking and a travel leg. **Decided: a
  tour manager may type a hotel in.** Chat-first is not chat-only for these two records. Still
  parked, but on an artboard rather than on the decision — it needs a drawing before it needs
  code.
  **What is true today, rewritten at M2-07 because the half that made this urgent stopped being
  true.** The only write to the three tables **by hand** is still `setBookingVisibility` in
  `src/app/day/[id]/edit/actions.ts`, a `visibility` update on a booking that already exists — no
  insert, no delete, and `accommodation` and `travel` are never typed in at all. `src/` holds no
  service-role client, so there is no path around RLS either.
  What changed is the other half. The chain that ends in a hotel booking is M2-07 → M2-03 → M2-04 →
  M2-05 → M2-06, and **as of M2-07 every link of it exists and the product has created one**.
  Measured end to end on the local stack: an advance pasted at `/chat` naming Valley Oak Lodge
  came back as eight proposals, and approving all eight wrote `Valley Oak Lodge · Sonoma · SNM-4471 ·
6 rooms · in 2026-09-04 15:00 · out 2026-09-05 11:00` against the 4 Sep Day, carrying its
  `source_id`. So the read side is no longer built around a record the app cannot produce — RLS and
  the staff/tour split (M1a-03), the Day Sheet's HOTEL and TRAVEL sections (M1c-04), the plain-text
  export's marked staff-only lines (M1c-05) and the Share Link's deliberate omission of both
  (M1c-08) now have a real record to draw. The two bookings beside it are still
  `supabase/fixtures/day-sheet.sql`'s, which exists for exactly this reason (M1c-04) and carries no
  `source_id`; the seed has none because the real routing has none (M1a-08).
  **The decision below is untouched by that**, and is worth restating for it: extraction working is
  not an argument that typing a hotel in should be impossible. It is an argument that the editor is
  a convenience rather than the only door, which is what "chat-first is not chat-only" says.
  **The intent was recorded on two screens, and they disagreed**, which is why this entry exists
  rather than a task. The day editor says it where a booking would be — "Nothing booked for this
  night — bookings arrive from an advance (M2)." — which is the only place in the repo asserting
  extraction is meant to be the _only_ writer. Twenty lines away, `src/app/day/[id]/page.tsx` says
  the Day Sheet's sections "fill in as the advance arrives, either through the day editor (M1c-07)
  or through extraction (M2)", which records the opposite and is the one the decision below agrees
  with. Two comments, one absence in the backlog, and an absence is not a decision.
  **Why it went that way, rather than under "Deliberately not doing".** This is not only the M2-06
  gap. Even with extraction working, "the hotel changed and nobody emailed about it" is an ordinary
  Tuesday, and the answer would be to paste a sentence describing the change and approve a
  Changeset — a Source invented to satisfy the only write path, which cuts against M2-01's "a
  Source that can be edited is not evidence".
  **The database is already waiting for it.** `accommodation_booking` and `travel` have carried
  `insert`, `update` and `delete` policies since M1a-03, all `private.can_admin_day(day_id)`. Both
  inserts, both deletes and `travel`'s update have never had a caller;
  `accommodation_booking_update_admin` is the one exception, and it is exactly what the STAFF ONLY
  toggle above exercises. So this is a screen, not a migration.
  **What the artboard has to answer**, because none of it falls out of the schema.
  _Where it lives_ — `design/DayEditor.dc.html` already draws a HOTEL card, so this may be that
  card becoming editable rather than a screen of its own; Travel has no card there at all.
  _Two records behind one form_ — typing "Riverbend Cottage Inn" is an Accommodation (organization
  library, outlives the Tour) plus a booking (this Day, staff or tour). Link-or-create is the
  visible choice ADR 0003 makes extraction surface, and a form has to make it too or it mints a
  duplicate hotel per night.
  _A stay is not a night_ — `accommodation_booking.day_id` is `not null` and `check_in_local` /
  `check_out_local` are `timestamp`, so three nights can be three rows or one row spanning, and
  the schema permits both. The Day Sheet embeds bookings by `day_id`, so one spanning row is
  invisible on nights two and three. Whichever the form does is what the sheet then shows.
  _Travel has no approved drawing anywhere_ — M1c-04 built the Day Sheet's TRAVEL section "in
  HOTEL's shape rather than invented from nothing", and an editor has less to go on than that
  while carrying the widest field set in the schema: mode, both ends, two zones and an arrival
  day offset.
  _Who may press it is two different answers_ — the booking and the leg are
  `private.can_admin_day(day_id)`, Day-scoped, but `accommodation` itself is
  `private.is_org_admin(organization_id)`, so creating or renaming a hotel is organisation-wide.
  No migration is implied — a Tour admin is always an org admin — but one form spanning two scopes
  is a thing the drawing has to show rather than discover.
  **It also makes a shipped sentence stale.** "Nothing booked for this night — bookings arrive from
  an advance (M2)." in `src/app/day/[id]/edit/page.tsx` asserts the rule this entry has just
  decided against. Changing it belongs with the artboard task rather than here, because what it
  should say depends on what the drawing decides.
  `design/` holds six approved screens and none of them is either editor. Inventing one on the way
  past is how a milestone doubles — M1c-02's argument for `npm run invite` being a script rather
  than an admin page — which is why the artboard comes first.
  _Surfaced by M2-03_, which had to enumerate what a Source may write and noticed that two of those
  three tables have no writer at all and the third has only the visibility toggle.
  **Asked for directly on 2026-08-25** — "hotel info needs to be manually editable" — which is the
  first time this has been wanted rather than noticed, and is a reason to unpark it rather than a
  reason to skip the gate. Nothing above changes: the decision was already taken, and what stands
  between the ask and the work is the artboard, not a question. **It was briefly filed a second time
  as its own task, and that was the mistake this entry's own reasoning predicts.** M2-16 opened as
  "an Accommodation and its booking can be created and corrected by hand", listing the columns no
  screen reaches and calling the org-versus-Day scope split a decision it owned — all of which is
  above, in more detail and with the right policies named (`is_org_admin` and `can_admin_day`, where
  the duplicate cited the two SELECT policies, which decide nothing about writing). It also dropped
  Travel with no note and dropped the artboard gate entirely, which is how a milestone doubles.
  Withdrawn before it merged, on PR #56's review. Two owners for one job is what #53 was for, and
  filing the duplicate while claiming in the same breath to be avoiding exactly that is worth
  leaving on the record.
- **Default privileges that start a new object closed** —
  `alter default privileges in schema public revoke all on tables, execute on functions from anon,
authenticated`, so a table or function created by a later migration is shut before anybody
  remembers to shut it. Parked rather than done because it changes the security posture for every
  future object and deserves its own decision, not a ride-along in a grants migration
  (`20260824220000_service_role_grants.sql`, where the question came up).
  **It is not hypothetical, and that is why this entry exists.** The deployed project's `postgres`
  default ACL in `public` is `anon=arwdDxtm` on tables and `anon=X` on functions, so every new
  object starts open to a logged-out request until a migration closes it. Every migration here does
  close it — that is convention, not structure, and the convention has already been broken once:
  `20260822030000_venue_contact.sql` wrote `revoke all on function public.can_admin_day(uuid) from
public`, which does not touch `anon`'s own grant, and the function stayed callable logged-out.
  Measured against production with the publishable key and no session,
  `POST /rest/v1/rpc/can_admin_day` answered `200 false` while `create_share_link` answered
  `401 42501`. Harmless — `private.current_person_id()` is null for `anon`, so it answers false for
  a real Day id and an invented one alike — and fixed in the migration above.
  **Nothing this repo runs could have caught it**, which is the argument for making it structural.
  A local stack's default ACL for functions is `{postgres=X/postgres}`: `anon` is not in it, so
  `revoke … from public` is sufficient locally and insufficient deployed, and CI builds from
  migrations onto a local stack. `rls.sql` now asserts `anon` may execute exactly one function, and
  that assertion passes vacuously on any machine — it catches an added grant, never a forgotten
  revoke. Only the default privileges can close that gap, because they close it before the object
  exists.
  **What to check before doing it.** Supabase Studio's table editor creates tables through the same
  role and expects the defaults to make them usable, so a table added from the dashboard would come
  out unreadable by the API until a migration granted `authenticated` — which is the fail-closed
  direction and a change in how the dashboard behaves. Worth confirming that is acceptable rather
  than discovering it. `service_role` must stay granted either way: it is the key `npm run invite`
  and every script uses, and it is now declared rather than inherited.
- **Email-in** — a forwarding address per Tour so an advance never needs the app opened. The
  highest-leverage feature in the product; deliberately after M2 because it drags in inbound
  mail infrastructure.
- **Read-side chat** — "where are we sleeping Thursday?". Cheap once M2's tool layer exists,
  but it must respect visibility before it ships.
- **`eslint` 10 and `typescript` 7** — Dependabot's dev-dependency group, blocked upstream rather
  than by anything here, and recorded because the analysis otherwise dies with the PR when
  Dependabot supersedes it. They fail **independently**, so dropping one major does not rescue the
  group: `@typescript-eslint/parser` throws `does not support TS 7.0` above `versionMajor >= 7`,
  and `eslint-plugin-react@7.37.5` calls `context.getFilename()` — removed in ESLint 10. Verified by
  pinning TS back to 5.9.3 while keeping ESLint 10: still fails, elsewhere. `@types/node` is the
  only member safe alone.
  **Two attributions in the first version of this entry were wrong, and #30's review caught both.**
  `typescript-eslint` is not part of the ESLint 10 failure at all — it peers
  `^8.57.0 || ^9.0.0 || ^10.0.0`, and `eslint-plugin-react` is the whole of that half. And
  `eslint-config-next@16.3.1` does not **pin** either plugin, it carries them as carets (`^7.37.0`,
  `^8.46.0`) — so **"unblocking it needs a Next release, not a change in this repo" was false.** A
  lockfile refresh here takes the fix the moment one exists. None does today: 7.37.5 is still the
  latest published `eslint-plugin-react` and its peer ceiling is still `^9.7`.
  **TypeScript 6 is not blocked, and deliberately so.** `typescript-eslint` peers
  `>=4.8.4 <6.1.0`, so 6.0.3 is supported where 7 is not — only 7 was ever measured to fail. The
  hold is written `versions: [">=7"]` rather than as a blanket major ignore for that reason, and if
  Dependabot offers 6.0.3 then CI is what judges it. It did, and CI passed it (#31).
  Prettier **is** in the group — it is
  `dependency-type: development` with no exclusions — and is absent from #6 only because it and
  `prettier-plugin-tailwindcss` are already at their latest versions, so that PR carries no
  reformat. Prettier 4 will arrive through this group, so the reassurance is about #6 and not
  about the group.
  **Acted on rather than left standing as a weekly red PR** (#30). Both failures were reproduced
  before being believed. `@types/node` was taken on its own at **^24** — not the ^26 Dependabot
  proposed, because the app runs Node 24 and types ahead of the runtime typecheck against APIs
  that are not there at run time (M1d-08 later made `engines.node` the one place that says so, so
  CI no longer pins a version of its own) — and is green across format, lint, a cold single-run
  typecheck and a production build. All three now carry narrow `ignore` entries in
  `.github/dependabot.yml`, each naming the version measured to fail rather than "major"; that file
  carries the reasoning. **#6 was closed by hand rather than merged**, before #30 merged and not by
  it: a closing keyword closes issues, not pull requests. **M1d-08 owns re-testing the holds** —
  without it the holds are permanent and silent, because Dependabot's version updates only touch
  direct dependencies and neither blocker is one.
