"use server";

import { requestOrigin } from "@/lib/site-origin";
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
       * The account is created by the invite (M1c-02, `npm run invite`).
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
   * Three error codes are swallowed to hold that line, and the last two are the interesting ones.
   *
   * `otp_disabled` is what `shouldCreateUser: false` returns for an address Supabase has never
   * seen — the obvious half.
   *
   * `signup_disabled` is what an invited account that has not yet accepted its invite gets once
   * the project's sign-ups are off (M3-17). It is the same leak in a narrower shape: reporting it
   * would tell a logged-out page which addresses hold a pending invite. Measured on the local stack
   * on 2026-12-16, with `[auth] enable_signup` set to false for the run, through the publishable
   * client this action uses: an unknown address returned `otp_disabled`, a confirmed account was sent
   * its link, and an invitee who had not accepted returned `422 signup_disabled`. With sign-ups on,
   * the same invitee was sent a link. So with sign-ups off that person is told "check your email" and
   * gets nothing. Their invite email is their way in only while its link is live — an hour for the
   * sign-in half locally (`otp_expiry`), or less if a mail scanner opens it — and a dead invite link
   * lands on `?error=invite`, which tells them to ask for the invite again rather than to use this
   * form; re-running the invite sends a fresh one. Sign-ups are off because with them on, anyone holding the publishable key can call
   * `signInWithOtp` with `shouldCreateUser: true` themselves and have us email any address — this
   * option governs only this form.
   *
   * `over_email_send_rate_limit` is the one that is easy to miss, and it made an earlier version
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
  if (
    error &&
    error.code !== "otp_disabled" &&
    error.code !== "signup_disabled" &&
    error.code !== "over_email_send_rate_limit"
  ) {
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
