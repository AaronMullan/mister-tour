"use client";

import Link from "next/link";

import { PanelButton } from "@/components/panel-button";

/**
 * When a delete cannot reach the server (M2-02) — the same hole `src/app/chat/error.tsx` and the day
 * editor's boundary close for their own routes, and this is the third write screen.
 *
 * `useActionState` has no rejection path: the dispatch returns nothing to catch, so a Server
 * Function whose `fetch` never lands surfaces here rather than as a `DeleteState`. `removeSource`'s
 * own `FAILED` covers a call that *reached* the server and went wrong; a dispatch that never arrived
 * reaches none of that code.
 *
 * **What it must not claim is that the Source is gone, or that it is still there.** A boundary is
 * handed an error and no idea whether the delete committed before the connection dropped — and this
 * is the one screen in the app where guessing wrong in either direction is expensive, because the
 * act has no undo. So it says what is true of both cases, which is that the records the Source
 * produced are untouched either way, and sends the reader back to the list to look.
 *
 * **Nothing here re-presses anything.** `reset` re-renders the route; it does not re-dispatch. That
 * matters more than usual for a delete: re-running an unknown mutation on the ordinary write screen
 * costs a duplicate, and here it would delete whatever *did* survive the first attempt.
 */
export default function SourcesError({
  error,
  reset,
}: {
  // `digest` is Next's addition to the Error it hands a boundary — it is not on the DOM type.
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="px-gutter flex flex-1 flex-col justify-center gap-5 py-12 md:px-14">
      <div className="flex flex-col gap-2.5">
        <h1 className="font-label text-34 tracking-4 font-bold uppercase">
          That didn&rsquo;t reach the tour
        </h1>
        <p className="text-dim text-15 max-w-125 text-pretty">
          The sources could not be read, or a delete did not get an answer back. Nothing written to
          the tour has changed either way — deleting a source clears the trail back to it and never
          the days, the bookings or the travel that came out of it.
        </p>
        <p className="text-dim text-15 max-w-125 text-pretty">
          Reload and look at the list. If the source you meant to delete is still there, delete it
          again.
        </p>
      </div>

      {/*
        The digest and not the message: `error.message` is replaced by a generic string in
        production, and the digest is the one thing that ties this screen to a server log.
      */}
      {error.digest && <p className="text-faint text-12 font-mono">Reference {error.digest}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <PanelButton type="button" tone="blue" onClick={reset}>
          Try again
        </PanelButton>
        <Link href="/chat" className="text-14">
          Back to the Thread
        </Link>
      </div>
    </div>
  );
}
