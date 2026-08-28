"use client";

import { useActionState, useState } from "react";

import { setDayCity } from "./actions";
import { IDLE } from "./write-state";
import { SaveState } from "@/components/save-state";

/**
 * Where the Day happens (M2-37).
 *
 * **Not on `design/DayEditor.dc.html`, and here anyway** — the same deviation `day-notes.tsx` states
 * and for a sharper reason. The artboard draws no city control because it draws no answer to an
 * unresolved chip at all; `DayNotes` is where the *sentence* about an open question goes, and this
 * is where the question is closed. M1c-03 turned down parsing "LAX OR BURBANK?" out of prose and
 * derives the chip from the record instead, which only works if the record has a field a human can
 * reach. Until now it did not.
 *
 * **The hint names the limit rather than leaving it to be discovered**, and each of its three
 * sentences is about a different way this field is easy to get wrong. A travel Day's chip goes when
 * this is filled in. A show Day's chip asks for a Venue and this will not clear it. And the TRAVEL
 * section below has its own `Destination` box — that one is a leg of a journey and this is the Day,
 * which is one word doing two jobs on one screen and worth saying out loud once.
 *
 * **The middle sentence said the wrong thing first, and it is the shape AGENTS.md warns about.** It
 * read "a city there is the line under the venue name" — true of a show Day that _has_ a Venue, and
 * that Day has no chip, so it was false for every reader the sentence was written for. With no
 * Venue, `placeDetailOf` returns null and `titleOf` falls through to `placeOf`, so the city becomes
 * the Day's headline on both screens. Established by M2-37's review by running the checked-in
 * helpers: `{day_type: "show", city: "Burbank", venue: null}` gives `titleOf` "Burbank",
 * `placeDetailOf` null, `unresolvedLabel` "Venue?".
 *
 * **What is typed here is readable by a Share Link holder and what is typed in the NOTE below is
 * not**, which is worth knowing on a screen that puts the two boxes a few inches apart.
 * `20260823120000_share_link_surface.sql` grants `anon` a column list on `day` that includes `city`
 * and deliberately excludes `notes`. Not a new exposure — the city is already how the share sheet
 * titles the Day — so it stays a comment rather than a fourth sentence of on-screen hint.
 *
 * **Controlled, where the note below it is not, and that is the one deliberate difference between
 * the two.** React resets a form when its Server Function answers, restoring each control to its DOM
 * default — AGENTS.md has the measurement — so an uncontrolled box snaps back to the value the
 * server rendered and the reader loses what they typed. Measured on this field before it was
 * changed: 201 characters in the box, save, and the box came back holding the 11-character city
 * already stored, under a sentence telling the reader to trim what was no longer there. Controlled,
 * the same 201 characters were still in the box after the refusal.
 *
 * What that costs is one cosmetic divergence, measured in the same pass and worth stating rather
 * than discovering: after a *save* the box holds what was typed and the row holds what `bounded`
 * trimmed, so saving three spaces writes NULL and leaves three spaces on the screen. It agrees again
 * on the next load, and the alternative — trimming a controlled value as it is typed — takes the
 * space bar away in the middle of "Los Angeles".
 */
export function DayCity({ dayId, city }: { dayId: string; city: string | null }) {
  const [state, formAction, pending] = useActionState(setDayCity, IDLE);
  const [value, setValue] = useState(city ?? "");

  return (
    <form action={formAction} className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2.5">
        <label
          htmlFor="day-city"
          className="font-label text-dim text-12 tracking-20 font-semibold uppercase"
        >
          City
        </label>
        <span className="bg-rule h-px flex-1" />
      </div>

      <input type="hidden" name="day_id" value={dayId} />

      <div className="flex flex-wrap items-center gap-4">
        <input
          id="day-city"
          name="city"
          type="text"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="Where the day happens"
          className="bg-ground border-rule focus:border-blue text-ink text-14 placeholder:text-faint h-9 w-full max-w-75 border px-3"
        />
        <button
          type="submit"
          disabled={pending}
          className="font-label border-rule text-blue text-12 tracking-16 h-9 cursor-pointer border px-3 font-medium uppercase"
        >
          {pending ? "Saving" : "Save city"}
        </button>
        <SaveState state={state} />
      </div>

      <p className="text-dim text-13 max-w-150 text-pretty">
        A travel day with nowhere named shows DESTINATION? on the sheet, and this is what answers
        it. A show day asks for a venue instead: a city there becomes what the day is called, and
        the chip stays up until a venue is linked. The Destination box under TRAVEL is a different
        field — that one belongs to the leg.
      </p>
    </form>
  );
}
