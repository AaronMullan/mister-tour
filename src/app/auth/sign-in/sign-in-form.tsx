"use client";

import { useActionState, useEffect, useRef } from "react";

import { PanelButton } from "@/components/panel-button";

import { AuthNotice } from "../notice";
import { sendMagicLink, type SignInState } from "./actions";

/**
 * The email field and the button beside it (M1c-01), from `design/SignIn.dc.html`.
 *
 * A client component only so the button can say what it is doing while the request is in flight.
 * The form itself is a plain `<form action={…}>` around a Server Action, so it submits and sends
 * a link whether or not this bundle ever arrives.
 */

const INITIAL: SignInState = { status: "idle" };

export function SignInForm({ deferFocus = false }: { deferFocus?: boolean }) {
  const [state, formAction, pending] = useActionState(sendMagicLink, INITIAL);

  if (state.status === "sent") {
    return <LinkSent email={state.email} />;
  }

  return (
    <form action={formAction} className="flex flex-col gap-8">
      {state.status === "error" && <AuthNotice>{state.message}</AuthNotice>}

      <label className="flex flex-col gap-2.5">
        <span className="font-label text-dim text-13 tracking-20 uppercase">Email</span>
        <input
          type="email"
          name="email"
          required
          autoComplete="email"
          /*
           * The artboard draws this field with a cursor in it, so it is drawn focused — and on a
           * screen whose only purpose is this one field, landing in it is what a reader wants
           * anyway. Not when the page is carrying an explanation, though: focus jumping here
           * skips past it, and for anyone reading by ear it means clicking an expired link and
           * being dropped in an empty box with no reason given.
           */
          autoFocus={!deferFocus}
          placeholder="rae@coastroadsolo.example"
          /*
           * Blue on focus, rule otherwise. The artboard only shows the focused state; an empty
           * field wearing a selection colour would be claiming something untrue, so the resting
           * border is the same rule that divides everything else. The ring around it comes from
           * `:focus-visible` in globals.css.
           */
          className="bg-panel border-rule focus:border-blue text-ink text-16 placeholder:text-faint h-13 border px-4 font-mono"
        />
      </label>

      <PanelButton
        type="submit"
        variant="primary"
        size="form"
        disabled={pending}
        className="w-full"
      >
        {pending ? "Sending" : "Send link"}
      </PanelButton>
    </form>
  );
}

/**
 * The same answer for an address that has an account and one that does not, because the
 * difference is nobody's business from a logged-out page. See the note in `actions.ts`.
 */
function LinkSent({ email }: { email: string }) {
  const heading = useRef<HTMLParagraphElement>(null);

  /*
   * This replaces the whole form, which unmounts the button that had focus — so focus falls back
   * to <body> and the next Tab restarts at the top of the document. Moving it onto the heading
   * both keeps the reader where they were and, with `role="status"` below, is what makes anything
   * get announced at all: pressing Enter and hearing silence is the failure this avoids.
   */
  useEffect(() => {
    heading.current?.focus();
  }, []);

  return (
    <div role="status" className="flex flex-col gap-2.5">
      <p
        ref={heading}
        tabIndex={-1}
        className="font-label text-green text-13 tracking-20 font-semibold uppercase"
      >
        Check your email
      </p>
      <p className="text-ink-soft text-15 text-pretty">
        If <span className="font-mono">{email}</span> is on a tour, a sign-in link is on its way.
        Open it on whichever device you want to read the tour on.
      </p>
      {/* A real navigation rather than a state reset, so a mistyped address clears everything. */}
      <a href="/auth/sign-in" className="text-14">
        Use a different address
      </a>
    </div>
  );
}
