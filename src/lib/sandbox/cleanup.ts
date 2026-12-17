import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { SOURCE_BUCKET } from "@/lib/tour/upload";

/**
 * The hourly Sandbox cleanup (M3-09, #9; ADR 0007), run by `src/app/api/cron/sandbox-cleanup` and,
 * against the local stack, by `npm run probe:cleanup`.
 *
 * Two jobs, independent of each other, so one failing does not stop the other:
 *
 * 1. **Expired Sandboxes**, ten minutes after expiry (the grace period the migration explains). For
 *    each one `public.expired_sandboxes()` lists, remove its stored files through the Storage API
 *    and then call `public.delete_expired_sandbox()`, which deletes the organization and everything
 *    in it. The database refuses the delete while a file is still stored
 *    under the Sandbox, so a removal that half-failed leaves the Sandbox for the next run rather than
 *    orphaning what is left (`20261218120000_sandbox_cleanup.sql` says why the order matters).
 * 2. **Anonymous accounts older than 24 hours**, whether or not they ever made a Sandbox, so a bot
 *    or a visit that failed halfway cannot leave accounts behind. An account is deleted through the
 *    Auth admin API, never with SQL, and its Person, if its Sandbox has not expired yet, keeps the
 *    Sandbox with nobody signed in to it until the next run deletes that too.
 *
 * `admin` must carry the secret key: it lists and deletes other people's files and accounts, which
 * no session may. One failing Sandbox or account is recorded and the rest go on; the caller throws
 * if anything failed, so the run shows as failed and the next hour retries what is left.
 */

/** A visitor's anonymous account outlives this, whether or not it made a Sandbox (ADR 0007). */
export const ANONYMOUS_ACCOUNT_LIFETIME_MS = 24 * 60 * 60 * 1000;

/**
 * How many paths go in one Storage API delete. The API takes a list; this keeps one request well
 * inside any body or statement limit, and a Sandbox past it is several requests rather than one
 * refused one. A Sandbox holds what one visitor uploaded in a day under the global model-call cap,
 * so this is rarely more than one request.
 */
const REMOVE_BATCH = 100;

/** The Auth admin API's page size. Its maximum is 1,000, read in its documentation. */
const USERS_PAGE = 1000;

export type CleanupReport = {
  sandboxesDeleted: number;
  filesRemoved: number;
  accountsDeleted: number;
  failures: string[];
};

export async function cleanUpSandboxes(
  admin: SupabaseClient<Database>,
  now: Date = new Date(),
): Promise<CleanupReport> {
  const report: CleanupReport = {
    sandboxesDeleted: 0,
    filesRemoved: 0,
    accountsDeleted: 0,
    failures: [],
  };

  await deleteExpiredSandboxes(admin, report);
  await deleteOldAnonymousAccounts(admin, now, report);

  return report;
}

async function deleteExpiredSandboxes(
  admin: SupabaseClient<Database>,
  report: CleanupReport,
): Promise<void> {
  const { data: expired, error } = await admin.rpc("expired_sandboxes");
  if (error) {
    report.failures.push(`expired_sandboxes: ${error.code} ${error.message}`);
    return;
  }

  for (const { organization_id: id, object_names: names } of expired) {
    try {
      for (let i = 0; i < names.length; i += REMOVE_BATCH) {
        const batch = names.slice(i, i + REMOVE_BATCH);
        const removed = await admin.storage.from(SOURCE_BUCKET).remove(batch);
        if (removed.error) throw new Error(`remove: ${removed.error.message}`);
        report.filesRemoved += removed.data.length;
      }

      const deleted = await admin.rpc("delete_expired_sandbox", { p_organization_id: id });
      if (deleted.error) {
        throw new Error(`delete_expired_sandbox: ${deleted.error.code} ${deleted.error.message}`);
      }
      report.sandboxesDeleted++;
    } catch (cause) {
      report.failures.push(`sandbox ${id}: ${cause instanceof Error ? cause.message : cause}`);
    }
  }
}

async function deleteOldAnonymousAccounts(
  admin: SupabaseClient<Database>,
  now: Date,
  report: CleanupReport,
): Promise<void> {
  const cutoff = now.getTime() - ANONYMOUS_ACCOUNT_LIFETIME_MS;

  // Every page is read before anything is deleted, so a deletion cannot shift a later page and skip
  // an account. The list is every account, not only anonymous ones: the admin API has no filter.
  const old: string[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: USERS_PAGE });
    if (error) {
      report.failures.push(`listUsers page ${page}: ${error.message}`);
      return;
    }
    for (const user of data.users) {
      if (user.is_anonymous === true && Date.parse(user.created_at) < cutoff) old.push(user.id);
    }
    if (data.users.length < USERS_PAGE) break;
  }

  for (const id of old) {
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) report.failures.push(`account ${id}: ${error.message}`);
    else report.accountsDeleted++;
  }
}
