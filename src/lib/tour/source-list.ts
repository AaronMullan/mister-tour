import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

import { refusalsOf } from "./changeset-review";
import { SOURCE_BUCKET, SIGNED_URL_SECONDS } from "./source";

/**
 * Every Source on one Tour, for the Sources inbox (M2-02).
 *
 * **This is the screen M2-07 said it was not building.** `/chat` carries the Changesets still to
 * decide and stops there, deliberately, and its own comment points here for "where the rest live".
 * The two lists answer different questions and are not a duplication: that one is a queue of work
 * outstanding and drops everything decided; this one is the record of what has been dropped into
 * this Tour, decided or not, and is where ADR 0003's "individually deletable" is a thing somebody
 * can press.
 *
 * **Apart from `source.ts` for the same reason `changeset-list.ts` is.** That file is the one place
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
 * `changeset_item(status)` rather than an aggregate, and the same preference `changeset-list.ts`
 * records: the rule for "undecided" is written once in TypeScript beside the type that defines it.
 * The bound is the same one — items are in single figures and this list is capped below.
 */
const INBOX_COLUMNS =
  "id, kind, label, mime_type, storage_path, created_at, " +
  "person!source_created_by_fkey(full_name), " +
  "changeset(id, status, created_at, refused, changeset_item(status))";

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
   * A URL that opens the file, good for {@link SIGNED_URL_SECONDS} — null for a text Source, and
   * null when the signing failed, which the screen draws as no link rather than a broken one.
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
   * One request for every signature rather than one per row. `createSignedUrls` takes the whole
   * list and is refused per path by `source_objects_select_admin`, so a Source whose object has
   * gone missing comes back with an error beside the others' URLs instead of failing the screen.
   * Measured: a good path alongside a missing one, a cross-Tour one and a non-uuid one returns
   * per-path `error` strings with the good path still signed and no top-level error.
   *
   * **These URLs carry no filename, and the sentence here used to say they did.** A review caught
   * it: `createSignedUrls(paths, expiresIn, options?)` takes ONE `download?: string | boolean` for
   * the whole batch (`@supabase/storage-js` `StorageFileApi.ts:785`), so a per-row name is N
   * requests — which is precisely what the paragraph above rejects. Measured through this function
   * with a labelled Source: `content-disposition` came back null, so the browser names a saved file
   * after the uuid in the path.
   *
   * Left that way rather than fixed, because the row already shows `source.label` beside the link
   * and a list of ten Sources is not worth ten round trips to improve a saved filename. The
   * single-Source form that does carry the name is `signedSourceUrl`, for the screen that shows one
   * file at a time (M2-08).
   */
  const files = rows.filter((row) => row.storage_path !== null);
  const signed = new Map<string, string>();

  if (files.length > 0) {
    const { data: urls, error: signingError } = await supabase.storage
      .from(SOURCE_BUCKET)
      .createSignedUrls(
        files.map((row) => row.storage_path!),
        SIGNED_URL_SECONDS,
      );

    if (signingError) {
      console.error("[source-list] could not sign the files", signingError.message);
    }

    for (const url of urls ?? []) {
      if (url.signedUrl && url.path) {
        signed.set(url.path, url.signedUrl);
      } else if (url.error) {
        console.error("[source-list] could not sign", url.path, url.error);
      }
    }
  }

  return {
    older: (data ?? []).length > limit,
    sources: rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      label: row.label,
      mimeType: row.mime_type,
      createdAt: row.created_at,
      createdBy: row.person?.full_name ?? null,
      fileUrl: row.storage_path ? (signed.get(row.storage_path) ?? null) : null,
      changesets: (row.changeset ?? []).map((changeset) => {
        const items = changeset.changeset_item ?? [];

        return {
          id: changeset.id,
          status: changeset.status,
          items: items.length,
          undecided: items.filter((item) => item.status === "proposed").length,
          refusals: refusalsOf(changeset.refused).length,
        };
      }),
    })),
  };
}
