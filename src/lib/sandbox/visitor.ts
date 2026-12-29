import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

/**
 * Whether the signed-in reader is a visitor in a Sandbox, and until when (M3-09, ADR 0007).
 *
 * Asked of the database rather than of the JWT's `is_anonymous`, because what a screen needs is the
 * Sandbox and its expiry, and only the `organization` row has those. `organization_select_member`
 * answers a reader with the organizations they belong to, so a visitor reads their own Sandbox and a
 * real account reads no row with an expiry: `guard_person_link` keeps every account that is not
 * anonymous out of every Sandbox, and nobody is linked in the template (`20261217120000`).
 *
 * A failed read answers "not a Sandbox". Every caller uses this to add a line or take a control away,
 * never to grant anything — the database refuses what a visitor may not do regardless — so the cost
 * of that answer is a strip missing from the header, not a door left open. **Not on its own a reason
 * to offer anything a visitor would lose by**: the account menu withholds sign-out on the JWT's
 * `is_anonymous` as well as on this (PR #126's review), because a failed read here would otherwise
 * offer the one action that loses a Sandbox for good.
 */
export async function sandboxExpiresAt(supabase: SupabaseClient<Database>): Promise<Date | null> {
  const { data, error } = await supabase
    .from("organization")
    .select("sandbox_expires_at")
    .not("sandbox_expires_at", "is", null)
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error("[sandbox] could not read the organization", error.code, error.message);
    return null;
  }

  return data?.sandbox_expires_at ? new Date(data.sandbox_expires_at) : null;
}

/**
 * How long a Sandbox has left, for the strip in the Tour header.
 *
 * Relative, for the reason `capReachedMessage` gives: the server does not know the reader's zone.
 * Rounded DOWN, the opposite of that function, because this is a promise about how long something
 * will still be there, and "about 3 hours" must never be later than the truth.
 */
export function sandboxTimeLeft(expiresAt: Date, now: Date): string {
  const minutes = Math.floor((expiresAt.getTime() - now.getTime()) / 60_000);

  if (minutes <= 0) return "ending now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} left`;

  const hours = Math.floor(minutes / 60);
  return `about ${hours} hour${hours === 1 ? "" : "s"} left`;
}
