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
 * A session this browser already has is reused, so a retry after a failed `create_sandbox` makes no
 * second account, and `create_sandbox` answers a second call with the Sandbox it already made. The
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

    const { data: existing } = await supabase.auth.getSession();

    if (!existing.session) {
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
