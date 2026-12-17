import { createClient } from "@supabase/supabase-js";
import { handleSchedule } from "@vercel/schedules";

import { cleanUpSandboxes } from "@/lib/sandbox/cleanup";
import type { Database } from "@/lib/supabase/database.types";
import { SUPABASE_URL } from "@/lib/supabase/env";

/**
 * Deletes expired Sandboxes, their stored files, and anonymous accounts older than 24 hours
 * (M3-09, #9; ADR 0007). Runs hourly from the `sandbox-cleanup` schedule in `vercel.json`, and
 * `src/lib/sandbox/cleanup.ts` is the work.
 *
 * **This is the one place deployed code holds the secret key**, which ADR 0007 decided knowingly:
 * deleting authentication accounts and other people's files is beyond any role a session has. It is
 * read here, inside the handler, and passed to nothing but the cleanup, so no other module can pick
 * it up by importing something. `SUPABASE_SECRET_KEY` has to be set on the Production environment
 * for this to run, and only there; without it every run fails loudly. It is set, as a Secret on
 * Production alone (`vercel env ls production`, read 2026-12-17), and since that day anonymous
 * sign-in is on there and Sandboxes exist, so a failing run now leaves them behind (#9).
 *
 * **The gate is the `schedule/v1beta` trigger in `vercel.json`**, for the reason the keepalive route
 * beside this one gives and measured there: it makes the function unroutable, and `handleSchedule`
 * itself checks only that the CloudEvent headers are well formed. A route that deletes accounts must
 * not run on request, so this one must never lose that trigger. Measured on PR #76's preview with
 * `vercel curl`: GET `404` and POST answered by the not-found page (`x-matched-path: /_not-found`),
 * the same as keepalive's on the same deployment.
 *
 * Anything that failed is thrown after the rest has run, so `handleSchedule` lets it through as a
 * `500` and the run shows as failed. Function targets are not retried; the next hour is the retry,
 * and the database refuses to delete a Sandbox whose files are still stored, so a half-done run
 * leaves work for the next one rather than orphaned files.
 */
export const POST = handleSchedule(async (metadata) => {
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!secretKey) {
    throw new Error(`sandbox-cleanup ${metadata.executionId}: SUPABASE_SECRET_KEY is not set`);
  }

  const admin = createClient<Database>(SUPABASE_URL, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const report = await cleanUpSandboxes(admin);

  console.log(
    `sandbox-cleanup ${metadata.executionId}: ${report.sandboxesDeleted} Sandboxes, ` +
      `${report.filesRemoved} files, ${report.accountsDeleted} accounts deleted`,
  );

  if (report.failures.length > 0) {
    throw new Error(
      `sandbox-cleanup ${metadata.executionId}: ${report.failures.length} failed: ` +
        report.failures.join("; "),
    );
  }
});
