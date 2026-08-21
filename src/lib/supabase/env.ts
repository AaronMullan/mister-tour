/**
 * The two values every Supabase client needs, read once and checked once.
 *
 * Both are `NEXT_PUBLIC_`, so Next.js inlines them into the browser bundle at build time. That
 * inlining only happens for a literal `process.env.NEXT_PUBLIC_X` member access — destructuring
 * `process.env` or building the key dynamically silently yields `undefined` on the client. Hence
 * the two spelled-out reads below.
 *
 * A publishable key in the browser is the intended design, not a leak. It identifies the project
 * and nothing else: every row it can reach is decided by RLS, which is the whole of M1a-01…05.
 * The secret key is a different matter and never belongs in a `NEXT_PUBLIC_` variable — it
 * bypasses RLS entirely and is only for the seed and other server-side administration.
 */

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

function required(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(
      `${name} is not set. Copy .env.example to .env.local — the values in it are the real ` +
        `project's, and both are safe to hold in a browser.`,
    );
  }
  return value;
}

export const SUPABASE_URL = required(url, "NEXT_PUBLIC_SUPABASE_URL");
export const SUPABASE_PUBLISHABLE_KEY = required(
  publishableKey,
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
);

/** The header a Share Link's token travels in. The policies read it; see M1a-04. */
export const SHARE_TOKEN_HEADER = "x-share-token";

/**
 * Cookie options every client that writes the session must agree on (M1c-01).
 *
 * Merged over `@supabase/ssr`'s defaults rather than replacing them, so `path`, `sameSite: lax`
 * and the 400-day cap stay as the library set them. The one thing added is `Secure`, which its
 * defaults leave off — a session cookie has no business travelling in clear text.
 *
 * Conditional because it has to be. A `Secure` cookie is dropped on the floor by every browser
 * over plain http, so setting it unconditionally would make sign-in silently fail to persist on
 * `localhost` and leave nothing to look at but a login loop.
 *
 * `httpOnly` is deliberately left at the library's `false`: the browser client in `client.ts`
 * reads this cookie from `document.cookie`, and turning it on would break the inline editors in
 * M1c-07 in a way that would take an afternoon to trace back to here.
 */
export const AUTH_COOKIE_OPTIONS = {
  secure: process.env.NODE_ENV === "production",
} as const;
