"use server";

import { redirect } from "next/navigation";

import { resolvePersonForAccount } from "@/lib/auth/person";
import { createServerSupabaseClient } from "@/lib/supabase/server";

import { readSignInLink } from "./link";

/**
 * The half of the callback that actually signs somebody in (M1c-07).
 *
 * This used to be the body of a `GET` handler, and moving it here is the whole point of the task.
 * A GET that mints a session is a login CSRF: anything that can make a browser fetch a URL —
 * a mail scanner, a link-preview bot, a prefetch, an `<img src>` on a page the reader never
 * chose to visit — silently establishes a session for whoever requested the link. Reproduced
 * against the running app before it was fixed: a bare `curl` with no `Origin`, no cookies and no
 * user in the loop came back holding a live `sb-…-auth-token`.
 *
 * The attack that matters on this product is not the theoretical one. An attacker asks for a link
 * to their *own* address and gets a tour manager to open it; the tour manager is now signed into
 * the attacker's account and types the next advance — venue, hotel, set times, phone numbers — into
 * a tour that is not theirs. Nothing about that looks broken from the inside.
 *
 * A Server Function, not a `POST` route handler, and the difference is the defence. Next compares
 * `Origin` against `Host` on a Server Function call and aborts when they disagree
 * (`server/app-render/action-handler.js`), so a cross-site page cannot forge this submit —
 * confirmed, `Origin: http://evil.example` gets a 500 and leaves the link unspent. A route handler
 * would have had to grow its own token to say the same thing.
 *
 * Precisely, because "verifies" overstates it: a request carrying **no** `Origin` header at all is
 * let through with a logged warning rather than aborted. That is not a browser-reachable hole —
 * browsers send `Origin` on every POST — but it is why the check is a defence against pages and
 * not against `curl`, and why it is not the only thing standing here. It also degrades correctly
 * without JavaScript: `<form action={confirmSignIn}>` renders as an ordinary form post, which is
 * the property the sign-in form was built around and the reason it works on a venue connection.
 */
export async function confirmSignIn(formData: FormData) {
  const link = readSignInLink(formData);

  // A form nobody rendered — the page only draws one when it has a link to put in it. Same answer
  // as a dead link, because the two are indistinguishable from the outside and neither is worth a
  // page of its own.
  if (!link) {
    redirect("/auth/sign-in?error=link");
  }

  const supabase = await createServerSupabaseClient();

  const { data, error } =
    link.kind === "otp"
      ? await supabase.auth.verifyOtp({ type: link.type, token_hash: link.tokenHash })
      : await supabase.auth.exchangeCodeForSession(link.code);

  const authUserId = error ? null : (data.user?.id ?? null);
  const inviteToken = formData.get("invite");
  const hasInvite = typeof inviteToken === "string" && inviteToken.length > 0;

  /*
   * A link that has expired, been used already, or been chewed up by a mail scanner. Nothing to
   * apologise for and nothing to debug — the answer is always another link. An invite token on the
   * same form is deliberately left unspent: the invite outlives the hour the sign-in link is good
   * for, so re-sending it is the repair rather than reissuing the Person.
   *
   * That repair is the INVITE being re-sent, not a sign-in link, so a dead invite link says so
   * (M3-17). A sign-in link from the form carries no invite and cannot claim the Person. Until
   * M3-09 it was not even sent to an account that had not accepted an invite; since M3-09 the
   * account is created confirmed, so it is sent and signs them in to no Person. Sent to
   * `?error=link`, this reader was told to request a link that cannot do what they need.
   */
  if (!authUserId) {
    redirect(hasInvite ? "/auth/sign-in?error=invite" : "/auth/sign-in?error=link");
  }

  const personId = await resolvePersonForAccount(
    supabase,
    authUserId,
    hasInvite ? inviteToken : null,
  );

  if (!personId) {
    redirect("/auth/no-access");
  }

  // Everyone lands on the Tour view rather than back where they were. A `next` parameter on a
  // logged-out page is an open redirect until something validates it, and there is nothing here
  // worth validating one for (M1c-01).
  redirect("/");
}
