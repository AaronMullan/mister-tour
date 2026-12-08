-- A Tour keeps at least one admin (M2-34)
--
-- `tour_person_update_admin` and `tour_person_delete_admin` are evaluated against the row as it
-- stands, so the only admin on a Tour could demote themselves or remove their own membership. Both
-- succeeded, after which `can_admin_tour` answers false for everybody and nothing in the app can
-- undo it. `wouldOrphanTheTour` in `src/app/people/actions.ts` counts the Tour's admins and refuses
-- the case one person causes. It cannot close the race: PostgREST runs one statement per request,
-- so two admins standing down at once each count two and both write. This trigger is the rule
-- where the writes are.
--
-- **Counting alone does not close the race, and the trigger's lock is what does.** An AFTER
-- trigger that only counts sees its own transaction's change and not the other one's, which is
-- uncommitted, so under READ COMMITTED (PostgREST's level) two concurrent demotions still both
-- find one admin left and both commit. The function therefore locks the `tour` row first, with
-- `for no key update`, which every writer that can remove an admin from that Tour takes. The
-- second writer waits for the first to commit. Its count is then a new statement, so in a
-- volatile PL/pgSQL function it takes a new snapshot that sees the first writer's change, and it
-- raises. Measured with two psql sessions against the local stack for M2-34, on a Tour with two
-- admins, each session demoting one, the first holding its transaction open for three seconds.
-- With the lock, the second session's UPDATE blocked for 1,967 ms, returned 0.2 ms after the first
-- committed, and raised; one admin was left. With `for no key update` taken off the `perform`, the
-- second committed at once, the first committed after it, and the Tour was left with 0 admins.
-- `for no key update` rather than `for update` so that inserting a Day or a membership, which
-- takes `for key share` on the Tour for its foreign key, is not blocked by it.
--
-- **Under REPEATABLE READ or SERIALIZABLE the lock is not enough**, because the count reads the
-- transaction's first snapshot however long it waited. Nothing here runs at those levels:
-- PostgREST uses READ COMMITTED and the app has no other path to this table.
--
-- **A Tour being torn down is not refused, and the trigger tells it apart by asking whether the
-- Tour is still there.** Deleting a `tour` cascades to its memberships, and by the time their
-- triggers run the Tour row is gone in this transaction, so the lock finds nothing. Deleting an
-- `organization` reaches `tour_person` along three paths: `organization_id` directly, through
-- `tour`, and through `person`, which is the path the trigger otherwise refuses. None needs a check
-- of its own. Measured: with the FKs recreated in a rolled-back transaction so the other paths'
-- cascades fire before the Tour's (`tour_person < tour < act`, then `person < tour_person < tour <
-- act` in trigger-name order), an organization with a sole-admin Tour still deleted cleanly with
-- only the Tour check. AFTER ROW triggers run from a FIFO queue, so a membership's trigger runs
-- after every cascade queued ahead of it, including the Tour's. The tests in `constraints.sql`
-- cover both teardowns. A Person deleted while they are a Tour's last admin, on its own, IS
-- refused: the Tour outlives them and would be left with nobody.
--
-- **The lock can deadlock with a Tour delete, and that is the cost of it.** A demotion locks the
-- `tour_person` row and then the `tour` row; deleting a Tour locks the `tour` row and then, through
-- the cascade, its `tour_person` rows. Measured with two sessions: a transaction holding the Tour
-- row and then deleting it, against a concurrent demotion on that Tour, ended in `40P01 deadlock
-- detected`. Postgres aborted the delete, the demotion committed, and nothing was written wrongly.
-- Before this trigger the delete would have waited instead. Nothing in the app deletes a Tour, so
-- this is recorded rather than designed around.
--
-- **Only a row that was an admin and stops being one is checked.** A member's row changing, or an
-- admin's `role` text changing, returns at once without taking the lock. An admin moved to another
-- Tour by an UPDATE of `tour_id` counts as leaving the old one. Inserts are not checked: a Tour
-- with no admin can be created, as the seed and every test fixture do, and the rule is about
-- leaving one in that state.
--
-- **The refusal is SQLSTATE `MT001`**, a code of this app's own so the People screen can tell it
-- from every other error and show its existing sentence rather than a generic failure. PostgREST
-- passes it through: measured locally, a PATCH demoting a sole admin answered HTTP 400 with
-- `{"code":"MT001", "hint":"Make somebody else an admin of this Tour first.", …}`.

create or replace function private.tour_keeps_an_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.access <> 'admin' then
    return null;
  end if;

  if tg_op = 'UPDATE' and new.access = 'admin' and new.tour_id = old.tour_id then
    return null;
  end if;

  -- Serialize every writer removing an admin from this Tour. Not found: the Tour is being deleted.
  perform 1 from public.tour t where t.id = old.tour_id for no key update;

  if not found then
    return null;
  end if;

  if not exists (
    select 1 from public.tour_person tp where tp.tour_id = old.tour_id and tp.access = 'admin'
  ) then
    raise exception 'A Tour must keep at least one admin'
      using errcode = 'MT001',
            hint = 'Make somebody else an admin of this Tour first.';
  end if;

  return null;
end;
$$;

comment on function private.tour_keeps_an_admin() is
  'Refuses (SQLSTATE MT001) an UPDATE or DELETE on tour_person that leaves a Tour with no admin. '
  'Locks the tour row first so two concurrent demotions cannot both pass (M2-34).';

-- No grant and no revoke: EXECUTE on a trigger function is checked when the trigger is created and
-- not when it fires, and `private` is already closed to every caller (`20260824120000_day_view.sql`
-- says the same of `touch_day_updated_at`).

create trigger tour_person_keeps_an_admin
  after update or delete on public.tour_person
  for each row execute function private.tour_keeps_an_admin();
