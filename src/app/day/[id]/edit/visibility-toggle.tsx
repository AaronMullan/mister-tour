"use client";

import { useActionState } from "react";

import { cn } from "@/lib/cn";
import type { TourKind, Visibility } from "@/lib/supabase/types";
import { RESTRICTED_LABEL, TOUR_WORD } from "@/lib/tour/kind";

import { setBookingVisibility } from "./actions";
import { IDLE, type WriteState } from "./write-state";
import { SaveState } from "@/components/save-state";

/**
 * The STAFF ONLY switch on the HOTEL card, from `design/DayEditor.dc.html` (M1c-07) — and, since
 * M2-28 item 4, on every Travel leg as well.
 *
 * The artboard draws a green switch with a dark knob at its right-hand end. It is a `<button>`
 * with `aria-pressed` rather than a `<input type="checkbox">` styled to look like one: this posts
 * a write when it is pressed, so it is a control that does something, not a field that holds a
 * value — and a checkbox that submits itself needs JavaScript, which is the thing this app cannot
 * assume at a load-in.
 *
 * **What it means is whole-record, and the caption says so** (docs/adr/0002, CONTEXT.md).
 * Switching a booking to staff-only does not grey it out for a member — the row does not reach
 * them at all, so their Day Sheet has no HOTEL section rather than a redacted one. That is the
 * point of enforcing visibility on records instead of fields, and it is also surprising enough
 * that the person pressing the switch should be told rather than left to find out from a promoter.
 *
 * **Split into a control and a caller by M2-28 item 4, and the split is where it is on purpose.**
 * `travel` and `accommodation_booking` are the two tables the whole visibility decision was written
 * for — `20260820232411_rls_policies_sensitive.sql` is explicit about that — so a Travel leg's
 * switch has to say the same thing in the same shape or the two records with the same rule look like
 * two different rules. What varies is the action, the hidden fields it reads, the noun in the
 * caption and the record the accessible name points at, and those are props — the name became one of
 * them in PR #73's triage, for the reason written on `names`. What does not vary is the switch
 * itself, the visible label and the `aria-pressed` state, and those are here once.
 */
export function StaffOnlySwitch({
  kind,
  action,
  visibility,
  hidden,
  caption,
  names,
}: {
  /** The Tour's kind: the switch reads "Organisers only" on a trip (M3-23). */
  kind: TourKind;
  action: (previous: WriteState, formData: FormData) => Promise<WriteState>;
  visibility: Visibility;
  /** The ids the Server Function reads, posted as hidden fields — `day_id` and the record's own. */
  hidden: Record<string, string>;
  caption: string;
  /**
   * What this particular switch is about — "the hotel", "the 06:40 to LAX".
   *
   * **Required, because the accessible name has to distinguish one switch from another and until
   * PR #73's triage it did not.** M1c-07 had one of these on a Day and "Staff only" was a complete
   * name. M2-28 item 4 put one on every Travel leg, so a Day with three legs and a booking now
   * presents four buttons that all read "Staff only, pressed" to anybody working by ear — on the
   * control that decides whether a promoter learns where the band is sleeping. The visible label
   * stays the artboard's two words and this rides in the `sr-only` span beside it.
   */
  names: string;
}) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  const staffOnly = visibility === "staff";

  return (
    <div className="flex flex-col items-end gap-1.5">
      <form action={formAction} className="flex items-center gap-2">
        {Object.entries(hidden).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <input type="hidden" name="visibility" value={staffOnly ? "tour" : "staff"} />
        {/*
          THE HIT TARGET IS BIGGER THAN THE SWITCH, and the switch is still the artboard's 30×16.
          `design/DayEditor.dc.html` draws it at exactly that size, so this is a gap in the design
          rather than a deviation from it — and 30×16 is under WCAG 2.5.8's 24×24 minimum on the
          control that decides whether a promoter learns where the band is sleeping. Padding the
          button to 44px and drawing the switch inside it keeps the artboard's look and gives a
          thumb something to land on.

          THE ACCESSIBLE NAME NAMES THE CONTROL, NOT THE ACTION. It used to be "Staff only — make
          visible to the whole tour", which a screen reader read out with the `aria-pressed` state
          appended: "make visible to the whole tour, pressed" — a name describing the opposite of
          the state beside it. `aria-pressed` already carries on/off, so the name is the thing.
        */}
        <button
          type="submit"
          disabled={pending}
          aria-pressed={staffOnly}
          className="h-touch -my-3.5 flex cursor-pointer items-center px-2"
        >
          <span
            aria-hidden
            className={cn(
              "flex h-4 w-7.5 items-center p-0.5",
              staffOnly ? "bg-green justify-end" : "bg-rule justify-start",
              pending && "opacity-60",
            )}
          >
            <span className="bg-ground h-3 w-3" />
          </span>
          <span className="sr-only">
            {RESTRICTED_LABEL[kind]} — {names}
          </span>
        </button>
        <span
          aria-hidden
          className={cn(
            "font-label text-11 tracking-14 uppercase",
            staffOnly ? "text-green" : "text-dim",
          )}
        >
          {RESTRICTED_LABEL[kind]}
        </span>
      </form>

      <SaveState state={state} />

      <p className="text-faint text-12 max-w-64 text-right text-pretty">{caption}</p>
    </div>
  );
}

/** The booking's switch, which is what M1c-07 built and what the artboard draws. */
/**
 * Who does not get a staff-only record, in each kind's words. On a tour that is the crew and the
 * artist; on a trip it is everybody on it who is not an organiser.
 */
export function restrictedCaption(kind: TourKind, visibility: Visibility, what: string): string {
  if (visibility === "tour") {
    return `Everyone on the ${TOUR_WORD[kind]} sees ${what}.`;
  }

  return kind === "trip"
    ? "Only the organisers get it."
    : "Crew and the artist don't get it at all.";
}

export function VisibilityToggle({
  kind,
  dayId,
  bookingId,
  visibility,
  accommodationName,
}: {
  kind: TourKind;
  dayId: string;
  bookingId: string;
  visibility: Visibility;
  /** Null where the reader cannot see the Accommodation, which is the ordinary case (ADR 0002). */
  accommodationName?: string | null;
}) {
  return (
    <StaffOnlySwitch
      kind={kind}
      action={setBookingVisibility}
      visibility={visibility}
      hidden={{ day_id: dayId, booking_id: bookingId }}
      names={accommodationName ?? "the hotel"}
      caption={restrictedCaption(kind, visibility, "this")}
    />
  );
}
