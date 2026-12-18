"use client";

import { useActionState, useEffect, useRef, useState } from "react";

import { PanelButton } from "@/components/panel-button";
import { cn } from "@/lib/cn";
import { MAX_SOURCE_CHARACTERS } from "@/lib/tour/paste";
import { ACCEPTED_MIME_TYPES, checkUpload, fileSizeLabel } from "@/lib/tour/upload";

import { UploadIcon, WarningIcon } from "../icons";
import { readSource } from "./actions";
import { IDLE, ONE_AT_A_TIME, uploadMessage } from "./source-state";

/**
 * The box (M2-07, the image half M2-08, the PDF half M2-09) — `design/Changeset.dc.html` draws it as
 * the footer of the Source pane, "Paste an email, or drop an image…".
 *
 * **It says both halves now, and it did not until M2-08.** M2-07 shipped the sentence with the
 * image taken out of it, because dropping a file needs a private bucket to put it in and a vision
 * call to read it; M2-02 built the first and M2-08 was the second. An affordance that does nothing
 * is worse than an absent one, which is why the box said only "Paste an email…" for a milestone.
 *
 * **The artboard's one line is two controls here, so the drawing's second clause lives on the
 * button.** "Paste an email, or type a change…" is the placeholder and "Choose an image or PDF" is the label of the
 * file control — between them they are the sentence, and the button is where the formats can be
 * named at all. **It names one the drawing does not**: M2-09 takes a PDF, and a control that says
 * "image" over an `accept` holding five types is the affordance-that-does-nothing failure with the
 * halves swapped — the reader with an advance in their downloads folder never tries. The deviation
 * is the word, and it is written here rather than absorbed.
 *
 * **And a third the drawing does not have: a typed change** (M2-62, ADR 0006). "Doors back to 7:30"
 * is a Source exactly as a forwarded email is, and reached extraction as one before anything said
 * so. The placeholder names it with an example, which is a judgment and not a measurement: a box
 * that says only "paste" asks for someone else's words and says nothing of the reader's own. What
 * the model does with a typed line — its "tomorrow" is the reader's tomorrow, where an email's is
 * not — is the dates section of `INSTRUCTIONS` in `src/lib/tour/extract.ts`, and the instruction
 * cases in `scripts/eval-cases.ts` are what measured it.
 *
 * **It is one line in the artboard and a textarea plus a control here**, which is the deviation
 * worth naming. The drawing is the footer of a screen that already has a Source in it, where the box
 * is a follow-up; this screen is where the first one arrives, and a forwarded advance is thirty
 * lines of someone else's email. A single-line field would show the reader the last forty characters
 * of what they pasted and nothing else, on the one screen where what they pasted is the whole point.
 *
 * **Choosing a file is a control and dropping one is an enhancement, in that order and not the
 * other.** The artboard says "drop", and a phone has nothing to drop with: an iPhone's file control
 * is Photo Library and Take Photo, which is the whole of how a photograph of a running order gets
 * from a venue wall into this app. So the visible affordance is the picker, and the drop target is
 * the box around it for whoever is at a desk.
 *
 * **One Source at a time, said rather than silently resolved.** `source_content_matches_kind` makes
 * a Source exactly one of a paste and a file, so a form carrying both is a question this screen
 * cannot answer. Attaching a file makes the textarea read-only and says why, rather than clearing
 * what somebody wrote; `readSource` refuses the pair as well, for a POST that did not come through
 * here.
 *
 * **Controlled, so a refusal hands the text back.** Losing somebody's paste to a dropped connection
 * is the one failure this screen must not have, because the email it came from is in another app on
 * a phone in a dark room. Measured on the real thing rather than reasoned about: a live extraction
 * came back `429 GatewayRateLimitError` after three retries, the notice rendered, the pasted email
 * was still in the box and focus had moved to the message.
 *
 * **That this matters was UNVERIFIED until M2-08, and it is now measured.** The claim was that React
 * resets the form after a Server Function answers, so an uncontrolled box would come back empty; the
 * previous version of this comment withdrew it as invented, because nothing had run it. The file
 * input is the case that could be watched: attach a file, submit, and when the action answers
 * `input.files.length` is 0 — a file input cannot be controlled, so what happened to it is what
 * would happen to an uncontrolled textarea. The reset is real, and being controlled is what refills
 * the box rather than a preference about character counts.
 *
 * **A file cannot be handed back the same way**, which is why the checks on one happen here rather
 * than only on the server. A `File` does not survive a Server Function's return value — the state
 * that comes back is serialized, so a refused file has to be chosen again. `checkUpload` runs at the
 * moment of choosing, so the reader is told about it while they are still looking at where it came
 * from, rather than after a round trip that ends in the same answer.
 *
 * **The stronger version of that reason was true of an image and is now true only in a range**
 * (M2-09). `experimental.serverActions.bodySizeLimit` used to be derived from `MAX_IMAGE_BYTES`, so
 * any photograph past the ceiling met the framework first. It is derived from `MAX_PDF_BYTES` now,
 * so between 3.5 and 8.5 MB an oversized image reaches the Server Function and gets a sentence about
 * itself — and past 8.5 MB, image or PDF, it still meets the framework and this screen's error
 * boundary, which says the submission did not arrive and cannot say why. Both measured; the
 * numbers and the two answers are written out on that config entry. This check is what keeps
 * anybody from finding out either way.
 *
 * A client component for three things and no more: the character count, saying what is happening
 * during the seconds the model takes, and the file the reader picked. The `<form action>` is a
 * Server Function either way, so it works before this bundle arrives — and on the connection this
 * app is built for, that matters.
 *
 * **The button is disabled while a call is in flight and at no other time**, which is a decision
 * about a state nothing draws. `PanelButton` has no disabled appearance *at rest* — no artboard has
 * one — so a button greyed out by nothing but `disabled` is a full-strength orange primary action
 * that does nothing when pressed, which is the affordance-that-does-nothing failure wearing the
 * loudest colour in the system. **At rest is now the qualifier and it was not**: M2-16 gave the
 * button a hover state and gated it on `:enabled`, so a disabled one no longer lifts under the
 * pointer and no longer takes the pointer cursor. That is a difference nobody sees until they reach
 * for it, which is why the sentence above still holds and why this one had to be added to it — a
 * stale claim in a file the hover diff never touched, found by PR #76's review. Empty and too long are both refused by the Server Function, which says
 * which; the textarea deliberately carries no `required`, for the reason written on it. Pending is
 * the one case where the disabled button is telling the truth, and its label says so.
 */

