import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

import type { Database } from "./database.types";
import { AUTH_COOKIE_OPTIONS, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./env";

/**
 * The signed-in reader, for Server Components, Server Functions and Route Handlers.
 *
 * Every query through this client arrives at Postgres as `authenticated` carrying the session's
 * JWT, so the policies resolve it to a Person and answer accordingly. There is no filtering to
 * write here and none to forget — that is the point of docs/adr/0002.
 *
 * `cookies()` is async in this version of Next, and reading it opts the route into dynamic
 * rendering, which is correct: a Day Sheet is per-viewer by construction and must never be
 * cached across people.
 */
export async function createServerSupabaseClient() {
  const cookieStore = await cookies();

  return createServerClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    cookieOptions: AUTH_COOKIE_OPTIONS,
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Components cannot set cookies — the response headers are already committed.
          // Swallowing this is only safe because something else refreshes the session, and as of
          // M1c-01 something does: `src/proxy.ts` runs before every matched request and writes
          // the refreshed cookies onto a response it still owns. Route Handlers and Server
          // Actions never land here in the first place; both may set cookies, which is how the
          // callback establishes a session and how sign-out clears one.
        }
      },
    },
  });
}
