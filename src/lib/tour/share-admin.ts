import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { expiryLabel } from "@/lib/tour/share-link";

/**
 * The admin's half of a Share Link (M1c-08): what has been sent out for this Day, and what state
 * each one is in.
 *
 * **There is no artboard for this.** `design/ShareLink.dc.html` is the holder's screen and the six
 * approved screens have nothing for minting one, so where it lives is a decision this task makes and
 * has to say out loud. It is in the **day editor**, for three reasons and not by drift: creating and
 * revoking are writes, and every write in this app already lives behind that route's admin gate
 * (`canAdminDay`); the Day Sheet is a read screen that M1c-04 deliberately kept dead controls off;
 * and the editor already owns the plumbing a write needs — the refused/failed distinction, the error
 * boundary, and the `revalidatePath` that makes a change appear.
 *
 * The route in from a day sheet is the EDIT link that is already there for admins, which is one hop
 * and is how a tour manager standing at a venue reaches this.
 *
 * **A separate query rather than an embed on `DAY_EDITOR_COLUMNS`.** The editor's select is what the
 * screen can *change* about the Day itself, and a Share Link is a thing about the Day rather than a
 * field on it — so keeping them apart means a future column on either does not arrive on both, which
 * is the same argument `day-editor.ts` makes for not reusing `DAY_SHEET_COLUMNS`.
 *
 * It is **not** an argument about volume, which is what this paragraph used to claim and what a
 * review caught: it said an embed would drag every link ever minted onto every render, and then this
 * function selects every link ever minted on every render. Unbounded either way. A Day accumulates
 * these — re-sharing is the normal fix for an expired one — so if that list ever needs a ceiling it
 * needs one here, and moving the query did not give it one.
 */

/**
 * `share_link` is readable to a Tour admin by `share_link_select_admin` (M1a-04) and to nobody else;
 * `anon` has no grant on it at all and must never have one, because the holder's own lookup happens
 * inside a `security definer` function precisely so a token cannot be used to enumerate tokens.
 *
 * `token_hash` is deliberately not selected. It is a SHA-256 of the plaintext and therefore not a
 * working link — but a hash of a 32-byte random token has no business crossing the wire to a screen
 * that has nothing to do with it, and leaving it out means no future render can accidentally print
 * it.
 */
const SHARE_LINK_COLUMNS = "id, label, expires_at, revoked_at, created_at";

export type ShareLinkRow = {
  id: string;
  label: string | null;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
};

/** Live, withdrawn, or simply run out — the three states an admin can act on differently. */
export type ShareLinkState = "live" | "revoked" | "expired";

/**
 * `expires` is formatted here, on the server, in the **Day's** zone — not in the browser and not in
 * the reader's zone. Both halves of that are corrections a review earned.
 *
 * It was a `toLocaleDateString` inside the client component, under a comment asserting that the
 * browser rendered it. A client component is server-rendered for its first paint, so that call ran
 * on the server too — where Vercel's clock is UTC and a developer's is not — and produced a
 * hydration mismatch on any link expiring near midnight. `save-state.tsx` documents the identical
 * hazard one directory away and reaches for `useSyncExternalStore`; this needs no clock at all once
 * the zone is a fact about the Day rather than about whoever is looking.
 *
 * And it disagreed with the holder's own sheet, which formats the same instant in UTC. Two screens
 * printing one link's expiry a day apart is worse than either being slightly off. `expiryLabel` is
 * now the only thing that formats it, for both.
 */
export type AdminShareLink = ShareLinkRow & { state: ShareLinkState; expires: string | null };

/**
 * Every link ever minted for this Day, newest first, each labelled with the state the database
 * would put it in **right now**.
 *
 * `state` is derived here rather than filtered in the query, and the difference matters on screen.
 * An expired link and a revoked one are both dead and are not the same news: one is "send another",
 * the other is "somebody took this away on purpose". Filtering to live links would hide both, and
 * the first thing an admin does when a promoter says the link does not work is look for the reason.
 *
 * Expiry is computed against the *server's* clock while the real answer is computed against
 * Postgres's, inside `private.share_link_day_id()`, on every request. They can disagree by whatever
 * the clock skew between the two is — seconds — so a link within seconds of expiring may be labelled
 * live here and refuse to open. That is a label being a moment stale, not two rules disagreeing:
 * there is exactly one place that decides whether a link works, and it is not this file.
 */
export async function shareLinksFor(
  supabase: SupabaseClient<Database>,
  day: { id: string; timezone: string },
  now: Date,
): Promise<AdminShareLink[]> {
  const { data, error } = await supabase
    .from("share_link")
    .select(SHARE_LINK_COLUMNS)
    .eq("day_id", day.id)
    .order("created_at", { ascending: false });

  if (error) {
    /*
     * Logged and answered as an empty list, which is the same shape a Day with no links has — and
     * that is a real cost, stated rather than hidden: a blip renders "nothing shared yet" over a
     * Day that has three links out. It is still the better failure. The alternative is taking the
     * whole editor down over a list that is not why anybody opened it, and the section says what it
     * is showing rather than asserting there is nothing.
     */
    console.error("[share-admin] could not read the links", error.code, error.message);
    return [];
  }

  return (data ?? []).map((link) => ({
    ...link,
    state: stateOf(link, now),
    expires: expiryLabel(day.timezone, link.expires_at),
  }));
}

function stateOf(link: ShareLinkRow, now: Date): ShareLinkState {
  if (link.revoked_at !== null) {
    return "revoked";
  }

  const expires = new Date(link.expires_at).getTime();
  return Number.isFinite(expires) && expires > now.getTime() ? "live" : "expired";
}
