import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PanelButton } from "@/components/panel-button";
import { createServerSupabaseClient } from "@/lib/supabase/server";

import { AuthNotice } from "../../notice";

import { confirmSignIn } from "./actions";
import { readSignInLink } from "./link";

/**
 * Where the emailed link lands (M1c-01), and as of M1c-07 a question rather than an answer.
 *
 * This is deliberately not the callback most Supabase apps have, in two ways.
 *
 * The first is docs/adr/0005 and predates this task: the obvious callback takes the address out of
 * the freshly minted session and upserts a Person from it. An address identifies an inbox, not a
 * human — venues and promoters share one `info@` between three people — so a Person is a record an
 * admin already put there, and `resolvePersonForAccount` is allowed to come back with nothing.
 * An account that resolves to nothing is signed in and sees no rows at all, because every policy in
 * M1a-02 tests Tour membership through a Person that does not exist.
 *
 * The second is this task. **Nothing here verifies anything.** The GET reads the link, decides
 * whether there is something to confirm, and draws a button; `confirmSignIn` does the work, and
 * that file says why at length. What this buys, beyond closing the login CSRF: a GET on this URL
 * is now genuinely free of side effects, so a corporate mail filter, a link-preview bot or a
 * browser prefetch can walk it without spending the reader's link. That failure was already live —
 * the sign-in screen has a "that link has expired or has already been used" notice, and a scanner
 * is one of the three ways to earn it.
 *
 * WHY IT DOES NOT SAY "SIGN IN AS you@example.com?", which is how the backlog worded it. It cannot,
 * honestly. The address is not in the URL, and the only thing that can produce it is verifying the
 * token — which is the side effect this page exists to defer. Putting the address in the link
 * instead would make it worse, not better: the URL is the attacker's to write, so a page rendering
 * `{searchParams.email}` beside somebody else's token would show the victim their own address over
 * a button that signs them into the attacker's account. A confirmation that can be made to lie is
 * worse than one that admits what it does not know. The security value does not depend on the
 * address anyway — the attack it stops is the one where the browser is signed in without its owner
 * doing anything at all.
 *
 * What it *can* say truthfully is who is signed in here now, read from a verified session rather
 * than from the URL, and it does. That is the shared venue laptop, which is the case where somebody
 * is most likely to be about to sign in as the wrong person.
 *
 * WHY THE INVITE TOKEN IS A PATH SEGMENT (M1c-02). The route is `/auth/callback/<token>`, and
 * `/auth/callback` on its own still works for an ordinary sign-in — hence the optional catch-all.
 * The token has to travel in the URL because the URL is the only thing that crosses devices, and
 * crossing devices is the entire reason the email template was overridden in the first place.
 *
 * A path rather than a query string, because the template wrote (and the send-email hook since
 * M3-09 still appends `?token_hash=…`, through `URLSearchParams`, which would merge correctly)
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

export const metadata: Metadata = {
  title: "Sign in · Mister Tour",
  // The URL holds a bearer credential. Nothing should be crawling a single-use link, but a page
  // that carries one has no business in an index either way.
  robots: { index: false, follow: false },
};

export default async function CallbackPage({
  params,
  searchParams,
}: PageProps<"/auth/callback/[[...invite]]">) {
  /*
   * `?token_hash=a&token_hash=b` reaches a page as an array, and the first version of this dropped
   * every one of those on the floor — so a duplicated `error` slipped past the short-circuit below
   * and rendered a live Sign in button on a link the auth server had already rejected, and a
   * duplicated `token_hash` bounced a good link to the sign-in form with no explanation. Both
   * reproduced. The Route Handler this replaced used `searchParams.get()`, which takes the first
   * value, so taking the first is restoring the old behaviour rather than inventing a rule.
   */
  const query = new URLSearchParams(
    Object.entries(await searchParams).flatMap(([key, value]) => {
      const first = Array.isArray(value) ? value[0] : value;
      return typeof first === "string" ? [[key, first] as [string, string]] : [];
    }),
  );

  // The auth server appends `?error=...&error_code=otp_expired` when it rejects a link itself,
  // before it ever reaches us — so there is nothing to offer to confirm. A dead INVITE link is told
  // apart (M3-17): a sign-in link requested in its place signs them in and cannot claim the
  // Person. (Since M3-09 an invitee's account is created confirmed, so the form does send one.)
  if (query.get("error")) {
    const { invite } = await params;
    redirect(invite?.length === 1 ? "/auth/sign-in?error=invite" : "/auth/sign-in?error=link");
  }

  const link = readSignInLink(query);

  // Somebody exploring, or a link that lost its query on the way here. Not an error worth a screen.
  if (!link) {
    redirect("/auth/sign-in");
  }

  return (
    <>
      <div className="flex flex-col gap-2.5">
        <h2 className="font-label text-34 tracking-4 font-bold uppercase">Finish signing in</h2>
        <p className="text-dim text-15 text-pretty">
          You&rsquo;ve opened a sign-in link. Pressing the button below signs this browser in; until
          then nothing has happened.
        </p>
      </div>

      <CurrentSession />

      <form action={confirmSignIn} className="flex flex-col gap-8">
        {/*
          The link, carried across the POST. It is the same credential that was already in the URL,
          so nothing new is exposed by putting it in a field — and it has to travel, because a
          Server Function gets a form and not a route.
        */}
        {link.kind === "otp" ? (
          <>
            <input type="hidden" name="token_hash" value={link.tokenHash} />
            <input type="hidden" name="type" value={link.type} />
          </>
        ) : (
          <input type="hidden" name="code" value={link.code} />
        )}
        <InviteField params={params} />

        <PanelButton type="submit" variant="primary" size="form" className="w-full">
          Sign in
        </PanelButton>
      </form>

      <div className="border-rule-soft border-t pt-3">
        <p className="text-dim text-14 text-pretty">
          If you didn&rsquo;t ask for a link, close this page. Signing in with somebody else&rsquo;s
          link puts your work on their tour, not yours.
        </p>
      </div>
    </>
  );
}

