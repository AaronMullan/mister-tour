"use client";

import Link from "next/link";
import { useActionState, useId, useState } from "react";

import { SaveState } from "@/components/save-state";
import { cn } from "@/lib/cn";

import {
  assignToBooking,
  assignToTravel,
  unassignFromBooking,
  unassignFromTravel,
} from "./actions";
import { useUnsaved } from "./unsaved";
import { IDLE, type WriteState } from "./write-state";

/**
 * Who is on a Travel leg, or in a room on a booking (M2-22).
 *
 * **No artboard draws a per-person anything**, which M2-22 states in as many words — `design/
 * DayEditor.dc.html` has DAY TYPE, SCHEDULE, VENUE, HOTEL and NOTES, and the TRAVEL section this
 * sits inside is itself a deviation (see `travel-editor.tsx`). So this is built out of parts that
 * already exist rather than invented: a row per Person in the shape of a schedule row, a select and
 * a text field in the shape of the add row under it, and `SaveState` for every outcome.
 *
 * **One component for two tables, and the pair below is the whole difference between them.** They
 * are the same list — a Person, a free-text label, a remove — hanging off different parents through
 * different Server Functions. Writing it twice is how one of them grows a fix the other does not,
 * which is the failure this repo has paid for often enough that `src/lib/tour/grounding.ts` and the
 * migration behind it both make the same call for the same reason. The table is closed by the union
 * on `kind`, so a third assignment table fails the typecheck here rather than silently rendering as
 * a Travel one.
 */
const KINDS = {
  travel: {
    add: assignToTravel,
    remove: unassignFromTravel,
    /** The hidden field naming the parent, which is what each Server Function reads. */
    parent: "travel_id",
    /** The free-text column, and the word for it. */
    field: "seat",
    label: "Seat",
    /** What an empty list says. Never omitted — an absent list reads as "nobody has looked". */
    empty: "Nobody is on this leg yet.",
    /** What no candidates left says. */
    exhausted: "Everybody on the tour is already on this leg.",
  },
  booking: {
    add: assignToBooking,
    remove: unassignFromBooking,
    parent: "booking_id",
    field: "room",
    label: "Room",
    empty: "Nobody is in this booking yet.",
    exhausted: "Everybody on the tour already has a room here.",
  },
} as const;

export type AssignmentKind = keyof typeof KINDS;

export type Assignment = {
  id: string;
  /** `seat` or `room` — read by the caller so this component never has to know which. */
  detail: string | null;
  person: { id: string; full_name: string } | null;
};

export type Candidate = { id: string; full_name: string; role: string | null };

export function AssignmentList({
  kind,
  dayId,
  parentId,
  assignments,
  candidates,
}: {
  kind: AssignmentKind;
  dayId: string;
  parentId: string;
  assignments: Assignment[];
  candidates: Candidate[];
}) {
  const spec = KINDS[kind];
  /*
   * A Person already on this record is not offered again. The database refuses the duplicate
   * anyway — `travel_person_unique_per_travel` and its booking twin — so this is about the control
   * rather than about correctness: an option that can only produce a `23505` is an option that
   * should not be there. The refusal underneath is what makes it safe, not this.
   */
  const taken = new Set(assignments.map((assignment) => assignment.person?.id).filter(Boolean));
  const available = candidates.filter((candidate) => !taken.has(candidate.id));

  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="font-label text-dim text-11 tracking-16 uppercase">Who is on this</h3>

      {assignments.length === 0 ? (
        <p className="text-faint text-13">{spec.empty}</p>
      ) : (
        <ul className="flex flex-col">
          {assignments.map((assignment) => (
            <AssignmentRow key={assignment.id} kind={kind} dayId={dayId} assignment={assignment} />
          ))}
        </ul>
      )}

      {/*
        Three states, not two — the first version had `available > 0 ? form : (candidates > 0 && …)`,
        which evaluates to `false` and renders nothing at all when the Tour has nobody on it. That is
        reachable two ways: a Tour whose People nobody has added yet, and a `tourMembers` read that
        failed, which logs and returns an empty array by design. Either way the reader saw "Nobody is
        on this leg yet" with no control and no reason. Found by PR #73's triage.
      */}
      {available.length > 0 ? (
        <AddAssignment kind={kind} dayId={dayId} parentId={parentId} candidates={available} />
      ) : candidates.length > 0 ? (
        <p className="text-faint text-12">{spec.exhausted}</p>
      ) : (
        <p className="text-faint text-12">
          Nobody is on this tour yet, so there is nobody to add.{" "}
          <Link href="/people" className="text-blue">
            Add the crew
          </Link>{" "}
          and they will be here.
        </p>
      )}
    </div>
  );
}

