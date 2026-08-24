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
 * The token rides in a header rather than the URL's query string on **this** hop, and that is
 * narrower than it used to read here. It does keep the token out of PostgREST's logs and off any
 * `Referer` the database tier might see. It does not keep the token out of logs generally: the
 * holder's own request is `GET /s/<token>`, so the credential is in the Next.js access log, in
 * whatever sits in front of it, and in the browser's history. That is unavoidable for a link
 * somebody is sent — the invite token has the same property and `auth/callback` says so — and it is
 * what expiry and revocation are for.
 *
 * PostgREST hands request headers to SQL, where `private.share_link_id()` hashes the token and
 * checks expiry and revocation on every single request (M1a-04).
 *
 * What comes back through this client is the Day, its Events, its Venue, the Tour and Act names,
 * and — since M1c-08 — the Tour's **admins** and their names and phone numbers, which is the contact
 * `design/ShareLink.dc.html` draws. That last clause is the correction: this paragraph said "not
 * People, those have no `anon` policy at all" and stayed on the page while the migration beside it
 * added two.
 *
 * Not Accommodation bookings, not Travel, not the venue's own people, not any other Day. Those have
 * no `anon` policy and no grant, so there is still no argument to get wrong about them. And what
 * *is* reachable is bounded a second way that a policy cannot express: `anon` holds column grants
 * rather than table grants, so `person.email`, `person.notes` and `person.auth_user_id` are refused
 * outright even on a row the policy admits.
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
