import type { Metadata } from "next";
import Link from "next/link";

import { AuthNotice } from "../notice";
import { SignInForm } from "./sign-in-form";

/**
 * Magic-link sign-in (M1c-01), from `design/SignIn.dc.html`.
 *
 * No password, and the reason is on the screen: the people who read this app are looking at it at
 * 2am in a car park, and a password is a thing to have forgotten by then.
 *
 * The note at the bottom is not decoration. Access is granted by a tour manager and never by
 * typing an address into this form (docs/adr/0005) — this is where that is said out loud, so the
 * account that signs in and sees nothing understands why before it happens rather than after.
 */

export const metadata: Metadata = {
  title: "Sign in · Mister Tour",
};

export default async function SignInPage({ searchParams }: PageProps<"/auth/sign-in">) {
  // Set by the callback when a link could not be verified: expired, already used, or opened by a
  // mail scanner before its owner got to it.
  // `invite` when the dead link was an invite (M3-17), whose repair is a fresh invite.
  const { error } = await searchParams;
  const hasLinkError = error === "link";
  const hasInviteError = error === "invite";

  return (
    <>
      <div className="flex flex-col gap-2.5">
        <h2 className="font-label text-34 tracking-4 font-bold uppercase">Sign in</h2>
        <p className="text-dim text-15 text-pretty">
          We&rsquo;ll email you a link. No password to forget at 2am.
        </p>
      </div>

      {/*
        In the initial HTML rather than inserted into it, so `live` is off — an alert nobody was
        present for is not announced, and pretending otherwise is worse than not claiming it. The
        form gives up its autofocus while this is on screen so nobody is dropped into the field
        past the explanation.
      */}
      {hasLinkError && (
        <AuthNotice live={false}>
          That link has expired or has already been used. Request another one below.
        </AuthNotice>
      )}
      {hasInviteError && (
        <AuthNotice live={false}>
          That invite link has expired or has already been used. Ask your tour manager to send the
          invite again. If you have signed in before, request a link below.
        </AuthNotice>
      )}

      <SignInForm deferFocus={hasLinkError || hasInviteError} />

      <div className="border-rule-soft flex items-start gap-2.5 border-t pt-3">
        <InfoIcon />
        <p className="text-dim text-14 text-pretty">
          Access is granted by your tour manager. If your address isn&rsquo;t on a tour yet, the
          link won&rsquo;t sign you in.
        </p>
      </div>

      {/*
        The way in for a stranger (M3-09). Here rather than on a page of its own at `/`, because a
        signed-out request for anything is sent to this form, so this is the page a visitor to
        mistertour.app arrives at.
      */}
      <p className="text-dim text-14 text-pretty">
        Just looking? <Link href="/auth/demo">Try the demo</Link> with your own copy of a tour. No
        email needed.
      </p>
    </>
  );
}

function InfoIcon() {
  return (
    <svg
      aria-hidden
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="square"
      className="text-blue mt-0.5 shrink-0"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7.5v.5" />
    </svg>
  );
}
