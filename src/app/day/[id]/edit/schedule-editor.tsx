"use client";

import { useActionState, useEffect, useId, useRef } from "react";

import { cn } from "@/lib/cn";
import type { EventKind } from "@/lib/supabase/types";
import type { EditorEvent } from "@/lib/tour/day-editor";

import { deleteEvent, saveEvent } from "./actions";
import { useTouched } from "./touched";
import { IDLE, type WriteState } from "./write-state";
import { SaveState } from "@/components/save-state";

/**
 * The schedule table, from `design/DayEditor.dc.html` (M1c-07).
 *
 * TWO DEPARTURES FROM THE ARTBOARD, BOTH DELIBERATE AND NEITHER SMUGGLED.
 *
 * **There is a KIND column, and the artboard has none.** It has to exist: `event.kind` is the
 * column that decides which row the Day Sheet draws in orange, it was added by M1c-04 with the
 * explicit note that nothing but SQL could write it, and this task owns giving it a control. It is
 * the only field on a row whose value is not free text, so it is the only one drawn as a choice.
 * The empty option is not a filler — a row promoted to SET by mistake has to be demotable, and a
 * `kind` control without a null option is a one-way door.
 *
 * **Every row saves explicitly, and nothing autosaves.** The artboard implies otherwise: it draws
 * a focused time field and a `saved 11:04` stamp in the header with no per-row control. Autosave
 * on blur is the wrong shape for this app specifically — docs/adr/0004 says writes require
 * connectivity and must fail loudly rather than queue, and a field that posts when it loses focus
 * puts the failure somewhere the reader has already stopped looking. On the connection this is
 * used on, that is a set time that looks changed and is not. So the stamp stays and the thing that
 * produces it is a button.
 *
 * Rows are keyed by Event id and the add form has a **stable** key, which is a correction rather
 * than an obvious choice. It was keyed by the row count, so that adding an Event remounted it and
 * cleared the fields — and remounting also threw away its `useActionState`, so a successful add
 * saved silently and drew no confirmation at all. Watched it happen. docs/adr/0004 asks for the
 * opposite of silent, so the form now persists and is cleared by `reset()` once the save lands,
 * which empties the fields and keeps the stamp.
 */

const KINDS: { value: "" | EventKind; label: string }[] = [
  { value: "", label: "—" },
  { value: "set", label: "Set" },
  { value: "van_call", label: "Van call" },
];

/*
 * Every track is a fixed width except the title, and the last one is **not** `auto` — which it was,
 * and which put every heading 133px to the right of the field it names.
 *
 * The heading row and each event row are two separate grids that have to agree with each other. An
 * `auto` track sizes to its own grid's content, so it came out 0px wide in the heading row (whose
 * last cell is empty) and 132.6px in an event row (whose last cell holds SAVE and REMOVE), and the
 * `minmax(0,1fr)` beside it absorbed the difference: 475px of title column in the header against
 * 342px in the rows. LOCATION therefore sat over the right-hand edge of the location field.
 *
 * Invisible unless you measure it — it looks like loose tracking — so it was found with
 * `getComputedStyle(...).gridTemplateColumns` on both rows rather than by eye.
 */
const GRID =
  "grid grid-cols-[84px_minmax(0,1fr)_minmax(0,180px)_104px_52px_152px] items-center gap-3";

/*
 * Everything a field shares *except* its horizontal padding, which each one chooses for itself
 * below. `cn` joins and nothing more — there is no `tailwind-merge` — so `cn(FIELD, "px-1")`
 * emitted both `px-2` and `px-1` and resolved by stylesheet order, not argument order. Measured:
 * both classes on the element, 8px computed, `.px-2` written later in the sheet. The `<select>`
 * wanted the tighter padding and silently did not get it. `PanelButton` splits height off its size
 * table for exactly this reason.
 */
const FIELD =
  "bg-ground border-rule focus:border-blue text-ink text-15 placeholder:text-faint h-9 min-w-0 border";

