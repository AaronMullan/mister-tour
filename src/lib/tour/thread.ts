import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

import { type LookItem, TARGET_NOUN, setApproval } from "./changeset-review";
import type { AnsweredAs, Cite } from "./question";
import { type SortCard, afterUnmatched } from "./sort";

/**
 * The reader's Thread on one Tour (M2-63, docs/adr/0006): the cards for the Sources they dropped in,
 * the Corrections they made to them and the questions the app asked them (M2-64, ADR 0008), oldest
 * first, so the newest sits above the box as it does in any chat.
 *
 * **Read under RLS, and the policy is the whole of "your own Thread"** (docs/adr/0002).
 * `thread_message_select_own` admits a row only when its `person_id` is the reader's Person, so
 * this filters by Tour and never by Person: there is nobody else's row to filter out. What a card
 * shows is the Source and Changeset policies' answer on top, which is tour-admin, so a Person who
 * has since lost admin keeps their messages and gets each one's `source` back as null.
 * `rls.sql`'s Thread block asserts both halves.
 *
 * **Capped, and said when it is.** Each card carries its Source's text for the preview, and a paste
 * can be 40,000 characters (`MAX_SOURCE_CHARACTERS`), so twenty cards is the most this reads at
 * once. Every Source stays on `/sources`, which the screen links to beside the note.
 */
export const THREAD_LIMIT = 20;

/**
 * One column list for the embed, written as a single literal because supabase-js types the rows
 * from it (AGENTS.md). `thread_message` reaches `source` and `correction` through one foreign key
 * each, so neither embed needs a hint; `correction` reaches `changeset` through
 * `changeset_correction_id_fkey` and its Source's meter rows through `source`.
 */
// prettier-ignore
const THREAD_COLUMNS = "id, created_at, kind, content, about_message_id, typed_answers, answer, answered_as, cites, source(id, kind, label, content, created_at, changeset(id, status, created_at, unplaced, changeset_item(id, sort_order, operation, target, proposed, status, unsure)), model_call(purpose, status, created_at)), correction(id, content, created_at, changeset(id, status), source(model_call(purpose, status, created_at)))";

type SourceKind = Database["public"]["Enums"]["source_kind"];
type ChangesetStatus = Database["public"]["Enums"]["changeset_status"];

/**
 * The statuses a card can show. A Source's `superseded` versions were replaced by a Correction's
 * revision, and an `undone` revision put the version before it back (M2-64), so neither is ever the
 * one a card is about.
 */
type LiveStatus = Exclude<ChangesetStatus, "superseded" | "undone">;

function isLive<T extends { status: ChangesetStatus }>(
  changeset: T,
): changeset is T & { status: LiveStatus } {
  return changeset.status !== "superseded" && changeset.status !== "undone";
}
type ChangesetTarget = Database["public"]["Enums"]["changeset_target"];

/** What a card says about its Changeset: one of four states, each drawn differently. */
export type CardChangeset =
  /** No Changeset yet, and an extraction call started recently and has not finished. */
  | { status: "reading" }
  /** No Changeset: the reading failed or was stopped, and the Source is all there is. */
  | { status: "not-read" }
  | {
      status: LiveStatus;
      id: string;
      items: number;
      /** Items nobody has approved or rejected yet. */
      undecided: number;
      /**
       * Undecided items that need a look before the set can be written (M2-65): the review
       * screen's own count, from `setApproval`, so the card and the screen cannot disagree.
       */
      toLook: number;
      /** "2 Events · 1 Day", in the order the targets first appear in the Changeset. */
      summary: string;
      /** What the Source names without a Day the extraction could tell, so it proposed nothing (M2-84). */
      unplaced: number;
    };

/** What a Correction's card says came of it (M2-64). */
export type CorrectionState =
  /** No revision yet, and a Correction call on its Source started recently and has not finished. */
  | { status: "revising" }
  /**
   * No revision, and nothing still running: the call failed, timed out, hit the cap or lost a race.
   * Left out of every later revision, because "every Correction so far" is the chain of revisions
   * and this one made none (PR #87's review, deferred to this slice). Said, so the card never
   * implies it was applied.
   */
  | { status: "not-applied" }
  /** Its revision is the version waiting for a decision, so it can still be undone. */
  | { status: "live"; changesetId: string }
  /** Its revision was taken back with Undo. */
  | { status: "undone" }
  /** It made a revision that has since been revised again, approved or discarded. */
  | { status: "applied"; changesetId: string };

