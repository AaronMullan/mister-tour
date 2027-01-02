"use client";

import { useActionState } from "react";

import { cn } from "@/lib/cn";
import type { DayType } from "@/lib/supabase/types";

import { setDayType } from "./actions";
import { IDLE } from "./write-state";
import { SaveState } from "@/components/save-state";

/**
 * The five day-type chips, from `design/DayEditor.dc.html`.
 *
 * The selected chip is filled with its own day-type colour and the rest are outlined in it, which
 * is the artboard exactly — and it is also the one place in the app where all five colours appear
 * as *choices* rather than as a key. Every class is chosen once per state from the tables below
 * rather than layered on a base, because `cn` joins and nothing more: emitting `bg-day-show` and
 * `border-rule` together resolves by stylesheet order, not by argument order (AGENTS.md).
 *
 * A form per chip rather than one form with five radios, so it works before hydration — a submit
 * button carrying its own value is an ordinary post, where a radio group needs something to
 * submit it. This screen is read on the same connections the rest of the app is.
 */

const LABEL: Record<DayType, string> = {
  show: "Show",
  travel: "Travel",
  off: "Off",
  press: "Press",
  rehearsal: "Rehearsal",
};

const SELECTED: Record<DayType, string> = {
  show: "bg-day-show text-ground",
  travel: "bg-day-travel text-ground",
  off: "bg-day-off text-ground",
  press: "bg-day-press text-ground",
  rehearsal: "bg-day-rehearsal text-ground",
};

const UNSELECTED: Record<DayType, string> = {
  show: "border-rule text-day-show border",
  travel: "border-rule text-day-travel border",
  off: "border-rule text-day-off border",
  press: "border-rule text-day-press border",
  rehearsal: "border-rule text-day-rehearsal border",
};

/**
 * `types` is the Tour's kind's list (`DAY_TYPES_OF`): all five on a tour, travel and off on a trip
 * (M3-23). The database refuses the other three on a trip, so offering them would be offering a
 * failed save.
 */
export function DayTypePicker({
  dayId,
  dayType,
  types,
}: {
  dayId: string;
  dayType: DayType;
  types: readonly DayType[];
}) {
  const [state, formAction, pending] = useActionState(setDayType, IDLE);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2.5">
        {types.map((candidate) => {
          const selected = candidate === dayType;

          return (
            <form action={formAction} key={candidate}>
              <input type="hidden" name="day_id" value={dayId} />
              <input type="hidden" name="day_type" value={candidate} />
              <button
                type="submit"
                disabled={pending || selected}
                /*
                 * `aria-pressed` rather than a `<fieldset>` of radios: these are five buttons that
                 * each perform a write, and the selected one is disabled because pressing it would
                 * post an update setting the value it already has. Disabling it also stops the
                 * only way to make this screen ask RLS a question whose answer it already has.
                 */
                aria-pressed={selected}
                className={cn(
                  "font-label text-14 tracking-18 flex h-10 cursor-pointer items-center justify-center px-5.5 uppercase",
                  selected
                    ? cn(SELECTED[candidate], "font-bold")
                    : cn(UNSELECTED[candidate], "font-semibold"),
                  pending && !selected && "opacity-60",
                )}
              >
                {LABEL[candidate]}
              </button>
            </form>
          );
        })}
      </div>

      <SaveState state={state} />
    </div>
  );
}
