import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

import { refusalsOf } from "./changeset-review";
import { sourceFilePath } from "./upload";

/**
 * Every Source on one Tour, for the Sources inbox (M2-02).
 *
 * **Since M2-63 `/chat` is a Thread**, the reader's own Sources as cards, and no longer lists the
 * Tour's open Changesets; the paragraph below describes the list it had until then. This inbox is
 * still the only place that lists every admin's Sources on the Tour.
 *
 * **This is the screen M2-07 said it was not building.** `/chat` carries the Changesets still to
 * decide and stops there, deliberately, and its own comment points here for "where the rest live".
 * The two lists answer different questions and are not a duplication: that one is a queue of work
 * outstanding and drops everything decided; this one is the record of what has been dropped into
 * this Tour, decided or not, and is where ADR 0003's "individually deletable" is a thing somebody
 * can press.
 *
 * **Apart from `source.ts`**, as `thread.ts` is (M2-63). That file is the one place
 * that writes a Source and is a constraint on the app's shape; this is a read for one screen.
 */

/**
 * `person!source_created_by_fkey(full_name)` and not `person(full_name)`, which is PGRST201 rather
 * than a result: `source` references `person` through `created_by` and `person` references `source`
 * through `source_id`, and two relationships between one pair of tables need the constraint named
 * (M2-01, AGENTS.md). This is the exact embed M2-01's migration predicted M2-02 would want.
 *
 * `changeset(...)` needs no hint — that pair has one foreign key — and it is a plain embed rather
 * than an inner join, because a Source whose extraction never returned has no Changeset and is
 * precisely the row somebody has come here to delete (M2-07's `not-read` state writes one).
 *
 * `changeset_item(status)` rather than an aggregate, the same preference `thread.ts` has: the rule for "undecided" is written once in TypeScript beside the type that defines it.
 * The bound is the same one — items are in single figures and this list is capped below.
 */
const INBOX_COLUMNS =
  "id, kind, label, mime_type, storage_path, created_at, " +
  "person!source_created_by_fkey(full_name), " +
  "changeset(id, status, created_at, refused, unplaced, changeset_item(status))";

/**
 * How many Sources the inbox shows.
 *
 * Higher than `/chat`'s five because this is the list that one defers to, and still a cap: a Tour
 * accumulates a Source per advance and re-forwards of the same thread, so the number grows all
 * season and an unbounded `select` is how a screen dies quietly on the connection ADR 0004 is
 * about. Newest first, and the screen says when there are older ones rather than pretending the
 * list is complete — the same shape and the same reasoning as the cap on `/chat`.
 *
 * Nothing here paginates, which is a deferral rather than a decision: no artboard draws this screen
 * at all, page controls are chrome to invent, and a Tour reaching a hundred Sources is evidence to
 * build them with.
 */
export const SOURCE_INBOX_LIMIT = 100;

export type InboxChangeset = {
  id: string;
  status: Database["public"]["Enums"]["changeset_status"];
  items: number;
  undecided: number;
  /**
   * Proposals the resolver threw out before any of them became an item (M2-04). Counted through
   * `refusalsOf` rather than by reading `jsonb_array_length`, so what counts as a refusal worth
   * showing is decided once, in the function the review screen renders from.
   */
  refusals: number;
  /** What the Source names on a Day the extraction could not tell, so proposed nothing for (M2-84). */
  unplaced: number;
};

export type InboxSource = {
  id: string;
  kind: Database["public"]["Enums"]["source_kind"];
  /** The filename or subject it arrived as — null for a paste, which the screen calls "Pasted text". */
  label: string | null;
  mimeType: string | null;
  createdAt: string;
  /** Who dropped it, or null: `created_by` clears when a Person is deleted (M2-01). */
  createdBy: string | null;
  /**
   * Where the file is read back from, or null for a paste. It is this app's own route rather than a
   * signed URL (M2-08), so it is a path this function can write without a round trip and one that
   * does not expire while somebody has the page open.
   */
  fileUrl: string | null;
  changesets: InboxChangeset[];
};

export type SourceInbox = {
  sources: InboxSource[];
  /** True when the Tour has more Sources than the cap, so what is on screen is not all of them. */
  older: boolean;
};

type Row = {
  id: string;
  kind: Database["public"]["Enums"]["source_kind"];
  label: string | null;
  mime_type: string | null;
  storage_path: string | null;
  created_at: string;
  person: { full_name: string } | null;
  changeset:
    | {
        id: string;
        status: Database["public"]["Enums"]["changeset_status"];
        created_at: string;
        refused: unknown;
        unplaced: string[];
        changeset_item: { status: Database["public"]["Enums"]["changeset_item_status"] }[] | null;
      }[]
    | null;
};