/** A Source the reader dropped in, drawn as the card for its Changeset (M2-63). */
export type SourceCard = {
  kind: "source";
  /** The message's id, which is what deleting a card deletes. */
  id: string;
  createdAt: string;
  source: {
    id: string;
    kind: SourceKind;
    /** The filename or subject for a file, null for text. */
    label: string | null;
    /** The opening of a text Source, for the card; null for a file. */
    preview: string | null;
  } | null;
  changeset: CardChangeset;
};

/** A Correction the reader made to one of their cards (M2-64). */
export type CorrectionCard = {
  kind: "correction";
  id: string;
  createdAt: string;
  /**
   * What they typed and what came of it, or both null when the Correction is no longer readable
   * (they stopped being a tour admin; `correction_select_admin`).
   */
  content: string | null;
  state: CorrectionState | null;
};

/** A question the app asked about a message it could not sort (ADR 0008). */
export type ClarificationCard = {
  kind: "clarification";
  id: string;
  createdAt: string;
  /** The reader's message, not yet sent anywhere. */
  content: string;
  /**
   * The card the message might correct, or null when none was named above the input and the
   * question is between a question about the Tour and a new Source (#35's second slice).
   */
  aboutId: string | null;
  /** Typed replies that matched no reading, each of which cost a call (`afterUnmatched`). */
  typedAnswers: number;
};

/**
 * A question the reader asked about the Tour, with the answer they were given (M2-68, ADR 0006).
 * Written once, with its answer, so there is no state in which it is waiting.
 */
export type QuestionCard = {
  kind: "question";
  id: string;
  createdAt: string;
  /** What they asked. */
  content: string;
  answer: string;
  answeredAs: AnsweredAs;
  /** The records the answer came from, labelled as they were when it was answered. */
  cites: Cite[];
};

export type ThreadCard = SourceCard | CorrectionCard | ClarificationCard | QuestionCard;

export type Thread = {
  cards: ThreadCard[];
  /** True when there were more than `THREAD_LIMIT`, so the oldest are not on screen. */
  older: boolean;
};

type Row = {
  id: string;
  created_at: string;
  kind: Database["public"]["Enums"]["thread_message_kind"];
  content: string | null;
  about_message_id: string | null;
  typed_answers: number;
  answer: string | null;
  answered_as: string | null;
  cites: unknown;
  correction: {
    id: string;
    content: string;
    created_at: string;
    changeset: { id: string; status: ChangesetStatus }[] | null;
    source: { model_call: { purpose: string; status: string; created_at: string }[] | null } | null;
  } | null;
  source: {
    id: string;
    kind: SourceKind;
    label: string | null;
    content: string | null;
    created_at: string;
    changeset:
      | {
          id: string;
          status: ChangesetStatus;
          created_at: string;
          unplaced: string[];
          changeset_item: { status: string; target: ChangesetTarget }[] | null;
        }[]
      | null;
    model_call: { purpose: string; status: string; created_at: string }[] | null;
  } | null;
};

/**
 * How long a `started` extraction counts as still running. The card is written when the Source is,
 * before the call, so a card with no Changeset is either being read or was not read, and the
 * meter's `started` row is what tells them apart (M2-66 reserves it before the call and finishes it
 * after, whatever happened). Bounded, because a function the platform killed never finishes its
 * row: past the 120-second deadline in `src/app/chat/actions.ts` plus a margin, a `started` row is
 * one that will not finish, and the card says not read. Found by PR #85's review, which caught the
 * first version telling a reader to resend a Source that was still being read.
 */
const READING_FOR_AT_MOST_MS = 180_000;

/** How much of a text Source a card shows. The card clamps it to three lines as well. */
const PREVIEW_CHARACTERS = 280;

