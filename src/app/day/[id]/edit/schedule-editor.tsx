"use client";

import { useActionState, useId, useState } from "react";

import { cn } from "@/lib/cn";
import type { EventKind, TourKind } from "@/lib/supabase/types";
import { hasTouringFields } from "@/lib/tour/kind";
import type { EditorEvent } from "@/lib/tour/day-editor";

import { deleteEvent, saveEvent } from "./actions";
import { useTouched } from "./touched";
import { useUnsaved } from "./unsaved";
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
 * opposite of silent, so the form now persists and its fields are emptied once the save lands,
 * which keeps the stamp.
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
/*
 * Two grids, chosen by the Tour's kind (M3-23). A trip has no set or van call, so its rows have no
 * KIND column: the same tracks with the 104px one taken out. Each is a whole literal, because
 * Tailwind reads class names as strings and a template would compile to nothing.
 */
const GRID = {
  touring:
    "grid grid-cols-[84px_minmax(0,1fr)_minmax(0,180px)_104px_52px_152px] items-center gap-3",
  trip: "grid grid-cols-[84px_minmax(0,1fr)_minmax(0,180px)_52px_152px] items-center gap-3",
} as const;

const HEADINGS = {
  touring: ["Time", "Event", "Location", "Kind", "+1", ""],
  trip: ["Time", "Event", "Location", "+1", ""],
} as const;

/** What the empty row suggests, in each kind's own words. */
const ADD_PLACEHOLDER = {
  touring: "Add a row — soundcheck, doors, load out",
  trip: "Add a row — check out, dinner, pick-up",
} as const;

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
export function ScheduleEditor({
  dayId,
  events,
  kind,
}: {
  dayId: string;
  events: EditorEvent[];
  kind: TourKind;
}) {
  return (
    <div className="overflow-x-auto">
      <div className="flex min-w-fit flex-col">
        <div className={cn(GRID[kind], "border-rule-soft border-b py-2")}>
          {HEADINGS[kind].map((heading, index) => (
            <span
              key={heading || index}
              className="font-label text-dim text-11 tracking-16 uppercase"
            >
              {heading}
            </span>
          ))}
        </div>

        {events.map((event) => (
          <EventRow key={event.id} dayId={dayId} event={event} kind={kind} />
        ))}

        <EventRow key="add" dayId={dayId} event={null} kind={kind} />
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
type RowFields = { starts_at_local: string; title: string; location: string; day_offset: boolean };

function fieldsOf(event: EditorEvent | null): RowFields {
  return {
    starts_at_local: event?.starts_at_local?.slice(0, 5) ?? "",
    title: event?.title ?? "",
    location: event?.location ?? "",
    day_offset: event?.day_offset === 1,
  };
}

/**
 * **Controlled since M3-14, with the kind uncontrolled and keyed** — the shape `travel-editor.tsx`
 * explains, for the reason `day-city.tsx` measured. React restores a form's controls to their DOM
 * defaults when its action answers, and that reaches these fields although they sit outside the
 * form and join it by `form=`. Measured on `next dev` before the change: 600 characters in the add
 * row's title, ADD, the refusal named the 200-character limit, and the box was empty.
 *
 * So the names `touched` holds are forgotten on a save only, as the Venue card and a Travel leg do
 * (M2-53). Until M3-14 every answer forgot them, because the reset had already emptied every box.
 */
function EventRow({
  dayId,
  event,
  kind: tourKind,
}: {
  dayId: string;
  event: EditorEvent | null;
  kind: TourKind;
}) {
  const touched = useTouched();
  const [values, setValues] = useState(() => fieldsOf(event));
  const [kind, setKind] = useState<string>(event?.kind ?? "");
  // Counts answers, which is when React resets the form; `travel-editor.tsx` says why not `kind`.
  const [generation, setGeneration] = useState(0);
  const [state, formAction, pending] = useActionState(
    async (previous: WriteState, formData: FormData) => {
      const sentAt = touched.now();
      const next = await saveEvent(previous, formData);

      if (next.status === "saved") {
        touched.forget(sentAt);

        // Empty the add row once its Event exists, so the next one starts blank. Only the add row:
        // an edited row keeps showing what it now holds, which is what a saved row should show.
        if (!event) {
          setValues(fieldsOf(null));
          setKind("");
        }
      }

      setGeneration((was) => was + 1);

      return next;
    },
    IDLE,
  );
  const [removeState, removeAction, removing] = useActionState(deleteEvent, IDLE);
  const formId = useId();
  const {
    form: trackForm,
    dirty,
    onChange: trackChange,
    onSubmit: trackSubmit,
  } = useUnsaved(state, state.status === "saved", !event);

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
      <div
        className={GRID[tourKind]}
        onFocus={touched.onFocus}
        onChange={(change) => {
          touched.onChange(change);
          trackChange();
        }}
      >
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
          value={values.starts_at_local}
          onChange={(change) =>
            setValues((was) => ({ ...was, starts_at_local: change.target.value }))
          }
          aria-label="Time, 24 hour, as HH:MM"
          title="24-hour time, like 21:00"
          className={cn(FIELD, "px-2 font-mono")}
        />
        <input
          form={formId}
          name="title"
          required
          value={values.title}
          onChange={(change) => setValues((was) => ({ ...was, title: change.target.value }))}
          placeholder={event ? undefined : ADD_PLACEHOLDER[tourKind]}
          aria-label="Event"
          className={cn(FIELD, "px-2")}
        />
        <input
          form={formId}
          name="location"
          value={values.location}
          onChange={(change) => setValues((was) => ({ ...was, location: change.target.value }))}
          aria-label="Location"
          className={cn(FIELD, "px-2")}
        />
        {/*
          No KIND on a trip (M3-23). Left out of the form, `saveEvent` reads an absent `kind` as an
          ordinary row, and an update leaves the column alone because `changed` never names it.
        */}
        {hasTouringFields(tourKind) && (
          <select
            form={formId}
            key={generation}
            name="kind"
            defaultValue={kind}
            onChange={(change) => setKind(change.target.value)}
            aria-label="Kind"
            className={cn(FIELD, "cursor-pointer px-1")}
          >
            {KINDS.map((kind) => (
              <option key={kind.value} value={kind.value}>
                {kind.label}
              </option>
            ))}
          </select>
        )}
        <label className="text-dim text-13 flex cursor-pointer items-center gap-1.5 font-mono">
          <input
            form={formId}
            // Remounted on every answer, as `kind` is: `unsaved.ts` has the reproduction.
            key={generation}
            type="checkbox"
            name="day_offset"
            value="1"
            checked={values.day_offset}
            onChange={(change) =>
              setValues((was) => ({ ...was, day_offset: change.target.checked }))
            }
            className="accent-orange h-3.5 w-3.5 cursor-pointer"
          />
          <span aria-hidden>+1</span>
          <span className="sr-only">Happens after midnight</span>
        </label>

        <div className="flex items-center gap-2">
          <form
            ref={trackForm}
            onSubmit={trackSubmit}
            action={formAction}
            id={formId}
            className="contents"
          >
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
        <SaveState state={state} dirty={dirty} />
        <SaveState state={removeState} />
      </div>
    </div>
  );
}
