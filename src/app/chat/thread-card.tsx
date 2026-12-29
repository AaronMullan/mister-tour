import Link from "next/link";

import { PastedAt } from "@/components/pasted-at";
import { CHANGE_NOT_QUESTION } from "@/lib/tour/question";
import { type SortCard, readingLabel, readingsFor } from "@/lib/tour/sort";
import type {
  ClarificationCard,
  CorrectionCard,
  QuestionCard,
  SourceCard,
  ThreadCard,
} from "@/lib/tour/thread";

import { ArrowRightIcon } from "../icons";
import { deleteCard, undoCorrection } from "./actions";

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
export function ThreadCardView({
  card,
  about,
  boxId,
  open = false,
}: {
  card: ThreadCard;
  /** For a clarifying question: the card it is about, as the sorter saw it, or null if not pending. */
  about: SortCard | null;
  /**
   * The box's form, which a question's buttons post through; null when there is no box. Drawn only
   * for a tour admin, so it also says whose Thread this is.
   */
  boxId: string | null;
  /** For a clarifying question: whether it is the one a typed message answers (`openQuestion`). */
  open?: boolean;
}) {
  if (card.kind === "correction") return <CorrectionCardView card={card} />;
  if (card.kind === "question") return <QuestionCardView card={card} />;
  if (card.kind === "clarification") {
    return <ClarificationCardView card={card} about={about} boxId={boxId} open={open} />;
  }
  return <SourceCardView card={card} />;
}

function SourceCardView({ card }: { card: SourceCard }) {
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

        <RemoveCard id={card.id} />
      </div>
    </li>
  );
}

function RemoveCard({ id, label = "Remove" }: { id: string; label?: string }) {
  return (
    <form action={deleteCard}>
      <input type="hidden" name="card" value={id} />
      <button
        type="submit"
        aria-label={label === "Remove" ? "Remove this card from the thread" : undefined}
        className="font-label text-dim text-12 tracking-16 h-touch cursor-pointer font-medium uppercase underline"
      >
        {label}
      </button>
    </form>
  );
}

/**
 * A Correction the reader made (M2-64): what they typed, and what came of it.
 *
 * **No Remove while its revision can still be undone** (PR #87's review, deferred here). Undo asks
 * `undo_revision`, which finds the Correction through the reader's own card for it, so removing the
 * card would take Undo away with it. Once the revision is decided, revised again or undone, there is
 * nothing left to take back and the card can go.
 */
function CorrectionCardView({ card }: { card: CorrectionCard }) {
  const state = card.state;

  return (
    <li className="border-rule bg-panel border-l-blue flex flex-col gap-2.5 border border-l-2 p-3.5">
      <div className="flex items-baseline gap-3">
        <span className="font-label text-dim text-12 tracking-16 grow uppercase">Correction</span>
        <PastedAt at={card.createdAt} verb="added" />
      </div>

      {card.content === null ? (
        <p className="text-dim text-14 text-pretty">
          You can&rsquo;t open this one any more — only a tour admin can read it.
        </p>
      ) : (
        <p className="text-ink text-15 line-clamp-3 text-pretty break-words">{card.content}</p>
      )}

      <div className="flex items-center gap-3">
        <div className="min-w-0 grow">{state && <CorrectionState state={state} />}</div>

        {state?.status === "live" ? (
          <form action={undoCorrection}>
            <input type="hidden" name="changeset" value={state.changesetId} />
            <button
              type="submit"
              className="font-label text-blue text-12 tracking-16 h-touch cursor-pointer font-medium uppercase underline"
            >
              Undo
            </button>
          </form>
        ) : (
          <RemoveCard id={card.id} />
        )}
      </div>
    </li>
  );
}

function CorrectionState({ state }: { state: NonNullable<CorrectionCard["state"]> }) {
  switch (state.status) {
    case "revising":
      return <p className="text-dim text-13 text-pretty">Revising. Reload in a moment.</p>;
    case "not-applied":
      // Never implies it was applied (PR #87's review): it is left out of every later revision.
      return (
        <p className="text-unresolved text-13 text-pretty">Not applied. It changed nothing.</p>
      );
    case "undone":
      return <p className="text-dim text-12 font-mono">Undone</p>;
    case "live":
    case "applied":
      return (
        <Link
          href={`/changeset/${state.changesetId}`}
          className="min-h-touch flex items-center gap-2 py-1"
        >
          <span className="text-blue text-12 grow font-mono">Revised the proposal</span>
          <span className="text-blue shrink-0">
            <ArrowRightIcon size={16} />
          </span>
        </Link>
      );
  }
}

/**
 * The app asking which of two or three things a message was, before anything is extracted, revised
 * or answered (ADR 0008).
 *
 * The buttons post through the box's form (`form={boxId}`), so the answer and anything it has to
 * say land in the same notice as every other message, and the pending state is the box's. Not
 * drawn when there is no box to post through, which is a reader whose admin check did not come back.
 *
 * Blue, not orange: these are a choice between readings, which is selection, and none is the
 * screen's primary action.
 */
