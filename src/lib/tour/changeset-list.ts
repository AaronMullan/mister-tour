import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

/**
 * The proposals on this Tour that nobody has finished deciding (M2-07).
 *
 * **Why this exists at all, since no artboard draws it.** M2-05 shipped `/changeset/[id]`
 * reachable by URL and nothing else, and left "how anybody gets here" to this task in as many
 * words. Answering it with the redirect after a paste alone would leave one real hole: a Changeset
 * is decided item by item, over minutes, and a tour manager who approves three of nine and then
 * gets a phone call has no way back to the other six — the decisions are written, the queue is
 * still open, and the only route to it was a URL in a tab they closed. Applying requires every item
 * decided (M2-06), so an abandoned queue stays abandoned.
 *
 * So this is deliberately not a Sources inbox. That is `src/lib/tour/source-list.ts` and `/sources`,
 * which M2-02 built once it had the bucket, the signed reads and the per-Source delete to hang on
 * it. This is the shortest list that closes that hole: what is still open, newest first.
 *
 * **`status = 'proposed'` and nothing else.** An applied Changeset is a record rather than a task —
 * the review screen still renders it, and a link to it belongs on whatever eventually shows a
 * record's provenance, not on the box you paste into. A discarded one is the same. Both are
 * reachable by URL exactly as they were.
 */

/**
 * `source!inner` because the filter is on the Source's Tour, and PostgREST only applies a filter to
 * an embedded table if the embed is an inner join — a plain `source(...)` would return every
 * Changeset the reader may see with the non-matching ones' `source` set to null.
 *
 * This embed is unambiguous even though `source` and `person` reference each other (M2-01, and
 * AGENTS.md): the pair that needs a constraint name is `source`→`person`, and this is
 * `changeset`→`source`, which has exactly one foreign key.
 *
 * `changeset_item(status)` rather than an aggregate. **The reason first written here was false and
 * a review measured it**: it said PostgREST's `count` could answer only one of the two numbers this
 * list wants, and aliased embeds carry independent filters, so
 * `total:changeset_item(count),open:changeset_item(count)&open.status=eq.proposed` returns both from
 * one request and transfers no item rows at all.
 *
 * The real reason is smaller and is a preference rather than a constraint: the statuses come back as
 * data this file counts, so the rule for "undecided" is written once in TypeScript next to the type
 * that defines it, instead of as a filter string PostgREST parses. A Changeset holds items in single
 * figures (M2-04's real one has nine) and this list is capped below, so what that costs is bounded
 * by construction. If either bound stops holding, the aggregate form above is the move and it works.
 */
const OPEN_CHANGESET_COLUMNS =
  "id, created_at, source!inner(id, kind, label, tour_id), changeset_item(status)";

/**
 * The list, and whether it is all of it.
 *
 * **A cap that drops rows silently is the wrong shape here specifically**, which a review pointed
 * out and which is worse than the ordinary case for a bounded list: this list exists to rescue an
 * approver who left a queue half-decided, and `created_at desc` puts the *oldest* abandoned queue —
 * the one most likely to be forgotten — off the bottom first. So the query asks for one more than it
 * shows, and the screen says when there are older ones rather than pretending the list is complete.
 * Where they go when there are many of them is `/sources` (M2-02), which the same screen links to.
 */
export type OpenChangesets = {
  changesets: OpenChangeset[];
  /** True when the query found more than `limit`, so the list on screen is not all of them. */
  older: boolean;
};

export type OpenChangeset = {
  id: string;
  createdAt: string;
  /** What the Source was called, or null for a paste — the review screen calls that "Pasted text". */
  label: string | null;
  /**
   * Which of the three a Source is, carried for one word: the row says "pasted" for a paste and
   * "added" for a file, which is `PastedAt`'s own prop and the same call `/sources` makes. It was
   * "pasted" over every row until M2-09, including the ones naming a photograph.
   */
  kind: Database["public"]["Enums"]["source_kind"];
  items: number;
  undecided: number;
};

type Row = {
  id: string;
  created_at: string;
  source: {
    id: string;
    kind: Database["public"]["Enums"]["source_kind"];
    label: string | null;
    tour_id: string;
  };
  changeset_item: { status: Database["public"]["Enums"]["changeset_item_status"] }[] | null;
};

/**
 * Read under RLS like everything else (docs/adr/0002). `changeset_select_admin` resolves a
 * Changeset to its Source to its Tour and answers for a Tour admin only, so a member of the Tour
 * gets an empty list here rather than a forbidden error — which is why the caller draws nothing
 * rather than an error when this is empty.
 *
 * The Tour filter on top of that is not a permission check and must not be read as one. It is which
 * of *your* tours this screen is about, exactly as the Tour view's own query is.
 */
export async function openChangesets(
  supabase: SupabaseClient<Database>,
  tourId: string,
  { limit = 5 }: { limit?: number } = {},
): Promise<OpenChangesets> {
  const { data, error } = await supabase
    .from("changeset")
    .select(OPEN_CHANGESET_COLUMNS)
    .eq("status", "proposed")
    .eq("source.tour_id", tourId)
    .order("created_at", { ascending: false })
    // One more than is shown, so "there are older ones" is something this knows rather than guesses.
    .limit(limit + 1);

  if (error) {
    /*
     * An empty list and a line in the log, which is the same call `shareLinksFor` makes and carries
     * the same real cost: a blip renders "nothing open" over a Tour that has two proposals waiting.
     * It is still better than taking the paste box down over a list nobody came for — and the
     * heading below only appears when there is something under it, so a failure shows nothing at
     * all rather than asserting there is nothing.
     */
    console.error("[changeset-list] could not read open changesets", error.code, error.message);
    return { changesets: [], older: false };
  }

  const rows = (data ?? []) as unknown as Row[];

  return {
    older: rows.length > limit,
    changesets: rows.slice(0, limit).map((row) => {
      const items = row.changeset_item ?? [];

      return {
        id: row.id,
        createdAt: row.created_at,
        label: row.source.label,
        kind: row.source.kind,
        items: items.length,
        undecided: items.filter((item) => item.status === "proposed").length,
      };
    }),
  };
}
