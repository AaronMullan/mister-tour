"use client";

import { createBrowserClient } from "@supabase/ssr";

import type { Database } from "./database.types";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./env";

/**
 * The signed-in reader in the browser, for the parts of a screen that have to talk to Supabase
 * after hydration — sign-in, and later the inline editors in M1c-07.
 *
 * It shares the session cookie with the server client above, so both see the same Person and get
 * the same rows back. Most reading should still happen on the server; reach for this only when
 * something genuinely has to happen client-side.
 */
export function createBrowserSupabaseClient() {
  return createBrowserClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
}
