"use client";

import { useActionState, useEffect, useRef, useState } from "react";

import { PanelButton } from "@/components/panel-button";
import { cn } from "@/lib/cn";
import { MAX_SOURCE_CHARACTERS } from "@/lib/tour/paste";

import { WarningIcon } from "../icons";
import { pasteSource } from "./actions";
import { IDLE } from "./paste-state";

/**
 * The box (M2-07) — `design/Changeset.dc.html` draws it as the footer of the Source pane, "Paste an
 * email, or drop an image…".
 *
 * **It says email and not image.** Dropping a file needs a private bucket to put it in and a vision
 * call to read it; M2-02 built the first — the bucket, the signed read and `createFileSource` — and
 * the second is M2-08 and M2-09. So a dropped image would be stored and never read, and an
 * affordance that does nothing is worse than an absent one — the same call M1c-03 made on two dead
 * tabs and M1c-07 on ADD DAY. The placeholder is the artboard's sentence with the half that is not
 * built taken out, and this line is what changes when it is.
 *
 * **It is one line in the artboard and a textarea here**, which is the one deviation worth naming.
 * The drawing is the footer of a screen that already has a Source in it, where the box is a
 * follow-up; this screen is where the first one arrives, and a forwarded advance is thirty lines of
 * someone else's email. A single-line field would show the reader the last forty characters of what
 * they pasted and nothing else, on the one screen where what they pasted is the whole point.
 *
 * **Controlled, so a refusal hands the text back.** Losing somebody's paste to a dropped connection
 * is the one failure this screen must not have, because the email it came from is in another app on
 * a phone in a dark room. Measured on the real thing rather than reasoned about: a live extraction
 * came back `429 GatewayRateLimitError` after three retries, the notice rendered, the pasted email
 * was still in the box and focus had moved to the message. **UNVERIFIED: whether an uncontrolled
 * `defaultValue` would in fact have lost it** — an earlier version of this sentence asserted that
 * React resets the form and that the box came back empty, and neither half was ever run. The reason
 * to be controlled is the character count and the refill; the claim about the alternative was
 * invented.
 *
 * A client component for two things and no more: the character count, and saying what is happening
 * during the seconds the model takes. The `<form action>` is a Server Function either way, so it
 * works before this bundle arrives — and on the connection this app is built for, that matters.
 *
 * **The button is disabled while a call is in flight and at no other time**, which is a decision
 * about a state nothing draws. `PanelButton` has no disabled appearance — no artboard has one — so
 * a button greyed out by nothing but `disabled` is a full-strength orange primary action that does
 * nothing when pressed, which is the affordance-that-does-nothing failure wearing the loudest
 * colour in the system. Empty is refused by `required`, which is the browser's own message and the
 * shape the sign-in field already uses; too long is refused by the Server Function, which says by
 * how much. Pending is the one case where the disabled button is telling the truth, and its label
 * says so.
 */

/** Show the count once it is worth watching, rather than putting a number under an empty box. */
const COUNT_FROM = Math.floor(MAX_SOURCE_CHARACTERS * 0.8);

export function PasteBox({ tourId }: { tourId: string }) {
  const [state, formAction, pending] = useActionState(pasteSource, IDLE);
  /*
   * Seeded from the answer rather than from `""`, which matters on exactly one path and a review
   * found it. Without JavaScript the form still posts — `<form action={serverAction}>` is a real
   * submission, which is the whole reason to use one — and Next re-renders this screen with a
   * non-idle state. That is a *first* render of a mounted component, where `answered` and `state`
   * are the same object and the sync below is skipped by design. So the notice would appear over an
   * empty box, on the connection this progressive enhancement exists for.
   */
  const [text, setText] = useState(state.status === "idle" ? "" : state.text);
  const [answered, setAnswered] = useState(state);
  const notice = useRef<HTMLParagraphElement>(null);

  /*
   * The action's answer is the reader's own text coming back, so it goes into the box rather than
   * being rendered anywhere.
   *
   * Adjusted during render rather than in an effect, which is React's own answer for state that
   * has to follow something else (react.dev, "You Might Not Need an Effect") and is what the lint
   * rule here enforces — an effect would render once with the stale box before correcting it.
   * Compared by object identity, which `useActionState` replaces on every submission, so two
   * identical failures in a row still refill the box where a comparison of the strings would not.
   */
  if (answered !== state) {
    setAnswered(state);

    if (state.status !== "idle") {
      setText(state.text);
    }
  }

  /*
   * Focus moves to the message, and this one is genuinely an effect: it touches the DOM, and it can
   * only happen once the paragraph is on screen. The message is why the submission did not go
   * through, and leaving the cursor in a box the reader has just filled in announces nothing at all
   * to anyone reading by ear — the same correction the sign-in screen made when its form was
   * replaced.
   */
  useEffect(() => {
    notice.current?.focus();
  }, [state]);

  const over = text.trim().length > MAX_SOURCE_CHARACTERS;

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="tour" value={tourId} />

      {state.status !== "idle" && (
        <p
          ref={notice}
          tabIndex={-1}
          role="status"
          className="border-rule bg-panel text-ink-soft text-14 flex items-start gap-2.5 border p-3.5 text-pretty"
        >
          <span className="text-unresolved mt-0.5 shrink-0">
            <WarningIcon size={15} />
          </span>
          {state.message}
        </p>
      )}

      <label className="flex flex-col gap-2.5">
        <span className="font-label text-dim text-13 tracking-20 uppercase">The email</span>
        <textarea
          name="text"
          rows={12}
          required
          value={text}
          onChange={(event) => setText(event.target.value)}
          /*
           * Read-only while the call is in flight, not disabled. The refill above writes back the
           * string that was *submitted*, so a reader who spots a truncated line during the eight
           * seconds and fixes it would lose the fix the moment the gateway refused — raised by
           * review. `readOnly` rather than `disabled` because the text stays selectable, which is
           * the one thing somebody might reasonably want to do with it while waiting.
           */
          readOnly={pending}
          placeholder="Paste an email…"
          className={cn(
            "bg-panel border-rule focus:border-blue text-ink-soft text-15 placeholder:text-faint",
            "resize-y border p-3.5 leading-relaxed",
          )}
        />
      </label>

      <div className="flex items-center gap-4">
        <PanelButton
          type="submit"
          variant="primary"
          size="form"
          disabled={pending}
          className="grow"
        >
          {pending ? "Reading" : "Read this"}
        </PanelButton>
      </div>

      {/*
        Two sentences that are the same length of wait, said differently. Before pressing, it is
        what to expect; during, it is why nothing has happened yet — a real measurement sits behind
        both (M2-04 timed two extractions at 7.4s and 8.4s), and a screen that says nothing for
        eight seconds is a screen somebody presses twice.
      */}
      <p
        aria-live="polite"
        className={cn("text-13 text-pretty", over ? "text-unresolved" : "text-dim")}
      >
        {over
          ? `That's ${(text.trim().length - MAX_SOURCE_CHARACTERS).toLocaleString("en-GB")} characters too long.`
          : pending
            ? "Reading the tour, then the email. This takes a few seconds."
            : text.trim().length >= COUNT_FROM
              ? `${text.trim().length.toLocaleString("en-GB")} of ${MAX_SOURCE_CHARACTERS.toLocaleString("en-GB")} characters.`
              : "Nothing is written until you approve it, item by item."}
      </p>
    </form>
  );
}
