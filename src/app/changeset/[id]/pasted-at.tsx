"use client";

import { useSyncExternalStore } from "react";

/**
 * `pasted 11:02` in the Source header, from `design/Changeset.dc.html`.
 *
 * **In the reader's own clock, and it is the second time in this app that is the right answer.**
 * Every other time on every other screen is local wall time at the place it happens (docs/adr/0001)
 * — a set time is the venue's 20:45 wherever you read it. "When did somebody paste this email" is
 * not a question about a Day at all; it is a question about the person at the keyboard, the way
 * `saved 11:04` is (`src/app/day/[id]/edit/save-state.tsx`). So it is deliberately not run through
 * `src/lib/tour/dates.ts`, which answers questions about a Day in a Day's zone.
 *
 * `useSyncExternalStore` for the same reason that file gives: the server and the browser are not in
 * the same zone, so formatting during render is a hydration mismatch, and doing it in an effect
 * trades that for a cascading render. `false` is the server snapshot, so the first paint carries no
 * clock time and the client's next paint adds it.
 */
const NEVER_CHANGES = () => () => {};

export function PastedAt({ at }: { at: string }) {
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
        ? `pasted ${stamp.toLocaleString(undefined, {
            day: "numeric",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          })}`
        : "pasted"}
    </time>
  );
}
