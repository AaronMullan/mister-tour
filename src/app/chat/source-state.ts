import type { ModelCallCap } from "@/lib/tour/model-call";
import type { Reading } from "@/lib/tour/sort";
import type { UploadProblem } from "@/lib/tour/upload";
import { MAX_IMAGE_BYTES, MAX_PDF_BYTES, fileSizeLabel } from "@/lib/tour/upload";

/**
 * What dropping a Source in answers, and the resting value of one (M2-07, widened by M2-08).
 *
 * Its own module because **every export of a `"use server"` file must be an async function**, and
 * `IDLE` is a constant — Next rejects the module at runtime with `invalid-use-server-value`, and
 * `next build` compiles it happily, so the first sign is a 500 on the first press. M1c-07 found
 * that the hard way and both the day editor and the Changeset screen keep their state module apart
 * for the same reason.
 *
 * `sent` is the one success, and it carries nothing (M2-63). Until then a Source that read ended in
 * a redirect to the review screen; now the screen stays where it is, the Source's card appears in
 * the Thread above the box, and the box empties for the next message. Every other state is a way it
 * can fail, and each of them has to hand the reader back what they were about to send.
 *
 * **`text` rides back and the file does not, which is a real asymmetry rather than an oversight.** A
 * `File` cannot go back through a Server Function's return value, and a file input cannot be set
 * from script either — so a refused file has to be chosen again, and the messages that follow one
 * say so where it matters. The paste is the case that must never be lost: the email it came from is
 * in another app on a phone in a dark room, where the photograph is still in the camera roll.
 */
export type SourceState =
  | { status: "idle" }
  /** Read: the card is in the Thread and the box is empty again. */
  | { status: "sent" }
  /** The paste or the file is wrong — empty, too long, too big, not a format this can read. */
  | { status: "invalid"; message: string; text: string }
  /** The database said no, and will say no again. Nothing was written. */
  | { status: "refused"; message: string; text: string }
  /** A blip, on the upload, the Source or the model call. Trying again is the right advice. */
  | { status: "failed"; message: string; text: string }
  /**
   * The Source was written and the extraction was not — so it is safe and there is nothing to
   * review. Separated from `failed` because the advice differs: it is on the record, and pressing
   * again makes a second Source rather than resuming the first.
   */
  | { status: "not-read"; message: string; text: string }
  /**
   * The sorter read a typed message and is sure (ADR 0008). Nothing is extracted yet: the box says
   * how it read the message, holds it for a moment with a way to switch the reading or stop, and
   * then sends it back with `reading` set (M2-64). `text` is what will be sent, which for a typed
   * answer that carried a change of its own is the message and the answer together.
   */
  | { status: "sorted"; reading: Reading; target: string | null; text: string }
  /** The sorter was unsure, and a clarifying question about the message is in the Thread. */
  | { status: "asked" }
  /**
   * A typed answer to a clarifying question matched none of its readings. Said, the question stays
   * in the Thread, and the reply goes back in the box: it may have been a new message typed past
   * the question rather than an answer to it (PR #88's review).
   */
  | { status: "unmatched"; message: string; text: string }
  /**
   * A clarifying question was answered with its button. `text` is what was in the box at the time,
   * handed back, because the answer did not come from it.
   */
  | { status: "answered"; text: string };

export const IDLE: SourceState = { status: "idle" };

/**
 * The box's form id, which a clarifying question's buttons post through (M2-64). Here rather than
 * in `source-box.tsx` because the page reads it, and a value exported from a `"use client"` module
 * reaches a Server Component as a client reference rather than as the string.
 */
export const BOX_ID = "chat-box";

/** A pending card as the chip above the box names it (M2-64). */
export type ChipCard = {
  /** The card's message id, which is what the form posts as `target`. */
  id: string;
  /** "2 Events · 1 Day". */
  summary: string;
  /** The filename, or the opening of the pasted text. */
  name: string;
};

/**
 * A paste and a file in the same submission, which is a question this app cannot answer (M2-08).
 *
 * `source_content_matches_kind` makes a Source exactly one of the two, so there is no reading of a
 * form carrying both that is not a guess about which the reader meant — and silently dropping one is
 * the shape this repo refuses everywhere else. Said in two places for one reason each: the box says
 * it while both are still on screen, so nobody presses a button that cannot work, and `readSource`
 * says it for a POST that did not come through the box.
 *
 * **With one exception, and a review is why it is written down.** `readSource` decides a file is
 * present by its size, because an empty file input arrives as a zero-byte `File` whatever it is
 * named — so a *zero-byte* file submitted alongside text is not a pair to that function, and the
 * text is read while the file is ignored. Only reachable without JavaScript, since the box clears a
 * zero-byte file at the moment of choosing. It is not the silent drop this paragraph refuses: an
 * empty file carries no Source, so there was never a second thing to read.
 */
export const ONE_AT_A_TIME =
  "One at a time: this reads either the text or the file, and it can't tell which you meant. " +
  "Remove one and press again.";