export async function readThread(
  supabase: SupabaseClient<Database>,
  tourId: string,
  now: Date,
): Promise<Thread | null> {
  /*
   * **The window counts Source cards, and everything since the oldest of them is read on top**
   * (PR #88's review). Counted over every kind, twenty Corrections or questions on one card pushed a
   * pending card off the screen and out of the chip, and an open question about it out of reach of
   * the reply that answered it. A Correction or a question is about a card at or after its own
   * time, so reading the other kinds from the oldest Source card shown on is what keeps each one
   * beside the card it is about.
   */
  const sources = await supabase
    .from("thread_message")
    .select(THREAD_COLUMNS)
    .eq("tour_id", tourId)
    .eq("kind", "source")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    // One more than is shown, so "there are older ones" is something this knows.
    .limit(THREAD_LIMIT + 1);

  if (sources.error) {
    // Null rather than an empty Thread, so the screen can say it could not read one instead of
    // drawing a Thread with nothing in it over a reader who has ten cards.
    console.error("[thread] could not read the thread", sources.error.code, sources.error.message);
    return null;
  }

  const shown = ((sources.data ?? []) as unknown as Row[]).slice(0, THREAD_LIMIT);
  const older = (sources.data ?? []).length > THREAD_LIMIT;
  const oldest = older ? shown[shown.length - 1]?.created_at : undefined;

  let others = supabase
    .from("thread_message")
    .select(THREAD_COLUMNS)
    .eq("tour_id", tourId)
    .in("kind", ["correction", "clarification"]);
  if (oldest !== undefined) others = others.gte("created_at", oldest);

  /*
   * **Questions have a window of their own** (M2-68). A question is about no card, so the reasoning
   * above does not hold for it, and a crew member has no Source cards at all: with no oldest card to
   * read from, every question they ever asked would come back on every render. So the newest
   * `THREAD_LIMIT` questions, and "older" when there are more.
   */
  const questions = supabase
    .from("thread_message")
    .select(THREAD_COLUMNS)
    .eq("tour_id", tourId)
    .eq("kind", "question")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(THREAD_LIMIT + 1);

  const [rest, asked] = await Promise.all([others, questions]);

  for (const result of [rest, asked]) {
    if (result.error) {
      console.error("[thread] could not read the thread", result.error.code, result.error.message);
      return null;
    }
  }

  const askedRows = (asked.data ?? []) as unknown as Row[];

  const rows = [
    ...shown,
    ...((rest.data ?? []) as unknown as Row[]),
    ...askedRows.slice(0, THREAD_LIMIT),
  ].sort((a, b) =>
    a.created_at === b.created_at ? a.id.localeCompare(b.id) : a.created_at < b.created_at ? -1 : 1,
  );

  return {
    older: older || askedRows.length > THREAD_LIMIT,
    cards: rows.map((row) => cardOf(row, now)),
  };
}

function cardOf(row: Row, now: Date): ThreadCard {
  if (row.kind === "correction") return correctionCardOf(row, now);

  if (row.kind === "question") {
    return {
      kind: "question",
      id: row.id,
      createdAt: row.created_at,
      // All three not null for this kind, by the `…_matches_kind` checks (M2-68).
      content: row.content ?? "",
      answer: row.answer ?? "",
      answeredAs: answeredAsOf(row.answered_as),
      cites: citesOf(row.cites),
    };
  }

  if (row.kind === "clarification") {
    return {
      kind: "clarification",
      id: row.id,
      createdAt: row.created_at,
      // Not null for this kind, by `thread_message_content_matches_kind`. The card it is about may
      // be: since #35's second slice a message with no card named can be asked about too.
      content: row.content ?? "",
      aboutId: row.about_message_id,
      typedAnswers: row.typed_answers,
    };
  }

  const source = row.source;

  return {
    kind: "source",
    id: row.id,
    createdAt: row.created_at,
    source: source && {
      id: source.id,
      kind: source.kind,
      label: source.label,
      preview: source.content === null ? null : previewOf(source.content),
    },
    changeset:
      source === null
        ? // Unreadable: the Source policy hid it, and with it anything that could say what happened.
          // The card draws no state line for this case, so this value is never shown.
          { status: "not-read" }
        : changesetOf(source.changeset ?? [], readingNow(source.model_call ?? [], now)),
  };
}

