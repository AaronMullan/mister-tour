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
Person it has just created in an organization it has just created. Every other account is still
linked by an invite and by nothing else. An anonymous account can't claim an invite either.

## Consequences

**A Sandbox is marked as one, and a few things refuse it in the database.** The organization
carries an expiry. `create_share_link` refuses a Sandbox, because a Share Link is a public URL
on our domain, and in a Sandbox it would serve whatever a stranger pasted. The anonymous account
must not attach an email address to itself. Supabase lets an anonymous user call `updateUser({
email })`, which sends a confirmation message to any address typed in. That makes it a free mailer
under our sending domain. UNVERIFIED: whether project settings can switch that off for anonymous
users, or whether it has to be refused some other way. Measure it before M3-09 opens sign-ins. No
screen in the app emails an address a user types (checked 2026-12-16: the only `signInWithOtp` is
on sign-in, with `shouldCreateUser: false`, and invites go out only through `scripts/invite.mts`),
so this one is the only mailer to close.

**Spend is capped before the door opens.** M3-09 waits for M2-66 (#33), the per-Person daily cap,
and a Sandbox's Person is capped by that same mechanism, not by a second one. On top of it goes a
global daily cap counted over all Sandbox Persons' Model calls. Hitting it returns `/chat`'s
`not-read` state, and the screen says why. Extraction is paid from the Max plan's $100 a month
(M3-08). That limits a bad day but doesn't make it free, and #54 records that the gateway pool can
still be spent through fallback. Supabase's per-IP limit on anonymous sign-ins (`anonymous_users`,
30 an hour in `supabase/config.toml`) is the first throttle. Whether bot protection is also needed
in front of it gets decided with numbers from the first week, not in advance.

**A Sandbox lasts 24 hours, and deleting it is a scheduled job.** That is long enough for a
visitor to come back to the same Sandbox later in the day, and short enough that a pasted email is
gone by tomorrow. A Vercel Schedule, next to
`keepalive`, deletes every expired Sandbox in this order: its Sources' files through the Storage API
(`storage.protect_delete` refuses a plain `delete`), then the organization and everything under it,
then the anonymous authentication account. A visitor's pasted email stays stored for the life of
the Sandbox and no longer. The start screen says so before anything is pasted.

**Copying the Tour is a function, not the seed.** `seed.sql` and `fixtures/day-sheet.sql` hardcode
their UUIDs, so a Sandbox is made by a `security definer` function that copies the demo
organization's Tour and maps every id to a new one. It is in `public` for the same reason as the
invite functions: it has to be callable over PostgREST.

**The demo reset has to know about Sandboxes.** Its checks expect no authentication accounts, one
organization and an empty bucket, and none of those is true while Sandboxes are live. Either
it deletes Sandboxes first using the scheduled job's path, or it spares them. Deciding which is part
of M3-09. `rls.sql` gains a population: a Sandbox Person reads their own organization and nothing
from the demo or from another Sandbox.

**Each anonymous account has exactly one Person.** `private.current_person_id()` picks the oldest
Person on an account. That only causes trouble when one account has Persons in several
organizations, and an anonymous account never does. It can't take an invite, and it gets no second
Sandbox. A new visit means a new anonymous account.
