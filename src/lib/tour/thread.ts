import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

import { TARGET_NOUN } from "./changeset-review";

/**
 * The reader's Thread on one Tour (M2-63, docs/adr/0006): the cards for the Sources they dropped in,
 * oldest first, so the newest sits above the box as it does in any chat.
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
 * from it (AGENTS.md). `thread_message` reaches `source` through one foreign key, so the embed needs
 * no hint, and `source` reaches `changeset` through one too.
 */
// prettier-ignore
const THREAD_COLUMNS = "id, created_at, source(id, kind, label, content, created_at, changeset(id, status, created_at, changeset_item(status, target)), model_call(purpose, status, created_at))";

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
      /**
       * Items nobody has approved or rejected yet. This is what "needs a look" means until M2-65
       * (#32) gives it a fixed list of fields; then the number narrows to those.
       */
      undecided: number;
      /** "2 Events · 1 Day", in the order the targets first appear in the Changeset. */
      summary: string;
    };

export type ThreadCard = {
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

export type Thread = {
  cards: ThreadCard[];
  /** True when there were more than `THREAD_LIMIT`, so the oldest are not on screen. */
  older: boolean;
};

type Row = {
  id: string;
  created_at: string;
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
  const { data, error } = await supabase
    .from("thread_message")
    .select(THREAD_COLUMNS)
    .eq("tour_id", tourId)
    // Sources only, until the slice of M2-64 (#31) that draws a Correction in the Thread. A
    // Correction's message has no Source, and this reader would draw it as an unreadable one.
    .eq("kind", "source")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    // One more than is shown, so "there are older ones" is something this knows.
    .limit(THREAD_LIMIT + 1);

  if (error) {
    // Null rather than an empty Thread, so the screen can say it could not read one instead of
    // drawing a Thread with nothing in it over a reader who has ten cards.
    console.error("[thread] could not read the thread", error.code, error.message);
    return null;
  }

  const rows = (data ?? []) as unknown as Row[];

  return {
    older: rows.length > THREAD_LIMIT,
    cards: rows
      .slice(0, THREAD_LIMIT)
      .reverse()
      .map((row) => cardOf(row, now)),
  };
}

function cardOf(row: Row, now: Date): ThreadCard {
  const source = row.source;

  return {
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
    summary: summaryOf(items.map((item) => item.target)),
  };
}

/** Whether an extraction of this Source started recently and has not finished. */
function readingNow(
  calls: NonNullable<NonNullable<Row["source"]>["model_call"]>,
  now: Date,
): boolean {
  return calls.some(
    (call) =>
      call.purpose === "extraction" &&
      call.status === "started" &&
      now.getTime() - new Date(call.created_at).getTime() < READING_FOR_AT_MOST_MS,
  );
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
export function revisionTarget(cards: ThreadCard[], pickedId: string | null): ThreadCard | null {
  const pending = cards.filter((card) => card.changeset.status === "proposed");

  return pending.find((card) => card.id === pickedId) ?? pending[pending.length - 1] ?? null;
}
