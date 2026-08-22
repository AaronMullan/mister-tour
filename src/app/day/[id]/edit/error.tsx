"use client";

import Link from "next/link";

import { PanelButton } from "@/components/panel-button";

/**
 * When a save cannot even reach the server (M1c-07), closing the deferral M1d-01 left here.
 *
 * `useActionState` has no rejection path: the dispatch returns nothing to catch, so a Server
 * Function whose `fetch` fails — the venue with no signal, which is the whole reason for
 * docs/adr/0004 — surfaces at the nearest error boundary. Until this file there was no error
 * boundary anywhere under `src/app`, so that was Next's own full-page "This page couldn't load".
 * Loud, which is what the ADR asks for, and useless: the tour manager loses the screen, the fields
 * they had typed, and any way back other than the browser's. This one is scoped to this route, so
 * every other screen — the auth callback included — is still unguarded.
 *
 * **It only ever speaks about a write, which is why the page no longer throws into it.** The read
 * that loads this screen renders its own failure in place (`page.tsx`), because it used to throw
 * here and this copy then told somebody who had merely *opened* the editor during a database blip
 * that their edit had not reached the tour — about an edit they never made. A boundary that names
 * a cause has to be the only thing that can reach it.
 *
 * Scoped to this route rather than added at the root on purpose. The blast radius of a failed edit
 * should be the editor, and a root boundary would also swallow failures on the Day Sheet, which is
 * the screen the whole offline cache exists to keep on the glass (M1d-01).
 *
 * **It does not retry the write, and it does not offer to.** A boundary cannot know what the
 * action was, and re-running an unknown mutation is how you get two sets. `reset()` re-renders the
 * segment from the server, which is the honest recovery: it shows what actually saved. The way
 * back to the sheet is a link, because that page is in the read cache and this one is not.
 */
export default function EditError({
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
          That didn&rsquo;t save
        </h1>
        <p className="text-dim text-15 max-w-125 text-pretty">
          The edit did not reach the tour. Nothing has changed, and nothing is waiting to be sent —
          this app does not queue writes, so what you can read offline is always what is really
          there.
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
