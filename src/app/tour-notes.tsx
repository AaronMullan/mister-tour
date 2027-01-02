"use client";

import { useActionState, useState } from "react";

import { SaveState } from "@/components/save-state";
import type { TourKind } from "@/lib/supabase/types";
import { TOUR_WORD } from "@/lib/tour/kind";

import { NoteIcon } from "./icons";
import { setTourNotes } from "./tour-actions";
import { IDLE } from "./write-state";

/**
 * The Tour's own note, on the app's front door (M2-23).
 *
 * **Not on `design/TourView.dc.html`, and here anyway — which is a deviation, so it is stated**,
 * the way `day-notes.tsx` states its own. That artboard draws the header, eight Day rows and the
 * DAYS/PEOPLE/CHAT nav and no note anywhere. It is here because a Tour was the one level of this
 * schema with nowhere to keep what is true of the whole run, and the thing asked for was a place to
 * put the Square information where it can be found — which means the screen everybody opens first,
 * not one behind a Day.
 *
 * **It borrows the Day Sheet's note band rather than inventing a seventh thing** — `bg-selected`,
 * the amber lamp, `text-ink-soft` at 13 — because it means the same thing one level up: a human
 * wrote this down because a human needs to read it. `src/app/day/[id]/page.tsx` draws the original
 * and argues the amber there.
 *
 * **One unbroken token takes the whole document sideways, and it takes TWO properties to stop it —
 * in both bands.** A note carrying a 160-character run of hex drags every Day row off the screen.
 * Measured in a 390px popup, which is the only way to drive a narrow viewport here (AGENTS.md), by
 * mutating the class lists on the shipped DOM and reading `documentElement.scrollWidth` against a
 * `clientWidth` of 390:
 *
 *     shipped: wrapper `min-w-0`, paragraph `break-words`   390
 *     paragraph without `break-words`                      1302
 *     wrapper without `min-w-0`                            1302
 *     neither                                              1302
 *
 * **The mechanism is about the FLEX ITEM and not about the paragraph**, which is why the two land on
 * different elements here. A row-flex item's `min-width` is `auto`, so it is sized to its
 * max-content; the row-flex item beside the lamp is the `min-w-0` wrapper below, and the paragraph
 * inside it is a COLUMN-flex child whose own `min-width: auto` never binds. `min-w-0` constrains the
 * box and `break-words` is what stops the token overflowing it anyway — every ancestor is
 * `overflow: visible`, so an overflow reaches the document either way.
 *
 * **This paragraph has now been wrong twice, in opposite directions.** The first version said
 * `break-words` alone was the fix; the second said the split across two elements meant this panel
 * had never been broken, and put "measured 390 before that edit" against a state that measures 1302.
 * The shipped CSS was right both times. Rounds two and three of PR #72's review caught one each,
 * which is the argument for the table above being a table.
 *
 * PR #72's review measured the identical bug on the Day Sheet band this was copied from, so that is
 * fixed in the same commit — a latent defect this panel would otherwise have made live on the
 * screen everybody opens first.
 *
 * **Everybody on the Tour reads it and only an admin writes it**, which is not a choice this
 * component makes. `tour_select_member` admits every member and `tour` carries no `visibility`, so
 * there is no staff-only half of a Tour note and a `staff_notes` column beside it would be
 * field-level visibility, which CONTEXT.md rules out in terms. `tour_update_admin` is the write
 * policy and `can_admin_tour` is the same question made callable, so `mayEdit` decides what is
 * *drawn* and `setTourNotes` asks Postgres again.
 *
 * **Below the day list, not above it.** Asked for directly — "notes on the main page should be
 * below the dates". The rows are what the screen is for and what a reader came to it for; the note
 * is what is true of all of them, which is a thing you go and look up rather than a thing you are
 * shown on the way past.
 *
 * **The form is behind a press rather than always open.** The day editor's textarea sits open
 * because that screen is an editor; this one is the day list, and a textarea open by default would
 * make the front door a form.
 *
 * **A save does not close the form**, which is the day editor's behaviour and is deliberate here
 * rather than inherited: the receipt is `SaveState`'s `● saved 11:04`, and a form that vanished at
 * the moment it printed one would take the receipt with it. CLOSE is the way back.
 *
 * **The receipt is inside the form and nowhere else** (PR #72's review). It used to render beside
 * EDIT NOTE as well, where a refusal outlived the form it was about — a `role="alert"` sentence
 * sitting under the note indefinitely, describing a textarea no longer on screen.
 */
