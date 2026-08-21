import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PanelButton } from "@/components/panel-button";
import { resolvePersonForAccount } from "@/lib/auth/person";
import { createServerSupabaseClient } from "@/lib/supabase/server";

import { signOut } from "../actions";

/**
 * Signed in, and not on a Tour (M1c-01).
 *
 * This screen exists because docs/adr/0005 makes it a real state rather than an edge case. An
 * authentication account and a Person are two different things: the first is proof of an inbox,
 * the second is a human an admin put on a tour. Signing in establishes the first and says nothing
 * about the second.
 *
 * Without this page that account would land on the app and find every screen empty — RLS answers
 * a caller it cannot resolve to a Person with zero rows, everywhere (M1a-01), which is the right
 * answer and a terrible explanation. So the callback sends them here instead, where the emptiness
 * has a reason attached to it.
 *
 * `resolvePersonForAccount` is called again here rather than trusted from the callback, which is
 * what makes reloading work: an account that lands here before its invite exists walks into the
 * app the moment one is claimed. Note what it is not passed — an invite token. A claim happens on
 * the callback, once, on the link it arrived on; this page only asks who you already are (M1c-02).
 */

export const metadata: Metadata = {
  title: "Not on a tour · Mister Tour",
};

export default async function NoAccessPage() {
  const supabase = await createServerSupabaseClient();

  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;

  // The proxy sends signed-out requests to sign-in before they reach a page, so this is belt and
  // braces — and cheap, because the same call is what tells us who to name below.
  if (!claims?.sub) {
    redirect("/auth/sign-in");
  }

  if (await resolvePersonForAccount(supabase, claims.sub)) {
    redirect("/");
  }

  const email = typeof claims.email === "string" ? claims.email : null;

  return (
    <>
      <div className="flex flex-col gap-2.5">
        <h2 className="font-label text-34 tracking-4 font-bold uppercase">Not on a tour yet</h2>
        <p className="text-dim text-15 text-pretty">
          {email ? (
            <>
              You&rsquo;re signed in as <span className="text-ink-soft font-mono">{email}</span>.
            </>
          ) : (
            <>You&rsquo;re signed in.</>
          )}{" "}
          That address isn&rsquo;t on a tour, so there is nothing here to read yet.
        </p>
      </div>

      <p className="text-dim text-14 text-pretty">
        Ask your tour manager to add you. Once they have, reload this page and the tour will be
        here.
      </p>

      <form action={signOut}>
        <PanelButton type="submit" tone="dim">
          Sign out
        </PanelButton>
      </form>
    </>
  );
}
