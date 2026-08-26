"use client";

import Link from "next/link";
import { useActionState, useState } from "react";

import { PastedAt } from "@/components/pasted-at";
import type { InboxChangeset, InboxSource } from "@/lib/tour/source-list";

import { MailIcon } from "../icons";
import { removeSource } from "./actions";
import { DELETE_IDLE } from "./delete-state";

/**
 * One Source in the inbox (M2-02).
 *
 * **No artboard draws this screen.** `design/Changeset.dc.html` draws a single Source in the pane
 * beside its proposals and nothing draws a list of them, so this is built out of the parts that
 * already exist — the rule-and-card shape the day editor's Share Link block uses, `PastedAt` from
 * the Changeset screen, and `MailIcon` because that is what a Source is marked with over there.
 * Nothing new was invented, which is the same call M2-07 made for `/chat`.
 *
 * **Deleting is two presses and not a dialog.** `confirm()` is a browser modal, and this app has a
 * standing reason to avoid those beyond the usual: every screen here is reviewed through browser
 * automation, which a modal stops dead (AGENTS.md). It is also the wrong shape for the thing —
 * what a reader needs before deleting is a sentence saying what survives and what does not, and a
 * modal is where that sentence goes unread. So the row says it in place and asks again.
 */
export function SourceRow({ source }: { source: InboxSource }) {
  const [state, deleteAction, deleting] = useActionState(removeSource, DELETE_IDLE);
  const [confirming, setConfirming] = useState(false);

  return (
    <div className="flex flex-col gap-3 py-3.5">
      <div className="flex items-start gap-2.5">
        {/*
          One mark for all three kinds, and the kind is a word underneath instead. `MailIcon` is what
          `design/Changeset.dc.html` puts against a Source and what the review screen's own Source
          pane uses regardless of kind, so a second glyph here would be this screen inventing a
          distinction no artboard draws — and `src/app/icons.tsx` has nothing for a PDF anyway.
        */}
        <span className="text-dim mt-0.5 shrink-0">
          <MailIcon size={15} />
        </span>

        <div className="flex min-w-0 grow flex-col gap-1">
          <p className="text-ink text-15 text-pretty">{source.label ?? "Pasted text"}</p>
          <p className="text-dim text-12 font-mono">
            {KIND_LABEL[source.kind]}
            {source.createdBy && ` · ${source.createdBy}`}
          </p>
        </div>

        {/*
          "pasted" for a paste and "added" for a file, which is the one thing this screen needed
          from the primitive: M2-08 and M2-09 drop files, and a photograph of an itinerary was not
          pasted. The clock it is in — the reader's own, and not the Day's — is `PastedAt`'s and is
          argued there.
        */}
        <PastedAt at={source.createdAt} verb={source.kind === "text" ? "pasted" : "added"} />
      </div>

      {source.changesets.length > 0 && (
        <ul className="flex flex-col gap-1.5 pl-6">
          {source.changesets.map((changeset) => (
            <li key={changeset.id}>
              <Link href={`/changeset/${changeset.id}`} className="text-blue text-14">
                {describe(changeset)}
              </Link>
            </li>
          ))}
        </ul>
      )}

      {/*
        A Source that produced nothing, which is an ordinary state rather than a broken one: the
        extraction can fail after the Source is written and M2-07's `not-read` path leaves exactly
        this row behind. Said plainly, because it is the row somebody has most likely come to delete.
      */}
      {source.changesets.length === 0 && (
        <p className="text-dim text-13 pl-6 text-pretty">Nothing was proposed from this one.</p>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pl-6">
        {/*
          Only ever rendered for an image or a PDF, and only when the signing came back. The URL is a
          bearer token good for five minutes and `src/lib/tour/source.ts` says why that is short.

          **It stops working while the page is still on screen, and this comment claimed the
          opposite until a review measured it.** The URL is minted at server render, nothing
          re-signs, and an expired one answers `HTTP 400 {"error":"InvalidJWT"}` — a new tab of raw
          JSON. Six minutes on the page does it, and so does a back-navigation into the router
          cache. Not fixed here: doing it properly is a route that mints a signature on demand, and
          that is a new mechanism rather than a corrected line, so it goes to M2-08 with the rest of
          the file surface. Recorded in docs/BACKLOG.md rather than left as a comment nobody reads.
        */}
        {source.fileUrl && (
          <a
            href={source.fileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-label text-blue text-12 tracking-16 h-touch flex items-center font-medium uppercase underline"
          >
            Open the file
          </a>
        )}

        {!confirming && (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="font-label text-dim text-12 tracking-16 h-touch cursor-pointer font-medium uppercase underline"
          >
            Delete
          </button>
        )}

        {confirming && (
          <form action={deleteAction} className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <input type="hidden" name="sourceId" value={source.id} />
            <p className="text-unresolved text-13 w-full text-pretty">
              Delete this source for good? What was written out of it stays on the tour — the link
              back to it is what goes, along with anything still waiting to be decided.
            </p>
            <button
              type="submit"
              disabled={deleting}
              className="font-label text-unresolved text-12 tracking-16 h-touch cursor-pointer font-medium uppercase underline"
            >
              {deleting ? "Deleting" : "Delete it"}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="font-label text-dim text-12 tracking-16 h-touch cursor-pointer font-medium uppercase underline"
            >
              Keep it
            </button>
          </form>
        )}
      </div>

      {(state.status === "refused" || state.status === "failed") && (
        <p role="alert" className="text-unresolved text-13 pl-6 text-pretty">
          {state.message}
        </p>
      )}
    </div>
  );
}

/**
 * What the Source is, in the reader's words rather than the enum's. `text` is "Pasted email" and not
 * "Text", because that is what a Source almost always is and CONTEXT.md's own gloss for one.
 */
const KIND_LABEL: Record<InboxSource["kind"], string> = {
  text: "Pasted email",
  image: "Image",
  pdf: "PDF",
};

/**
 * What became of one Changeset, as a link's worth of words.
 *
 * The three statuses are not three shades of the same thing: `proposed` is work outstanding and
 * says how much, `applied` is a record of what was written, and `discarded` is a decision somebody
 * made. Only the first is a reason to press the link today, which is why only it carries a count.
 *
 * **A Changeset with no items at all is the fourth case, and this screen is where it was first
 * seen.** The general sentence rendered it as "0 changes · all decided, none written yet", which
 * reads as a queue somebody worked through and is the opposite of what happened. Twenty of the
 * sixty eval Changesets on the local stack are this shape.
 *
 * **It is two different outcomes wearing one row, and the first guess at which was wrong.** The
 * obvious reading is that the resolver threw every proposal out — a handle naming nothing, a create
 * missing a required column (M2-04) — and those refusals live on `changeset.refused` rather than as
 * items, so the count is zero. Measured, and the twenty rows above are the *other* case: zero items
 * and zero refusals, because the model was shown a Source about a day that is not on the tour and
 * proposed nothing at all, which is the behaviour M2-14 went and built. Both are worth following the
 * link for and they are not the same sentence, so `refusals` is on the type to tell them apart.
 */
function describe(changeset: InboxChangeset): string {
  const changes = `${changeset.items} ${changeset.items === 1 ? "change" : "changes"}`;

  /*
   * **Status first, and the empty case second — which is the order a review corrected.** Written the
   * other way round, an empty Changeset somebody had deliberately discarded rendered "Read, and
   * nothing to change", losing the only decision anybody had made about it. `applied` is vacuously
   * reachable on an empty one too, since applying needs every item decided and there are none.
   */
  if (changeset.status === "applied")
    return changeset.items === 0 ? "Applied, empty" : `${changes} · applied`;
  if (changeset.status === "discarded")
    return changeset.items === 0 ? "Discarded, empty" : `${changes} · discarded`;

  if (changeset.items === 0) {
    return changeset.refusals > 0
      ? `Nothing usable — ${changeset.refusals} turned down`
      : "Read, and nothing to change";
  }

  return changeset.undecided > 0
    ? `${changeset.undecided} of ${changes} undecided`
    : `${changes} · all decided, none written yet`;
}
