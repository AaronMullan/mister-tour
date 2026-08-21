"use server";

import { headers } from "next/headers";

import { createServerSupabaseClient } from "@/lib/supabase/server";

/**
 * Ask Supabase to email a sign-in link (M1c-01).
 *
 * A Server Action rather than a fetch from the browser, so the form works before React has
 * hydrated — which is the whole reason to use one. The person signing in is standing in a venue
 * on a bad connection, and a sign-in button that does nothing until a bundle arrives is a sign-in
 * button that does nothing.
 */

export type SignInState =
  { status: "idle" } | { status: "sent"; email: string } | { status: "error"; message: string };

export async function sendMagicLink(
  _previous: SignInState,
  formData: FormData,
): Promise<SignInState> {
  const email = String(formData.get("email") ?? "")
    .trim()
    .toLowerCase();

  if (!email) {
    return { status: "error", message: "Enter the email address your tour manager has for you." };
  }

  const supabase = await createServerSupabaseClient();

  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      emailRedirectTo: `${await requestOrigin()}/auth/callback`,

      /*
       * Sign-in never brings an account into being (docs/adr/0005). An address that has not been
       * invited gets no email and no account — which is exactly what the screen promises: "if
       * your address isn't on a tour yet, the link won't sign you in."
       *
       * The account is created by the invite, and the invite is M1c-02. Until it exists, the only
       * accounts that can sign in are ones made by hand — see "Signing in" in AGENTS.md.
       */
      shouldCreateUser: false,
    },
  });

  /*
   * An address with no account is answered the same way as one with an account: the link is on
   * its way. Saying otherwise would turn this form into a way to ask whether a given person works
   * for this tour, one address at a time, and the answer to that question is nobody's business
   * from a logged-out page.
   *
   * Two error codes are swallowed to hold that line, and the second one is the interesting one.
   *
   * `otp_disabled` is what `shouldCreateUser: false` returns for an address Supabase has never
   * seen — the obvious half.
   *
   * `over_email_send_rate_limit` is the half that is easy to miss, and it made an earlier version
   * of this file an enumeration oracle despite the paragraph above. Supabase's send limiter is
   * *per user*, so it can only ever fire for an address that has an account. Reporting it — even
   * as a neutral-sounding "too many links requested" — meant two submits of the same address
   * answered the question this form is not supposed to answer: unknown addresses said "check your
   * email" every time, known ones said "slow down" on the second. Production is worse than local,
   * where `max_frequency` is a second: the Supabase default is sixty.
   *
   * Anything left is a real fault on our side — a project with no SMTP, a misconfiguration — and
   * is worth telling someone about rather than swallowing into a lie about an email that never
   * left. `AuthError` carries only a message, a code and a status, so nothing logged here names
   * the address.
   */
  if (error && error.code !== "otp_disabled" && error.code !== "over_email_send_rate_limit") {
    console.error("[sign-in] signInWithOtp failed", error);
    return {
      status: "error",
      message: "The link could not be sent. Try again, and tell your tour manager if it persists.",
    };
  }

  if (error) {
    console.warn("[sign-in] link not sent", error.code);
  }

  return { status: "sent", email };
}

/**
 * The origin the emailed link should come back to.
 *
 * `SITE_URL` wins when it is set, and setting it is the correct thing to do anywhere the app is
 * deployed. Everything below it derives the origin from request headers, and request headers are
 * the attacker's to write: Next.js only checks that `Origin` agrees with `Host`, and both arrive
 * on the same request, so a direct POST carrying `Host: evil.com` and `Origin: https://evil.com`
 * gets this function to hand Supabase `https://evil.com/auth/callback` as the destination for a
 * link addressed to anybody the caller names. That is account takeover if the link is ever built.
 *
 * Today it is not, because Supabase refuses a `redirect_to` that is not on the project's allow
 * list and falls back to the Site URL — verified against the local project, host-confusion
 * variants included. But that is one dashboard setting standing between a header and someone
 * else's tour, in a repo that does not own the setting, and the ordinary Vercel preview pattern
 * `https://*.vercel.app/**` on that list would open it to anyone who can deploy. So the app
 * stops trusting the header wherever it has been told something better.
 *
 * The header path stays as the fallback because it is what makes `next dev` and an unconfigured
 * preview work at all. `.env.example` says to set `SITE_URL` in any deployed environment, and
 * M1d-03 owns making that true in production.
 */
async function requestOrigin() {
  const configured = process.env.SITE_URL;
  if (configured) {
    return configured.replace(/\/$/, "");
  }

  const requestHeaders = await headers();

  const origin = requestHeaders.get("origin");
  if (origin) {
    return origin;
  }

  const host = requestHeaders.get("host");
  const protocol = requestHeaders.get("x-forwarded-proto") ?? "https";
  return `${protocol}://${host}`;
}
