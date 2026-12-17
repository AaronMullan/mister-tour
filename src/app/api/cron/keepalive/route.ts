import { createClient } from "@supabase/supabase-js";
import { handleSchedule } from "@vercel/schedules";

import type { Database } from "@/lib/supabase/database.types";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/supabase/env";

/**
 * Keeps the Supabase project awake (M1d-11).
 *
 * The project is on the Free plan, which pauses a project after about seven days without database
 * activity, and a paused project takes mistertour.app down until somebody resumes it by hand. The
 * tour ended in September, so real traffic no longer guarantees a request a week. This runs once a
 * day from the `keepalive` schedule in `vercel.json`.
 *
 * **The gate is the `schedule/v1beta` trigger in `vercel.json`, not this file.** It makes the
 * function unroutable: measured on the PR's preview deployment, a GET is `404` and a POST — bare, or
 * carrying a complete set of schedule headers — is answered by Next's not-found page
 * (`x-matched-path: /_not-found`) without reaching this handler. `handleSchedule` is not
 * authentication. It checks that the CloudEvent headers are present and well-formed and nothing
 * else, so against `next start`, where this route is reachable, a bare POST is `400` and the same
 * POST with eleven headers typed into curl is `200`. Anything put behind a schedule that must not
 * run on request needs the trigger, or a check of its own.
 *
 * The query has to reach Postgres. A request to the API root may not count as database activity.
 * It runs as `anon` on a client with no session — the shape `createShareLinkSupabaseClient` uses,
 * without the token — and selects `tour.id` because that column is granted to `anon` for Share
 * Links (M1c-08) while RLS gives a caller with no share token zero rows. Measured against
 * production with the publishable key: `tour?select=id&limit=1` answers `200 []`, and
 * `organization`, which `anon` is not granted, answers `401` with `42501`. Never the secret key — this
 * job needs none, and the one route that holds it is `sandbox-cleanup`, beside this one (M3-09).
 *
 * A failure throws, which `handleSchedule` lets through to Next as a `500` — measured against
 * `next start` by mutating the query to `organization`: `500`, logging `42501`. Vercel's Schedules
 * documentation says function targets are not retried, so the next day's run is the retry.
 */
export const POST = handleSchedule(async (metadata) => {
  const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { error } = await supabase.from("tour").select("id").limit(1);

  if (error) {
    throw new Error(`keepalive ${metadata.executionId}: ${error.code} ${error.message}`);
  }
});
