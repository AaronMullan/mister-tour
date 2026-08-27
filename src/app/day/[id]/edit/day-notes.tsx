"use client";

import { useActionState } from "react";

import { setDayNotes } from "./actions";
import { IDLE } from "./write-state";
import { SaveState } from "@/components/save-state";

/**
 * The Day's own note (M1c-07).
 *
 * Not on `design/DayEditor.dc.html`, and here anyway — which is a deviation, so it is stated. The
 * note is the paragraph `design/Main.dc.html` prints under the header ("No cell signal on Highway 1
 * past Ragged Point…"), it is the tour manager's own words, and on the real tour it is the only
 * content three of the eight Days have (M1a-08). An editor for a Day that cannot edit the one field
 * the Day currently uses would be an editor in name.
 *
 * It is also where the answer to an unresolved chip goes. M1c-03 turned down parsing "LAX OR
 * BURBANK?" out of prose and derives the chip from the record instead, so the way a chip goes away
 * is that somebody fills in the field it names — and the way the *sentence* gets written is here.
 */
export function DayNotes({ dayId, notes }: { dayId: string; notes: string | null }) {
  const [state, formAction, pending] = useActionState(setDayNotes, IDLE);

  return (
    <form action={formAction} className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2.5">
        <label
          htmlFor="day-notes"
          className="font-label text-dim text-12 tracking-20 font-semibold uppercase"
        >
          Note
        </label>
        <span className="bg-rule h-px flex-1" />
      </div>

      <input type="hidden" name="day_id" value={dayId} />
      <textarea
        id="day-notes"
        name="notes"
        rows={2}
        defaultValue={notes ?? ""}
        placeholder="Anything the whole touring party needs to know before they set off."
        className="bg-ground border-rule focus:border-blue text-ink text-14 placeholder:text-faint min-h-16 border px-3 py-2"
      />

      <div className="flex items-center gap-4">
        <button
          type="submit"
          disabled={pending}
          className="font-label border-rule text-blue text-12 tracking-16 h-9 cursor-pointer border px-3 font-medium uppercase"
        >
          {pending ? "Saving" : "Save note"}
        </button>
        <SaveState state={state} />
      </div>
    </form>
  );
}
