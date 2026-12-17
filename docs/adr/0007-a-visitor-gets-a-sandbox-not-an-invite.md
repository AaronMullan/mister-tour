---
status: accepted
---

# A visitor gets a Sandbox, not an invite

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
  account. **UNVERIFIED: the password sign-up path** (`auth.signUp`, `POST /auth/v1/signup`), which
  `[auth.email] enable_signup = true` leaves open once `[auth] enable_signup` is on. The docs say
  the hook runs "before a new user is created", so it is likely covered. It also
  fired on `admin.inviteUserByEmail`, whose event cannot be told apart from a public sign-up: the
  same metadata, provider `email`, `is_anonymous: false`. It did not fire on
  `admin.createUser`, in one measurement the docs neither confirm nor deny. So a hook that admits
  only anonymous accounts breaks `npm run invite`, and M3-09 has to choose a fix. One is to invite
  through `admin.createUser` plus a link. The other is to have the hook also admit an address with a
  live `person_invite` row (`create_person_invite` runs before `inviteUserByEmail` in
  `scripts/invite.mts`). That second fix widens the door: while an invite is live, a public
  `signInWithOtp` creating an account at that address is admitted too. The harm is low, because the
  mail goes to the invitee and nothing is granted without the token. It also needs
  `supabase_auth_admin` to read `person_invite`, a table of token hashes, which is a grant
  `rls.sql` would have to assert.
- **The send-email hook closes the anonymous email-change mailer.** Three `updateUser({ email })`
  calls from one anonymous session each got a 403. No pending `email_change` was left on the
  account, and no mail was sent.
- **The send-email hook replaces Supabase's mailer, it doesn't filter it.** With the hook on, an
  ordinary sign-in link for an existing account went to the hook and nowhere else: Mailpit received
  nothing. Supabase's docs say the same ("Auth Hook handles email sending (SMTP not used)"). So
  using it means the hook sends every sign-in and invite email itself, through Resend, and the
  templates in `supabase/config.toml` and the dashboard stop applying. That is a mailer M3-09
  builds, not a setting it flips. **UNVERIFIED: whether the 30-an-hour `email_sent` limit still
  counts mail the hook sends.** If it doesn't, the limit above stops existing when the hook goes
  live, and M3-09's mailer has to limit itself. **UNVERIFIED: that an HTTP hook behaves like the
  Postgres-function ones measured here.** A Postgres function can't send through Resend and report
  a failed send in the same call, because `pg_net` is asynchronous, so M3-09 will probably deploy an
  HTTP hook. That hook was never run. **A failed send must answer the same for every address.** The
  sign-in form (`src/app/auth/sign-in/actions.ts`) reports any auth error except three codes as
  "could not be sent". An address with no account gets `otp_disabled` and never reaches the hook,
  so if the hook or Resend fails, only addresses that have accounts would see the error. That is
  the enumeration oracle M1c-01 closed, reopened.
- **With confirmations off, an anonymous `updateUser({ email })` sends no mail, so the send-email
  hook never sees it.** It fired no hook and made the account permanent and confirmed at the
  address it typed. So confirmations have to stay on, and that includes the local stack: its
  `[auth.email] enable_confirmations` is false, the setting under which neither defence is tested,
  so M3-09 sets it to true when it turns anonymous sign-in on. Production's are on, read through
  `GET /auth/v1/settings` and the Management API on 2026-12-16 as `mailer_autoconfirm: false`
  (#62).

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