function ClarificationCardView({
  card,
  about,
  boxId,
  open,
}: {
  card: ClarificationCard;
  about: SortCard | null;
  boxId: string | null;
  open: boolean;
}) {
  /** About a card that stopped waiting, rather than asked with no card named at all. */
  const moot = card.aboutId !== null && about === null;
  /*
   * With no card pending, a Correction is not one of the readings, and the others still are (PR
   * #88's review). The same function the sorter offered them from, so the buttons are its readings.
   */
  const readings = readingsFor(card.content, about !== null);

  return (
    <li className="border-unresolved bg-panel flex flex-col gap-3 border p-3.5">
      <div className="flex items-baseline gap-3">
        <span className="font-label text-unresolved text-12 tracking-16 grow uppercase">
          Which did you mean?
        </span>
        <PastedAt at={card.createdAt} verb="added" />
      </div>

      <p className="text-ink text-15 border-rule line-clamp-4 border-l-2 pl-3 text-pretty break-words">
        {card.content}
      </p>

      {moot && (
        <p className="text-dim text-14 text-pretty">
          The proposal this was about isn&rsquo;t waiting any more, so there&rsquo;s nothing to
          change. It can still be a proposal of its own.
        </p>
      )}

      {boxId !== null && (
        <div className="flex flex-col gap-2">
          {readings.map((reading) => (
            /*
             * Not `PanelButton`, whose label is uppercase and one line high: these are sentences,
             * and a class overriding its height from outside would be a coin toss (AGENTS.md).
             */
            <button
              key={reading}
              type="submit"
              form={boxId}
              name="answer"
              value={`${card.id}:${reading}`}
              className="border-rule hover:border-blue bg-ground text-ink-soft text-14 min-h-touch cursor-pointer border px-3.5 py-2 text-left text-pretty"
            >
              {readingLabel(reading, about)}
            </button>
          ))}
          {/*
            A moot question takes no typed answer: `openQuestion` passes it by. Nor does one past its
            typed replies, an older one, or one asked with no card once a card is pending; `open` is
            `openQuestion`'s own answer, so the sentence and the box agree.
          */}
          {!moot && (
            <p className="text-dim text-13 text-pretty">
              {open
                ? "Tap one, or say which in the box below."
                : "Tap one. Nothing is read until you do."}
            </p>
          )}
        </div>
      )}

      <div className="flex justify-end">
        <RemoveCard id={card.id} label="Never mind" />
      </div>
    </li>
  );
}

/**
 * A question the reader asked and the answer they got (M2-68, ADR 0006): the question, the answer,
 * and the records it came from. No artboard, like every card here.
 *
 * **The records sit under the answer as links to the Day Sheets they are on**, which is "names the
 * record each fact came from" made into something the reader can check in one tap. ADR 0006 cites
 * Ding et al.: a citation raises trust whether or not anybody checks it, so it has to be one that
 * leads to the record rather than a decoration.
 *
 * Not on the tour and the admin-only reply are said in the label above the answer, in the
 * unresolved colour, which is the palette's word for "a human still has to decide this": the tour
 * does not hold the answer, or somebody else has to make the change.
 */
function QuestionCardView({ card }: { card: QuestionCard }) {
  return (
    <li className="border-rule bg-panel flex flex-col gap-3 border p-3.5">
      <div className="flex items-baseline gap-3">
        <span className="font-label text-dim text-12 tracking-16 grow uppercase">Question</span>
        <PastedAt at={card.createdAt} verb="asked" />
      </div>

      <p className="text-ink text-15 line-clamp-4 text-pretty break-words">{card.content}</p>

      <div className="border-blue flex flex-col gap-2 border-l-2 pl-3">
        {card.answeredAs !== "answer" && (
          <span className="font-label text-unresolved text-12 tracking-16 uppercase">
            {card.answeredAs !== "instruction"
              ? "Not on the tour"
              : // From the answer as it was written, not the reader's role now (PR #97's review).
                card.answer === CHANGE_NOT_QUESTION
                ? "A change, not a question"
                : "Only a tour admin"}
          </span>
        )}
        <p className="text-ink-soft text-15 text-pretty break-words">{card.answer}</p>

        {card.cites.length > 0 && (
          <ul aria-label="From" className="flex flex-col">
            {card.cites.map((cite, i) => (
              <li key={i}>
                {cite.href === null ? (
                  <span className="text-dim text-13 block py-1">{cite.label}</span>
                ) : (
                  <Link href={cite.href} className="min-h-touch flex items-center gap-2 py-1">
                    <span className="text-blue text-13 grow">{cite.label}</span>
                    <span className="text-blue shrink-0">
                      <ArrowRightIcon size={16} />
                    </span>
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex justify-end">
        <RemoveCard id={card.id} />
      </div>
    </li>
  );
}

/** The word above the card, by what kind of Source it is. A typed instruction is text too (M2-62). */
const KIND_WORD: Record<NonNullable<SourceCard["source"]>["kind"], string> = {
  text: "Text",
  image: "Image",
  pdf: "PDF",
};

function CardState({ card }: { card: SourceCard }) {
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
  changeset: Exclude<SourceCard["changeset"], { status: "not-read" } | { status: "reading" }>,
): {
  line: string;
  tone: string;
} {
  switch (changeset.status) {
    case "proposed":
      if (changeset.items === 0) {
        /*
         * Not "Nothing to change" when the Source named something it did not say the Day of
         * (M2-84): read that way, an undated "soundcheck tomorrow" looks already on file and is
         * never added. Unresolved, because a human has to decide the Day.
         */
        return changeset.unplaced > 0
          ? { line: "Nothing proposed · no Day given", tone: "text-unresolved" }
          : { line: "Nothing to change", tone: "text-dim" };
      }
      /*
       * Since M2-65 the routine items stay undecided until WRITE approves them with the set, so
       * "undecided" is not what holds a Changeset back. `toLook` is: the review screen's count.
       */
      if (changeset.toLook > 0) {
        return {
          line: `${changeset.toLook} of ${changeset.items} need a look`,
          tone: "text-blue",
        };
      }
      return changeset.undecided === 0
        ? { line: "All decided", tone: "text-blue" }
        : { line: "Ready to write", tone: "text-blue" };
    case "applied":
      return { line: "Approved", tone: "text-green" };
    case "discarded":
      return { line: "Discarded", tone: "text-dim" };
  }
}
