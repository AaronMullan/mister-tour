"use client";

import { useSyncExternalStore } from "react";

/**
 * The shape this accepts, declared here rather than imported (M2-23).
 *
 * Every route that writes owns its own `write-state.ts` — the day editor's, the changeset screen's
 * and now the Tour view's — and `src/app/changeset/[id]/write-state.ts` argues that duplication
 * rather than falling into it: four lines, against a shared module two unrelated route segments
 * must agree about forever. That decision stands and this does not reopen it. Structural typing is
 * what lets one component serve two of them without importing either — the day editor's and the
 * Tour view's. **Two, not three**: `src/app/changeset/[id]/decision.tsx` names this file in a
 * comment and renders its own `Failure`, deliberately, because that screen has no "saved" receipt to
 * print. It would fit if it ever wanted one. PR #72's review caught this sentence claiming three.
 */
type Saveable =
  | { status: "idle" }
  | { status: "saved"; at: string }
  | { status: "refused"; message: string }
  | { status: "failed"; message: string };

/**
 * What a save looks like when it worked, and when it did not (M1c-07).
 *
 * **In `src/components/` since M2-23**, when the Tour view's own note editor became its second
 * caller — the same move, for the same reason, that M2-24 made with `StaffOnlyBadge`. It was
 * `src/app/day/[id]/edit/save-state.tsx` and nothing about it was ever about that route.
 *
 * `design/DayEditor.dc.html` draws a green dot and `saved 11:04` in the header and nothing else,
 * because an artboard only ever draws the happy path. Three of the four states below are the ones
 * it does not draw, and they are the reason this is a component rather than a string.
 *
 * **Refused and failed are told apart, and that is not pedantry.** The recovery differs: a refusal
 * never succeeds however many times it is pressed — the reader is not an admin of this Tour, or
 * their session resolved to nobody — and a transport failure usually does succeed on the next try.
 * Telling someone at a load-in to "try again" when trying again cannot work is worse than telling
 * them nothing.
 *
 * Why any of this exists is docs/adr/0004: writes fail loudly rather than queueing. A refused
 * write over PostgREST is a `204 No Content` with no error attached (see `actions.ts`), so
 * "loudly" is something this app has to construct rather than something it gets.
 */
export function SaveState({ state, dirty = false }: { state: Saveable; dirty?: boolean }) {
  if (state.status === "saved" || state.status === "idle") {
    if (dirty) {
      return <Unsaved />;
    }

    return state.status === "saved" ? <Saved at={state.at} /> : null;
  }

  return (
    <p
      role="alert"
      className={
        state.status === "refused"
          ? "text-unresolved text-13 text-pretty"
          : "text-ink-soft text-13 text-pretty"
      }
    >
      {state.message}
    </p>
  );
}

/**
 * `□ unsaved`, where `● saved 11:04` goes (M3-14) — the day editor's one save model, which
 * `src/app/day/[id]/edit/unsaved.ts` describes. `dirty` is that file's answer.
 *
 * **A refusal or a failure wins over it**, because their message already says the edit did not
 * save and adds what to do about it. Unresolved and not orange, because orange is spent on three
 * things (AGENTS.md) and this is a human still having to decide something, which is what
 * `unresolved` is for.
 */
export function Unsaved() {
  return (
    <p role="status" className="text-unresolved text-12 flex items-center gap-2 font-mono">
      <span aria-hidden className="border-unresolved h-1.75 w-1.75 border" />
      unsaved
    </p>
  );
}

/**
 * `● saved 11:04`, in the reader's own clock rather than the Day's.
 *
 * This is the one time on any screen in this app that is not a tour time, so it is deliberately
 * not run through `src/lib/tour/dates.ts` — that file answers questions about a Day, in a Day's
 * zone, and "when did I press the button" is a question about the person at the keyboard.
 *
 * WHY `useSyncExternalStore` FOR SOMETHING THIS SMALL. The server and the browser are not in the
 * same timezone, so formatting during render is a hydration mismatch — and this branch *is*
 * reachable on the server: a form posted before the page hydrates has its action result rendered
 * server-side (that path is load-bearing here, see `schedule-editor.tsx`). Doing it in an effect
 * instead trades the mismatch for a cascading render, which is what `react-hooks/set-state-in-effect`
 * is about. This is the shape React provides for exactly this: a value the server does not have,
 * with `false` as its server snapshot, so the first paint says "saved" and the client's next paint
 * says when. Never subscribes to anything, because nothing changes — the store is the environment.
 */
const NEVER_CHANGES = () => () => {};

function Saved({ at }: { at: string }) {
  const onClient = useSyncExternalStore(
    NEVER_CHANGES,
    () => true,
    () => false,
  );

  const stamp = new Date(at);
  const label =
    onClient && !Number.isNaN(stamp.getTime())
      ? stamp.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false })
      : null;

  return (
    <p role="status" className="text-green text-12 flex items-center gap-2 font-mono">
      <span aria-hidden className="bg-green h-1.75 w-1.75" />
      {label ? `saved ${label}` : "saved"}
    </p>
  );
}
