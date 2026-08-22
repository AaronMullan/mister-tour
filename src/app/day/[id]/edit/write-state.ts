/**
 * What a write answers, and the resting value of one (M1c-07).
 *
 * In its own module because **every export of a `"use server"` file must be an async function**,
 * and `IDLE` is a constant. Next rejects the module at runtime with `invalid-use-server-value` if
 * it is not — and `next build` compiles it perfectly happily, so the first sign of it is a 500 on
 * the first save rather than a failed build. Found exactly that way.
 *
 * The type could have stayed in `actions.ts`, since types are erased before any of that matters.
 * It lives here with the constant so the pair cannot drift apart, and so the client components
 * that only need the shape do not import the module that carries the writes.
 */
export type WriteState =
  | { status: "idle" }
  | { status: "saved"; at: string }
  | { status: "refused"; message: string }
  | { status: "failed"; message: string };

export const IDLE: WriteState = { status: "idle" };
