"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { PanelButton } from "@/components/panel-button";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

import { AuthNotice } from "../notice";

/**
 * The button that starts a demo (M3-09): an anonymous sign-in, then `create_sandbox`.
 *
 * **In the browser, not a Server Action, because of who Supabase rate-limits.** Anonymous sign-in is
 * limited per IP address (`anonymous_users`, 30 an hour in `supabase/config.toml`), and the address
 * Supabase sees is whoever sent the request. From a Server Action that is Vercel's, so every visitor
 * would share one allowance and one bot could spend it for everybody. Forwarding the visitor's
 * address instead (`Sb-Forwarded-For`) is honoured only with the secret key, which AGENTS.md keeps
 * out of every request path. UNVERIFIED on production: how many egress addresses a Vercel function
 * uses, so "one allowance" may be a few; the argument holds either way. The price is that the demo
 * needs JavaScript, which the `<noscript>` says, where the sign-in form does not.
 *
 * The session lands in the same cookie the server reads (`AUTH_COOKIE_OPTIONS`), so the navigation
 * at the end arrives signed in: `/chat` is dynamic, so the router fetches it fresh, with the cookie.
 *
 * A session this browser already has is reused when it is safe to (`reusableSession`), so a retry
 * after a failed `create_sandbox` makes no second account, and `create_sandbox` answers a second call
 * with the Sandbox it already made. The
 * page only renders this for a reader who is signed out or anonymous with no Person; a real account
 * is turned away there, and would be refused by `create_sandbox` regardless.
 */

type State = { status: "idle" } | { status: "starting" } | { status: "error"; message: string };

export function StartDemo() {
  const router = useRouter();
  const [state, setState] = useState<State>({ status: "idle" });

  async function start() {
    setState({ status: "starting" });
    const supabase = createBrowserSupabaseClient();

    if (!(await reusableSession(supabase))) {
      // A session left in the cookie by an account that is gone or too old is dropped here and
      // nowhere else, so the sign-in below starts clean. Local only: there is nothing to revoke.
      await supabase.auth.signOut({ scope: "local" });
      const { error } = await supabase.auth.signInAnonymously();

      if (error) {
        console.error("[demo] anonymous sign-in failed", error.status, error.code);
        setState({ status: "error", message: signInFailure(error.status, error.code) });
        return;
      }
    }

    const { error } = await supabase.rpc("create_sandbox");

    if (error) {
      console.error("[demo] create_sandbox failed", error.code, error.message);
      setState({
        status: "error",
        message: "Your copy of the tour could not be made. Try again in a moment.",
      });
      return;
    }

    // `replace`, so Back does not return to a button that has done its job.
    router.replace("/chat");
  }

  const starting = state.status === "starting";

  return (
    <div className="flex flex-col gap-4">
      {state.status === "error" && <AuthNotice>{state.message}</AuthNotice>}

      <noscript>
        <AuthNotice live={false}>The demo needs JavaScript turned on in this browser.</AuthNotice>
      </noscript>

      <PanelButton
        type="button"
        variant="primary"
        size="form"
        disabled={starting}
        onClick={start}
        className="w-full"
      >
        {starting ? "Starting" : "Start the demo"}
      </PanelButton>
    </div>
  );
}

/**
 * How old an anonymous account may be and still have a Sandbox made on it.
 *
 * The hourly cleanup deletes an anonymous account 24 hours after the ACCOUNT was made
 * (`src/lib/sandbox/cleanup.ts`), while a Sandbox expires 24 hours after IT was made. On a fresh
 * account the two are seconds apart. Reusing an account from yesterday's failed attempt would give a
 * visitor a strip promising a day while their only key to it is deleted within hours (PR #78's
 * review). Ten minutes covers a retry and nothing older.
 */
const REUSE_WITHIN_MS = 10 * 60_000;

/**
 * Whether the session in this browser's cookie is an anonymous account that still exists and is new
 * enough to make the Sandbox on.
 *
 * `getUser` and not `getSession`: the second only reads the cookie, and after the cleanup deletes an
 * account its access token stays valid until it expires, so `create_sandbox` would be called as
 * somebody `auth.users` no longer holds and refuse every click for up to an hour (PR #78's review).
 * `getUser` asks the auth server, which answers a deleted account with an error.
 */
async function reusableSession(
  supabase: ReturnType<typeof createBrowserSupabaseClient>,
): Promise<boolean> {
  const { data, error } = await supabase.auth.getUser();
  const user = data.user;

  return (
    !error &&
    user !== null &&
    user.is_anonymous === true &&
    Date.now() - Date.parse(user.created_at) < REUSE_WITHIN_MS
  );
}

/**
 * What a refused anonymous sign-in tells the visitor. Nothing here is a question about an address,
 * so there is no oracle to avoid: every visitor on the same network gets the same answer.
 *
 * `422` with `anonymous_provider_disabled` or `signup_disabled` is the demo switched off, which is
 * production's state until this screen ships and the settings are turned on.
 */
function signInFailure(status: number | undefined, code: string | undefined): string {
  if (status === 429) {
    return "Too many demos have been started from this network in the last hour. Try again later.";
  }

  if (code === "anonymous_provider_disabled" || code === "signup_disabled") {
    return "The demo isn't open right now. Try again later.";
  }

  return "The demo could not be started. Try again in a moment.";
}
