# Visibility is enforced by Postgres RLS, not application code

Three populations read this data through different doors — crew and Act members with accounts,
outsiders holding a Share Link scoped to one Day, and admins — and sensitive records (Accommodation,
Travel) are additionally hidden per record. We enforce all of it with row-level security policies in
Postgres rather than by filtering in queries or route handlers.

## Considered Options

Filtering in application code is less upfront friction and is how most apps this size are built. It
was rejected because the number of read paths multiplies — Server Components, the Day Sheet renderer,
the copy-as-text export, the print view, share links — and each is an independent opportunity to
forget a filter. The failure mode is not a broken page but a promoter quietly seeing which hotel the
band is sleeping in, which is exactly the class of bug that is invisible in testing.

## Consequences

Share Link access must be expressible as a database-level identity rather than an application
session, so a link resolves to a scoped token the policies can read. Every new table needs policies
written with it, and a table without policies is inaccessible rather than public — a deliberate
fail-closed default. This also rules out an ORM that expects to own query construction; migrations
are hand-written SQL with generated TypeScript types.