/**
 * Read under RLS like everything else (docs/adr/0002). `source_select_admin` is
 * `private.is_tour_admin(tour_id)`, so a member of this Tour gets an empty list here rather than a
 * forbidden error — which is why the screen asks `canAdminTour` separately to decide what to *say*
 * about an empty one. An empty list from an admin means an empty Tour; an empty list from a member
 * means the policy answered, and those are different sentences.
 *
 * The `tour_id` filter on top of that is which of *your* tours this screen is about and is not a
 * permission check.
 */
export async function sourceInbox(
  supabase: SupabaseClient<Database>,
  tourId: string,
  { limit = SOURCE_INBOX_LIMIT }: { limit?: number } = {},
): Promise<SourceInbox> {
  const { data, error } = await supabase
    .from("source")
    .select(INBOX_COLUMNS)
    .eq("tour_id", tourId)
    .order("created_at", { ascending: false })
    .order("created_at", { referencedTable: "changeset", ascending: false })
    // One more than is shown, so "there are older ones" is something this knows rather than guesses.
    .limit(limit + 1);

  if (error) {
    console.error("[source-list] could not read the sources", error.code, error.message);
    return { sources: [], older: false };
  }

  const rows = ((data ?? []) as unknown as Row[]).slice(0, limit);

  /*
   * **No signing happens here any more, and that is the whole of M2-08's change to this file.**
   * M2-02 minted a signature per row through `createSignedUrls` — one request for the page, and a
   * batch that takes a single `download` name rather than one per path, so the filename never
   * arrived. Both of its problems are gone rather than traded: the row now points at
   * `/sources/<id>/file`, which costs no round trip at render, cannot have expired by the time
   * somebody clicks it, and puts `source.label` on the response because it signs nothing and reads
   * the row itself.
   */

  return {
    older: (data ?? []).length > limit,
    sources: rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      label: row.label,
      mimeType: row.mime_type,
      createdAt: row.created_at,
      createdBy: row.person?.full_name ?? null,
      fileUrl: row.storage_path ? sourceFilePath(row.id) : null,
      changesets: (row.changeset ?? []).map((changeset) => {
        const items = changeset.changeset_item ?? [];

        return {
          id: changeset.id,
          status: changeset.status,
          items: items.length,
          undecided: items.filter((item) => item.status === "proposed").length,
          refusals: refusalsOf(changeset.refused).length,
          unplaced: changeset.unplaced.length,
        };
      }),
    })),
  };
}

/** What the file route needs to answer with: where the object is, what it is, what to call it. */
export type SourceObject = {
  storagePath: string;
  mimeType: string | null;
  label: string | null;
};

/**
 * Three answers, because a route handler turns each of them into a different status code and
 * "this file is gone" is not a thing to say to somebody whose database round trip blipped.
 */
export type SourceObjectLookup =
  | { status: "found"; object: SourceObject }
  /** No such Source, not this reader's, or a paste — one answer on purpose, see below. */
  | { status: "missing" }
  | { status: "failed" };

/**
 * The object behind one Source, for `src/app/sources/[id]/file/route.ts` (M2-08).
 *
 * **Here rather than in `source.ts` for that file's own stated reason**: this is a read for one
 * surface, not a rule about writing. It is the second `from("source")` in this file and the fourth
 * **read** in `src/` — the grep `source.ts`'s opening comment asks for returns seven call sites, of
 * which three are `createTextSource`, `createFileSource` and `deleteSource` writing. A review
 * counted them, which is what a claim shaped like that is for.
 *
 * **Under RLS, and that is the authorization** (docs/adr/0002). `source_select_admin` is
 * `private.is_tour_admin(tour_id)`, so a member of the Tour, a reader on another Tour and a Source
 * that does not exist all arrive here as no row — one answer, deliberately, exactly as `/day/[id]`
 * collapses "not permitted" and "not there" into one 404, because a distinguishable refusal is an
 * oracle for which Sources exist. The storage read that follows is refused independently by
 * `source_objects_select_admin`, so this is not a check the route performs and then trusts.
 *
 * A text Source joins them. It has no object, so there is nothing for the route to answer with, and
 * saying "that Source is a paste" would be the oracle this paragraph is about.
 */
export async function sourceObject(
  supabase: SupabaseClient<Database>,
  sourceId: string,
): Promise<SourceObjectLookup> {
  const { data, error } = await supabase
    .from("source")
    .select("storage_path, mime_type, label")
    .eq("id", sourceId)
    .maybeSingle();

  if (error) {
    console.error("[source-list] could not read the source", error.code, error.message);

    /*
     * `22P02` is Postgres refusing `id` as a uuid, which is a request for a Source that cannot
     * exist rather than a blip — a path like `/sources/nonsense/file`. Answering `failed` there
     * would offer a retry for something that will fail identically forever.
     */
    return { status: error.code === "22P02" ? "missing" : "failed" };
  }

  if (!data?.storage_path) {
    return { status: "missing" };
  }

  return {
    status: "found",
    object: { storagePath: data.storage_path, mimeType: data.mime_type, label: data.label },
  };
}
