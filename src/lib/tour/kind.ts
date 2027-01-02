import type { DayType, TourKind } from "@/lib/supabase/types";
import { DAY_TYPES } from "@/lib/supabase/types";

/**
 * What a Tour's kind changes on screen (M3-23, #132; ADR 0009).
 *
 * The glossary and the code keep Tour. A reader of a trip sees it called a Trip, its admins called
 * organisers, no chip on an ordinary day, and none of touring's own fields. Who sees what does not
 * change: `staff` still means the Tour's admins and nothing else.
 *
 * **The database is the guarantee and this file is the courtesy.**
 * `20270101120000_tour_kind.sql` refuses a touring-only value on a trip with `23514`. What this
 * file decides is only what a screen offers and what it calls things, so that an organiser is never
 * handed a choice the database will then refuse.
 */

/**
 * The kind to draw, when the Tour did not come back with the row.
 *
 * `touring` because that is every Tour made before M3-22, and because drawing a touring Tour as it
 * has always been drawn is the answer that changes nothing. A Day's `tour` embed is null only when
 * RLS withheld the Tour, which it does not for a reader who can see the Day.
 */
export function kindOf(tour: { kind: TourKind } | null | undefined): TourKind {
  return tour?.kind ?? "touring";
}

/** `tour` or `trip`, lowercase, for the middle of a sentence. */
export const TOUR_WORD: Record<TourKind, string> = { touring: "tour", trip: "trip" };

/** `Tour` or `Trip`, for a label. Uppercase is the label face's CSS, not the string. */
export const TOUR_LABEL: Record<TourKind, string> = { touring: "Tour", trip: "Trip" };

/**
 * The words for `visibility = 'staff'`. The records are the same records and the rule is the same
 * rule (`20260820232411_rls_policies_sensitive.sql`): a trip has no staff, and calls the people
 * running it organisers.
 */
export const RESTRICTED_LABEL: Record<TourKind, string> = {
  touring: "Staff only",
  trip: "Organisers only",
};

/** What `tour_person.access = 'admin'` is called beside a Person's name. */
export const ADMIN_LABEL: Record<TourKind, string> = {
  touring: "Tour admin",
  trip: "Organiser",
};

/**
 * The day types a Tour of this kind accepts, in the order the day editor offers them.
 *
 * The trip's list has to match `private.day_fits_tour_kind`, which refuses `show`, `press` and
 * `rehearsal` on a trip. A type offered here and refused there is a failed save. `npm run
 * probe:kind` checks the two lists.
 */
export const DAY_TYPES_OF: Record<TourKind, readonly DayType[]> = {
  touring: DAY_TYPES,
  trip: ["travel", "off"],
};

/**
 * Whether the day type is worth a chip.
 *
 * An off Day on a trip draws none, because every vacation day is a day off (ADR 0009). The chip
 * would say nothing a reader needs, on almost every row.
 */
export function drawsDayTypeChip(kind: TourKind, dayType: DayType): boolean {
  return !(kind === "trip" && dayType === "off");
}

/**
 * Whether a Day can have a Venue and an Event can be a set or a van call.
 *
 * Both are touring's alone. A trip writes a place into an Event's free-text `location`, and a
 * "leave by" time is an Event titled like any other (ADR 0009).
 */
export function hasTouringFields(kind: TourKind): boolean {
  return kind === "touring";
}