/*
 * The times table scrolls sideways inside itself, rather than taking the page with it (M1d-04).
 *
 * `GRID` has a floor: four fixed tracks (84 + 104 + 52 + 152 = 392px) plus five 12px gaps is 452px
 * that cannot compress, because both flexible tracks are `minmax(0, …)` and give up first. This is
 * a 1280px artboard — `design/canvas.json` sizes the Day editor and the Changeset review at 1280
 * and only the three *read* screens at 390 — so that floor is never reached by the screen this was
 * drawn for. It was reached at 393px, where the column offers 337px, and with nothing to contain
 * the overflow it landed on the **document**: `scrollWidth` 480 against `clientWidth` 393, so the
 * day-type buttons and the notes field slid 87px under the thumb along with the table.
 *
 * `min-w-fit` rather than a written-down 452px, and **not** `min-w-max`, which was tried first and
 * does not work. A 452 written here would be arithmetic *about* `GRID`, in a second place, going
 * stale the first time somebody retunes a track; `fit-content` resolves to the same floor by
 * deriving it, and derives it identically for the heading row and every event row — the property
 * the note on `GRID` is about, and why both sit in one scroll container rather than one each.
 *
 * WHY NOT `min-w-max`, measured at 393px because the difference is invisible by eye. An
 * intrinsic-keyword minimum on a scroll container's child propagates up the ancestor chain as an
 * intrinsic contribution, so `max-content` re-inflated the document to a 621px `scrollWidth` — the
 * page still slid, now over empty space, because the content that made it wide was clipped. Four
 * were measured: `max-content` and `fit-content` as `width`, and both as `min-width`. Only
 * `min-width: fit-content` gives a contained document (378) *and* rows at the 452 floor (810 under
 * the others, which overshoots to the widest an input will report). Rows at the floor matter for
 * more than scroll distance — each carries `border-b`, so a row narrower than the content scrolled
 * past it draws a rule that stops halfway.
 *
 * Nothing changes above the floor: `min-width` is a floor, so wherever the column is wider than the
 * content the rows fill it exactly as before.
 *
 * This is containment, not a phone layout. There is no artboard for a phone editor, and inventing
 * one here would be a design decision made in a bug fix — M1d-04 records the question instead.
 */
export function ScheduleEditor({ dayId, events }: { dayId: string; events: EditorEvent[] }) {
  return (
    <div className="overflow-x-auto">
      <div className="flex min-w-fit flex-col">
        <div className={cn(GRID, "border-rule-soft border-b py-2")}>
          {["Time", "Event", "Location", "Kind", "+1", ""].map((heading, index) => (
            <span
              key={heading || index}
              className="font-label text-dim text-11 tracking-16 uppercase"
            >
              {heading}
            </span>
          ))}
        </div>

        {events.map((event) => (
          <EventRow key={event.id} dayId={dayId} event={event} />
        ))}

        <EventRow key="add" dayId={dayId} event={null} />
      </div>
    </div>
  );
}

/**
 * One row — an existing Event, or the blank one at the bottom that adds another.
 *
 * The same fields either way, because they are the same record. The only differences are the
 * hidden `event_id`, the button's word, and whether there is anything to delete.
 */