/**
 * One assigned Person.
 *
 * **A row whose Person did not resolve is drawn as an unnamed one rather than dropped**, and that is
 * the opposite of the call `venueContactsOf` makes for a venue contact. The reason is that this row
 * carries a REMOVE button: dropping it would leave an admin looking at a leg with a passenger they
 * cannot see and cannot take off. `person_select_colleague` admits everybody who shares a Tour, and
 * the picker offers only the Tour's own People, so this needs a hand-built POST to reach — but the
 * thing to do with a row you cannot name is still to show it and let somebody remove it.
 */
function AssignmentRow({
  kind,
  dayId,
  assignment,
}: {
  kind: AssignmentKind;
  dayId: string;
  assignment: Assignment;
}) {
  const spec = KINDS[kind];
  const [state, formAction, pending] = useActionState(spec.remove, IDLE);

  return (
    <li className="border-rule-soft flex flex-col border-b py-1.5 last:border-b-0">
      <div className="flex items-center gap-3">
        <span className="text-14 min-w-0 flex-1 truncate">
          {assignment.person?.full_name ?? "Somebody you can't read"}
        </span>
        {assignment.detail && (
          <span className="text-dim text-13 font-mono">{assignment.detail}</span>
        )}
        <form action={formAction}>
          <input type="hidden" name="day_id" value={dayId} />
          <input type="hidden" name="assignment_id" value={assignment.id} />
          <button
            type="submit"
            disabled={pending}
            className="font-label text-dim text-11 tracking-16 h-touch -my-3 cursor-pointer px-2 uppercase"
          >
            {pending ? "…" : "Remove"}
          </button>
        </form>
      </div>
      <SaveState state={state} />
    </li>
  );
}

const FIELD =
  "bg-ground border-rule focus:border-blue text-ink text-14 placeholder:text-faint h-9 min-w-0 border px-2";

/** The add row. Cleared once the assignment exists, the way `schedule-editor.tsx` clears its own. */
function AddAssignment({
  kind,
  dayId,
  parentId,
  candidates,
}: {
  kind: AssignmentKind;
  dayId: string;
  parentId: string;
  candidates: Candidate[];
}) {
  const spec = KINDS[kind];
  const personField = useId();
  /*
   * Controlled, for the reason `travel-editor.tsx` measures at length: React resets the form once
   * the action answers, so a refusal — "Pick who is on this leg", or a seat over its bound — was
   * drawn over a row that had already forgotten what was in it. The select is keyed on a generation
   * rather than on its own value, because React never sets the `selected` attribute a reset restores
   * for a controlled one, and keying it on the value would remount it on every keystroke of the
   * arrow keys.
   */
  const [person, setPerson] = useState("");
  const [detail, setDetail] = useState("");
  const [generation, setGeneration] = useState(0);

  const [state, formAction, pending] = useActionState(
    async (previous: WriteState, formData: FormData) => {
      const next = await spec.add(previous, formData);

      if (next.status === "saved") {
        setPerson("");
        setDetail("");
      }

      // Every answer, because that is when React resets the form — see `travel-editor.tsx`.
      setGeneration((was) => was + 1);

      return next;
    },
    IDLE,
  );
  const {
    form: trackForm,
    dirty,
    onChange: trackChange,
    onSubmit: trackSubmit,
  } = useUnsaved(state, state.status === "saved", true);

  return (
    <form
      ref={trackForm}
      onSubmit={trackSubmit}
      action={formAction}
      onChange={trackChange}
      className="flex flex-col gap-1 pt-1"
    >
      <div className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="day_id" value={dayId} />
        <input type="hidden" name={spec.parent} value={parentId} />
        <label htmlFor={personField} className="sr-only">
          Who to add
        </label>
        <select
          key={generation}
          id={personField}
          name="person_id"
          defaultValue={person}
          onChange={(event) => setPerson(event.target.value)}
          required
          className={cn(FIELD, "max-w-56 flex-1 cursor-pointer")}
        >
          <option value="" disabled>
            Add somebody…
          </option>
          {candidates.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.full_name}
              {candidate.role ? ` — ${candidate.role}` : ""}
            </option>
          ))}
        </select>
        <input
          name={spec.field}
          value={detail}
          onChange={(event) => setDetail(event.target.value)}
          placeholder={spec.label}
          aria-label={spec.label}
          className={cn(FIELD, "w-24 font-mono")}
        />
        <button
          type="submit"
          disabled={pending}
          className="font-label border-rule text-blue text-12 tracking-16 h-9 cursor-pointer border px-3 font-medium uppercase"
        >
          {pending ? "Adding" : "Add"}
        </button>
      </div>
      <SaveState state={state} dirty={dirty} />
    </form>
  );
}
