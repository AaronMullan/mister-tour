"use client";

import { useActionState } from "react";

import { cn } from "@/lib/cn";
import type { ChangesetItemStatus } from "@/lib/supabase/types";

import { CheckIcon } from "../../icons";
import { applyChangeset, decideItem, rejectRemaining } from "./actions";
import { IDLE, type WriteState } from "./write-state";

/**
 * APPROVE / REJECT on one proposed item, and the APPROVED · UNDO pair it becomes (M2-05) —
 * `design/Changeset.dc.html`.
 *
 * **A form per button rather than one form with a select**, the same shape as the day editor's day
 * type chips: a submit button carrying its own value is an ordinary post and works before
 * hydration. This screen is read at a load-in on the same connections the rest of the app is, and
 * a decision that needs JavaScript to be recorded is a decision that is not recorded.
 *
 * **There is no "saved" receipt and that is deliberate**, unlike every other write in this app. The
 * day editor prints `● saved 11:04` because a typed field looks identical before and after it is
 * written. Here the button *is* the receipt — APPROVE becomes APPROVED — so a stamp beside it
 * would be a second, weaker way of saying the same thing. What does need saying is the failure,
 * which the artboard has no state for and which is the only thing rendered below.
 */

/** Every class chosen once per branch, from a table — `cn` joins and does not resolve conflicts. */
const BUTTON = {
  quiet:
    "font-label border-rule text-dim text-13 tracking-16 flex h-8 cursor-pointer items-center justify-center border px-4 uppercase",
  strong:
    "font-label border-rule text-ink text-13 tracking-16 flex h-8 cursor-pointer items-center justify-center border px-4 font-semibold uppercase",
  approved:
    "font-label bg-green text-ground text-13 tracking-16 flex h-8 items-center justify-center gap-1.5 px-4 font-bold uppercase",
  rejected:
    "font-label border-rule text-faint text-13 tracking-16 flex h-8 items-center justify-center border px-4 uppercase",
  write:
    "font-label bg-orange text-ground text-15 tracking-20 h-touch flex cursor-pointer items-center justify-center px-6.5 font-bold uppercase",
} as const;

export function ItemDecision({
  changesetId,
  itemId,
  status,
  decidable,
}: {
  changesetId: string;
  itemId: string;
  status: ChangesetItemStatus;
  decidable: boolean;
}) {
  const [state, formAction, pending] = useActionState(decideItem, IDLE);

  /*
   * The decided states show what was decided and one way back, which is the artboard exactly. The
   * standing decision is drawn as a `<span>` and not as a disabled button: pressing it would post
   * the value the row already holds, and the only thing that would achieve is asking RLS a
   * question whose answer this page already has.
   *
   * **`decidable` is false once the Changeset stops being `proposed`** — applied, discarded, or
   * since M2-64 replaced by a revision or undone, all for the same reason: this version's queue is
   * closed and its decisions are history.
   * `changeset_item_applied_only_when_approved` refuses an applied item moved back to `proposed`,
   * so UNDO on one would be a button whose only outcome is an error — the same call M1c-07 made on ADD DAY and M2-05 made on WRITE N CHANGES, from the
   * other end of this task.
   */
  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex gap-2">
        {status === "approved" && (
          <span className={BUTTON.approved}>
            <CheckIcon size={12} />
            Approved
          </span>
        )}

        {status === "rejected" && <span className={BUTTON.rejected}>Rejected</span>}

        {!decidable ? null : status === "proposed" ? (
          <>
            <Decide
              action={formAction}
              changesetId={changesetId}
              itemId={itemId}
              status="approved"
              label="Approve"
              className={BUTTON.strong}
              pending={pending}
            />
            <Decide
              action={formAction}
              changesetId={changesetId}
              itemId={itemId}
              status="rejected"
              label="Reject"
              className={BUTTON.quiet}
              pending={pending}
            />
          </>
        ) : (
          <Decide
            action={formAction}
            changesetId={changesetId}
            itemId={itemId}
            status="proposed"
            label="Undo"
            className={BUTTON.quiet}
            pending={pending}
          />
        )}
      </div>

      <Failure state={state} />
    </div>
  );
}

