/**
 * What deleting a Source answers, and the resting value of one (M2-02).
 *
 * Its own module because **every export of a `"use server"` file must be an async function**, and
 * `DELETE_IDLE` is a constant — Next rejects the module at runtime with `invalid-use-server-value`
 * while `next build` compiles it happily, so the first sign is a 500 on the first press. M1c-07
 * found that the hard way and every write screen since keeps its state module apart.
 *
 * **There is no `deleted` state, which is the difference from the day editor's.** A Source that is
 * gone is a row that is gone: the action revalidates and the list re-renders without it, and a
 * "deleted" message sitting where the row used to be would be a second claim about the same fact,
 * pinned to a component React has already unmounted. What is left here are the two ways it can fail,
 * and the reader still has their row.
 */
export type DeleteState =
  | { status: "idle" }
  /** The database said no, and will say no again — not yours, or already gone. */
  | { status: "refused"; message: string }
  /** A blip. Trying again is the right advice. */
  | { status: "failed"; message: string };

export const DELETE_IDLE: DeleteState = { status: "idle" };