/** Show the count once it is worth watching, rather than putting a number under an empty box. */
const COUNT_FROM = Math.floor(MAX_SOURCE_CHARACTERS * 0.8);

/**
 * What the picker offers, built from the same object the bucket's list and the server check are
 * built from (`src/lib/tour/upload.ts`) — never typed out here, which would be a fourth copy.
 *
 * All five since M2-09, where this was the image kinds only. It is an `accept` and not a rule: a
 * picker's filter is a convenience on some platforms and a suggestion on others, which is why
 * `checkUpload` runs on what was actually chosen.
 */
const ACCEPT = ACCEPTED_MIME_TYPES.join(",");

export function SourceBox({ tourId }: { tourId: string }) {
  const [state, formAction, pending] = useActionState(readSource, IDLE);
  /*
   * Seeded from the answer rather than from `""`, which matters on exactly one path and a review
   * found it. Without JavaScript the form still posts — `<form action={serverAction}>` is a real
   * submission, which is the whole reason to use one — and Next re-renders this screen with a
   * non-idle state. That is a *first* render of a mounted component, where `answered` and `state`
   * are the same object and the sync below is skipped by design. So the notice would appear over an
   * empty box, on the connection this progressive enhancement exists for.
   */
  const [text, setText] = useState("text" in state ? state.text : "");
  const [answered, setAnswered] = useState(state);
  /** What the reader picked, mirrored out of the input so the row below can name it. */
  const [chosen, setChosen] = useState<File | null>(null);
  /** A file this refused before it was ever sent — its own line, not the action's notice. */
  const [rejected, setRejected] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const notice = useRef<HTMLParagraphElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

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

    /*
     * A failure hands the reader's text back; `sent` empties the box, because what was in it is now
     * the card above it (M2-63).
     */
    if ("text" in state) {
      setText(state.text);
    } else if (state.status === "sent") {
      setText("");
    }

    /*
     * **The chosen file is dropped here because the input has already dropped it**, and the screen
     * would otherwise contradict itself. Measured on a production build: submit with a file
     * attached, and when the action answers `input.files.length` is **0** — React resets an
     * uncontrolled form field after a `<form action>` submission completes, and a file input is
     * uncontrollable by construction. Without this the chip goes on naming a file that is no longer
     * in the form, and pressing again would quietly read the textarea instead of the file the
     * screen says is attached.
     *
     * That measurement is also what settles the paragraph above about the textarea: React does
     * reset the form, so being controlled is what refills it rather than a preference.
     */
    setChosen(null);
    setRejected(null);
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

  /**
   * One place a file becomes attached-or-refused, because the picker and the drop both end here.
   *
   * A refused file is not left in the input. Leaving it there would put a filename on screen beside
   * a sentence saying it cannot be read, with a submit button above it that would refuse the same
   * file again — so the input is cleared and the reason is what stays.
   */
  function take(file: File | null) {
    if (!file) {
      setChosen(null);
      setRejected(null);
      return;
    }

    const checked = checkUpload(file);

    if ("problem" in checked) {
      if (fileInput.current) fileInput.current.value = "";
      setChosen(null);
      setRejected(uploadMessage(checked.problem, file.size));
      return;
    }

    setRejected(null);
    setChosen(file);
  }

  /**
   * A drop puts the file into the input rather than into React state alone, because the form is
   * submitted by the DOM: `<form action={serverAction}>` builds its `FormData` from the controls
   * that are in it, so a `File` living only in a hook would never be posted. Assigning the
   * `DataTransfer`'s own `FileList` is the one way to write a file input's value.
   */
  function onDrop(event: React.DragEvent) {
    event.preventDefault();
    setDragging(false);

    const dropped = event.dataTransfer.files;

    if (dropped.length === 0 || !fileInput.current) return;

    /*
     * **More than one is refused rather than trimmed, and a review measured the trimming.**
     * Assigning the `DataTransfer`'s own `FileList` puts *all* of them on the input — the `multiple`
     * attribute does not filter the setter — so a three-photo drop posted three files while this
     * checked and named one. `formData.get("file")` reads the first, so the other two were bytes
     * nobody validated riding along in a body that then met `bodySizeLimit`: exactly the
     * framework-edge failure `checkUpload` exists on this side to prevent. Silently keeping the
     * first would be worse than saying so — a Source is one thing, and which one was theirs to
     * choose.
     */
    if (dropped.length > 1) {
      fileInput.current.value = "";
      setChosen(null);
      setRejected(
        `That's ${dropped.length} files. A source is one thing — drop the one you want read.`,
      );
      return;
    }

    fileInput.current.files = dropped;
    take(dropped[0]);
  }

  const over = text.trim().length > MAX_SOURCE_CHARACTERS;
  const attached = chosen !== null;
  /*
   * Both at once, said while both are still on screen. The textarea goes read-only when a file is
   * attached, but that only stops *new* typing — a reader who wrote an email and then attached a
   * photograph has both, and would otherwise learn about it from a refusal after pressing. Same
   * sentence `readSource` uses, from the same constant.
   */
  const both = attached && text.trim() !== "";

  return (
    <form
      action={formAction}
      className="flex flex-col gap-4"
      /*
       * `preventDefault` on the dragover as well as the drop, and both are load-bearing: without
       * the first the browser refuses the drop, and without the second it navigates away from this
       * screen to display the file on its own — losing whatever is in the box.
       */
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <input type="hidden" name="tour" value={tourId} />

      {"message" in state && (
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
        <span className="font-label text-dim text-13 tracking-20 uppercase">The source</span>
        <textarea
          name="text"
          rows={12}
          /*
           * **No `required`, and a review measured why.** It was `required={!attached}`, which
           * derives from state the browser sets — so the server always renders `required`, and
           * before this bundle arrives a reader who picks a photograph and presses the button is
           * stopped by "Please fill out this field" over an empty box. Measured: `GET /chat` returns
           * `<textarea name="text" rows="12" required="" …>` every time. That is the no-JavaScript
           * path this form is a `<form action>` for in the first place. `readSource` already answers
           * an empty submission with a sentence naming both ways in, which is a better message than
           * the browser's anyway.
           */
          value={text}
          onChange={(event) => setText(event.target.value)}
          /*
           * Read-only while the call is in flight, not disabled. The refill above writes back the
           * string that was *submitted*, so a reader who spots a truncated line during the eight
           * seconds and fixes it would lose the fix the moment the gateway refused — raised by
           * review. `readOnly` rather than `disabled` because the text stays selectable, which is
           * the one thing somebody might reasonably want to do with it while waiting.
           *
           * Read-only with a file attached for a different reason: a Source is one thing, and a
           * box that takes typing it will refuse is worse than one that says why it will not.
           */
          readOnly={pending || attached}
          placeholder={
            attached
              ? "One at a time — remove the file to paste or type instead."
              : "Paste an email, or type a change — \u201cdoors back to 7:30\u201d…"
          }
          className={cn(
            "bg-panel border-rule focus:border-blue text-ink-soft text-15 placeholder:text-faint",
            "resize-y border p-3.5 leading-relaxed",
            dragging && "border-blue",
          )}
        />
      </label>

      {/*
        Visually hidden rather than absent, so it is still a focusable control and still the thing
        the label activates: a `<button>` calling `.click()` on a `display: none` input works and
        leaves nothing to Tab to. `sr-only` clips instead, so the keyboard reaches the input itself
        and Enter opens the picker, with `focus-within` on the label making that visible.
      */}
      <input
        ref={fileInput}
        id="source-file"
        type="file"
        name="file"
        accept={ACCEPT}
        /*
         * Named on the element as well as by the label, because the label is only rendered while
         * nothing is attached — so once a file is chosen this stays focusable with no accessible
         * name at all, which is a control announced as nothing. Raised by review. It is still
         * reachable on purpose: replacing the attached file is the reasonable thing to want.
         */
        aria-label="Choose an image or PDF"
        className="sr-only"
        onChange={(event) => take(event.target.files?.[0] ?? null)}
      />

      {!attached && (
        <label
          htmlFor="source-file"
          className={cn(
            "font-label text-blue text-13 tracking-16 h-touch border-rule bg-panel",
            "focus-within:border-blue flex cursor-pointer items-center justify-center gap-2.5",
            "border font-medium uppercase",
            dragging && "border-blue",
          )}
        >
          <UploadIcon size={16} />
          {dragging ? "Drop it here" : "Choose an image or PDF"}
        </label>
      )}

      {attached && (
        <div className="border-rule bg-panel flex items-center gap-2.5 border p-3.5">
          <span className="text-blue shrink-0">
            <UploadIcon size={15} />
          </span>
          <span className="min-w-0 grow">
            <span className="text-ink-soft text-14 block truncate">{chosen.name}</span>
            <span className="text-dim text-12 font-mono">{fileSizeLabel(chosen.size)}</span>
          </span>
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              if (fileInput.current) fileInput.current.value = "";
              take(null);
            }}
            className="font-label text-dim text-12 tracking-16 h-touch shrink-0 cursor-pointer font-medium uppercase underline"
          >
            Remove
          </button>
        </div>
      )}

      {/*
        The file this refused before anything was sent, kept apart from the action's notice above
        because nothing was submitted and nothing came back — it is an answer about the file the
        reader just chose, beside where they chose it.
      */}
      {rejected && (
        <p
          role="alert"
          className="border-rule bg-panel text-ink-soft text-14 flex items-start gap-2.5 border p-3.5 text-pretty"
        >
          <span className="text-unresolved mt-0.5 shrink-0">
            <WarningIcon size={15} />
          </span>
          {rejected}
        </p>
      )}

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
        className={cn("text-13 text-pretty", over || both ? "text-unresolved" : "text-dim")}
      >
        {both
          ? ONE_AT_A_TIME
          : over
            ? `That's ${(text.trim().length - MAX_SOURCE_CHARACTERS).toLocaleString("en-GB")} characters too long.`
            : pending
              ? "Reading the tour, then the source. This takes a few seconds."
              : text.trim().length >= COUNT_FROM
                ? `${text.trim().length.toLocaleString("en-GB")} of ${MAX_SOURCE_CHARACTERS.toLocaleString("en-GB")} characters.`
                : "Nothing is written until you approve it, item by item."}
      </p>
    </form>
  );
}
