import "server-only";

import type { EmailOtpType } from "@supabase/supabase-js";

/**
 * What an emailed link is carrying, read once and read the same way by both halves of the callback
 * (M1c-01, hardened in M1c-07).
 *
 * The page reads it to decide whether there is anything to confirm; the Server Function reads it
 * again, out of the form, to do the verifying. Two shapes arrive here and both are supported
 * because which one you get depends on the email template the project is using rather than on
 * anything this app controls.
 *
 * `token_hash` is what the app's own emails send — since M3-09 the send-email hook in
 * `src/lib/auth/auth-email.ts`, and before it the checked-in templates — and it is the one that
 * matters for touring: it verifies from any browser, so the tour manager who asks
 * for a link on a laptop can open it on the phone they actually read the tour on.
 *
 * `code` is the PKCE exchange the stock Supabase template produces. It only works in the browser
 * that asked for the link, because the verifier is a cookie there — so it is the fallback, not the
 * path, and it is here so a project whose templates have not been customised still signs people in
 * rather than failing at the last step.
 */

/**
 * The verification types this callback will accept, rather than casting whatever the query string
 * says into `EmailOtpType`. `magiclink` is the sign-in link, and since M3-09 the invite too, which
 * is a sign-in link to the claim URL; `invite` is what an invite sent before M3-09 arrives as
 * (M1c-02), still accepted for the week such a link lives; `email` covers a project still using the stock confirmation template.
 */
const ACCEPTED_OTP_TYPES = new Set<EmailOtpType>(["magiclink", "invite", "email"]);

export type SignInLink =
  { kind: "otp"; tokenHash: string; type: EmailOtpType } | { kind: "pkce"; code: string };

/**
 * Read a link out of anything with a `get`, which is both `URLSearchParams` and `FormData`.
 *
 * Null means there is nothing here to verify, and the two callers answer it differently: the page
 * has nothing to offer and sends you to sign in, the Server Function has been handed a form
 * somebody built by hand and refuses it.
 */
export function readSignInLink(source: { get(name: string): unknown }): SignInLink | null {
  const tokenHash = stringOf(source.get("token_hash"));
  const type = stringOf(source.get("type"));

  if (tokenHash && type && ACCEPTED_OTP_TYPES.has(type as EmailOtpType)) {
    return { kind: "otp", tokenHash, type: type as EmailOtpType };
  }

  const code = stringOf(source.get("code"));

  return code ? { kind: "pkce", code } : null;
}

function stringOf(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}
