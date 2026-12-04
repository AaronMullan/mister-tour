"use client";

import { useRef, useState } from "react";

/** What a field holds, as one string — a checkbox answers with whether it is ticked. */
function held(target: EventTarget): string | null {
  const field = target as { type?: unknown; value?: unknown; checked?: unknown };

  if (field.type === "checkbox") {
    return field.checked ? "1" : "";
  }

  return typeof field.value === "string" ? field.value : null;
}

function nameOf(target: EventTarget): string | null {
  const name = (target as { name?: unknown }).name;
  return typeof name === "string" && name !== "" ? name : null;
}

/**
 * Which fields of a form a human has changed since it last saved (M2-53).
 *
 * The other half of `changedOnly` in `src/lib/tour/changed-fields.ts`, which says why: the action
 * writes only the columns named in the form's hidden `changed` field, and this is what fills it.
 * Both handlers go on the form, or on whatever element contains its fields.
 *
 * **A field put back to what it held when it was focused is not named**, which PR #107's review
 * found missing: a character typed into Notes and deleted again named `notes`, so the next save
 * wrote the page-load value over whatever had landed underneath. The value is remembered at focus
 * rather than at page load because the three forms seed their boxes three different ways and focus
 * is the one moment common to all of them. A change with no focus before it — a script, a browser
 * filling the box in — has nothing to compare against and is named. Driven on `next dev` on the
 * Venue card with dispatched `focusin` and `input` events: a character into Notes read
 * `changed="notes"`, and emptying the box again read `changed=""`.
 *
 * **Each name carries the tick it was last touched at, so a save forgets only what it sent.** A
 * field typed into while a save is in flight was not in that request; forgetting every name when
 * the answer lands would leave it showing what was typed, unnamed. So the caller reads `now()` when
 * it submits and passes that to `forget`. UNVERIFIED: nothing has exercised a change mid-flight.
 */
export function useTouched() {
  const [touched, setTouched] = useState<Record<string, number>>({});
  const clock = useRef(0);
  const focused = useRef(new Map<string, string>());

  return {
    /** The value of the hidden `changed` field. */
    names: Object.keys(touched).join(","),
    onFocus(event: { target: EventTarget }) {
      const name = nameOf(event.target);
      const value = held(event.target);

      // The first focus since the last save, not the latest: tabbing back into a box that has
      // already been edited must not make the edit the thing it is compared against.
      if (name !== null && value !== null && !focused.current.has(name)) {
        focused.current.set(name, value);
      }
    },
    onChange(event: { target: EventTarget }) {
      const name = nameOf(event.target);

      if (name === null) {
        return;
      }

      if (focused.current.get(name) === held(event.target)) {
        setTouched((was) =>
          Object.fromEntries(Object.entries(was).filter(([key]) => key !== name)),
        );
        return;
      }

      clock.current += 1;
      const tick = clock.current;
      setTouched((was) => ({ ...was, [name]: tick }));
    },
    now: () => clock.current,
    /** Drop every name last touched at or before `tick`; `Infinity` drops them all. */
    forget(tick: number) {
      // What a field held at focus is what the save replaced, so the next focus reads it afresh.
      focused.current = new Map();
      setTouched((was) =>
        Object.fromEntries(Object.entries(was).filter(([, touchedAt]) => touchedAt > tick)),
      );
    },
  };
}