function Decide({
  action,
  changesetId,
  itemId,
  status,
  label,
  className,
  pending,
}: {
  action: (formData: FormData) => void;
  changesetId: string;
  itemId: string;
  status: ChangesetItemStatus;
  label: string;
  className: string;
  pending: boolean;
}) {
  return (
    <form action={action}>
      <input type="hidden" name="changeset_id" value={changesetId} />
      <input type="hidden" name="item_id" value={itemId} />
      <input type="hidden" name="status" value={status} />
      <button type="submit" disabled={pending} className={cn(className, pending && "opacity-60")}>
        {label}
      </button>
    </form>
  );
}

/**
 * REJECT ALL, in the header — and it rejects only what is still undecided. See `rejectRemaining`
 * for why: a reader pressing it means "I am done with the rest of this", not "discard the
 * approvals I have already made".
 *
 * Drawn only when something is undecided, so the count in the label is always the number of items
 * that will actually move. The artboard's bare REJECT ALL would be a lie on a queue where three of
 * four are already decided.
 */
export function RejectRemaining({
  changesetId,
  undecided,
}: {
  changesetId: string;
  undecided: number;
}) {
  const [state, formAction, pending] = useActionState(rejectRemaining, IDLE);

  if (undecided === 0) {
    return null;
  }

  return (
    <div className="flex flex-col items-end gap-1.5">
      <form action={formAction}>
        <input type="hidden" name="changeset_id" value={changesetId} />
        <button
          type="submit"
          disabled={pending}
          className={cn(
            "font-label text-dim text-13 tracking-16 cursor-pointer uppercase",
            pending && "opacity-60",
          )}
        >
          Reject the remaining {undecided}
        </button>
      </form>

      <Failure state={state} />
    </div>
  );
}

/**
 * Refused and failed are told apart because the recovery differs — a refusal never succeeds
 * however many times it is pressed, and a transport failure usually does on the next try
 * (docs/adr/0004, and `src/components/save-state.tsx` records the same reasoning).
 */
function Failure({ state }: { state: WriteState }) {
  if (state.status !== "refused" && state.status !== "failed") {
    return null;
  }

  return (
    <p
      role="alert"
      className={cn(
        "text-13 max-w-100 text-pretty",
        state.status === "refused" ? "text-unresolved" : "text-ink-soft",
      )}
    >
      {state.message}
    </p>
  );
}

/**
 * WRITE N CHANGES — the artboard's footer button (M2-06).
 *
 * **Drawn only when pressing it would write something**, which is three conditions and not one.
 * The Changeset has to still be `proposed`; nothing may be undecided, because
 * `public.apply_changeset` writes every approved item and closes the Changeset, so an undecided
 * item left behind would be a proposal nobody can ever reach again; and at least one item has to be
 * approved, because a Changeset that was read and turned down entirely is not an apply. Each of
 * those is a refusal in the function as well — this is the screen agreeing with it rather than the
 * screen deciding it, and a stale tab still gets the sentence from the database.
 *
 * The three sentences below are what stands where the button is not. M2-05 left the footer saying
 * applying was not built; the same reasoning says what *is* missing now, since a reader who has
 * approved three of nine and sees no button needs to know it is the other six stopping them.
 *
 * **The count is of approved items and not of `WRITE 3 CHANGES` in the artboard's sense**, which is
 * the same number by the time the button is drawn: nothing is undecided, so approved plus rejected
 * is the whole queue.
 */
export function ApplyChangeset({
  changesetId,
  approved,
  undecided,
}: {
  changesetId: string;
  approved: number;
  undecided: number;
}) {
  const [state, formAction, pending] = useActionState(applyChangeset, IDLE);

  if (undecided > 0) {
    return (
      <p className="text-dim text-13 max-w-150 text-pretty">
        {undecided === 1 ? "One item is" : `${undecided} items are`} still undecided. Writing takes
        every approved item at once and closes this changeset, so the rest have to be decided first.
      </p>
    );
  }

  if (approved === 0) {
    return (
      <p className="text-dim text-13 max-w-150 text-pretty">
        Nothing here was approved, so there is nothing to write.
      </p>
    );
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <form action={formAction}>
        <input type="hidden" name="changeset_id" value={changesetId} />
        <button
          type="submit"
          disabled={pending}
          className={cn(BUTTON.write, pending && "opacity-60")}
        >
          {pending ? "Writing…" : `Write ${approved === 1 ? "1 change" : `${approved} changes`}`}
        </button>
      </form>

      <Failure state={state} />
    </div>
  );
}
