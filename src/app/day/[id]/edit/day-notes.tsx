"use client";

import { useActionState, useState } from "react";

import { setDayNotes } from "./actions";
import { useUnsaved } from "./unsaved";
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
 *
 * **Controlled since M3-14, for the reason `day-city.tsx` measured.** React restores a form's
 * controls to their DOM defaults when its action answers, so the uncontrolled box this was snapped
 * back to the saved note under a refusal telling the reader to trim what they had typed. Measured
 * on `next dev` before the change: 6,076 characters in the box, save, the refusal named the
 * 4,000-character limit, and the box held the 75 characters already stored.
 */
export function DayNotes({ dayId, notes }: { dayId: string; notes: string | null }) {
  const [state, formAction, pending] = useActionState(setDayNotes, IDLE);
  const [value, setValue] = useState(notes ?? "");
  const {
    form: trackForm,
    dirty,
    onChange: trackChange,
    onSubmit: trackSubmit,
  } = useUnsaved(state, state.status === "saved");

  return (
    <form
      ref={trackForm}
      onSubmit={trackSubmit}
      action={formAction}
      onChange={trackChange}
      className="flex flex-col gap-2.5"
    >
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
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder="Anything the whole touring party needs to know before they set off."
        className="bg-ground border-rule focus:border-blue text-ink text-14 placeholder:text-faint min-h-16 border px-3 py-2"
      />

      <div className="flex items-center gap-4">
        <button
          type="submit"
          disabled={pending}
          className="font-label border-rule text-blue text-12 tracking-16 h-9 cursor-pointer border px-3 font-medium uppercase"
        >
          {pending ? "Saving" : "Save"}
        </button>
        <SaveState state={state} dirty={dirty} />
      </div>
    </form>
  );
}
