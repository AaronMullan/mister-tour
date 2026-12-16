# A Person and their login are one record

_Amended by [ADR 0007](./0007-a-visitor-gets-a-sandbox-not-an-invite.md): an anonymous account is
linked to a Person by creating a Sandbox, and by nothing else. Every other account is still linked
by an invite._

The same human is both a line on a Day Sheet with a phone number and someone who signs in to read
it. We hold that as a single Person record carrying an optional link to an authentication account,
rather than as separate contact and user records joined where they coincide.

## Considered Options

Separate `users` and `contacts` tables is the more familiar design — authentication has its own
lifecycle, and contacts vastly outnumber logins. It was rejected because the overlap is the common
case rather than the exception: most crew are both. Two tables means the same human exists twice,
their number gets updated in one of them, and the Day Sheet disagrees with the directory. A Person
who never signs in is not a different kind of thing; they are a Person without an account.

## Consequences

**Accounts are claimed, not created.** A Person usually exists before they ever sign in — typed in
as crew, or extracted from an advance. When they authenticate for the first time, the new
authentication account must be matched onto the existing Person rather than producing a second one.
Sign-in is therefore invite-shaped: an admin grants a Person access, and the first successful
authentication links the account to that record.

**Email cannot identify a Person.** Venues and promoters share generic addresses — one `info@`
belongs to three people at the same room — so email is not unique on Person and cannot be the key
that matches an account to a record. The link is established by the invite, not by address matching.

**Identity is per-organization.** With `organization_id` on Person, the same human working for two
organizations is two Person records. This is intended: their role, phone number and visibility
differ per organization, and merging them would leak one organization's directory into another. It
does mean a future multi-tenant world has one authentication account fanning out to several Person
records, and the session must resolve which one is in scope.

**RLS reads through the link.** Policies key off the authentication identity and resolve it to a
Person before evaluating Tour access, so that lookup sits on every query path and needs an index.
