"use client";

import { useActionState, useState } from "react";

import { SaveState } from "@/components/save-state";
import { cn } from "@/lib/cn";
import { TRAVEL_MODES, type TourKind, type TravelMode } from "@/lib/supabase/types";
import type { EditorTravel } from "@/lib/tour/day-editor";

import { deleteTravel, saveTravel, setTravelVisibility } from "./actions";
import { AssignmentList, type Candidate } from "./assignment-list";
import { useTouched } from "./touched";
import { useUnsaved } from "./unsaved";
import { IDLE, type WriteState } from "./write-state";
import { StaffOnlySwitch, restrictedCaption } from "./visibility-toggle";

/**
 * The TRAVEL section of the day editor (M2-28 item 4), and the thing M2-22 was raised from.
 *
 * **This is a deviation from `design/DayEditor.dc.html` and is stated as one**, the way
 * `day-notes.tsx:12` and `tour-notes.tsx` state theirs rather than citing an approval that does not
 * exist. That artboard draws DAY TYPE, SCHEDULE, VENUE, HOTEL and NOTES. It has no TRAVEL card —
 * the word appears on it once, as a day-type chip. `design/Main.dc.html` has no TRAVEL section
 * either, and `day-sheet.ts` says so above `TRAVEL_MODE_LABEL`: the Day Sheet's travel block was
 * already built in HOTEL's shape for want of a drawing. This is the editing half of that same
 * decision, built in the schedule table's shape for the same reason. (**The read side has since
 * left HOTEL's shape** — M2-41 groups it by who is on each leg — and this editor deliberately has
 * not followed: it edits one record at a time, so a grouping is not a thing it can have.)
 *
 * **The cost of not having it is what M2-22 measured**: no file under `src/` wrote `travel` at all,
 * so the only route in was `/chat` — paste the email, approve the Changeset — and a Travel leg's
 * `visibility` could not be changed from any screen, in either direction, which is the half M2-17's
 * write-up leans on.
 *
 * **`day.updated_at` does not move when this writes, and that is a known cost rather than a bug.**
 * `20260824120000_day_view.sql` deliberately hangs `touch_day_updated_at` on `event` and not on
 * `travel` or `accommodation_booking`, because `day.updated_at` is granted to `anon` and is the
 * `updated 16:40` a logged-out promoter reads in the Share Link footer — so stamping from a
 * `staff`-visible record publishes the timing of touring-party edits to the least-trusted population
 * in the system. That migration says the line stops being cheap "the day a screen edits either
 * table", which is today, and that the answer is a second stamp `anon` cannot read rather than a
 * wider trigger. Re-hanging the trigger here would be trading a leak for a marker. So: editing a leg
 * marks nothing as changed for other readers, and that is recorded as its own backlog entry.
 */

const MODE_LABEL: Record<TravelMode, string> = {
  flight: "Flight",
  drive: "Drive",
  bus: "Bus",
  train: "Train",
  ferry: "Ferry",
  other: "Other",
};

/*
 * The field styles, split from padding for the reason `schedule-editor.tsx` records: `cn` joins and
 * nothing more, so `cn(FIELD, "px-1")` emits both paddings and resolves by stylesheet order rather
 * than argument order.
 */
const FIELD =
  "bg-ground border-rule focus:border-blue text-ink text-15 placeholder:text-faint h-9 min-w-0 border px-2";

const LABEL = "font-label text-dim text-11 tracking-16 uppercase";

export function TravelEditor({
  dayId,
  dayTimezone,
  travel,
  candidates,
  kind,
}: {
  dayId: string;
  dayTimezone: string;
  travel: EditorTravel[];
  candidates: Candidate[];
  kind: TourKind;
}) {
  return (
    <div className="flex flex-col gap-4">
      {travel.map((leg) => (
        <TravelCard
          key={leg.id}
          dayId={dayId}
          dayTimezone={dayTimezone}
          travel={leg}
          candidates={candidates}
          kind={kind}
        />
      ))}

      <TravelCard
        key="add"
        dayId={dayId}
        dayTimezone={dayTimezone}
        travel={null}
        candidates={candidates}
        kind={kind}
      />
    </div>
  );
}