/**
 * The newest live Changeset is the card's. A Source can have several (`changeset` has no unique
 * key on `source_id`, M2-01: a retry or an eval replay writes a new one), and the newest is what the
 * reader last asked for. A version a Correction replaced is not live, and nor is a revision that was
 * undone, which is what puts the version before it back on the card (M2-64).
 */
function changesetOf(
  changesets: NonNullable<NonNullable<Row["source"]>["changeset"]>,
  reading: boolean,
): CardChangeset {
  const newest = changesets
    .filter(isLive)
    .reduce<((typeof changesets)[number] & { status: LiveStatus }) | null>(
      (best, each) => (best === null || each.created_at > best.created_at ? each : best),
      null,
    );

  if (newest === null) {
    return { status: reading ? "reading" : "not-read" };
  }

  const items = newest.changeset_item ?? [];

  return {
    status: newest.status,
    id: newest.id,
    items: items.length,
    undecided: items.filter((item) => item.status === "proposed").length,
    toLook: setApproval(items as LookItem[]).toLook,
    summary: summaryOf(items.map((item) => item.target)),
    unplaced: newest.unplaced.length,
  };
}

/** Whether an extraction of this Source started recently and has not finished. */
function readingNow(
  calls: NonNullable<NonNullable<Row["source"]>["model_call"]>,
  now: Date,
): boolean {
  return runningSince(calls, "extraction", null, now);
}

/**
 * Whether a call of this purpose started recently and has not finished. Only `extraction` makes a
 * Source's card "Reading", and only `correction` makes a Correction's card "Revising": a sort has no
 * Source (`begin_model_call` writes it with none), and a Correction call must not show its Source as
 * being read for the first time.
 */
function runningSince(
  calls: { purpose: string; status: string; created_at: string }[],
  purpose: "extraction" | "correction",
  since: string | null,
  now: Date,
): boolean {
  return calls.some(
    (call) =>
      call.purpose === purpose &&
      call.status === "started" &&
      (since === null || call.created_at >= since) &&
      now.getTime() - new Date(call.created_at).getTime() < READING_FOR_AT_MOST_MS,
  );
}

/**
 * A Correction's card. Its revision is the one Changeset naming it that was not undone (the partial
 * unique index `changeset_correction_id_live_key` allows one), or an undone one if that is all
 * there is.
 *
 * "Revising" is read off the Source's `correction` calls, which carry no Correction id, so it is
 * any such call started since this Correction was. Two Corrections in flight on one Source at once
 * would both read as revising until the calls finished; only one of them can then make a revision.
 */
function correctionCardOf(row: Row, now: Date): CorrectionCard {
  const correction = row.correction;
  const base = { kind: "correction" as const, id: row.id, createdAt: row.created_at };

  if (correction === null) {
    return { ...base, content: null, state: null };
  }

  const revisions = correction.changeset ?? [];
  const live = revisions.find((each) => each.status !== "undone");

  const state: CorrectionState = live
    ? live.status === "proposed"
      ? { status: "live", changesetId: live.id }
      : { status: "applied", changesetId: live.id }
    : revisions.length > 0
      ? { status: "undone" }
      : runningSince(correction.source?.model_call ?? [], "correction", correction.created_at, now)
        ? { status: "revising" }
        : { status: "not-applied" };

  return { ...base, content: correction.content, state };
}

/** "2 Events · 1 Day", counted per target in the order each first appears. */
export function summaryOf(targets: ChangesetTarget[]): string {
  const counts = new Map<ChangesetTarget, number>();

  for (const target of targets) {
    counts.set(target, (counts.get(target) ?? 0) + 1);
  }

  return [...counts].map(([target, n]) => `${n} ${plural(TARGET_NOUN[target], n)}`).join(" · ");
}

/**
 * The nouns in `TARGET_NOUN` take an "s", with two exceptions: Travel is a mass noun, and the
 * plural of Person is People, as CONTEXT.md writes it.
 */
