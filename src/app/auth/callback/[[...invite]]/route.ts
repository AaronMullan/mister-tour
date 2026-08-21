import type { EmailOtpType, SupabaseClient } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";

import { resolvePersonForAccount } from "@/lib/auth/person";
import type { Database } from "@/lib/supabase/database.types";
import { createServerSupabaseClient } from "@/lib/supabase/server";

/**
 * Where the emailed link lands (M1c-01).
 *
 * This is deliberately not the callback most Supabase apps have. The obvious one takes the
 * address out of the freshly minted session and upserts a Person from it, and that is the one
 * design docs/adr/0005 forbids: an address identifies an inbox, not a human — venues and
 * promoters share one `info@` between three people — and a Person is a record an admin already
 * put there, not something a login conjures.
 *
 * So there are two steps here and they are separate on purpose. Authenticating establishes a
 * session. Resolving that session to a Person is a claim against an invite, and it is allowed to
 * come back with nothing. An account that resolves to nothing is signed in and sees no rows at
 * all, because every policy in M1a-02 tests Tour membership through a Person that does not exist
 * — fail-closed without anything here having to remember to check.
 *
 * WHY THE INVITE TOKEN IS A PATH SEGMENT (M1c-02). The route is `/auth/callback/<token>`, and
 * `/auth/callback` on its own still works for an ordinary sign-in — hence the optional catch-all.
 * The token has to travel in the URL because the URL is the only thing that crosses devices, and
 * crossing devices is the entire reason the email template was overridden in the first place.
 *
 * A path rather than a query string, because the template writes
 * `{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=invite` and `.RedirectTo` is whatever the
 * invite was addressed to. Put the invite token in a query there and the two meet as
 * `...?invite=abc?token_hash=...`, which is one parameter called `invite` holding both values.
 * Writing the template with `&` instead fixes that and breaks the documented fallback: when an
 * origin is missing from Supabase's redirect allow-list it substitutes the bare Site URL, and
 * `https://site&token_hash=…` is not a URL a browser will open at all. As a path it degrades the
 * same way a sign-in link does — onto the site root, where the proxy forwards it here.
 *
 * The cost, stated rather than buried: the invite token is in a URL, so it reaches server logs and
 * anything that reads over a shoulder. A Share Link's token avoids that by travelling in a header
 * (M1a-04), which is not available to a link someone clicks in an email. It is single-use, it is
 * spent on the first claim, and an admin can revoke it.
 */

/**
 * The verification types this callback will accept, rather than casting whatever the query string
 * says into `EmailOtpType`. `magiclink` is the sign-in link; `invite` is what the invite email
 * arrives as (M1c-02); `email` covers a project still using the stock confirmation template.
 */
const ACCEPTED_OTP_TYPES = new Set<EmailOtpType>(["magiclink", "invite", "email"]);

export async function GET(
  request: NextRequest,
  context: RouteContext<"/auth/callback/[[...invite]]">,
) {
  const params = request.nextUrl.searchParams;
  const supabase = await createServerSupabaseClient();

  const authUserId = await establishSession(supabase, params);

  // A link that has expired, been used already, or been chewed up by a mail scanner. Nothing to
  // apologise for and nothing to debug — the answer is always another link. An invite token on the
  // same URL is deliberately left unspent: the invite outlives the hour the sign-in link is good
  // for, so re-sending it is the repair rather than reissuing the Person.
  if (!authUserId) {
    redirect("/auth/sign-in?error=link");
  }

  const personId = await resolvePersonForAccount(supabase, authUserId, await inviteToken(context));

  if (!personId) {
    redirect("/auth/no-access");
  }

  // The Tour view replaces the M1b specimen here in M1c-03. Sending everyone to `/` rather than
  // back to where they were is a deliberate simplification while there is only one screen: a
  // `next` parameter on a logged-out page is an open redirect until something validates it.
  redirect("/");
}

/**
 * The invite token out of the path, or null.
 *
 * An optional catch-all hands back `string[] | undefined`, so anything other than exactly one
 * segment is somebody exploring rather than an invite, and is answered with an ordinary sign-in.
 * Nothing here validates the token's shape: the database is the only thing that can say whether it
 * is real, and a second opinion here would only be a second thing to keep in step with the minter.
 */
async function inviteToken(context: RouteContext<"/auth/callback/[[...invite]]">) {
  const { invite } = await context.params;
  return invite?.length === 1 ? invite[0] : null;
}

/**
 * Turn whatever the link carries into a session, and answer with the account it belongs to.
 *
 * Two shapes arrive here, and both are supported because which one you get depends on the email
 * template the project is using rather than on anything this app controls.
 *
 * `token_hash` is the one the checked-in template sends (`supabase/templates/magic-link.html`),
 * and it is the one that matters for touring: it verifies from any browser, so the tour manager
 * who asks for a link on a laptop can open it on their phone. Nothing about it is tied to the
 * device that made the request.
 *
 * `code` is the PKCE exchange the stock Supabase template produces. It only works in the browser
 * that asked for the link, because the verifier is a cookie there — so it is the fallback, not
 * the path, and it is here so a project whose email templates have not been customised still
 * signs people in rather than failing at the last step.
 */
async function establishSession(
  supabase: SupabaseClient<Database>,
  params: URLSearchParams,
): Promise<string | null> {
  // The auth server appends `?error=...&error_code=otp_expired` when it rejects a link itself,
  // before ever reaching us.
  if (params.get("error")) {
    return null;
  }

  const tokenHash = params.get("token_hash");
  const type = params.get("type");

  if (tokenHash && type && ACCEPTED_OTP_TYPES.has(type as EmailOtpType)) {
    const { data, error } = await supabase.auth.verifyOtp({
      type: type as EmailOtpType,
      token_hash: tokenHash,
    });
    return error ? null : (data.user?.id ?? null);
  }

  const code = params.get("code");

  if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    return error ? null : (data.user?.id ?? null);
  }

  return null;
}