/**
 * What to say about a file this cannot read, in one place because two things say it (M2-08).
 *
 * **The browser's copy of this check is not a courtesy, which is the difference from
 * `checkPaste`.** `experimental.serverActions.bodySizeLimit` in `next.config.ts` is set just above
 * `MAX_PDF_BYTES`, the larger of the two ceilings, so a form that posted a file past *it* is refused
 * by the framework before `readSource` runs at all — and that failure arrives at this screen's error
 * boundary, which says the submission did not arrive and cannot say why. Measured on a production
 * build at 9 MB; the config entry has both sides of it. So the box refuses it where the reader is,
 * and `readSource` refuses it again for anything that did not come through the box.
 *
 * **One of these six is not answerable in the browser** (M2-09). `not-what-it-says` compares the
 * declared type against the first bytes, which `createFileSource` does with the buffer it is already
 * holding — so that one costs a round trip and arrives as the action's notice rather than beside the
 * control. Everything above it is refused at the moment of choosing.
 *
 * **`empty` is the one of these the Server Function cannot answer**, which follows from the same
 * measurement: a zero-byte file is no file to `readSource`, so it never reaches `checkUpload` there.
 * The browser still answers it, at the moment of choosing, which is where whoever's drag went wrong
 * is standing — and a check that fires where the mistake is being made is the only kind that helps
 * (AGENTS.md). So the sentence above is true of every problem but that one.
 *
 * A plain module rather than the `"use server"` file, because every export of one of those must be
 * an async function — the same rule that put `IDLE` here.
 */
export function uploadMessage(problem: UploadProblem, size: number): string {
  switch (problem) {
    /*
     * HEIC gets its own sentence, which is the point of it having its own answer in `checkUpload`.
     * It is what an iPhone photograph is by default, so the generic refusal about a file the Photos
     * app calls a photo reads as a bug in this app rather than as something the reader can act on.
     * Converting it was the alternative and is not what this does: a Source is kept verbatim
     * (M2-01), and a photograph this app re-encoded is not the evidence an approver is checking a
     * proposal against (docs/adr/0003).
     */
    case "heic":
      return (
        "That's a HEIC photo, which this can't read. On an iPhone, Settings › Camera › Formats › " +
        "Most Compatible saves as JPEG — or send the photo to yourself first, which converts it."
      );
    case "empty":
      return "That file is empty — nothing came across. Choose it again.";
    case "image-too-large":
      return (
        `That image is ${fileSizeLabel(size)}, and the most one can be is ` +
        `${fileSizeLabel(MAX_IMAGE_BYTES)}. A screenshot, or a photo taken at a smaller size, reads ` +
        "just as well — anything wider than about 2,600 pixels is scaled down before it's read."
      );
    /*
     * A different ceiling and a different piece of advice, which is why it is a second case rather
     * than one sentence with the number substituted (M2-09). Nothing about scaling an image down
     * applies to a document, and the thing to do with an advance too big to send is send the part
     * of it that changed — which is the same advice the paste ceiling gives.
     */
    case "pdf-too-large":
      return (
        `That PDF is ${fileSizeLabel(size)}, and the most one can be is ` +
        `${fileSizeLabel(MAX_PDF_BYTES)}. Send the pages that changed rather than the whole book.`
      );
    case "unsupported-type":
      return "That isn't a file this can read. JPEG, PNG, GIF, WebP and PDF work.";
    /*
     * **The only message about the bytes rather than the declaration** (M2-09). It happens when a
     * file's name says one thing and its first bytes say another — most often a photograph renamed
     * by hand — and the reader cannot see any of that, so the sentence has to say what was compared.
     * A HEIC that arrives this way never reaches here: `checkBytes` recognises it and answers with
     * the HEIC sentence above, which is the one that helps.
     */
    case "not-what-it-says":
      return (
        "That file's name says one thing and its contents say another, so this can't tell what it " +
        "is. Re-save or re-export it, and send that."
      );
  }
}

/**
 * The cap was reached (M2-66). It says why, as ADR 0007 asks, and what became of the message:
 *
 * - `saved`: the Source is saved and nothing read it. `not-read`.
 * - `correction`: the Correction is in the Thread and revised nothing (M2-64).
 * - `not-sent`: the cap was reached by the sorter, before anything was written, so the message is
 *   still in the box (M2-64).
 *
 * **"Requests", not "reads"** (M2-64). A sort is a call against the same cap and reads nothing, and
 * a typed instruction with a card pending is two of them, so "you've used all 60 reads" would be
 * a sentence about a number the reader cannot count. It names a wait rather than "try again", because trying again before then
 * gets this same answer. Which cap matters to the reader: their own is something they spent, and the
 * Sandboxes' is the demo's for the day, spent by everybody trying it (M3-09).
 *
 * Relative, not a clock time. The server does not know the reader's zone, and the Day's zone would be
 * the wrong one for somebody who is not on that Day. Rounded up, so "in about 2 hours" is never
 * earlier than the truth.
 */
export type CapOutcome = "saved" | "correction" | "not-sent";

export function capReachedMessage(
  cap: number,
  freesAt: Date,
  now: Date,
  whose: ModelCallCap,
  outcome: CapOutcome = "saved",
): string {
  const minutes = Math.max(1, Math.ceil((freesAt.getTime() - now.getTime()) / 60_000));
  const wait =
    minutes < 60
      ? `in ${minutes} minute${minutes === 1 ? "" : "s"}`
      : `in about ${Math.ceil(minutes / 60)} hour${Math.ceil(minutes / 60) === 1 ? "" : "s"}`;

  const used =
    whose === "sandboxes"
      ? `the demo has used all ${cap} requests it gets in 24 hours, across everybody trying it`
      : `you've used all ${cap} requests you get in 24 hours`;

  switch (outcome) {
    case "saved":
      return `It's saved, but ${used}, so nothing read it. Send it again ${wait}.`;
    case "correction":
      return `Your correction is in the thread, but ${used}, so it changed nothing. Send it again ${wait}.`;
    case "not-sent":
      return `Not sent: ${used}. It's still in the box — send it ${wait}.`;
  }
}
