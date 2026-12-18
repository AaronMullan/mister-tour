-- M2-64 (#31), slice 2 — the per-Person daily cap moves from 30 to 60, except in a Sandbox.
--
-- ADR 0008: with the sorter, a typed instruction is at least two calls (the sort, then the
-- extraction), so the cap of 30 set by M2-66 (`20261216120001_model_call_cap.sql`) would buy
-- roughly half as many as it did. The owner moved it with this task, when `/chat` starts sorting
-- (#31, 2026-12-18):
--
--   - an invited Person gets 60 calls in any 24 hours;
--   - a Sandbox visitor's own cap stays 30, and the Sandboxes' shared cap
--     (`private.sandbox_model_call_daily_cap()`) stays 60. Worst-case spend is unchanged, and it
--     takes two visitors to use the demo's day.
--
-- `begin_model_call` reads this function with no argument, before it knows the Tour's organization,
-- so the function answers for the caller: their Person's organization decides. Changed here rather
-- than by repeating `begin_model_call` with an argument, because that function's body is schema and
-- a copy of it is a second place for its rules to drift (AGENTS.md). `stable` rather than
-- `immutable` now, because it reads a row; `security definer`, as `is_sandbox` is, because it reads
-- `person` for a caller whose policies might not admit the row in every context it is called from.
--
-- A caller with no Person gets 60. `begin_model_call` refuses one before it uses the number, and
-- `rls.sql` reads the function as `postgres` with no session for its own fill.

create or replace function private.model_call_daily_cap()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when exists (
             select 1
               from public.person p
              where p.id = private.current_person_id()
                and private.is_sandbox(p.organization_id)
           )
           then 30
           else 60
         end;
$$;

comment on function private.model_call_daily_cap() is
  'How many model calls the signed-in Person may start in any 24 hours: 60, or 30 for a Sandbox '
  'visitor (M2-66, moved by M2-64).';
