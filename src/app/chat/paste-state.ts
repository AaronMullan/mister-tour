/**
 * What a paste answers, and the resting value of one (M2-07).
 *
 * Its own module because **every export of a `"use server"` file must be an async function**, and
 * `IDLE` is a constant — Next rejects the module at runtime with `invalid-use-server-value`, and
 * `next build` compiles it happily, so the first sign is a 500 on the first press. M1c-07 found
 * that the hard way and both the day editor and the Changeset screen keep their state module apart
 * for the same reason.
 *
 * There is no `saved` here, which is the difference from those two. A paste that works ends in a
 * redirect to the review screen and this state is never rendered; what remains are the ways it can
 * fail, and each of them has to hand the reader back the text they pasted.
 *
 * `text` rides back on every failure so the box can be refilled. It is the same string the reader
 * just sent, going the other way — no larger, and nothing they cannot already see.
 */
export type PasteState =
  | { status: "idle" }
  /** The paste itself is wrong — empty, or past the ceiling. Nothing was written. */
  | { status: "invalid"; message: string; text: string }
  /** The database said no, and will say no again. Nothing was written. */
  | { status: "refused"; message: string; text: string }
  /** A blip, on either the Source or the model call. Trying again is the right advice. */
  | { status: "failed"; message: string; text: string }
  /**
   * The Source was written and the extraction was not — so the text is safe and there is nothing to
   * review. Separated from `failed` because the advice differs: the paste is on the record, and
   * pressing again makes a second Source rather than resuming the first.
   */
  | { status: "not-read"; message: string; text: string };

export const IDLE: PasteState = { status: "idle" };