function plural(noun: string, n: number): string {
  if (n === 1 || noun === "Travel") return noun;
  if (noun === "Person") return "People";
  return `${noun}s`;
}

/** The opening of the text, whitespace collapsed, cut at a word with an ellipsis. */
function previewOf(content: string): string {
  const flat = content.replace(/\s+/g, " ").trim();

  if (flat.length <= PREVIEW_CHARACTERS) return flat;

  const cut = flat.slice(0, PREVIEW_CHARACTERS);
  const space = cut.lastIndexOf(" ");

  return `${space > PREVIEW_CHARACTERS / 2 ? cut.slice(0, space) : cut}…`;
}

/**
 * Which card a reply would revise (docs/adr/0006, ADR 0008): the one the reader picked if it is
 * still pending, otherwise the most recent pending card, otherwise none.
 *
 * Built in M2-63 and not yet drawn, by the owner's decision (2026-12-17): until a reply can revise a
 * card (M2-64, #31), everything typed is a new Source, and a chip naming a card would say the box
 * does something it does not. #31 draws it.
 */
export function revisionTarget(cards: ThreadCard[], pickedId: string | null): SourceCard | null {
  const pending = pendingCards(cards);

  return pending.find((card) => card.id === pickedId) ?? pending[pending.length - 1] ?? null;
}

/** The reader's cards whose Changeset is waiting for a decision, oldest first. */
export function pendingCards(cards: ThreadCard[]): SourceCard[] {
  return cards.filter(
    (card): card is SourceCard =>
      card.kind === "source" && card.source !== null && card.changeset.status === "proposed",
  );
}

/**
 * A card as the sorter is shown it (`SortCard` in `sort.ts`): what the reader sees on it. Null for
 * a card that is not pending, which the sorter is never asked about.
 */
export function sortCardOf(card: SourceCard): SortCard | null {
  if (card.source === null || card.changeset.status !== "proposed") return null;

  return {
    label: card.source.label,
    preview: card.source.preview,
    summary: card.changeset.summary,
  };
}

/**
 * The open clarifying question a typed message answers: the newest one still taking typed answers,
 * about a card still pending, or about none while none is pending.
 * One that has had `TYPED_ANSWERS_PER_QUESTION` unmatched replies takes only its buttons, so a
 * message typed after that is a new message and is sorted as one (ADR 0008).
 */
export function openQuestion(cards: ThreadCard[]): ClarificationCard | null {
  const pending = new Set(pendingCards(cards).map((card) => card.id));

  for (let i = cards.length - 1; i >= 0; i--) {
    const card = cards[i];
    if (
      card.kind === "clarification" &&
      afterUnmatched(card.typedAnswers) === "ask-again" &&
      // A question about a card that stopped waiting has nothing left to choose between, so it
      // does not capture what is typed next; its card offers the readings still open (PR #88).
      // One asked with no card named takes typed replies only while there is still none: once a
      // card is pending, the box names it and what is typed is aimed there, and nothing else would
      // ever retire the question (PR #97's review). Its buttons still answer it.
      (card.aboutId === null ? pending.size === 0 : pending.has(card.aboutId))
    ) {
      return card;
    }
  }
  return null;
}

/** `answered_as`, which `thread_message_answered_as_check` holds to these three. */
function answeredAsOf(value: string | null): AnsweredAs {
  return value === "answer" || value === "instruction" ? value : "not_on_tour";
}

/**
 * `cites`, read defensively: the asker's own session wrote it (the migration says why that is
 * accepted), so a row shaped otherwise is drawn with the entries that are well formed. An `href`
 * that is not one of this app's Day Sheets is dropped rather than linked.
 */
export function citesOf(value: unknown): Cite[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((each): Cite[] => {
    if (typeof each !== "object" || each === null) return [];
    const { label, href } = each as { label?: unknown; href?: unknown };
    if (typeof label !== "string" || label === "") return [];
    return [
      {
        label,
        href: typeof href === "string" && /^\/day\/[0-9a-f-]{36}$/.test(href) ? href : null,
      },
    ];
  });
}
