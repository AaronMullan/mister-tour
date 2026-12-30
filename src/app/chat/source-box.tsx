"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";

import { PanelButton } from "@/components/panel-button";
import { cn } from "@/lib/cn";
import { MAX_SOURCE_CHARACTERS } from "@/lib/tour/paste";
import { type Reading, isReading, readingsFor } from "@/lib/tour/readings";
import { ACCEPTED_MIME_TYPES, checkUpload, fileSizeLabel } from "@/lib/tour/upload";

import { UploadIcon, WarningIcon } from "../icons";
import { readSource } from "./actions";
import { BOX_ID, type ChipCard, IDLE, ONE_AT_A_TIME, uploadMessage } from "./source-state";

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
 * button.** "Paste an email, type a change…" is the placeholder and "Choose an image or PDF" is the label of the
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
 * **And a fourth: a question about the Tour** (M2-68, #35's second slice). An admin's message is
 * sorted, and one read as a question is answered in the Thread rather than drafted, so the
 * placeholder says it can be asked; it is a judgment on the same terms as the typed change above.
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
/** The warning under the box, which the textarea names as its description. */
const READ_BY_AI_ID = "source-read-by-ai";

/**
 * How long the box says how it read a message before it acts on it (M2-64, ADR 0008).
 *
 * **This is where "switch the reading or stop" lives, and why it is before the call rather than
 * during it.** Once a paid call has started its tokens are spent whether or not anybody waits for the
 * answer, and the way back from a call that finished is the card's own: Undo for a Correction, and
 * Discard on the review screen for a new proposal. So the moment to offer a different reading, or
 * none, is the one before anything is spent, which is what Horvitz's "make a poor guess cheap" asks
 * of a system that guesses (ADR 0008). Three seconds is long enough to read one sentence and short
 * enough that a reader who agrees does not feel made to wait; it was chosen, not measured.
 *
 * Only when the sorter made a choice. A dropped file, a paste too long to be a question with no card
 * named, and a reading the reader tapped are all acted on at once, because there was nothing to
 * guess.
 */
const HOLD_MS = 3_000;

export function SourceBox({ tourId, pending: cards }: { tourId: string; pending: ChipCard[] }) {
  const [state, formAction, pending] = useActionState(readSource, IDLE);
  const form = useRef<HTMLFormElement>(null);
  /** The reading the box is holding a message on before it acts, said and switchable (M2-64). */
  const [hold, setHold] = useState<{ reading: Reading; target: string | null } | null>(null);
  /** What the submission in flight is doing, for the button and the line under it. */
  const [doing, setDoing] = useState<{ reading: Reading | null; target: string | null }>({
    reading: null,
    target: null,
  });
  /** The card the reader picked in the chip, if they picked one. */
  const [picked, setPicked] = useState<string | null>(null);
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
    } else if (state.status !== "idle") {
      // `sent` and `asked`: what was in the box is in the Thread now, as a card or as a clarifying
      // question (M2-64).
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

    // Held only while the answer is a reading; any other answer ends a hold that was showing.
    setHold(state.status === "sorted" ? { reading: state.reading, target: state.target } : null);
  }

  /*
   * Send the held message back with its reading, which is what acting on it is (`readSource` reads
   * `reading` and does not sort again). Built from the form, so it carries the box as it now stands
   * and the Tour; a dropped file cannot be in it, since a file is never sorted.
   */
  function send(reading: Reading, target: string | null) {
    if (!form.current) return;

    const data = new FormData(form.current);
    data.set("reading", reading);
    data.delete("answer");
    if (target === null) data.delete("target");
    else data.set("target", target);

    setHold(null);
    setDoing({ reading, target });
    startTransition(() => formAction(data));
  }

  /*
   * The hold runs out and the message is sent as it was read. An effect, because it is a timer; it
   * is cleared when the hold changes, which is how Switch and Stop end it.
   */
  useEffect(() => {
    if (!hold) return;
    const timer = setTimeout(() => send(hold.reading, hold.target), HOLD_MS);
    return () => clearTimeout(timer);
    // `send` reads refs and setters only, so the hold is the whole of what this depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hold]);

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
  /** The newest pending card, which the chip names until the reader picks another. */
  const newest = cards[cards.length - 1] ?? null;
  /** The card the chip names: the reader's pick while it is still pending, else the newest. */
  const chipped = cards.find((card) => card.id === picked) ?? newest;
  const named = (id: string | null) => cards.find((card) => card.id === id) ?? null;
  const doingLabel =
    doing.reading === "correction"
      ? `Revising ${named(doing.target)?.summary || "the proposal"}`
      : doing.reading === "source"
        ? "Drafting a proposal"
        : doing.reading === "question"
          ? "Answering"
          : null;
  /**
   * Whether pressing the button now is a sort: more than one reading open (`readingsFor`, the same
   * rule the server sorts by). A dropped file is never sorted.
   */
  const sorting = !attached && readingsFor(text, newest !== null).length > 1;
  /** The readings a held message can be switched to: the ones it could have, less the one held. */
  const others =
    hold === null
      ? []
      : readingsFor(text, hold.target !== null).filter((each) => each !== hold.reading);
  /*
   * Both at once, said while both are still on screen. The textarea goes read-only when a file is
   * attached, but that only stops *new* typing — a reader who wrote an email and then attached a
   * photograph has both, and would otherwise learn about it from a refusal after pressing. Same
   * sentence `readSource` uses, from the same constant.
   */
  const both = attached && text.trim() !== "";

  return (
    <form
      ref={form}
      id={BOX_ID}
      action={formAction}
      className="flex flex-col gap-4"
      /*
       * Every submission through the form itself starts with no reading: the button sends a message
       * to be sorted, and a clarifying question's button carries its reading in `answer`, read here
       * only for the label. A message sent back after a hold goes through `send` and not this.
       */
      onSubmit={(event) => {
        const by = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        const answered = by?.name === "answer" ? by.value.split(":")[1] : null;
        setHold(null);
        setDoing({
          reading: answered !== null && isReading(answered) ? answered : null,
          target: null,
        });
      }}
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

      {/*
        The card a Correction would revise, named above the input (ADR 0006, ADR 0008). The sorter
        only decides whether the message corrects THIS card; which card is the reader's. A dropped
        file is always a new Source, so the chip goes while one is attached and nothing is posted.

        **The pick is state, and the select's default follows it.** React resets a form's controls to
        their defaults when a Server Function answers (AGENTS.md, M2-28): a controlled select snaps to
        its first option, and an uncontrolled one to whatever `defaultValue` says. With the default
        fixed at the newest card, a reader who picked an older one, pressed Stop, and sent again was
        sorted against the newest (PR #88's review, which found this comment claiming the opposite).
        So the pick moves the default, and the reset lands on it.

        **Written into the options in the change handler, because React does not do it.** Measured on
        `next dev`: with `defaultValue` following the pick in state, a change left
        `defaultSelected` on the newest option, and an empty submission (answered `invalid`, no call)
        reset the select to the newest card. `defaultValue` is read when the select mounts and not
        after. Re-keying on the pick would remount it and take the reader's focus with it.
      */}
      {newest !== null && !attached && (
        <div className="border-rule bg-panel flex items-center gap-2.5 border px-3.5 py-2">
          <span className="font-label text-dim text-12 tracking-16 shrink-0 uppercase">About</span>
          {cards.length === 1 ? (
            <>
              <input type="hidden" name="target" value={newest.id} />
              <span className="text-ink-soft text-14 min-w-0 truncate">{chipLabel(newest)}</span>
            </>
          ) : (
            <select
              key={cards.map((card) => card.id).join()}
              name="target"
              defaultValue={chipped?.id}
              onChange={(event) => {
                const value = event.target.value;
                for (const option of event.target.options) {
                  option.defaultSelected = option.value === value;
                }
                setPicked(value);
              }}
              disabled={pending || hold !== null}
              aria-label="The proposal a change would revise"
              className="bg-panel text-ink-soft text-14 h-touch min-w-0 grow truncate"
            >
              {cards.map((card) => (
                <option key={card.id} value={card.id}>
                  {chipLabel(card)}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      <label className="flex flex-col gap-2.5">
        <span className="font-label text-dim text-13 tracking-20 uppercase">
          {newest !== null && !attached ? "Your message" : "The source"}
        </span>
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
          readOnly={pending || attached || hold !== null}
          placeholder={
            attached
              ? "One at a time — remove the file to paste or type instead."
              : "Paste an email, type a change \u2014 \u201cdoors back to 7:30\u201d \u2014 or ask about the tour\u2026"
          }
          className={cn(
            "bg-panel border-rule focus:border-blue text-ink-soft text-15 placeholder:text-faint",
            "resize-y border p-3.5 leading-relaxed",
            dragging && "border-blue",
          )}
          aria-describedby={READ_BY_AI_ID}
        />
      </label>

      {/*
        M3-20 (#70). Vercel's AI Product Terms §3.4 forbid government-issued identifiers in anything
        sent through AI Gateway, and every Source goes there, a file as well as text. Nothing in the
        terms exempts our own Anthropic key, and a failed call can be retried on Vercel's keys (the
        fallback M3-16 left on). Redacting before the call cannot cover an image or a PDF, so the
        reader is told instead. The same line is the advance notice that AI reads it, which §8.3
        asks for. Always shown, a file attached or not, because the file is the likelier carrier.
      */}
      <p id={READ_BY_AI_ID} className="text-dim text-13 text-pretty">
        Read by AI. Leave out passport numbers and other ID numbers, and don&rsquo;t attach ID
        documents.
      </p>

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

      {hold !== null && !pending ? (
        /*
         * How the message was read, said before anything is spent on it, with the other reading and
         * a stop beside it (ADR 0008). `role="status"` so it is announced; the buttons are outline,
         * because the primary action is the one the hold is about to take by itself.
         */
        <div role="status" className="border-blue bg-panel flex flex-col gap-3 border p-3.5">
          <p className="text-ink text-15 text-pretty">
            {hold.reading === "correction"
              ? `Revising ${named(hold.target)?.summary || "the proposal"} with this…`
              : hold.reading === "question"
                ? "Answering this as a question about the tour…"
                : "Drafting a new proposal from this…"}
          </p>
          <div className="flex flex-wrap gap-2.5">
            {others.map((reading) => (
              <PanelButton key={reading} onClick={() => send(reading, hold.target)}>
                {SWITCH_LABEL[reading]}
              </PanelButton>
            ))}
            <PanelButton onClick={() => setHold(null)}>Stop</PanelButton>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-4">
          <PanelButton
            type="submit"
            variant="primary"
            size="form"
            disabled={pending}
            className="grow"
          >
            {pending ? (doingLabel ?? "Reading") : "Send"}
          </PanelButton>
        </div>
      )}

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
              ? doing.reading === "correction"
                ? "Reading the source again with your correction. This takes a few seconds."
                : doing.reading === "question"
                  ? "Reading the tour to answer. This takes a few seconds."
                  : doing.reading === null && sorting
                    ? newest !== null
                      ? "Working out whether this is a question, a change to the proposal above, or something new."
                      : "Working out whether this is a question or something to add."
                    : "Reading the tour, then the source. This takes a few seconds."
              : text.trim().length >= COUNT_FROM
                ? `${text.trim().length.toLocaleString("en-GB")} of ${MAX_SOURCE_CHARACTERS.toLocaleString("en-GB")} characters.`
                : "Nothing is written until you approve it."}
      </p>
    </form>
  );
}

/** What switching a held message to each reading says on its button. */
const SWITCH_LABEL: Record<Reading, string> = {
  question: "It\u2019s a question",
  source: "It\u2019s new",
  correction: "It\u2019s a change",
};

/** "2 Events · Hi all — hotel for Portland…" */
function chipLabel(card: ChipCard): string {
  return card.summary === "" ? card.name : `${card.summary} · ${card.name}`;
}
