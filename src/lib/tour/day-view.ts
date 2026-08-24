import type { SupabaseClient } from "@supabase/supabase-js";
import { headers } from "next/headers";

import type { Database } from "@/lib/supabase/database.types";

/**
 * "Has this Day changed since you last looked" (M1c-09).
 *
 * Two facts make the answer, and both are the database's. `day.updated_at` is when anything drawn
 * on this Day's sheet last moved — which it only became in `20260824120000_day_view.sql`, because
 * until then `private.set_updated_at` was BEFORE UPDATE and could not see an Event being inserted
 * or removed. `day_view.viewed_at` is when this Person last read the Day. Changed is
 * `updated_at > viewed_at`, and no row at all means never read, which is drawn as nothing.
 *
 * **Never read is not the same as new, and drawing it as new is the mistake this avoids.** A
 * reader signing in for the first time has no `day_view` rows, so every Day on the tour would
 * light up at once and the marker would mean "you are new here" rather than "this moved". The same
 * shape catches a Day added to the routing yesterday: it is new rather than changed, and it says
 * so by being at a date nobody has looked at rather than by wearing a marker about a change that
 * did not happen.
 *
 * **Offline, the marker is drawn and never cleared, and that is the honest behaviour rather than
 * an oversight.** `public/sw.js` serves pages network-first and falls back to the cached copy, so a
 * Day read with no signal renders whatever the band said when it was cached and writes nothing —
 * the stamp is a round trip and there is no round trip. ADR 0004 is why there is no queue to hold
 * it: this app has one write path and it goes to the network or it fails. The marker clears the
 * next time that Day is opened with a connection.
 */

export type DayViewStamps = ReadonlyMap<string, string>;

/**
 * When this Person last read each of these Days — the ones they have read at all.
 *
 * No `person_id` filter is written here and there must not be one: `day_view_select_own` is
 * `person_id = private.current_person_id()`, so the rows that come back are already this reader's
 * and only this reader's (docs/adr/0002). A filter written here would be a second copy of that
 * rule, which is the drift ADR 0002 exists to prevent.
 *
 * An error is not a reason to fail a screen. The marker is a hint about freshness laid over a page
 * that is entirely readable without it, so a failed lookup draws no markers and says so in the
 * log — the same call `src/app/page.tsx` makes about the set time on today's row.
 */
export async function lastViewedAt(
  supabase: SupabaseClient<Database>,
  dayIds: readonly string[],
): Promise<DayViewStamps> {
  if (dayIds.length === 0) {
    return new Map();
  }

  const { data, error } = await supabase
    .from("day_view")
    .select("day_id, viewed_at")
    .in("day_id", [...dayIds]);

  if (error) {
    console.error("[day-view] could not read last-viewed stamps", error.code, error.message);
    return new Map();
  }

  return new Map((data ?? []).map((row) => [row.day_id, row.viewed_at]));
}

/**
 * Record that the signed-in Person has read this Day, now.
 *
 * `mark_day_viewed` rather than an upsert, and the migration says why at length: it derives
 * `organization_id` from the Day instead of trusting a caller to send it, it makes the stamp
 * monotonic so two renders racing cannot move a reader's last-viewed backwards, and it is the only
 * writer — `authenticated` holds no INSERT or UPDATE grant on `day_view` at all. It returns false
 * rather than raising for a Day this reader may not read, which is the same answer the Day Sheet
 * gives a Day that does not exist, and for the same reason.
 *
 * **`viewedAt` is the instant the page was rendered, and passing it is what closes a race the
 * default cannot.** The Day Sheet reads `day.updated_at`, sends its response, and stamps afterwards
 * in an `after` callback. A write committing in that window would be stamped as seen by a reader
 * who was never shown it — and because the comparison is `updated_at > viewed_at`, it would never
 * be marked again. The database bounds it at both ends: `least(…, now())` so the future cannot be
 * stamped, `greatest(existing, …)` so the past cannot overwrite a later read.
 *
 * Nothing on screen depends on this succeeding, so a failure is logged and swallowed. The cost of
 * a lost stamp is one Day that keeps its marker for another visit; the cost of throwing here is a
 * day sheet that will not render. A `false` return is logged as well as an error: it means the
 * caller resolved to no Person, or asked about a Day that is not theirs to read, and on a page that
 * has already rendered that Day for them either would mean something else is wrong.
 */
export async function markDayViewed(
  supabase: SupabaseClient<Database>,
  dayId: string,
  viewedAt?: string,
): Promise<void> {
  const { data, error } = await supabase.rpc("mark_day_viewed", {
    p_day_id: dayId,
    p_viewed_at: viewedAt ?? undefined,
  });

  if (error) {
    console.error("[day-view] could not record the view", error.code, error.message);
    return;
  }

  if (data === false) {
    console.warn("[day-view] mark_day_viewed refused the day", dayId);
  }
}

/**
 * True when `updatedAt` is strictly after `viewedAt`, with a missing stamp on either side
 * answering false.
 *
 * Both arrive as PostgREST timestamps and are compared as instants rather than as strings.
 * `timestamptz` comes back with an offset (`+00:00`) and the same instant can be written more than
 * one way, so `>` on the text would be comparing spellings.
 */
export function changedSince(updatedAt: string | null, viewedAt: string | null | undefined) {
  if (!updatedAt || !viewedAt) {
    return false;
  }

  const updated = new Date(updatedAt).getTime();
  const viewed = new Date(viewedAt).getTime();

  return Number.isFinite(updated) && Number.isFinite(viewed) && updated > viewed;
}

/**
 * True when this request is the offline worker warming its cache rather than a person reading.
 *
 * **The Day Sheet stamps `viewed_at` as a side effect of rendering, and something else already
 * renders every Day Sheet on the tour.** M1d-01's service worker follows the Tour view's own
 * `/day/<id>` links to fill the offline page cache, and those are ordinary same-origin GETs.
 * Measured against a production build — `npm run build && npx next start`, because `next dev` is
 * not to be trusted about dispatch (AGENTS.md) — signing in and loading the Tour view produced
 * eight Day Sheet renders and eight `day_view` rows, for a reader who had opened nothing. The
 * marker would then never have fired for anybody. So `public/sw.js` sends `x-mt-warm: 1` on every
 * fetch the crawl makes and this reads it.
 *
 * **Next's own prefetch header is not available to check, which is why this is not a prefetch
 * guard.** The first version of this function read `next-router-prefetch`, and it could not have
 * worked: `headers()` in a Server Component does not receive Next's internal router headers. Sent
 * with curl against the production build, `x-probe: yes` and `x-mt-warm: 1` both arrive and are
 * listed by `headers().keys()`; `next-router-prefetch: 1` and `rsc: 1` are absent from that list
 * entirely. A custom header is checkable and Next's is not.
 *
 * That leaves prefetch itself, which today does not happen: with the crawl throttled — its
 * `warmed-at` marker left in place — loading the Tour view with all eight rows on screen rendered
 * no Day Sheet at all. Next 16.3.1 does not prefetch a fully dynamic route with no `loading.tsx`.
 * Adding one is a one-file change that would turn eight silent prefetches into eight false reads
 * with nothing here able to tell, which is recorded against M1c-09 in docs/BACKLOG.md rather than
 * guarded against with a check that has been measured not to work.
 */
export async function isWarmCrawl(): Promise<boolean> {
  return (await headers()).get("x-mt-warm") !== null;
}