/**
 * Who this browser is signed in as, if anybody — the one identity claim on the page that is not
 * the caller's to write. Read from `getClaims`, which verifies the JWT rather than believing the
 * cookie, so it is either true or absent.
 *
 * A signed-in reader opening a link is ordinary — an expired session, a second link from an old
 * email — and it is also the shared venue laptop, where the account already in the browser belongs
 * to whoever used it last.
 */
async function CurrentSession() {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.getClaims();
  const email = !error && typeof data?.claims?.email === "string" ? data.claims.email : null;

  if (!email) {
    return null;
  }

  /*
   * `AuthNotice` rather than its class string copied out: this is the same panel the sign-in screen
   * puts an expired-link message in, and two copies of one treatment drift. `live={false}` because
   * it is in the initial HTML — there is no insertion for `role="alert"` to announce, and claiming
   * otherwise buys nothing while reading as if it did (see that file).
   */
  return (
    <AuthNotice live={false}>
      This browser is currently signed in as <span className="font-mono">{email}</span>. Signing in
      with this link replaces that session.
    </AuthNotice>
  );
}

/**
 * The invite token out of the path, or nothing.
 *
 * An optional catch-all hands back `string[] | undefined`, so anything other than exactly one
 * segment is somebody exploring rather than an invite, and is answered with an ordinary sign-in.
 * Nothing here validates the token's shape: the database is the only thing that can say whether it
 * is real, and a second opinion here would only be a second thing to keep in step with the minter.
 */
async function InviteField({
  params,
}: {
  params: PageProps<"/auth/callback/[[...invite]]">["params"];
}) {
  const { invite } = await params;

  return invite?.length === 1 ? <input type="hidden" name="invite" value={invite[0]} /> : null;
}
