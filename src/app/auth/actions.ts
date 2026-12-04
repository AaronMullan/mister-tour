"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { TOUR_COOKIE } from "@/lib/tour/chosen-tour";

/**
 * End the session and go back to the sign-in screen (M1c-01).
 *
 * Here because an account that is signed in but not on a Tour would otherwise be in a room with
 * no door: nothing to read, and no way to hand the app to the colleague whose address is on the
 * tour.
 *
 * What this does and does not do, precisely, because the difference matters on a shared venue
 * laptop. `signOut` revokes the session at Supabase and clears the cookies here, so no new access
 * token can be minted for this account anywhere. It does not invalidate an access token that has
 * already been issued: those are JWTs, verified against a signing key rather than by asking the
 * auth server, so a copy of the cookie taken before sign-out keeps reading the tour until the
 * token expires — up to `jwt_expiry`, an hour as configured. Closing that window for real means
 * checking session state in the database on every request, which is a cost per query rather than
 * a line of code here.
 */
export async function signOut() {
  const supabase = await createServerSupabaseClient();
  await supabase.auth.signOut();
  // The Tour this browser chose goes with the session (M2-55): on a shared phone the next Person
  // to sign in should open on their own running Tour and not on what the last one looked up.
  (await cookies()).delete(TOUR_COOKIE);

  redirect("/auth/sign-in");
}
