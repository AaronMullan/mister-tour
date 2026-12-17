-- The hourly Sandbox cleanup, its database half (M3-09, #9; ADR 0007).
--
-- A Sandbox lasts 24 hours. `src/app/api/cron/sandbox-cleanup/route.ts` runs every hour and deletes
-- the expired ones, and this file is what it calls. The order matters because of one thing:
-- **deleting an organization does not delete its stored files.** `source` rows cascade with the
-- organization, but `storage.objects` has no foreign key to anything of ours, so a Sandbox deleted
-- with files in it leaves them in the bucket with nothing pointing at them, readable by nobody and
-- deletable only by a person who knows the paths. `storage.protect_delete` refuses a plain `delete`
-- from SQL, because removing the row would leave the bytes (AGENTS.md has the measurement), so the
-- files have to go through the Storage API, which no SQL can call. So the job asks this file which
-- Sandboxes have expired and what files each holds, removes the files through the API, and then asks
-- this file to delete the organization.
--
-- THREE THINGS HERE, and each one closes a way for a file to outlive its Sandbox:
--
-- 1. **An expired Sandbox takes no new files.** The upload policy now refuses a path whose Tour is in
--    a Sandbox past its expiry. Without it, a visitor still on the page could upload between the
--    job listing the files and the job deleting the organization, and that file would be orphaned.
--    This is ADR 0007's "marks an expired Sandbox closed", done by the expiry itself rather than by a
--    second column: an expiry in the past is the mark. Only uploads are refused. Every other write a
--    visitor makes after expiry goes with the organization when it is deleted, so it orphans nothing.
-- 2. **`expired_sandboxes()`** lists each expired Sandbox with every file under its Tours, read from
--    the object paths and not from `source` rows. An object the app wrote and then failed to record a
--    `source` row for (`createFileSource` uploads first) has no row, and it is still in the folder.
-- 3. **`delete_expired_sandbox()`** deletes one, and refuses while any file is still stored under it.
--    So the order is a rule of the database rather than of the job: a job that skipped the files, or
--    whose removal half-failed, gets an error and leaves the Sandbox for the next run, instead of
--    deleting the rows that were the only way to find the files.
--
-- Both functions are for the job only: `service_role`, and nobody with a session. They are in
-- `public` because the job reaches the database over PostgREST, and `private` is not exposed; the
-- same reason as `create_sandbox`. `security definer`, because each calls into `private`, which
-- `service_role` has no usage on.

-- 1: closed means no uploads -------------------------------------------------------------------------

-- Security definer for the same reason as `private.is_sandbox`: it is asked from a storage policy,
-- which runs as the uploader, and the answer must not depend on what they can read.
create or replace function private.tour_in_closed_sandbox(p_tour_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tour t
    join public.organization o on o.id = t.organization_id
    where t.id = p_tour_id and o.sandbox_expires_at <= now()
  );
$$;

comment on function private.tour_in_closed_sandbox(uuid) is
  'Whether a Tour is in a Sandbox that has expired, so it takes no more files (ADR 0007).';

-- Dropped and made again, because a policy expression cannot be altered in place. Identical to
-- `20260826120000_source_storage.sql`'s except for the last line. `rls.sql` compares the three
-- policies on this bucket by command and role, and asserts an upload into an expired Sandbox.
drop policy source_objects_insert_admin on storage.objects;

create policy source_objects_insert_admin on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'source'
    and private.is_tour_admin(private.source_object_tour(name))
    and not private.tour_in_closed_sandbox(private.source_object_tour(name))
  );

-- 2: what the job deletes ----------------------------------------------------------------------------

/*
 * Every expired Sandbox, oldest expiry first, with the path of every file stored under its Tours.
 * An expired Sandbox with no files has an empty array, not a missing row, so the job deletes it too.
 *
 * A file is under a Sandbox when the first segment of its path names one of the Sandbox's Tours:
 * the same reading of the path the storage policies authorize on (`private.source_object_tour`). A
 * Sandbox is copied with one Tour, but a visitor is its admin, so this does not assume one.
 */
create or replace function public.expired_sandboxes()
returns table (organization_id uuid, object_names text[])
language sql
stable
security definer
set search_path = ''
as $$
  select o.id,
         coalesce(
           (select array_agg(so.name order by so.name)
            from storage.objects so
            join public.tour t on t.id = private.source_object_tour(so.name)
            where so.bucket_id = 'source' and t.organization_id = o.id),
           '{}')
  from public.organization o
  where o.sandbox_expires_at <= now()
  order by o.sandbox_expires_at, o.id;
$$;

comment on function public.expired_sandboxes() is
  'For the hourly cleanup: each expired Sandbox and the paths of its stored files (ADR 0007).';

revoke all on function public.expired_sandboxes() from public, anon, authenticated;
grant execute on function public.expired_sandboxes() to service_role;

-- 3: deleting one ------------------------------------------------------------------------------------

/*
 * Delete one expired Sandbox and everything under it, and refuse if it is not one, has not expired,
 * or still has a file stored under it. Returns nothing: it either deleted the Sandbox or raised.
 *
 * The row is locked first, so two runs of the job cannot both pass the file check and race; the
 * second waits, then finds nothing to delete and is told so. Deleting the organization cascades to
 * everything in it (every `organization_id` is `on delete cascade`), the visitor's Person included,
 * which `keep_sandbox_visitor` lets through because the organization row is gone by the time the
 * cascade reaches it (`rls.sql` asserts that). The visitor's anonymous account is not deleted here:
 * the job deletes accounts by age, whether or not they made a Sandbox.
 */
create or replace function public.delete_expired_sandbox(p_organization_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_expires_at timestamptz;
  v_files      bigint;
begin
  select o.sandbox_expires_at into v_expires_at
  from public.organization o
  where o.id = p_organization_id
  for update;

  if not found then
    raise exception 'No such organization' using errcode = 'no_data_found';
  end if;

  if v_expires_at is null then
    raise exception 'Not a Sandbox' using errcode = 'insufficient_privilege';
  end if;

  if v_expires_at > now() then
    raise exception 'This Sandbox has not expired' using errcode = 'insufficient_privilege';
  end if;

  select count(*) into v_files
  from storage.objects so
  join public.tour t on t.id = private.source_object_tour(so.name)
  where so.bucket_id = 'source' and t.organization_id = p_organization_id;

  if v_files > 0 then
    raise exception 'This Sandbox still has % stored files: remove them through the Storage API first',
      v_files
      using errcode = 'object_not_in_prerequisite_state';
  end if;

  delete from public.organization o where o.id = p_organization_id;
end;
$$;

comment on function public.delete_expired_sandbox(uuid) is
  'For the hourly cleanup: delete one expired Sandbox, refused while it still has stored files '
  '(ADR 0007).';

revoke all on function public.delete_expired_sandbox(uuid) from public, anon, authenticated;
grant execute on function public.delete_expired_sandbox(uuid) to service_role;
