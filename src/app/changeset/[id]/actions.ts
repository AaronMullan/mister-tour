"use server";

import type { PostgrestError } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";

import { requireSignedInPerson, type SignedInPerson } from "@/lib/auth/person";
import { CHANGESET_ITEM_STATUSES, type ChangesetItemStatus } from "@/lib/supabase/types";
import { type ReviewItem, setApproval } from "@/lib/tour/changeset-review";

import type { WriteState } from "./write-state";

/**
 * What this screen writes: a decision on one item, a decision on the rest, and the apply (M2-05,
 * M2-06), which since M2-65 approves the set as it writes.
 *
 * **The first two do not touch the tour and the third is the only thing in the app that does.** A
 * decision moves `changeset_item.status` and nothing else; `applied_at` and `applied_id` are set by
 * `public.apply_changeset` and by nothing else, and
 * `changeset_item_applied_only_when_approved` is the database holding the order of the two. That is
 * ADR 0003's central sentence, and it is why approving stayed this small: approving is a note about
 * a proposal, not the write it proposes.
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
const NOT_WRITTEN =
  "Nothing was written. The changeset may have been changed since you loaded it, or this tour may not be yours to write to — reload to see where it stands.";

/**
 * The marker `apply_changeset` puts on the refusals it means for a person to read.
 *
 * It is in the migration too and the two have to agree, which is not a shape this repo likes — but
 * the alternative was worse. See the constant beside the raises: the sqlstates do not discriminate,
 * because `23503` is raised deliberately by the function's own forward-reference check and by a
 * real foreign key on the write two lines later, and nothing in a `PostgrestError` tells those
 * apart. So the database says which of its sentences are addressed to the reader, and this is the
 * word it says it in.
 */
const READER = "safe to show the reader";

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

    /*
     * Two codes rather than one, and the second arrived with M2-06. `42501` is RLS refusing
     * outright. `23514` is a CHECK, and there is exactly one this form can reach:
     * `changeset_item_applied_only_when_approved`, when a stale tab presses UNDO on an item that
     * has since been written. Both mean "this will not succeed however many times you press it",
     * which is what separates refused from failed here and in the day editor — and `REFUSED`'s
     * "reload to see where it stands" is the recovery in both cases, where `FAILED`'s "check your
     * signal" is not.
     */
    const refused = error.code === "42501" || error.code === "23514";

    return {
      status: refused ? "refused" : "failed",
      message: refused ? REFUSED : FAILED,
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
 * **Nothing here refuses to decide an item that has already been applied, and the database is why.**
 * An applied item moved back to `proposed` violates `changeset_item_applied_only_when_approved`,
 * which is a CHECK and fires for every writer rather than for this form. M2-05 recorded that as
 * M2-06's to arrange and this is the arrangement: no second rule in this file.
 *
 * The screen stops drawing UNDO once the Changeset is applied, so this is not somewhere a reader
 * arrives — a stale tab is. Since M2-64 `changeset_item_update_admin` admits an item only while its
 * Changeset is `proposed`, so that tab's write matches no row and `write` answers refused, as it
 * does for a version a Correction has replaced; the CHECK's `23514` is the second line behind it.
 * Measured in `rls.sql` ("admin decides an item on a superseded version", 0 rows).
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

/**
 * WRITE N CHANGES — the footer button, and the only thing in this app that writes an approved
 * proposal to the tour (M2-06). Since M2-65 it approves the set as it writes.
 *
 * **What it approves.** Every undecided item that does not need a look, which is `setApproval`'s
 * `routine` in `src/lib/tour/changeset-review.ts`. Items that need a look are decided one by one,
 * and while any is undecided `apply_changeset` refuses and nothing is approved or written. So the
 * must-look rule is enforced here, against items read back under RLS, and not by which buttons the
 * screen draws: a POST naming a must-look item's id does not approve it.
 *
 * **The form names the items too, and only those are approved.** The reader approves what they saw.
 * If another tab put a rejected item back to undecided since this one loaded, it is not on the form,
 * so it stays undecided and the write is refused with the database's sentence about it, rather than
 * approving something this reader saw as rejected.
 *
 * **One transaction, in `public.approve_and_apply_changeset`**, so a refused write approves nothing:
 * the reader is looking at the screen they pressed the button on, and an error should not change it.
 * Its migration says why this is not two requests.
 *
 * **This does not use `write` above**, and the difference is what the two are listening for. A
 * decision is an `UPDATE` that RLS can refuse by matching zero rows and reporting success, so that
 * helper counts rows. An apply refuses by raising, with a sentence written for whoever pressed the
 * button — "Item 4 edits a day that has been deleted since it was proposed" says which item to
 * reject, and no row count could. Those sentences are shown as they arrive; anything else gets
 * `NOT_WRITTEN`, because a Postgres message about a value is addressed to nobody.
 *
 * **The whole tree is revalidated and not just this route.** An apply writes Days, Events, Travel,
 * bookings, Venues and People — the Tour view and every Day Sheet render those, and the reader's
 * next move after writing is to go and look at one.
 */
export async function applyChangeset(
  _previous: WriteState,
  formData: FormData,
): Promise<WriteState> {
  const changesetId = field(formData, "changeset_id");

  if (!changesetId) {
    return { status: "failed", message: FAILED };
  }

  const who = await requireSignedInPerson();

  if (!who) {
    return { status: "refused", message: REFUSED };
  }

  const seen = new Set(
    formData.getAll("item_id").filter((value): value is string => typeof value === "string"),
  );

  /*
   * The items as they stand, read under RLS. A reader who may not review this Changeset reads no
   * items, approves nothing, and is then refused by `apply_changeset`'s own read, so there is no
   * separate check here. A failed read is not treated as "no items": that would write the
   * Changeset with only what was already approved.
   */
  const { data: items, error: readError } = await who.supabase
    .from("changeset_item")
    .select("id, sort_order, operation, target, target_id, proposed, status, applied_at, unsure")
    .eq("changeset_id", changesetId);

  if (readError) {
    console.error("[changeset] could not read items to apply", readError.code, readError.message);
    return { status: "failed", message: FAILED };
  }

  const routine = setApproval((items ?? []) as ReviewItem[]).routine.filter((id) => seen.has(id));

  const { error } = await who.supabase.rpc("approve_and_apply_changeset", {
    p_changeset_id: changesetId,
    p_item_ids: routine,
  });

  if (error) {
    console.error("[changeset] apply failed", error.code, error.message);

    /*
     * Refused and failed, told apart the way `write` above tells them apart and the day editor
     * does — the first version of this collapsed everything into refused, so a statement timeout
     * or a dropped connection told the reader to reload and see where it stands rather than to try
     * again, which is the one thing that would have worked. Raised by PR #49's review.
     *
     * A refusal the function raised on purpose is refused by definition: it carries `READER` and a
     * sentence naming what to do. `42501` is RLS; `23514` is a CHECK; `23502` is a NOT NULL, which a
     * Day created with no zone reaches since M2-58 dropped `day.timezone`'s default (PR #21's
     * review). A retry cannot succeed for any of them. Everything else — no code at
     * all is the shape a transport failure takes — is failed.
     */
    const refused =
      error.hint === READER ||
      error.code === "42501" ||
      error.code === "23514" ||
      error.code === "23502";

    return {
      status: refused ? "refused" : "failed",
      message: error.hint === READER ? error.message : refused ? NOT_WRITTEN : FAILED,
    };
  }

  revalidatePath("/", "layout");

  return { status: "saved", at: new Date().toISOString() };
}
