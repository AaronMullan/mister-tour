/**
 * What a decision answers, and the resting value of one (M2-05).
 *
 * Its own module for the reason the day editor's copy is: **every export of a `"use server"` file
 * must be an async function**, and `IDLE` is a constant. Next rejects the module at runtime with
 * `invalid-use-server-value` if it is not — and `next build` compiles it happily, so the first sign
 * is a 500 on the first press rather than a failed build (M1c-07 found it exactly that way).
 *
 * A duplicate of `src/app/day/[id]/edit/write-state.ts` rather than an import from it. Four lines,
 * and the alternative is a shared module that two unrelated route segments must agree about
 * forever — the states a decision can be in are this screen's to change.
 */
export type WriteState =
  | { status: "idle" }
  | { status: "saved"; at: string }
  | { status: "refused"; message: string }
  | { status: "failed"; message: string };

export const IDLE: WriteState = { status: "idle" };
