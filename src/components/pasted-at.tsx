"use client";

import { useSyncExternalStore } from "react";

/**
 * `pasted 11:02`, from `design/Changeset.dc.html`'s Source header.
 *
 * It lived beside that screen until M2-07 gave it a second caller — `/chat`, where the same instant
 * names the same Source (a list of Changesets then, a Thread card since M2-63) — and moved it here with its
 * contents unchanged. Two callers, one rule about which clock this is in, which is the point of the
 * paragraph below.
 *
 * **In the reader's own clock, and it is the second time in this app that is the right answer.**
 * Every other time on every other screen is local wall time at the place it happens (docs/adr/0001)
 * — a set time is the venue's 20:45 wherever you read it. "When did somebody paste this email" is
 * not a question about a Day at all; it is a question about the person at the keyboard, the way
 * `saved 11:04` is (`src/components/save-state.tsx`). So it is deliberately not run through
 * `src/lib/tour/dates.ts`, which answers questions about a Day in a Day's zone.
 *
 * `useSyncExternalStore` for the same reason that file gives: the server and the browser are not in
 * the same zone, so formatting during render is a hydration mismatch, and doing it in an effect
 * trades that for a cascading render. `false` is the server snapshot, so the first paint carries no
 * clock time and the client's next paint adds it.
 *
 * **`verb` is a prop rather than something a caller overrides from outside**, which is the rule for
 * every primitive here (AGENTS.md): `cn` does not merge conflicting classes, so a caller passing its
 * own copy of the word would be a second string to keep in step. It exists because M2-02's Sources
 * inbox lists images and PDFs beside pastes, and a photograph of an itinerary was not pasted. The
 * default is the artboard's word, so the two screens that predate this render exactly as before.
 */
const NEVER_CHANGES = () => () => {};

export function PastedAt({ at, verb = "pasted" }: { at: string; verb?: string }) {
  const onClient = useSyncExternalStore(
    NEVER_CHANGES,
    () => true,
    () => false,
  );

  const stamp = new Date(at);

  if (Number.isNaN(stamp.getTime())) {
    return null;
  }

  return (
    <time dateTime={at} className="text-dim text-12 font-mono">
      {onClient
        ? `${verb} ${stamp.toLocaleString(undefined, {
            day: "numeric",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          })}`
        : verb}
    </time>
  );
}
