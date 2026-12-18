"use client";

import Link from "next/link";

import { PanelButton } from "@/components/panel-button";

/**
 * When a paste cannot even reach the server (M2-07), which is the same hole `src/app/day/[id]/edit`
 * closed for the day editor and left open everywhere else — in its own words: "this one is scoped to
 * this route, so every other screen is still unguarded." A review pointed out that `/chat` is now
 * the second write screen and has the longer exposure of the two.
 *
 * `useActionState` has no rejection path. The dispatch returns nothing to catch, so a Server
 * Function whose `fetch` never lands — the venue with no signal, which is docs/adr/0004 — surfaces
 * here rather than as a `SourceState`. `readSource`'s own `FAILED` covers a call that *reached* the
 * server and went wrong; a dispatch that never arrived reaches none of that code, so without this
 * file it was Next's full-page error and the paste went with it.
 *
 * **The wait is what makes this sharper than the editor's.** A save is a round trip; a Source holds
 * the connection for an upload and then the eight to eleven seconds a short extraction takes, forty on a long advance, and up to the 120 the deadline allows (M2-79),
 * on the connection the offline cache exists for. `public/sw.js` returns early for anything that is
 * not a GET, deliberately, so offline this fails at the network rather than being queued.
 *
 * **What it must not claim is that the text was lost, or that it was saved.** Neither is knowable
 * from here: a boundary is handed an error and no idea which of the Source write, the gateway or
 * the Changeset write it came after. The Source may exist with no proposal hanging off it, which is
 * exactly the `not-read` state, and the way to find out is the Thread on the screen this links back
 * to, where every Source the reader dropped in has a card from the moment it is written (M2-63). So
 * the copy points there rather than guessing, and nothing here re-presses anything —
 * re-running an unknown mutation is how you get two Sources and two model calls.
 *
 * Scoped to this route rather than added at the root, for the reason the editor's copy gives: the
 * blast radius of a failed paste should be the paste box, and a root boundary would also swallow
 * failures on the Day Sheet, which is the screen the offline cache exists to keep on the glass.
 */
export default function ChatError({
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
          That didn&rsquo;t send
        </h1>
        <p className="text-dim text-15 max-w-125 text-pretty">
          It did not reach the tour, or it did and the answer did not come back. Nothing has been
          approved and nothing has been written to the tour either way — that only happens when you
          say so, item by item.
        </p>
        <p className="text-dim text-15 max-w-125 text-pretty">
          Reload and look at your thread. If what you sent has no card there, send it again.
        </p>
      </div>

      {/*
        The digest and not the message. `error.message` is replaced by a generic string in
        production anyway, and the digest is the one thing that ties this screen to a server log.
      */}
      {error.digest && <p className="text-faint text-12 font-mono">Reference {error.digest}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <PanelButton type="button" tone="blue" onClick={reset}>
          Try again
        </PanelButton>
        <Link href="/" className="text-14">
          Back to the tour
        </Link>
      </div>
    </div>
  );
}
