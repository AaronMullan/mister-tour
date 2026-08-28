/**
 * What a write on the PEOPLE screen answers, and the resting value of one (M2-28 item 3).
 *
 * **The fourth copy of four lines, and it is a copy on purpose.** Every export of a `"use server"`
 * file must be an async function and `IDLE` is a constant, so it cannot live in `actions.ts` —
 * Next rejects the module at runtime with `invalid-use-server-value`, and `next build` compiles it
 * happily, so the first sign is a 500 on the first save rather than a failed build (M1c-07 found it
 * exactly that way).
 *
 * `src/app/changeset/[id]/write-state.ts` argues the duplication rather than falling into it: a
 * shared module is something four unrelated route segments must agree about forever, and the states
 * one screen's writes can be in are that screen's to change. `SaveState` in `src/components/` reads
 * every one of these through structural typing.
 */
export type WriteState =
  | { status: "idle" }
  | { status: "saved"; at: string }
  | { status: "refused"; message: string }
  | { status: "failed"; message: string };

export const IDLE: WriteState = { status: "idle" };
