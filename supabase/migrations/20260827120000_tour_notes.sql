-- A Tour's own note (M2-23)
--
-- Every other table that carries a human's working note has one — `day`, `venue`, `event`,
-- `travel`, `accommodation`, `accommodation_booking`, `person` and `venue_person` — and the Tour
-- is the level that did not. Asked for while using it: "we also need a notes section for the tour
-- as a whole. Like, I want to have the Square information in one place."
--
-- ONE `text` COLUMN AND NOT A `tour_note` TABLE, which was a choice rather than a default. A row
-- per note buys `visibility` per note, which is the ADR 0002-shaped answer and a plural nobody has
-- yet. The field converts into a row the day a second kind of note turns up; the reverse is a
-- migration with data in it.
--
-- WHO READS IT, which is the part that is not obvious. `tour_select_member` admits every Tour
-- member and `tour` carries no `visibility`, so this is readable by everybody on the Tour and
-- there is no staff-only half. A `staff_notes` column beside it would be field-level visibility,
-- which CONTEXT.md rules out in terms — "applies to whole records, never to individual fields" —
-- so that is not the escape hatch it looks like. `tour_update_admin` is the write policy, so
-- writing it is an admin act; nothing new is needed for either.
--
-- NOTHING IS REVOKED HERE AND THAT IS THE MEASUREMENT, not an omission. `anon` holds a
-- COLUMN-level grant on `tour` — `20260823120000_share_link_surface.sql` does `revoke select …
-- from anon` and then `grant select (id, organization_id, act_id, name)` — so a column added now
-- is outside it and unreadable to a Share Link holder. `authenticated` and `service_role` hold
-- TABLE-level grants on the same table, so they pick it up. Read out of
-- `information_schema.role_table_grants` and `information_schema.column_privileges` rather than
-- assumed, and asserted from now on in `supabase/tests/rls.sql`, which carries `('tour','notes')`
-- in its withheld list. A `revoke select (notes) … from anon` here would read as the thing keeping
-- that true and would not be: Postgres refuses to subtract a column privilege from a role holding
-- the table-level one, so it protects nothing against the change it looks like it guards.

alter table public.tour add column if not exists notes text;

comment on column public.tour.notes is
  'What is true of the whole run — readable by every Tour member, written by a Tour admin. '
  'Plaintext: no credential belongs here.';
