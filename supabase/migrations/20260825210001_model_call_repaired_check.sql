-- The other half of `20260825210000_model_call_repaired.sql`, in a second file because Postgres
-- will not let one transaction add an enum value and then use it.
--
-- Measured rather than reasoned about: with both statements in one file, `supabase migration up
-- --local` refused the whole file with
--
--   ERROR: unsafe use of new value "repaired" of enum type model_call_status (SQLSTATE 55P04)
--
-- naming the CHECK below as the offending statement. The restriction is on *using* a value added in
-- the same transaction, which an expression containing the literal does; adding it is fine. Two
-- files are two transactions, which is the whole fix.
--
-- `model_call_changeset_only_when_ok` said a Changeset may only hang off a call whose status is
-- `ok`. A repaired call produces one too, so the constraint has to admit it or every repair fails
-- its insert — and `recordModelCall` swallows its own failures by construction (M2-11), so the
-- symptom would be a meter that silently stops counting the calls this task exists to count. The
-- name is kept: it still says the same thing, and renaming a constraint costs every reader who has
-- grepped for it.
alter table public.model_call
  drop constraint model_call_changeset_only_when_ok;

alter table public.model_call
  add constraint model_call_changeset_only_when_ok
  check (changeset_id is null or status in ('ok', 'repaired'));
