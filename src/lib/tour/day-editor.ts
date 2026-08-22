import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import type { DayType, EventKind, Visibility } from "@/lib/supabase/types";
import type { TourDay } from "@/lib/tour/day-list";
import { TOUR_DAY_COLUMNS } from "@/lib/tour/day-list";

/**
 * What the day editor reads (M1c-07), from `design/DayEditor.dc.html`.
 *
 * A separate query from `DAY_SHEET_COLUMNS` rather than a reuse of it, and the difference is the
 * point: the sheet reads what it *prints* and the editor reads what it can *change*. The sheet has
 * no use for `venue_id` and the editor has none for the tour's roster, and folding them together
 * would mean every future column on either screen arriving on both.
 *
 * It is still RLS's answer on both sides (docs/adr/0002). Nothing here filters, and the editor is
 * per-viewer for exactly the same reason the sheet is — a member reading this route gets the same
 * absent HOTEL section a member reading the sheet gets, before anything decides whether to draw a
 * control over it.
 */

export const DAY_EDITOR_COLUMNS = `
  id, date, day_type, leg, city, timezone, notes, venue_id,
  tour(id, name),
  venue(id, name, city, address, notes,
        venue_person(id, role, person(id, full_name, phone))),
  event(id, title, starts_at_local, ends_at_local, day_offset, timezone,
        location, notes, sort_order, kind),
  accommodation_booking(id, confirmation_code, room_count, notes, visibility, created_at,
                        accommodation(name, address))
`;

export type EditorEvent = {
  id: string;
  title: string;
  starts_at_local: string | null;
  ends_at_local: string | null;
  day_offset: number;
  timezone: string | null;
  location: string | null;
  notes: string | null;
  sort_order: number;
  kind: EventKind | null;
};

export type EditorVenueContact = {
  id: string;
  role: string | null;
  person: { id: string; full_name: string; phone: string | null } | null;
};

export type EditorBooking = {
  id: string;
  created_at: string;
  confirmation_code: string | null;
  room_count: number | null;
  notes: string | null;
  visibility: Visibility;
  accommodation: { name: string; address: string | null } | null;
};

export type EditorDay = {
  id: string;
  date: string;
  day_type: DayType;
  leg: string | null;
  city: string | null;
  // `not null` in the schema, and `TourDay` says so too — the editor rail and `placeDetailOf` read
  // this record as one, so widening it here would only be a claim the database does not make.
  timezone: string;
  notes: string | null;
  venue_id: string | null;
  tour: { id: string; name: string } | null;
  venue: {
    id: string;
    name: string;
    city: string | null;
    address: string | null;
    notes: string | null;
    venue_person: EditorVenueContact[];
  } | null;
  event: EditorEvent[];
  accommodation_booking: EditorBooking[];
};

/**
 * May this reader write this Day?
 *
 * Asked of the database rather than worked out here, and that is the decision this function exists
 * to record. `private.is_tour_admin` is one `exists` over `tour_person`, and `tour_person` is
 * readable to anyone on the Tour — so the app *could* re-derive the answer, and would then own a
 * second copy of an authorization rule in a second language with nothing keeping the two in step.
 * This repo has already paid for that class of drift more than once. `public.can_admin_day` is a
 * `security definer` wrapper over the same function the `event`, `day` and `accommodation_booking`
 * policies call, so the screen and the policy cannot disagree.
 *
 * It is used to decide what to *draw*, never to decide what to allow. Every write goes through a
 * Server Function that asks Postgres again (`src/app/day/[id]/edit/actions.ts`), because a control
 * that is merely absent from the HTML is not a control that cannot be invoked.
 *
 * False on any failure, which is the fail-closed direction: the worst case is an admin shown a
 * read-only screen, and the alternative worst case is a member shown buttons that cannot work.
 */
export async function canAdminDay(
  supabase: SupabaseClient<Database>,
  dayId: string,
): Promise<boolean> {
  const { data, error } = await supabase.rpc("can_admin_day", { p_day_id: dayId });

  if (error) {
    console.error("[day-editor] can_admin_day failed", error.code, error.message);
    return false;
  }

  return data === true;
}

/**
 * The other Days on this Tour, for the rail down the left of the artboard.
 *
 * `TOUR_DAY_COLUMNS` and the `day-list.ts` helpers, not a second query with a second idea of what
 * a Day is called. The Tour view, the Day Sheet and this rail all name a Day through `titleOf`, so
 * a Day that reads "Big Sur" in one place cannot read "Juniper Ridge Memorial Library" in another —
 * which is the drift M1a-10 spent a whole migration deleting from the type layer.
 */
export async function tourDays(
  supabase: SupabaseClient<Database>,
  tourId: string,
): Promise<TourDay[]> {
  const { data, error } = await supabase
    .from("day")
    .select(TOUR_DAY_COLUMNS)
    .eq("tour_id", tourId)
    .order("date");

  if (error) {
    // The rail is navigation, not content. Losing it should not take the screen down — the Day
    // being edited is already loaded and every field on it still works.
    console.error("[day-editor] could not read the tour's days", error.code, error.message);
    return [];
  }

  return (data ?? []) as TourDay[];
}
