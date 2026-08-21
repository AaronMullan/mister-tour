"use client";

import { createBrowserClient } from "@supabase/ssr";

import type { Database } from "./database.types";
import { AUTH_COOKIE_OPTIONS, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./env";

/**
 * The signed-in reader in the browser, for the parts of a screen that have to talk to Supabase
 * after hydration — the inline editors in M1c-07.
 *
 * Nothing imports it yet. Sign-in was the expected first caller and turned out not to need it: it
 * is a Server Action, so the form works before this bundle arrives (M1c-01). This client is also
 * the reason the session cookie is not `httpOnly` — see `AUTH_COOKIE_OPTIONS`.
 *
 * It shares the session cookie with the server client above, so both see the same Person and get
 * the same rows back. Most reading should still happen on the server; reach for this only when
 * something genuinely has to happen client-side.
 */
export function createBrowserSupabaseClient() {
  return createBrowserClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    cookieOptions: AUTH_COOKIE_OPTIONS,
  });
}
