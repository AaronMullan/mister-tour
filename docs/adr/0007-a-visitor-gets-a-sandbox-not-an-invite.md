---
status: accepted
---

# A visitor gets a Sandbox, not an invite

_Amended by [ADR 0009](./0009-a-tour-has-a-kind-and-a-trip-is-one.md): a visitor chooses a tour or a
trip, and their Sandbox is copied from that kind's template, each rebuilt from its own demo
organization._

A stranger should be able to try `/chat` on mistertour.app: paste a Source, approve a Changeset and
see the Day Sheet change, with nobody inviting them first (M3-09, #9). Sign-in is invite-only
(ADR 0005), so the only thing they can do today is read two Share Links. We give each visitor a
**Sandbox**: an organization of their own holding a fresh copy of the demo Tour, owned by a Supabase
anonymous account. That account is linked to a Person that gets created along with the Sandbox.
**This amends ADR 0005.** An account is now linked to a Person by an invite, or, for an anonymous
account only, by creating a Sandbox.

## Considered Options

**One shared demo login.** This is the cheapest option and was rejected in the issue. Every visitor
would be the same Person, so each one would read the Sources the others pasted, and people paste
real email. One visitor's approvals would also rewrite the Tour the next visitor arrives at.

**A shared sandbox, reset every hour.** This fixes the second problem and not the first: visitors
in the same hour still read each other's Sources. It also turns `scripts/demo-reset.sh`, which
deletes every authentication account, into something that signs visitors out halfway through a demo.

**Replaying recorded extractions with no live model call.** This option is free and can't be
abused, but it doesn't show the product. What a visitor wants to see is their own email turned into
a Changeset, and a replay can only answer with emails we chose. It stays worth having as a fallback
for when the cap below is reached. It isn't the demo.

**A Sandbox per visitor (chosen).** Isolation comes from the mechanism the app already has. A
Sandbox is an ordinary organization, and RLS already keeps organizations apart (ADR 0002). So there
is no new filtering to write, and no visitor-shaped branch in any read path.

## What ADR 0005 keeps

The reason behind 0005 still holds. An account must never be matched onto an existing Person,
because a Person usually exists before anyone signs in and email can't identify one. A Sandbox
doesn't break that rule: its Person is created in the same transaction as the link and never
existed without it. The new rule is narrow and goes in the function that creates the Sandbox, not in
a comment. That function links only an anonymous account (`is_anonymous` in the JWT), and only to a
Person it has just created in an organization it has just created. An anonymous account can't claim
an invite. **No invite can be minted inside a Sandbox either**: its visitor is the organization's
admin, and `create_person_invite` admits any org admin (`20260821120000_person_invite.sql`, granted
to `authenticated` at line 236, checked at line 197). Without that refusal a visitor could mint an
invite, send its link to a real person, and have that person's account claimed into a stranger's
Sandbox. With it, every account that isn't anonymous is still linked by an invite from a real
organization, and by nothing else.

## Consequences

**A Sandbox is marked as one, and some writes refuse it in the database.** The organization
carries an expiry. `create_share_link` refuses a Sandbox, because a Share Link is a public URL on our
domain, and in a Sandbox it would serve whatever a stranger pasted. `create_person_invite` refuses
it for the reason above. **The refusal is on the tables, not only in those functions**, which is
what the first draft of this paragraph said: `share_link_insert_admin` and
`person_invite_insert_org_admin` admit an admin's own insert, with a token hash they chose, so a
function-only refusal leaves both open (found building it, `20261216130000_sandbox.sql`). The same
goes for `person.auth_user_id`, which `person_update_org_admin` lets an organization admin write by
hand. Every visitor is an organization admin, so a trigger holds the account links: a Sandbox has
one account, the anonymous one it was made for, set when its Person is inserted and never changed,
and an anonymous account is never linked outside its Sandbox. `supabase/tests/rls.sql` asserts each,
and each assertion was seen to fail with its rule removed.

**Opening anonymous sign-in opens sign-up, and both are mailers.** Measured on the local stack on
2026-12-16, by switching settings in `supabase/config.toml` for the run and restoring them after:

- Anonymous sign-in is refused (`422 signup_disabled`) unless sign-ups are on, at
  `[auth] enable_signup`. With sign-ups on, `signInWithOtp` called with `shouldCreateUser: true`
  creates an account and sends "Your Mister Tour sign-in link" to any address. Anyone can make that
  call with the publishable key, which ships to every browser. The app's `shouldCreateUser: false`
  only governs the app's own form. When this was written, that was the local default and
  production's too: `GET /auth/v1/settings` with the publishable key, which is read-only and
  answered the local stack in line with its config, returned `disable_signup: false` and
  `mailer_autoconfirm: false` for production on 2026-12-16. M3-17 (#62) turned sign-ups off on
  both the same day (`disable_signup: true`, and `[auth] enable_signup = false` in
  `supabase/config.toml`), so the door is shut until M3-09 opens it. With
  them off locally, an admin invite was sent, accepted and re-sent, and a confirmed account got its
  sign-in link. The one path refused was a sign-in link to an invited account that hadn't yet
  accepted its invite.
- With email confirmations on, an anonymous account can call `updateUser({ email })` with any
  address. Each call sent "Confirm your new email address" to that address: six mails to six
  addresses in about 15 seconds from one session. `supabase/config.toml` says `email_sent = 2`,
  but that is not what the local stack runs: the CLI passes it to the auth server only when
  `[auth.email.smtp]` is enabled ("Requires auth.email.smtp to be enabled"), and otherwise sets
  `GOTRUE_RATE_LIMIT_EMAIL_SENT=360000`. That figure was read from the auth container's environment
  (`docker inspect supabase_auth_mister-tour`). Local mail does go over SMTP, to Mailpit on its
  port 1025. **Production's limit is 30 emails an hour**, and its sign-in links last 3,600 seconds
  (`rate_limit_email_sent: 30`, `mailer_otp_exp: 3600`). Both were read on 2026-12-16 from the
  Management API's `GET /v1/projects/{ref}/config/auth`, and the dashboard shows them too. As far as
  Supabase's docs say, that limit is one budget for the whole project, so a mailer left open would
  also starve real sign-in links for the hour.
- With confirmations off (the local default), the first `updateUser({ email })` sent nothing. It
  converted the anonymous account into a permanent one, confirmed at whatever unregistered address
  it typed. That squats the address, which is a different harm from mailing it. An address already
  registered is refused (`422 email_exists`).

No project setting turns either of these off while leaving anonymous sign-in on. So M3-09 refuses
them with Supabase's auth hooks, before sign-ins open. Both were measured on the local stack on
2026-12-16, as Postgres-function hooks that logged every event and refused what M3-09 would refuse,
with sign-ups, anonymous sign-in and confirmations switched on for the run and restored afterwards:

- **The before-user-created hook closes the sign-up path measured, and it catches invites too.** It
  fired on `signInWithOtp` with `shouldCreateUser: true` and refused with a 403, creating no
  account. **The password sign-up path is covered too**: `auth.signUp`, which
  `[auth.email] enable_signup = true` leaves open once `[auth] enable_signup` is on, got the same 403
  and made no account (measured 2026-12-17, below). It also
  fired on `admin.inviteUserByEmail`, whose event cannot be told apart from a public sign-up: the
  same metadata, provider `email`, `is_anonymous: false`. It did not fire on
  `admin.createUser`, in one measurement the docs neither confirm nor deny, and did not again on
  2026-12-17, for a confirmed and an unconfirmed account. So a hook that admits only anonymous
  accounts breaks `npm run invite`, and M3-09 had to choose a fix. One is to invite
  through `admin.createUser` plus a link. The other is to have the hook also admit an address with a
  live `person_invite` row (`create_person_invite` runs before `inviteUserByEmail` in
  `scripts/invite.mts`). That second fix widens the door: while an invite is live, a public
  `signInWithOtp` creating an account at that address is admitted too. The harm is low, because the
  mail goes to the invitee and nothing is granted without the token. It also needs
  `supabase_auth_admin` to read `person_invite`, a table of token hashes, which is a grant
  `rls.sql` would have to assert. **M3-09 chose the first**, below.
- **The send-email hook closes the anonymous email-change mailer.** Three `updateUser({ email })`
  calls from one anonymous session each got a 403. No pending `email_change` was left on the
  account, and no mail was sent.
- **The send-email hook replaces Supabase's mailer, it doesn't filter it.** With the hook on, an
  ordinary sign-in link for an existing account went to the hook and nowhere else: Mailpit received
  nothing. Supabase's docs say the same ("Auth Hook handles email sending (SMTP not used)"). So
  using it means the hook sends every sign-in and invite email itself, through Resend, and the
  templates in `supabase/config.toml` and the dashboard stop applying. That is a mailer M3-09
  builds, not a setting it flips. **The `email_sent` limit does count mail the hook sends**, so
  production's 30 an hour still holds with the hook live and the mailer needs no limit of its own
  (measured 2026-12-17, below). **An HTTP hook behaves like the Postgres-function ones, with one
  difference in how it refuses** (below). A Postgres function can't send through Resend and report a
  failed send in the same call, because `pg_net` is asynchronous, so the send-email hook is HTTP.
  **A failed send must answer the same for every address.** The
  sign-in form (`src/app/auth/sign-in/actions.ts`) reports any auth error except three codes as
  "could not be sent". An address with no account gets `otp_disabled` and never reaches the hook,
  so if the hook or Resend fails, only addresses that have accounts would see the error. That is
  the enumeration oracle M1c-01 closed, reopened. The hook being unreachable does exactly that:
  measured 2026-12-17, a confirmed account got `422 hook_timeout_after_retry` and an unknown address
  `otp_disabled`.
- **With confirmations off, an anonymous `updateUser({ email })` sends no mail, so the send-email
  hook never sees it.** It fired no hook and made the account permanent and confirmed at the
  address it typed. So confirmations have to stay on, and that includes the local stack: its
  `[auth.email] enable_confirmations` is false, the setting under which neither defence is tested,
  so M3-09 sets it to true when it turns anonymous sign-in on. Production's are on, read through
  `GET /auth/v1/settings` and the Management API on 2026-12-16 as `mailer_autoconfirm: false`
  (#62).

**As built (M3-09's auth half).** Measured on the local stack on 2026-12-17, with this
repository's `supabase/config.toml` (sign-ups, anonymous sign-in, confirmations and both hooks on)
and `next dev` serving the send-email route. `npm run probe:auth-hooks` re-runs these as
assertions.

- **The before-user-created hook is a Postgres function** (`public.before_user_created`,
  `20261219120000_before_user_created.sql`), admitting an account whose event has `is_anonymous`
  the JSON boolean `true` and refusing everything else with a 403. It reads nothing, so there is
  nothing for an HTTP hop to add. Through the publishable key, `signInWithOtp` with
  `shouldCreateUser: true` and a password `signUp` were both refused with a 403 and made no account;
  `signInAnonymously` was admitted.
- **Invites go through `admin.createUser`, confirmed, then a sign-in link to the claim URL.**
  `inviteUserByEmail` was refused by the hook, as before, and `createUser` was not. This keeps the
  hook's rule to one line with no table to read, where admitting live `person_invite` addresses
  would have let a stranger's public sign-up through while an invite is live and given
  `supabase_auth_admin` a table of token hashes. The account is created confirmed because a sign-in
  link asked for by an unconfirmed account reaches the send-email hook as a `signup` confirmation,
  which the hook drops, so the invitee would get nothing (measured). Confirming grants nothing: the
  account signs in only through a link mailed to the address, and resolves to no Person until the
  invite token in that link is claimed. A re-invite of an account made before this confirms it
  first. Measured end to end: `scripts/invite.mts` created the account, the hook delivered "You're
  on the tour" to Mailpit, and the link in it verified and claimed the Person.
- **The send-email hook is the app's own route**, `/api/hooks/send-email`, verifying the Standard
  Webhooks signature before reading the body. It sends a sign-in link to an account that is not
  anonymous and nothing else; it refuses anything for an anonymous account, and an email change or
  reauthentication for any account; and it drops every other action (a password reset, a sign-up
  confirmation) answered as sent, because Supabase answers those the same for an address with no
  account and a refusal would not (`src/lib/auth/auth-email.ts`). It delivers through Resend only
  where `VERCEL_ENV` is `production`, and to the local Mailpit otherwise.
- **An HTTP hook refuses with an error body on a 200, not with the error's status.** Answering the
  anonymous email change with HTTP 403 and the error body reached the caller as `500 Unexpected
status code returned from hook: 403`. The same body on a 200 reached it as the 403 the body
  names, with no pending `email_change` left on the account and no mail sent, which is how the
  Postgres hooks behaved.
- **`email_sent` counts the hook's mail.** With the limit set to 2 for the run (the local stack
  passes it to the auth server only with `[auth.email.smtp]` enabled, so that was enabled too,
  pointing at Mailpit) and four new confirmed accounts each asking for a sign-in link, the first two
  were sent by the hook and the third and fourth were refused with `429
over_email_send_rate_limit` before reaching it. The settings were restored afterwards.
- **A failed send answers like a sent one, in two places.** The route answers a Resend failure as
  sent and logs it without the address. The sign-in form now reports an error only when the request
  never reached Supabase (`status` 0); every other error is answered as sent and logged, because
  every other error turned out to be one only an address with an account can get. A hook answering
  500 reached the form as `500` with no code, which supabase-js raises as the same retryable class as
  a dropped connection, so a deny-list of codes would have had to name each way a hook can fail.
  The price is that a mailer outage reads as "check your email"; the function logs are where it
  shows.
- **The auth API itself tells addresses apart, and that is accepted rather than fixed.** PR #77's
  review measured it through the publishable key: with sign-ups on, a password `signUp` answers a
  registered address `422 user_already_exists` and anything else the hook's 403; `signInWithOtp`
  with `create_user: true` answers `200` against `403`; an anonymous `updateUser({ email })` answers
  `422 email_exists` before the hook is called. With sign-ups off it already did: `create_user:
false` answers a registered address `200` and anything else `otp_disabled`. So the guarantee
  M1c-01 made was always the app's form and never the API, and the form also differs in how long
  it takes, because only a registered address waits on the hook and Resend. Neither is closed: the
  API answers the same question faster and more plainly than the form's timing does, so padding the
  form would cost every sign-in seconds and close nothing.
- **UNVERIFIED on production: that `admin.createUser` does not fire the before-user-created hook
  there.** Measured twice on the local stack only. If it does, `npm run invite` fails loudly at the
  create step rather than silently, so the first invite after the hook goes live is the check.
  **UNVERIFIED: what the auth server does with a send-email hook that is slow and succeeds** — a
  cold start plus up to three seconds of Resend — whether it retries into a second email or times
  out into an error the form now hides.
- **Production is not switched by this PR.** The function arrives with `supabase db push`, the two
  hooks are configured in the dashboard, and `SEND_EMAIL_HOOK_SECRET` and `RESEND_API_KEY` are set on
  Vercel's Production environment, in an order the PR spells out: the send-email hook only once the
  deployment serving its route is live, and sign-ups and anonymous sign-in only after both hooks.

**As built (M3-09's start screen).** `/auth/demo`, linked from the sign-in form, which is where
every signed-out request lands. It says what is kept and for how long before the button, and the
button signs in anonymously **from the browser** and then calls `create_sandbox`. The browser and
not a Server Action because `anonymous_users` limits per IP address and Supabase sees whoever sent
the request: from a Server Action that is Vercel's, so every visitor would share one allowance, and
forwarding the visitor's address (`Sb-Forwarded-For`) is honoured only with the secret key. The
price is that the demo needs JavaScript. Inside, the Tour header carries a "Demo" line with the time
left, and the day editor offers no Share Link. Measured on the local stack on 2026-12-17: the button
made a Sandbox and landed on `/chat`, one extraction there was approved and wrote four Events to the
Sandbox's Day and none to the demo's or the template's, and an anonymous account with no Sandbox was
sent from `/` and `/auth/no-access` to the start screen, where the button made one on the account it
already had.

Outside Supabase Auth, the app sends no email to an address a user types (checked 2026-12-16: the
only `signInWithOtp` call is the sign-in form, and invites go out only through
`scripts/invite.mts`).

**Spend is capped before the door opens, and the per-Person cap is not what caps it.** M3-09 waits
for M2-66 (#33), and a Sandbox's Person is capped by that mechanism, not by a second one. But every
visit is a new anonymous account with a new allowance. With 30 anonymous sign-ins an hour per IP
(`anonymous_users` in `supabase/config.toml`), one address gets 30 allowances an hour. The bound
that holds is a global daily cap across all Sandboxes, so it can't be counted from `model_call`:
that table's `organization_id` is `on delete cascade` (`20260824230000_model_call.sql`), so deleting
a Sandbox deletes its Model calls, and a count over them would fall halfway through the day. Visitor
spend goes in a record that outlives the Sandbox. Hitting the cap returns `/chat`'s `not-read` state,
and the screen says why. Extraction is paid from the Max plan's $100 a month (M3-08). That limits a
bad day but doesn't make it free, and #54 records that the gateway pool can still be spent through
fallback. Whether bot protection is also needed is decided with numbers from the first week, not in
advance.

**A Sandbox lasts 24 hours, and deleting it is a scheduled job.** That is long enough for a visitor
to come back to the same Sandbox later in the day. A Vercel Schedule, running hourly, does three
things. It marks an expired Sandbox closed, so RLS refuses writes to it, which stops an upload from
landing after its files are gone. It deletes the Sandbox's Sources' files through the Storage API
(`storage.protect_delete` refuses a plain `delete`), then the organization and everything under it.
Separately, it deletes every anonymous authentication account older than 24 hours, whether or not it
ever made a Sandbox, so a bot or a run that failed halfway can't leave accounts behind. A pasted
email is kept for 24 hours, plus a ten-minute grace period (`20261218120000_sandbox_cleanup.sql`),
plus the time until the next run that succeeds, and the start screen says so before anything is
pasted. **The job needs the secret key.** Deleting authentication accounts and
other people's files is beyond any role a session has. No deployed code holds that key today:
`keepalive` says "Never the secret key", and AGENTS.md keeps it out of default paths on purpose.
Putting it in production for this one job is a change M3-09 makes knowingly, and it goes in the job
and nowhere else.

**Copying the Tour is a function, and it copies a fixed list.** `seed.sql` and
`fixtures/day-sheet.sql` hardcode their UUIDs, so a Sandbox is made by a `security definer`
function that copies and gives every row a new id. It is in `public` for the same reason as the
invite functions: it has to be callable over PostgREST. It copies the Tour, its Days, Events,
Venues, Travel, Accommodation, People and their `tour_person` rows, as the seed and fixture
define them. As built, it copies from a **Sandbox template**, an organization of its own rebuilt
from the demo at the end of `seed.sql` and again at the end of the Day Sheet fixture, and
written by nothing else. So what the presenter approves into the demo between resets never reaches a
visitor; the first version copied the live demo, which PR #67's review caught. It copies every row
of the template in those tables plus the Act, venue contacts and who is on which Travel and booking:
the organization is what every composite key is closed over, so the copy cannot point outside
itself, and the demo's venue contact is on no Tour. The visitor becomes the copy of the demo's tour
manager, the Person the presenter account is linked to. It never copies `person.auth_user_id`, Sources, Changesets, Model calls, Share Links
or invites, any of which would let the presenter account into every Sandbox or leak what the
presenter pasted into the demo since M3-08. The new table list for this goes in `rls.sql` with the
others.

**The demo reset has to know about Sandboxes.** Its checks expect no authentication accounts, no
organization but the demo and its Sandbox template, and an empty bucket, and none of those is true
while Sandboxes are live. Either it deletes Sandboxes first, or it spares them. **It deletes them**
(decided in the cleanup's PR): its wipe already deletes every organization and every account, so a
visitor mid-visit is signed out, and sparing them would make the wipe decide which organizations and
accounts to keep, the one part of the reset that has to stay simple. It empties the bucket through
the Storage API after its transaction commits, sparing only files under a Sandbox made since
(`scripts/demo-reset.sh`). `rls.sql` gains a population: a Sandbox Person
reads their own organization and nothing from the demo or from another Sandbox.

**Each anonymous account has exactly one Person.** `private.current_person_id()` picks the oldest
Person on an account. That only causes trouble when one account has Persons in several
organizations, and an anonymous account never does. It can't take an invite, and it gets no second
Sandbox. A new visit means a new anonymous account.