/**
 * Every field on the card, as one object — the state the card is controlled by.
 *
 * Seeded from the row and never re-seeded from it, which is the deliberate half: after a save the
 * server sends fresh props, and the fields somebody edited already show what was written.
 * Re-reading the props there would race the revalidation and put the pre-edit values back into a
 * form somebody has just been told saved. **Since M2-53 that is true of the edited fields only**: a
 * save writes the fields that were touched, so an untouched box still shows what the page loaded
 * and may no longer match the row.
 */
type TravelFields = {
  mode: string;
  carrier: string;
  reference: string;
  origin: string;
  destination: string;
  depart_at_local: string;
  depart_timezone: string;
  arrive_at_local: string;
  arrive_timezone: string;
  notes: string;
  arrive_day_offset: boolean;
};

function fieldsOf(travel: EditorTravel | null): TravelFields {
  return {
    mode: travel?.mode ?? "flight",
    carrier: travel?.carrier ?? "",
    reference: travel?.reference ?? "",
    origin: travel?.origin ?? "",
    destination: travel?.destination ?? "",
    // `HH:MM` out of the `HH:MM:SS` a Postgres `time` column arrives as, which is what the field's
    // own `pattern` and `saveTravel` both expect back.
    depart_at_local: travel?.depart_at_local?.slice(0, 5) ?? "",
    depart_timezone: travel?.depart_timezone ?? "",
    arrive_at_local: travel?.arrive_at_local?.slice(0, 5) ?? "",
    arrive_timezone: travel?.arrive_timezone ?? "",
    notes: travel?.notes ?? "",
    arrive_day_offset: travel?.arrive_day_offset === 1,
  };
}

/**
 * One leg, or the blank card at the bottom that adds another — the same fields either way, because
 * it is the same record. `schedule-editor.tsx` makes the same call and records why the add form has
 * a **stable** key: keying it by the row count remounts it on every add, which clears the fields and
 * throws away its `useActionState`, so a successful add draws no confirmation at all.
 *
 * The assignment list and the STAFF ONLY switch are drawn only on a leg that exists. Both write to a
 * row, so there is nothing for them to hang on until there is one — and a control that cannot work
 * is worse than an absent one, which is the call `src/app/day/[id]/edit/page.tsx` already makes
 * about ADD DAY.
 */