export function TourNotes({
  tourId,
  kind,
  notes,
  mayEdit,
}: {
  tourId: string;
  /** The Tour's kind, for the word the copy uses: tour or trip (M3-23). */
  kind: TourKind;
  notes: string | null;
  /** `can_admin_tour`, already asked. `false` covers "no" and "the check did not come back". */
  mayEdit: boolean;
}) {
  const written = notes?.trim() ?? "";
  const [editing, setEditing] = useState(false);
  /*
   * CONTROLLED, AND THAT IS THE FIX FOR A MEASURED DEFECT rather than a style — the same reason
   * `/chat`'s paste box is controlled (AGENTS.md). React resets an uncontrolled field when a Server
   * Function answers: measured on a production build, typing 46 characters into a
   * `defaultValue`-only textarea and forcing a zero-row match left `#tour-notes` holding `""`, so
   * the refusal telling somebody to reload was printed over the words it had just destroyed. Found
   * by PR #72's review. The happy path hid it, because `revalidatePath` moves the server's value to
   * what was typed.
   *
   * It also makes CLOSE non-destructive: the draft outlives the toggle, where remounting a
   * `defaultValue` textarea would have reset it to the last SAVED value, one `gap-4` from SAVE NOTE.
   *
   * **What it costs is a stale seed, and the first version of this comment claimed the opposite.**
   * It said a revalidate from another admin's save "updates the collapsed view and leaves the typing
   * alone", which is a sentence about a mechanism that does not exist: there is no realtime here and
   * no `router.refresh`, and `revalidatePath` in a Server Function refreshes the client that invoked
   * it and nobody else. A mounted `TourNotes` therefore never learns about another admin's write at
   * all. So the draft is seeded once and stays seeded: an admin whose page has been open an hour
   * presses EDIT NOTE, appends a line to what the note said an hour ago and saves over the other
   * edit. Last write wins, which is what `day.notes` already does through `defaultValue` — this is
   * not a regression and it is not defended against either, and it is recorded against **M2-30**
   * rather than left as a sentence. Found by PR #72's second review.
   */
  const [draft, setDraft] = useState(written);

  // Nothing to read and nothing this reader could write is not an empty panel, it is no panel.
  if (written.length === 0 && !mayEdit) {
    return null;
  }

  if (!editing) {
    return (
      <div className="bg-selected border-rule px-gutter flex items-start gap-2.5 border-b py-3">
        <NoteIcon size={16} className="text-unresolved mt-px shrink-0" />

        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {written.length > 0 ? (
            <p className="text-ink-soft text-13 text-pretty break-words whitespace-pre-line">
              {written}
            </p>
          ) : (
            <p className="text-dim text-13 text-pretty">
              Nothing about the {TOUR_WORD[kind]} as a whole yet — the things that are true every
              day of it.
            </p>
          )}

          {mayEdit && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="font-label border-rule text-blue text-12 tracking-16 h-9 cursor-pointer self-start border px-3 font-medium uppercase"
            >
              {written.length > 0 ? "Edit note" : "Add a note"}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <TourNoteForm
      tourId={tourId}
      kind={kind}
      draft={draft}
      setDraft={setDraft}
      onClose={() => setEditing(false)}
    />
  );
}

/**
 * The form half, in its own component so that CLOSE unmounts the action state with it (PR #72's
 * second review).
 *
 * **This is a defect the first triage introduced**, which is worth keeping rather than tidying away.
 * `useActionState` lived on `TourNotes`, which never unmounts across the toggle — only the `<form>`
 * subtree did — so `state` survived CLOSE and the same `role="alert"` was re-announced on the next
 * ADD A NOTE, describing a submission that had not just happened. Measured. It was invisible until
 * the same triage made the refusal name numbers and made the draft persist: a stale generic sentence
 * contradicts nothing, and "That note is 4,500 characters" over a box holding 37 is a false
 * statement about text on the screen. Two fixes that were each right made a third thing wrong, which
 * is the round-on-round shape AGENTS.md names.
 *
 * **The draft deliberately stays on the parent**, so CLOSE is still non-destructive; it is the
 * receipt and not the typing that must not outlive the form.
 *
 * **Nothing hides the receipt while the form is open, and TWO attempts to do so each swallowed a
 * write's outcome before this one was deleted.** The complaint they were answering is small: a
 * refusal reading "That note is 4,500 characters" stays on screen while the reader trims the box to
 * 37, so it describes text that is no longer there.
 *
 * Round 2 gated on `submitted === draft`, and a keystroke landing while the action was in flight
 * made that false before the result arrived — measured, including on a save that LANDED and drew no
 * `● saved`, with the button reverting from "Saving" identically for saved, refused and failed.
 * Round 3 replaced it with an "edited since a result came back" flag guarded on `pending`, and that
 * is racy for the same reason one level down: measured at 15ms after `requestSubmit()`, React had
 * not committed the pending render, so the handler read `pending` as false and cleared the receipt
 * anyway. Both swallow the thing docs/adr/0004 exists to guarantee.
 *
 * **So the message is what changed instead of the rendering.** It is past tense — "That note WAS
 * 4,500 characters" — which is a true sentence about the attempt whatever the box holds afterwards,
 * and it costs no state, no race and no third mechanism. `SaveState` renders unconditionally here,
 * which is how the day editor has always used it. The receipt not outliving the FORM is a different
 * thing and is what this component's extraction fixes.
 */
function TourNoteForm({
  tourId,
  kind,
  draft,
  setDraft,
  onClose,
}: {
  tourId: string;
  kind: TourKind;
  draft: string;
  setDraft: (value: string) => void;
  onClose: () => void;
}) {
  const [state, formAction, pending] = useActionState(setTourNotes, IDLE);

  return (
    <form
      action={formAction}
      className="bg-selected border-rule px-gutter flex flex-col gap-2.5 border-b py-3"
    >
      <label
        htmlFor="tour-notes"
        className="font-label text-dim text-12 tracking-20 font-semibold uppercase"
      >
        Tour note
      </label>

      <input type="hidden" name="tour_id" value={tourId} />
      <textarea
        id="tour-notes"
        name="notes"
        rows={4}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        placeholder="What is true every day of this run — the card reader, the per diem, who to ring."
        className="bg-ground border-rule focus:border-blue text-ink text-14 placeholder:text-faint min-h-24 border px-3 py-2"
      />

      {/*
       * Said on the screen and not only in the migration, because nothing in the schema will stop a
       * password being pasted here: the column is plaintext in Postgres and readable by everybody on
       * the Tour. A card reader, where it lives, what it settles to and who to ring belong here. A
       * login or a reader PIN does not.
       */}
      <p className="text-dim text-12 text-pretty">
        Everybody on the {TOUR_WORD[kind]} can read this. No passwords or PINs.
      </p>

      <div className="flex items-center gap-4">
        <button
          type="submit"
          disabled={pending}
          className="font-label border-rule text-blue text-12 tracking-16 h-9 cursor-pointer border px-3 font-medium uppercase"
        >
          {pending ? "Saving" : "Save note"}
        </button>
        {/*
         * Disabled while the action is in flight, because closing mid-submit unmounts the only thing
         * that would have reported the outcome — a write with no feedback, which is what
         * docs/adr/0004 says must not happen. Raised by PR #72's second review.
         */}
        <button
          type="button"
          onClick={onClose}
          disabled={pending}
          className="font-label text-dim text-12 tracking-16 disabled:text-faint h-9 cursor-pointer font-medium uppercase disabled:cursor-default"
        >
          Close
        </button>
        <SaveState state={state} />
      </div>
    </form>
  );
}
