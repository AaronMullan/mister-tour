import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

/**
 * Resolving a signed-in authentication account to a Person (docs/adr/0005).
 *
 * This is the one place in the app that answers "who is this?", and it is deliberately not the
 * obvious answer. A Person usually exists before they ever sign in — typed in as crew, or
 * extracted from an advance — so an account is *claimed onto* a record that is already there, and
 * is never allowed to bring a second one into being.
 *
 * It is also not allowed to match by email. Venues and promoters share generic addresses: one
 * `info@` belongs to three people at the same room, so an address identifies an inbox and not a
 * human. The link is established by an invite, which is M1c-02.
 *
 * Until then this function only resolves an already-claimed account, and returns null for one
 * that has not been claimed. Null is a real and expected state, not an error — RLS answers a
 * caller with no Person with zero rows everywhere (M1a-01), so the failure is closed by
 * construction and the caller's job is to say so rather than to recover.
 */

/**
 * The Person this authentication account is claimed onto, or null if none is yet.
 *
 * The ordering matches `private.current_person_id()` in the migrations exactly, and that matters
 * more than it looks: this is the app deciding who you are, and RLS is deciding what you may
 * read. If the two ever disagreed about which Person an account resolves to, a screen would
 * greet you as one person and then show you another person's rows.
 *
 * `person` is unique on (organization_id, auth_user_id), so today — single-tenant, one
 * organization — there is at most one row and the ordering is only making the choice
 * deterministic. ADR 0005 already records that the multi-tenant version has to resolve which
 * Person is in scope rather than picking the oldest.
 */
export async function findClaimedPersonId(
  supabase: SupabaseClient<Database>,
  authUserId: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from("person")
    .select("id")
    .eq("auth_user_id", authUserId)
    .order("created_at")
    .order("id")
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(`Could not resolve the signed-in account to a Person: ${error.message}`);
  }

  return data?.id ?? null;
}

/**
 * Resolve this account to a Person, claiming an invite if one is waiting for it.
 *
 * The shape M1c-02 fills in, and the reason the callback is written around this call rather than
 * around an upsert: an account that resolves to nothing must stay resolving to nothing. There is
 * no branch here that creates a Person, and there is no branch that looks one up by address —
 * adding either is a change to ADR 0005 first (see AGENTS.md).
 */
export async function resolvePersonForAccount(
  supabase: SupabaseClient<Database>,
  authUserId: string,
): Promise<string | null> {
  /*
   * The resilient boundary, and the reason `findClaimedPersonId` may throw while this may not.
   *
   * Both callers reach here on a request that has *already* established a session — the callback
   * moments after `verifyOtp`, `/auth/no-access` on every render — and there is no `error.tsx`
   * anywhere under `src/app`, so an escaping throw ends sign-in on Next's default error page.
   * That reader cannot even retry: reloading the callback re-verifies an OTP that has been spent,
   * which answers `?error=link`. Their session exists and nothing on screen says so.
   *
   * Null instead, which sends them to `/auth/no-access` — a page that explains itself and
   * recovers on a reload. What it costs, stated plainly: a database that is failing tells every
   * signed-in person they are not on a tour. That is the fail-closed direction and the same
   * answer RLS would give, but it is a lie by omission, so it is logged loudly rather than
   * passed over.
   */
  let claimed: string | null;

  try {
    claimed = await findClaimedPersonId(supabase, authUserId);
  } catch (error) {
    console.error("[auth] could not resolve the signed-in account to a Person", error);
    return null;
  }

  if (claimed) {
    return claimed;
  }

  /*
   * M1c-02 lands here. An unclaimed account looks for an invite addressed to it and links itself
   * to the Person that invite names, in one transaction that fails closed if the invite has been
   * spent, revoked or has expired. Nothing else belongs in this branch.
   */
  return null;
}
