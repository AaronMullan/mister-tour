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
 * The claim itself is M1c-02. What lands now is the shape it slots into.
 */

/**
 * The verification types this callback will accept, rather than casting whatever the query string
 * says into `EmailOtpType`. `magiclink` is the sign-in link; `invite` is what M1c-02's invite
 * email will arrive as; `email` covers a project still using the stock confirmation template.
 */
const ACCEPTED_OTP_TYPES = new Set<EmailOtpType>(["magiclink", "invite", "email"]);

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const supabase = await createServerSupabaseClient();

  const authUserId = await establishSession(supabase, params);

  // A link that has expired, been used already, or been chewed up by a mail scanner. Nothing to
  // apologise for and nothing to debug — the answer is always another link.
  if (!authUserId) {
    redirect("/auth/sign-in?error=link");
  }

  const personId = await resolvePersonForAccount(supabase, authUserId);

  if (!personId) {
    redirect("/auth/no-access");
  }

  // The Tour view replaces the M1b specimen here in M1c-03. Sending everyone to `/` rather than
  // back to where they were is a deliberate simplification while there is only one screen: a
  // `next` parameter on a logged-out page is an open redirect until something validates it.
  redirect("/");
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
