import Link from "next/link";

import { PastedAt } from "@/components/pasted-at";
import type { ThreadCard } from "@/lib/tour/thread";

import { ArrowRightIcon } from "../icons";
import { deleteCard } from "./actions";

/**
 * One card in the Thread (M2-63, docs/adr/0006): what the reader dropped in, and what came of it.
 *
 * **There is no artboard for this.** The tokens are the ones `/chat` already used for its list of
 * Changesets still to decide, which this replaces: a ruled panel, the Source in ink, the state in
 * mono, and blue for the way through to the review screen. Orange is not used, because none of its
 * three uses is here.
 *
 * The whole card is not one link, because the card also holds the remove button and a button inside
 * a link is invalid HTML. The link is the state line, which is the thing a reader acts on.
 */
export function ThreadCardView({ card }: { card: ThreadCard }) {
  const source = card.source;

  return (
    <li className="border-rule bg-panel flex flex-col gap-2.5 border p-3.5">
      <div className="flex items-baseline gap-3">
        <span className="font-label text-dim text-12 tracking-16 grow uppercase">
          {source === null ? "Source" : KIND_WORD[source.kind]}
        </span>
        <PastedAt at={card.createdAt} verb="added" />
      </div>

      {source === null ? (
        /*
         * The message is the reader's and the Source behind it is tour-admin (M2-01), so a Person who
         * has stopped being an admin of this Tour keeps the card and reads nothing through it. Said,
         * rather than dropping the card, because the reader can still remove it.
         */
        <p className="text-dim text-14 text-pretty">
          You can&rsquo;t open this one any more — only a tour admin can read its source.
        </p>
      ) : (
        <p className="text-ink text-15 line-clamp-3 text-pretty break-words">
          {source.label ?? source.preview ?? "Pasted text"}
        </p>
      )}

      <div className="flex items-center gap-3">
        {/*
          No state line under an unreadable Source: what became of it is behind the same policy, so
          any line here would be a guess, and "send it again" is advice to a reader with no box.
        */}
        <div className="min-w-0 grow">{source !== null && <CardState card={card} />}</div>

        <form action={deleteCard}>
          <input type="hidden" name="card" value={card.id} />
          <button
            type="submit"
            aria-label="Remove this card from the thread"
            className="font-label text-dim text-12 tracking-16 h-touch cursor-pointer font-medium uppercase underline"
          >
            Remove
          </button>
        </form>
      </div>
    </li>
  );
}

/** The word above the card, by what kind of Source it is. A typed instruction is text too (M2-62). */
const KIND_WORD: Record<NonNullable<ThreadCard["source"]>["kind"], string> = {
  text: "Text",
  image: "Image",
  pdf: "PDF",
};

function CardState({ card }: { card: ThreadCard }) {
  const changeset = card.changeset;

  /*
   * The card exists from the moment the Source does, before the reading finishes, so a reload or a
   * second tab during it lands here. Saying "not read" then would invite a second Source and a
   * second paid call (PR #85's review).
   */
  if (changeset.status === "reading") {
    return <p className="text-dim text-13 text-pretty">Reading. Reload in a moment.</p>;
  }

  if (changeset.status === "not-read") {
    return (
      <p className="text-unresolved text-13 text-pretty">
        {/*
          No advice here: why it was not read, and so when to send it again, is the notice's to say
          (a cap names a wait, a timeout says try again), and the card outlives that notice.
        */}
        Not read. Nothing was proposed from it.
      </p>
    );
  }

  const { line, tone } = stateOf(changeset);

  return (
    <Link href={`/changeset/${changeset.id}`} className="min-h-touch flex items-center gap-2 py-1">
      <span className="flex min-w-0 grow flex-col gap-0.5">
        {changeset.summary !== "" && (
          <span className="text-ink-soft text-14 truncate">{changeset.summary}</span>
        )}
        <span className={`text-12 font-mono ${tone}`}>{line}</span>
      </span>
      <span className="text-blue shrink-0">
        <ArrowRightIcon size={16} />
      </span>
    </Link>
  );
}

/**
 * One line and one colour per state, chosen from a table rather than overridden (AGENTS.md).
 * Green is "confirmed, saved", which an applied Changeset is; a pending one is blue, which is
 * navigation; a discarded one is dim.
 */
function stateOf(
  changeset: Exclude<ThreadCard["changeset"], { status: "not-read" } | { status: "reading" }>,
): {
  line: string;
  tone: string;
} {
  switch (changeset.status) {
    case "proposed":
      if (changeset.items === 0) {
        return { line: "Nothing to change", tone: "text-dim" };
      }
      return changeset.undecided === 0
        ? { line: "All decided", tone: "text-blue" }
        : {
            line: `${changeset.undecided} of ${changeset.items} need a look`,
            tone: "text-blue",
          };
    case "applied":
      return { line: "Approved", tone: "text-green" };
    case "discarded":
      return { line: "Discarded", tone: "text-dim" };
  }
}