function TravelCard({
  dayId,
  dayTimezone,
  travel,
  candidates,
  kind,
}: {
  dayId: string;
  dayTimezone: string;
  travel: EditorTravel | null;
  candidates: Candidate[];
  kind: TourKind;
}) {
  const [values, setValues] = useState(() => fieldsOf(travel));
  /** Bumped once per action answer, which is when React resets the form — see the mode select. */
  const [generation, setGeneration] = useState(0);
  const touched = useTouched();

  /*
   * The blanking happens in the action rather than in an effect, and that is not a style choice:
   * `react-hooks/set-state-in-effect` refuses the effect form, and it is right to. This runs after
   * the write has answered, on the client, which is exactly when the answer is known — an effect
   * would be re-deriving that from the state it just produced.
   *
   * Only the add card, and only on a save. An existing leg keeps what was typed, because what was
   * typed is what was written (of the fields that were touched — M2-53); re-reading the props there would race the revalidation and put the
   * pre-edit values back into a form somebody has just been told saved.
   */
  const [state, formAction, pending] = useActionState(
    async (previous: WriteState, formData: FormData) => {
      const sentAt = touched.now();
      const next = await saveTravel(previous, formData);

      if (!travel && next.status === "saved") {
        setValues(fieldsOf(null));
      }

      // On a save and not on a refusal: the boxes keep what was typed either way, and after a
      // refusal those fields are still unwritten.
      if (next.status === "saved") {
        touched.forget(sentAt);
      }

      /*
       * **Every answer, not just a save, and getting that wrong is what made the two fixes fight.**
       * The remount is what re-applies `defaultValue` after React's reset, and the reset happens on
       * every answer — so bumping only on a save left a refusal showing `flight` again. Measured
       * both ways on a production build: bumped on save alone, a refused submit came back with the
       * mode reverted and the text fields intact; bumped here, the mode holds. Whichever order the
       * reset and the remount land in, the new node's `selected` attribute is the one React writes
       * from `defaultValue`, so both orders give the same answer.
       */
      setGeneration((was) => was + 1);

      return next;
    },
    IDLE,
  );
  const [removeState, removeAction, removing] = useActionState(deleteTravel, IDLE);
  const {
    form: trackForm,
    dirty,
    onChange: trackChange,
    onSubmit: trackSubmit,
  } = useUnsaved(state, state.status === "saved", !travel);
  /*
   * CONTROLLED, AND THE REASON IS A DEFECT MEASURED ON THIS CARD RATHER THAN A PREFERENCE.
   *
   * **React resets a form after its action answers** — AGENTS.md records the same fact from the
   * other end, where an uncontrolled file input comes back empty, and `tour-notes.tsx` says its
   * textarea is controlled "for that reason". The reset restores each field's `defaultValue`, which
   * on the add card is nothing at all. Measured on a production build: fill this card, put
   * `Nowhere/Fake` in the arrival zone, submit, and the refusal — "'Nowhere/Fake' isn't a time zone
   * … or leave it blank" — is drawn over ten empty boxes, with the mode back at `flight`. Every
   * value the reader typed is gone and the sentence telling them to fix one of them is addressed to
   * nothing.
   *
   * That is not a cosmetic problem here specifically. Two of this form's refusals are reachable by
   * ordinary typing — a mistyped zone and a malformed time — and `src/app/tour-actions.ts` argues at
   * length that nothing truncates because "the text is still on the screen to trim", which is a
   * promise a form that empties itself does not keep.
   *
   * So the values live here. The one place they are thrown away is the add card on a successful
   * save — the reset `schedule-editor.tsx` wanted and had to fight a remount for, done in the action
   * below where the answer is actually known.
   *
   * **`schedule-editor.tsx` has the same defect and is deliberately not changed here.** Its
   * `starts_at_local` refusal wipes the row the same way, and it has shipped like that since M1c-07.
   * Fixing it is editing a working screen inside a PR that is already a migration and two others,
   * which is exactly how one round becomes four (AGENTS.md, PR #47) — recorded in `docs/BACKLOG.md`
   * instead.
   */
  /**
   * Every text field. Not the checkbox, which is `checked` rather than `value`, and not the mode
   * select, which is uncontrolled for the reason written beside it.
   */
  const bind = (name: Exclude<keyof TravelFields, "arrive_day_offset" | "mode">) => ({
    name,
    value: values[name],
    onChange: (event: { target: { value: string } }) =>
      setValues((was) => ({ ...was, [name]: event.target.value })),
  });

  return (
    <section
      className={cn(
        "bg-card border-rule-soft flex flex-col gap-3 border px-4 py-3.5",
        !travel && "border-dashed",
      )}
    >
      <div className="flex items-center gap-2.5">
        <h3 className={LABEL}>{travel ? "Leg" : "Add a leg"}</h3>
        <span className="bg-rule-soft h-px flex-1" />
        {travel && (
          <StaffOnlySwitch
            kind={kind}
            action={setTravelVisibility}
            visibility={travel.visibility}
            hidden={{ day_id: dayId, travel_id: travel.id }}
            /* Enough to tell one leg from another by ear — the route where there is one, the
               carrier and reference otherwise, and the mode when the leg is still just a mode. */
            names={
              [travel.origin, travel.destination].filter(Boolean).join(" to ") ||
              [travel.carrier, travel.reference].filter(Boolean).join(" ") ||
              MODE_LABEL[travel.mode].toLowerCase()
            }
            caption={restrictedCaption(kind, travel.visibility, "this leg")}
          />
        )}
      </div>

      <form
        ref={trackForm}
        onSubmit={trackSubmit}
        action={formAction}
        onFocus={touched.onFocus}
        onChange={(event) => {
          touched.onChange(event);
          trackChange();
        }}
        className="flex flex-col gap-2.5"
      >
        <input type="hidden" name="day_id" value={dayId} />
        <input type="hidden" name="changed" value={touched.names} />
        {travel && <input type="hidden" name="travel_id" value={travel.id} />}

        <div className="flex flex-wrap items-end gap-2.5">
          <Field label="Mode" className="w-30">
            {/*
              **UNCONTROLLED, WITH A KEY, AND ALONE ON THIS FORM IN BEING SO — the mechanism is the
              reason and it took a measurement to find.** React resets the form once the action
              answers; the reset restores each control to its DOM *default*, which for an `<input>`
              is the `value` attribute React sets alongside the property, and for a `<select>` is the
              `selected` attribute on its options, which React never sets for a controlled one. So on
              a refusal every text field held what the reader typed and the mode alone snapped back
              to `flight`. Traced on a production build: at +0ms after submit the select read `ferry`
              at index 4, and from +50ms — when the action answered — `flight` at index 0, and it
              never came back.

              `defaultValue` puts that attribute there, so the reset restores what was chosen. State
              still tracks it through `onChange`, because blanking the add card after a save has to
              move the select too, and the `key` is what makes that take: an uncontrolled field
              ignores a changed `defaultValue` unless it remounts.

              Two things that did not work, both measured, because the obvious fixes look right.
              Re-committing the state inside the action runs *before* the reset. Queuing that behind
              a `setTimeout(…, 0)` runs before it too — the reset arrives with the server's answer,
              tens of milliseconds later.

              **The key is a generation and NOT `values.mode`, which is what it was and which broke
              the keyboard.** Keying on the value the select's own `onChange` writes remounts it on
              every selection, so it loses focus the moment anything is picked — and where an arrow
              key changes a closed select directly, one Down goes Flight→Drive and Bus is then
              unreachable without re-focusing. Found by triage of PR #73 and measured after the fix:
              the node is the same object across a change and `document.activeElement` is still it.
              The counter counts action answers instead, which is exactly when the reset happens and
              is never while somebody is choosing.
            */}
            <select
              key={generation}
              name="mode"
              defaultValue={values.mode}
              onChange={(event) => setValues((was) => ({ ...was, mode: event.target.value }))}
              className={cn(FIELD, "w-full cursor-pointer")}
            >
              {TRAVEL_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {MODE_LABEL[mode]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Carrier" className="w-36">
            <input {...bind("carrier")} placeholder="Alaska" className={cn(FIELD, "w-full")} />
          </Field>
          <Field label="Reference" className="w-32">
            <input
              {...bind("reference")}
              placeholder="AS 1129"
              className={cn(FIELD, "w-full font-mono")}
            />
          </Field>
          <Field label="From" className="min-w-40 flex-1">
            <input {...bind("origin")} className={cn(FIELD, "w-full")} />
          </Field>
          <Field label="To" className="min-w-40 flex-1">
            <input {...bind("destination")} className={cn(FIELD, "w-full")} />
          </Field>
        </div>

        <div className="flex flex-wrap items-end gap-2.5">
          {/*
            A text field rather than `<input type="time">`, for the reason `schedule-editor.tsx`
            measured: the native control renders in the browser's locale, so on a US machine 14:00
            draws as "02:00 PM" — a twelve-hour clock on the one screen where every other time is
            24-hour tabular mono, clipped by the column it sits in. The `pattern` is a browser
            convenience and `saveTravel` repeats the check, because a direct POST ignores it.
          */}
          <Field label="Departs" className="w-24">
            <input
              {...bind("depart_at_local")}
              type="text"
              inputMode="numeric"
              pattern="([01][0-9]|2[0-3]):[0-5][0-9]"
              maxLength={5}
              placeholder="--:--"
              title="24-hour time, like 21:00"
              className={cn(FIELD, "w-full font-mono")}
            />
          </Field>
          {/*
            The two zone fields, which no other editor on this screen has. `travelLines` in
            `day-sheet.ts` prints each end in its own zone and names it whenever that is not the
            Day's — so leaving these unwritable meant a JFK→LAX leg reading `08:00 – 11:00` under one
            zone, which turns a six-hour flight into a three-hour one. Blank means the Day's zone,
            which is what null already means to the sheet.
          */}
          <Field label="Departs zone" className="min-w-44 flex-1">
            <input
              {...bind("depart_timezone")}
              placeholder={dayTimezone}
              className={cn(FIELD, "w-full")}
            />
          </Field>
          <Field label="Arrives" className="w-24">
            <input
              {...bind("arrive_at_local")}
              type="text"
              inputMode="numeric"
              pattern="([01][0-9]|2[0-3]):[0-5][0-9]"
              maxLength={5}
              placeholder="--:--"
              title="24-hour time, like 21:00"
              className={cn(FIELD, "w-full font-mono")}
            />
          </Field>
          <Field label="Arrives zone" className="min-w-44 flex-1">
            <input
              {...bind("arrive_timezone")}
              placeholder={dayTimezone}
              className={cn(FIELD, "w-full")}
            />
          </Field>
          <label className="text-dim text-13 flex h-9 cursor-pointer items-center gap-1.5 font-mono">
            <input
              // Remounted on every answer, as `mode` is: `unsaved.ts` has the reproduction.
              key={generation}
              type="checkbox"
              name="arrive_day_offset"
              value="1"
              checked={values.arrive_day_offset}
              onChange={(event) =>
                setValues((was) => ({ ...was, arrive_day_offset: event.target.checked }))
              }
              className="accent-orange h-3.5 w-3.5 cursor-pointer"
            />
            <span aria-hidden>+1</span>
            <span className="sr-only">Arrives after midnight</span>
          </label>
        </div>

        <Field label="Notes">
          <input
            {...bind("notes")}
            placeholder="Bags at 06:15, boarding closes 40 minutes out"
            className={cn(FIELD, "w-full")}
          />
        </Field>

        <div className="flex items-center gap-2">
          <button
            type="submit"
            disabled={pending}
            className="font-label border-rule text-blue text-12 tracking-16 h-9 cursor-pointer border px-3 font-medium uppercase"
          >
            {pending ? "Saving" : travel ? "Save" : "Add"}
          </button>
        </div>

        <SaveState state={state} dirty={dirty} />
      </form>

      {travel && (
        <>
          <AssignmentList
            kind="travel"
            dayId={dayId}
            parentId={travel.id}
            assignments={travel.travel_person.map((rider) => ({
              id: rider.id,
              detail: rider.seat,
              person: rider.person,
            }))}
            candidates={candidates}
          />

          {/*
            REMOVE is last and on its own, below the assignments, because it takes them with it —
            `on delete cascade` in the migration. Sitting it beside SAVE would put a destructive
            control next to the one somebody presses ten times an hour.
          */}
          <form action={removeAction} className="flex flex-col gap-1">
            <input type="hidden" name="day_id" value={dayId} />
            <input type="hidden" name="travel_id" value={travel.id} />
            <button
              type="submit"
              disabled={removing}
              className="font-label border-rule text-dim text-12 tracking-16 h-9 w-fit cursor-pointer border px-3 font-medium uppercase"
            >
              {removing ? "…" : "Remove leg"}
            </button>
            <SaveState state={removeState} />
          </form>
        </>
      )}
    </section>
  );
}

function Field({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={cn("flex flex-col gap-1", className)}>
      <span className={LABEL}>{label}</span>
      {children}
    </label>
  );
}
