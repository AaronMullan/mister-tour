import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { createServerSupabaseClient } from "@/lib/supabase/server";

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
 * the callback moments after `verifyOtp`, `/auth/no-access` on every render — and the only
 * `error.tsx` under `src/app` is scoped to the day editor (M1c-07), so an escaping throw here
 * still ends sign-in on Next's default error page. That reader cannot even retry: reloading the callback re-verifies an OTP that has been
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

/**
 * The signed-in Person, for a Server Function that is about to write something (M1c-07).
 *
 * WHY THIS EXISTS, AND WHAT WAS ACTUALLY MEASURED — INCLUDING THE THING THIS COMMENT FIRST GOT
 * WRONG. `src/proxy.ts` turns away signed-out requests to anything outside `/auth`, and it is
 * tempting to read that as a gate in front of the day editor's Server Functions. It is not one,
 * and the Next.js docs say so in as many words —
 * `01-app/03-api-reference/03-file-conventions/proxy.md`: "Always verify authentication and
 * authorization inside each Server Function rather than relying on Proxy alone."
 *
 * M1c-07 recorded the mechanism as a global action manifest, so that posting any action id to
 * `/auth/sign-in` would run it. The first version of this file called that false and replaced it
 * with a narrower claim — that an action is only invocable at routes which import it. **The
 * narrower claim was the false one, and an adversarial review caught it before it merged.** The
 * backlog had been right all along.
 *
 * What is actually true, measured on a **production build**: `getServerModuleMap()` in
 * `server/app-render/action-handler.js` is global, and `selectWorkerForForwarding` forwards the
 * POST to a worker that owns the action. `signOut`, whose manifest workers are `/auth/no-access`
 * and `/`, POSTed signed out to `/auth/sign-in` — a route that imports it nowhere — came back with
 * the identical `x-action-redirect` flight response it returns at the routes that do own it. It
 * ran.
 *
 * So **every Server Function in this app is invocable, signed out, through any `/auth/*` route**,
 * and no import is required for it. `/auth/*` is public by construction, so the proxy cannot see
 * those calls and no change to its matcher would let it.
 *
 * THE TRAP THAT MADE THE WRONG CLAIM SURVIVE BEING CHECKED, because it will catch the next person
 * too: **`next dev` behaves differently.** The same cross-route POST answers `200 {}` without
 * running under the dev server, which reads exactly like a framework-level access check and is
 * not one. Anything about Server Function dispatch has to be measured against `next build && next
 * start`. It is in AGENTS.md now.
 *
 * So the check belongs in the function, and this is it. What it answers is who is calling —
 * a session, resolved to a Person (docs/adr/0005), which are two different things. What a Person
 * may write is RLS's answer, settled per statement (docs/adr/0002), and deliberately not asked
 * here: a second opinion about Tour admin in TypeScript is a second thing to keep in step with the
 * policies, and the one that drifts is the one nobody tests.
 *
 * Null is the refusal, and it is one value for four states — no session, a session that does not
 * verify, an account that resolves to no Person, and a database that could not be asked, which
 * `resolvePersonForAccount` swallows deliberately and logs. The caller's job is to fail loudly
 * rather than to tell them apart (docs/adr/0004): a write that quietly does nothing is the failure
 * mode the whole offline decision was written to avoid. The cost of folding the fourth in with the
 * others, stated because it is a real outage shape: during a database outage an admin is told they
 * do not have permission rather than that the tour is unreachable.
 */
export type SignedInPerson = {
  supabase: SupabaseClient<Database>;
  authUserId: string;
  personId: string;
};

export async function requireSignedInPerson(): Promise<SignedInPerson | null> {
  const supabase = await createServerSupabaseClient();

  /*
   * `getClaims` rather than `getUser`, matching the proxy: it verifies the JWT against the
   * project's signing key instead of trusting what the cookie says. A Server Function reached by
   * direct POST is exactly the caller that would hand us a cookie it made up.
   */
  const { data, error } = await supabase.auth.getClaims();
  const authUserId = !error && typeof data?.claims?.sub === "string" ? data.claims.sub : null;

  if (!authUserId) {
    return null;
  }

  // No invite token: a claim happens once, on the link it arrived on (M1c-02). This only asks who
  // you already are.
  const personId = await resolvePersonForAccount(supabase, authUserId);

  return personId ? { supabase, authUserId, personId } : null;
}
