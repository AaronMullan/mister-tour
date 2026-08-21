import "server-only";

import { createClient } from "@supabase/supabase-js";

import type { Database } from "./database.types";
import { SHARE_TOKEN_HEADER, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./env";

/**
 * The third client shape, for a logged-out outsider holding a Share Link.
 *
 * Deliberately NOT the `@supabase/ssr` server client. That one reads the session cookie, and a
 * Share Link must resolve the same way whether or not the person opening it happens to have a
 * Mister Tour session in the same browser — the link grants one Day, and a session would change
 * the answer. Plain `supabase-js` with session persistence off guarantees the request reaches
 * Postgres as `anon`, which is the role the Share Link policies are written for.
 *
 * The token rides in a header rather than the URL's query string so it stays out of server logs
 * and `Referer`. PostgREST hands request headers to SQL, where `private.share_link_day_id()`
 * hashes the token and checks expiry and revocation on every single request (M1a-04).
 *
 * What comes back through this client is the Day, its Events, its Venue, and the Tour and Act
 * names. Not Accommodation bookings, not Travel, not People — those have no `anon` policy at all,
 * so there is no argument to get wrong here.
 */
export function createShareLinkSupabaseClient(token: string) {
  return createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    global: { headers: { [SHARE_TOKEN_HEADER]: token } },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