function EventRow({ dayId, event }: { dayId: string; event: EditorEvent | null }) {
  const touched = useTouched();
  /*
   * Every answer forgets every name, where the Venue card and a Travel leg forget on a save only
   * (M2-53). These fields are uncontrolled, so React's reset puts each one back to its default
   * whatever the answer was, and a name kept past that would describe a box that no longer holds
   * what was typed.
   * UNVERIFIED on this row. PR #107's review ran a native `form.reset()` on a scratch DOM in Chrome
   * 153 and it restored an `<input form=…>` and a `<select form=…>` sitting outside the form, which
   * is how these fields are attached; the refusal path on the real row has not been driven.
   */
  const [state, formAction, pending] = useActionState(
    async (previous: WriteState, formData: FormData) => {
      const next = await saveEvent(previous, formData);
      touched.forget(Infinity);
      return next;
    },
    IDLE,
  );
  const [removeState, removeAction, removing] = useActionState(deleteEvent, IDLE);
  const formId = useId();
  const fields = useRef<HTMLDivElement>(null);

  /*
   * Empty the add row once its Event exists, so the next one starts blank — the job the remount
   * used to do, without taking the confirmation with it. Only the add row: an edited row keeps
   * showing what it now holds, which is what a saved row should show.
   *
   * `reset()` on the inputs rather than on the form element, because these fields are associated
   * to the form by `form={formId}` and live outside it in the DOM — a grid cell cannot be a form
   * child without breaking the column layout. Resetting the element itself would miss all of them.
   */
  useEffect(() => {
    if (event || state.status !== "saved" || !fields.current) return;
    for (const input of fields.current.querySelectorAll("input, select")) {
      if (input instanceof HTMLInputElement && input.type !== "hidden") {
        input.value = input.defaultValue;
        input.checked = input.defaultChecked;
      } else if (input instanceof HTMLSelectElement) {
        input.value = "";
      }
    }
  }, [event, state]);

  const isSet = event?.kind === "set";

  return (
    <div
      className={cn(
        "border-rule-soft border-b py-2",
        // The set row is banded here as it is on the sheet, so a tour manager scanning the editor
        // sees the same row picked out that the crew will. `bg-band-set` and nothing else — the
        // orange rules the sheet draws around it belong to a finished sheet, not to a form.
        isSet && "bg-band-set",
      )}
    >
      <div className={GRID} ref={fields} onFocus={touched.onFocus} onChange={touched.onChange}>
        {/*
          A text field, not `<input type="time">`, and this is a real decision rather than a
          shortcut. The native control renders in the *browser's* locale, so on a US machine 14:00
          draws as "02:00 PM" — which is a twelve-hour clock on the one screen in this app where
          every other time is 24-hour tabular mono (AGENTS.md), and it does not fit the column the
          artboard draws. Seen, not guessed: the first version rendered the seeded 14:00 load-in as
          a clipped `02:0`. Nothing about `type="time"` is configurable here — the format follows
          the locale and no attribute overrides it.
          So: `inputMode="numeric"` for the phone keypad, a `pattern` so the browser validates the
          shape before a request is made, and the same normalisation repeated in the Server Function
          because a pattern is a convenience and a direct POST ignores it.
        */}
        <input
          form={formId}
          name="starts_at_local"
          type="text"
          inputMode="numeric"
          pattern="([01][0-9]|2[0-3]):[0-5][0-9]"
          maxLength={5}
          placeholder="--:--"
          defaultValue={event?.starts_at_local?.slice(0, 5) ?? ""}
          aria-label="Time, 24 hour, as HH:MM"
          title="24-hour time, like 21:00"
          className={cn(FIELD, "px-2 font-mono")}
        />
        <input
          form={formId}
          name="title"
          required
          defaultValue={event?.title ?? ""}
          placeholder={event ? undefined : "Add a row — soundcheck, doors, load out"}
          aria-label="Event"
          className={cn(FIELD, "px-2")}
        />
        <input
          form={formId}
          name="location"
          defaultValue={event?.location ?? ""}
          aria-label="Location"
          className={cn(FIELD, "px-2")}
        />
        <select
          form={formId}
          name="kind"
          defaultValue={event?.kind ?? ""}
          aria-label="Kind"
          className={cn(FIELD, "cursor-pointer px-1")}
        >
          {KINDS.map((kind) => (
            <option key={kind.value} value={kind.value}>
              {kind.label}
            </option>
          ))}
        </select>
        <label className="text-dim text-13 flex cursor-pointer items-center gap-1.5 font-mono">
          <input
            form={formId}
            type="checkbox"
            name="day_offset"
            value="1"
            defaultChecked={event?.day_offset === 1}
            className="accent-orange h-3.5 w-3.5 cursor-pointer"
          />
          <span aria-hidden>+1</span>
          <span className="sr-only">Happens after midnight</span>
        </label>

        <div className="flex items-center gap-2">
          <form action={formAction} id={formId} className="contents">
            <input type="hidden" name="day_id" value={dayId} />
            <input type="hidden" name="changed" value={touched.names} />
            {event && <input type="hidden" name="event_id" value={event.id} />}
            <button
              type="submit"
              disabled={pending}
              className="font-label border-rule text-blue text-12 tracking-16 h-9 cursor-pointer border px-3 font-medium uppercase"
            >
              {pending ? "Saving" : event ? "Save" : "Add"}
            </button>
          </form>

          {event && (
            <form action={removeAction}>
              <input type="hidden" name="day_id" value={dayId} />
              <input type="hidden" name="event_id" value={event.id} />
              <button
                type="submit"
                disabled={removing}
                className="font-label border-rule text-dim text-12 tracking-16 h-9 cursor-pointer border px-3 font-medium uppercase"
              >
                {removing ? "…" : "Remove"}
              </button>
            </form>
          )}
        </div>
      </div>

      {/*
        Both outcomes belong to this row and are announced from inside it, so a screen reader hears
        which row refused rather than a bare "that didn't save" at the top of a table of twelve.
      */}
      {/* A sibling of the grid, not a cell in it — `col-span-full` here was a class that did nothing. */}
      <div className="pt-1 empty:hidden">
        <SaveState state={state} />
        <SaveState state={removeState} />
      </div>
    </div>
  );
}
