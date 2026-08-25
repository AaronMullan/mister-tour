"use server";

import type { PostgrestError } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";

import { requireSignedInPerson, type SignedInPerson } from "@/lib/auth/person";
import { CHANGESET_ITEM_STATUSES, type ChangesetItemStatus } from "@/lib/supabase/types";

import type { WriteState } from "./write-state";

/**
 * The two decisions this screen writes: approve one item, reject one item (M2-05).
 *
 * **Nothing here writes to the tour.** A decision moves `changeset_item.status` and nothing else —
 * `applied_at` and `applied_id` are M2-06's to set, and `changeset_item_applied_only_when_approved`
 * is the database saying so. That is ADR 0003's central sentence, and it is why this file can be
 * this small: approving is a note about a proposal, not the write it proposes.
 *
 * **The `write` helper is copied in shape from `src/app/day/[id]/edit/actions.ts` and the reason is
 * the same measured one.** Postgres does not raise on an `UPDATE` no policy admits — it matches
 * zero rows and reports success, which over PostgREST is a `204 No Content` and reaches supabase-js
 * as `{ error: null }`. So `if (error)` reports a decision that never happened, for exactly the
 * reader who was not allowed to make it. Every write here asks for the rows back and counts them.
 *
 * It is deliberately not shared with the day editor's copy. That one carries `stampDay` and a
 * day-editor log prefix, and hoisting both callers into one helper would mean a parameter for
 * every difference — the shape is the thing worth repeating, not the function. If a third screen
 * writes, that is the moment to extract it.
 *
 * **A Server Function is a public endpoint**, reachable by direct POST from any route in the app —
 * `src/lib/auth/person.ts` records exactly how reachable, measured against a production build. So
 * each of these starts with `requireSignedInPerson` and validates its own input, and what the
 * Person may write is still RLS's answer: `changeset_item_update_admin` gates on
 * `can_admin_changeset`, which resolves the Changeset to its Source to its Tour. Nothing is
 * re-derived here.
 */

const REFUSED =
  "That didn't save. The changeset may have been changed since you loaded it, or this tour may not be yours to review — reload to see where it stands.";
const FAILED = "That didn't save. Check your signal and try again.";

async function write(
  run: (
    who: SignedInPerson,
  ) => PromiseLike<{ data: { id: string }[] | null; error: PostgrestError | null }>,
  { revalidate }: { revalidate: string },
): Promise<WriteState> {
  const who = await requireSignedInPerson();

  if (!who) {
    return { status: "refused", message: REFUSED };
  }

  const { data, error } = await run(who);

  if (error) {
    console.error("[changeset] write failed", error.code, error.message);
    return {
      status: error.code === "42501" ? "refused" : "failed",
      message: error.code === "42501" ? REFUSED : FAILED,
    };
  }

  if (!data || data.length === 0) {
    console.warn("[changeset] write matched no rows — RLS refused it silently");
    return { status: "refused", message: REFUSED };
  }

  revalidatePath(revalidate);

  return { status: "saved", at: new Date().toISOString() };
}

function field(formData: FormData, name: string): string | null {
  const value = formData.get(name);
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Approve, reject, or put an item back to undecided.
 *
 * One action rather than three, because the three differ only in the value written and the form
 * posts it. `CHANGESET_ITEM_STATUSES` is the generated enum (M1a-10), so a fourth status is a
 * migration and a regenerate rather than a list to remember here — and a value that is not in it is
 * refused before the request is made rather than coming back as a Postgres `22P02` the reader can
 * do nothing with.
 *
 * **Scoped to the Changeset as well as the item**, which the RLS policy does not need and this
 * does. The policy gates on `can_admin_changeset(changeset_id)`, so a caller cannot decide an item
 * on somebody else's Changeset whatever they post. What the second predicate closes is smaller and
 * free: a POST pairing a real item id with another Changeset's id would otherwise write the item
 * and revalidate the wrong page, so the screen the reader is looking at would not move.
 *
 * **Nothing here refuses to decide an item that has already been applied.** It cannot happen yet —
 * M2-06 does not exist — and when it does, the database is where that belongs: an applied item
 * moved back to `proposed` would violate `changeset_item_applied_only_when_approved`, which is a
 * CHECK and fires for every writer rather than for this form. Recorded against M2-06 rather than
 * guessed at here.
 */
export async function decideItem(_previous: WriteState, formData: FormData): Promise<WriteState> {
  const changesetId = field(formData, "changeset_id");
  const itemId = field(formData, "item_id");
  const statusValue = formData.get("status");
  const status =
    typeof statusValue === "string" &&
    (CHANGESET_ITEM_STATUSES as readonly string[]).includes(statusValue)
      ? (statusValue as ChangesetItemStatus)
      : null;

  if (!changesetId || !itemId || !status) {
    return { status: "failed", message: FAILED };
  }

  return write(
    ({ supabase }) =>
      supabase
        .from("changeset_item")
        .update({ status })
        .eq("id", itemId)
        .eq("changeset_id", changesetId)
        .select("id"),
    { revalidate: `/changeset/${changesetId}` },
  );
}

/**
 * REJECT ALL, from the artboard's header.
 *
 * Only the items still undecided, and that is the decision in this function. Rejecting everything
 * outright would silently undo approvals the reader had already made and then scrolled past —
 * "reject all" as a reader means "I am done with the rest of this", not "discard my work". An
 * approval is a decision; leaving it alone is what the button means.
 *
 * A Changeset where nothing is undecided writes nothing and answers refused rather than saved,
 * because zero rows is genuinely indistinguishable here from RLS refusing — see `write`.
 *
 * **That is reachable, and the first version of this comment said it was not.** The button is not
 * drawn when the count is zero *in the render the reader is looking at*, which is not the same
 * claim: a second tab, or a second admin working the same queue, leaves a live button over a
 * server render that has gone stale. The outcome is right anyway — `REFUSED` says the changeset
 * may have been changed since you loaded it, which is exactly what happened — but the sentence was
 * a claim about behaviour with nothing behind it, and the state it ruled out takes two tabs to
 * produce. Raised by PR #46's review.
 */
export async function rejectRemaining(
  _previous: WriteState,
  formData: FormData,
): Promise<WriteState> {
  const changesetId = field(formData, "changeset_id");

  if (!changesetId) {
    return { status: "failed", message: FAILED };
  }

  return write(
    ({ supabase }) =>
      supabase
        .from("changeset_item")
        .update({ status: "rejected" })
        .eq("changeset_id", changesetId)
        .eq("status", "proposed")
        .select("id"),
    { revalidate: `/changeset/${changesetId}` },
  );
}
