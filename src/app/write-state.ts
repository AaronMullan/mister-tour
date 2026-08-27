/**
 * What the Tour view's one write answers, and the resting value of it (M2-23).
 *
 * Its own module for the reason the other two copies are: **every export of a `"use server"` file
 * must be an async function**, and `IDLE` is a constant. Next rejects the module at runtime with
 * `invalid-use-server-value` if it is not — and `next build` compiles it happily, so the first sign
 * is a 500 on the first save rather than a failed build (M1c-07 found it exactly that way).
 *
 * The third duplicate of four lines, and `src/app/changeset/[id]/write-state.ts` argues the shape
 * rather than falling into it: a shared module is one two — now three — unrelated route segments
 * must agree about forever, and the states one screen's writes can be in are that screen's to
 * change. `SaveState` in `src/components/` reads this one and the day editor's through structural
 * typing — two of the three, because the changeset screen renders its own failure line and has no
 * receipt to print.
 */
export type WriteState =
  | { status: "idle" }
  | { status: "saved"; at: string }
  | { status: "refused"; message: string }
  | { status: "failed"; message: string };

export const IDLE: WriteState = { status: "idle" };
