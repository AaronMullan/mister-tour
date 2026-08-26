import type { UploadProblem } from "@/lib/tour/upload";
import { MAX_IMAGE_BYTES, fileSizeLabel } from "@/lib/tour/upload";

/**
 * What dropping a Source in answers, and the resting value of one (M2-07, widened by M2-08).
 *
 * Its own module because **every export of a `"use server"` file must be an async function**, and
 * `IDLE` is a constant — Next rejects the module at runtime with `invalid-use-server-value`, and
 * `next build` compiles it happily, so the first sign is a 500 on the first press. M1c-07 found
 * that the hard way and both the day editor and the Changeset screen keep their state module apart
 * for the same reason.
 *
 * There is no `saved` here, which is the difference from those two. A Source that reads ends in a
 * redirect to the review screen and this state is never rendered; what remains are the ways it can
 * fail, and each of them has to hand the reader back what they were about to send.
 *
 * **`text` rides back and the file does not, which is a real asymmetry rather than an oversight.** A
 * `File` cannot go back through a Server Function's return value, and a file input cannot be set
 * from script either — so a failed image has to be chosen again, and the messages that follow one
 * say so where it matters. The paste is the case that must never be lost: the email it came from is
 * in another app on a phone in a dark room, where the photograph is still in the camera roll.
 */
export type SourceState =
  | { status: "idle" }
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
  | { status: "not-read"; message: string; text: string };

export const IDLE: SourceState = { status: "idle" };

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
  "One at a time: this reads either the text or the image, and it can't tell which you meant. " +
  "Remove one and press again.";

/**
 * What to say about a file this cannot read, in one place because two things say it (M2-08).
 *
 * **The browser's copy of this check is not a courtesy, which is the difference from
 * `checkPaste`.** `experimental.serverActions.bodySizeLimit` in `next.config.ts` is set just above
 * `MAX_IMAGE_BYTES`, so a form that posted a file past the ceiling would be refused by the
 * framework before `readSource` ran at all — and that failure arrives at the error boundary as
 * "something went wrong", not as a sentence about the photograph. So the box refuses it where the
 * reader is, and `readSource` refuses it again for anything that did not come through the box.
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
    case "too-large":
      return (
        `That image is ${fileSizeLabel(size)}, and the most one can be is ` +
        `${fileSizeLabel(MAX_IMAGE_BYTES)}. A screenshot, or a photo taken at a smaller size, reads ` +
        "just as well — anything wider than about 2,600 pixels is scaled down before it's read."
      );
    case "unsupported-type":
      return "That isn't an image this can read. JPEG, PNG, GIF and WebP work.";
  }
}
