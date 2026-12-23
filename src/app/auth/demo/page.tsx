import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { PanelButton } from "@/components/panel-button";
import { resolvePersonForAccount } from "@/lib/auth/person";
import { createServerSupabaseClient } from "@/lib/supabase/server";

import { signOut } from "../actions";
import { StartDemo } from "./start-demo";

/**
 * The start screen (M3-09, ADR 0007): where a stranger gets a Sandbox with no invite.
 *
 * It says what is kept and for how long BEFORE anything is pasted, which is the one thing the ADR
 * asks of this screen in so many words. The figure is the cleanup's, not a round number: a Sandbox
 * expires 24 hours after it is made, the hourly job deletes it once it is ten minutes past that
 * (`20261218120000_sandbox_cleanup.sql`), and the job runs on the hour, so a run that succeeds
 * deletes it within 25 hours and 10 minutes. "Within about 25 hours" is that, rounded to the
 * sentence a visitor reads.
 *
 * Three kinds of reader arrive here, and only one of them gets the button with nothing else to do:
 *
 * - **Signed out**: the button signs in anonymously and makes the Sandbox.
 * - **Signed in, resolving to a Person**: a visitor whose Sandbox exists, or a real account. Either
 *   way there is nothing to start, so they go to the Tour view.
 * - **Signed in, resolving to nobody**: an anonymous account whose Sandbox was never made (the
 *   second step failed, or the tab closed between the two) gets the same button, which skips the
 *   sign-in it already has. An account with an email address is somebody's real account waiting on
 *   an invite, and a Sandbox is refused to it by `create_sandbox`, so it is told to sign out first
 *   rather than shown a button that cannot work.
 */

export const metadata: Metadata = {
  title: "Try the demo · Mister Tour",
};

export default async function DemoPage() {
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;

  if (claims?.sub && (await resolvePersonForAccount(supabase, claims.sub))) {
    redirect("/");
  }

  const signedInForReal = Boolean(claims?.sub) && claims?.is_anonymous !== true;

  return (
    <>
      <div className="flex flex-col gap-2.5">
        <h2 className="font-label text-34 tracking-4 font-bold uppercase">Try the demo</h2>
        <p className="text-dim text-15 text-pretty">
          Your own copy of a tour, to change however you like. No email, no password.
        </p>
      </div>

      <ol className="text-ink-soft text-15 flex list-decimal flex-col gap-2 pl-5 text-pretty">
        <li>Paste an advance email into the Thread, or drop in a PDF or a photo of one.</li>
        <li>Mister Tour proposes what should change on which day.</li>
        <li>Check the times and numbers, approve it, and the Day Sheet changes.</li>
      </ol>

      <div className="bg-panel border-rule flex flex-col gap-2 border px-4 py-3.5">
        <p className="font-label text-ink text-13 tracking-20 font-semibold uppercase">
          What you paste is kept
        </p>
        <p className="text-ink-soft text-14 text-pretty">
          Your copy, and everything you paste or upload into it, is deleted within about 25 hours of
          starting. Nobody else can see it before then. Don&rsquo;t paste anything you
          wouldn&rsquo;t want stored for a day.
        </p>
        <p className="text-dim text-14 text-pretty">
          This browser is the only way back in. There is no link to it, so you can&rsquo;t open it
          on another device. Reads are limited, per visit and across everybody trying the demo each
          day.
        </p>
      </div>

      {signedInForReal ? (
        <div className="flex flex-col gap-3">
          <p className="text-dim text-14 text-pretty">
            You&rsquo;re signed in with an email address. Sign out first to try the demo.
          </p>
          <form action={signOut}>
            <PanelButton type="submit" size="form" className="w-full">
              Sign out
            </PanelButton>
          </form>
        </div>
      ) : (
        <StartDemo />
      )}

      <p className="border-rule-soft text-dim text-14 border-t pt-3 text-pretty">
        Have an invite? <Link href="/auth/sign-in">Sign in</Link> instead.
      </p>
    </>
  );
}
