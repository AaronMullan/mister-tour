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
 * human.
 *
 * The link is established by an invite (M1c-02). An account arriving with an invite token in the
 * URL it was emailed hands that token to the database, which validates it and sets `auth_user_id`
 * in one statement; an account arriving without one resolves only if it has been claimed already.
 *
 * Null is a real and expected state, not an error — RLS answers a caller with no Person with zero
 * rows everywhere (M1a-01), so the failure is closed by construction and the caller's job is to
 * say so rather than to recover.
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
 * Spend an invite token, and answer with the Person it named.
 *
 * All of the deciding happens in `public.claim_person_invite` — it reads the invite as its owner,
 * checks revocation, expiry and whether it has been spent, and writes `auth_user_id` in the same
 * statement, so there is no window between validating and linking. See the M1c-02 migration for
 * why that cannot be an update from here: someone mid-claim is nobody, and `person`'s update
 * policy asks whether you are an organization admin.
 *
 * Every refusal comes back as null and they are deliberately indistinguishable. A transport
 * failure is different — that is our fault rather than the invite's — but it is still logged and
 * swallowed rather than thrown. Throwing would 500 a request that has already established a
 * session, which leaves someone signed in, staring at an error, with nothing to click. Null sends
 * them to `/auth/no-access`, which explains itself and recovers on a reload.
 *
 * Nothing about the token is logged. It is a bearer credential for the length of one claim.
 */
async function claimInvite(
  supabase: SupabaseClient<Database>,
  inviteToken: string,
): Promise<string | null> {
  const { data, error } = await supabase.rpc("claim_person_invite", { p_token: inviteToken });

  if (error) {
    console.error("[auth] claim_person_invite failed", error.code, error.message);
    return null;
  }

  return data ?? null;
}

/**
 * Resolve this account to a Person, claiming an invite if one came with it.
 *
 * The reason the callback is written around this call rather than around an upsert: an account
 * that resolves to nothing must stay resolving to nothing. There is no branch here that creates a
 * Person, and there is no branch that looks one up by address — adding either is a change to
 * ADR 0005 first (see AGENTS.md).
 *
 * The invite is tried first, so a fresh account gets its Person on the same request that signed it
 * in. The already-claimed lookup is the fallback rather than the fast path because it also has to
 * answer for an invite that has been spent: opening last week's link again should sign you in, not
 * strand you.
 *
 * This is also the resilient boundary, and that is why the throw in `findClaimedPersonId` stops
 * here. Both callers reach this function on a request that has *already* established a session —
 * the callback moments after `verifyOtp`, `/auth/no-access` on every render — and there is no
 * `error.tsx` anywhere under `src/app`, so an escaping throw ends sign-in on Next's default error
 * page. That reader cannot even retry: reloading the callback re-verifies an OTP that has been
 * spent, which answers `?error=link`. Their session exists and nothing on screen says so. Null
 * instead, which sends them to `/auth/no-access` — a page that explains itself and recovers on a
 * reload, and the outcome `claimInvite` swallows errors to reach.
 *
 * What that costs, stated plainly: a database that is failing tells every signed-in person they
 * are not on a tour. That is the fail-closed direction and the same answer RLS would give — zero
 * rows everywhere — but it is a lie by omission, so it is logged loudly rather than passed over.
 * `findClaimedPersonId` keeps throwing, because a transport failure is not "no Person" and the
 * primitive should not pretend otherwise.
 */
export async function resolvePersonForAccount(
  supabase: SupabaseClient<Database>,
  authUserId: string,
  inviteToken?: string | null,
): Promise<string | null> {
  if (inviteToken) {
    const claimed = await claimInvite(supabase, inviteToken);
    if (claimed) {
      return claimed;
    }
  }

  try {
    return await findClaimedPersonId(supabase, authUserId);
  } catch (error) {
    console.error("[auth] could not resolve the signed-in account to a Person", error);
    return null;
  }
}
