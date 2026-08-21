import { Constants } from "./database.types";
import type { Enums, Tables, TablesInsert, TablesUpdate } from "./database.types";

export type { Database, Json } from "./database.types";
export type { Enums, Tables, TablesInsert, TablesUpdate };

/**
 * The domain vocabulary, in the words CONTEXT.md insists on, over the generated rows.
 *
 * The generated file is the source of truth and must not be hand-edited — `npm run db:types`
 * rewrites it from the migrations. This file only renames and re-exports.
 *
 * It used to do more. The closed sets were CHECK constraints, which the generator cannot see, so
 * every one of them arrived as plain `string` and this file restated all four by hand to get a
 * usable union back. That was two copies of the same list in two languages with nothing keeping
 * them in step. They are native enums as of M1a-10, so both the unions and the value arrays below
 * are derived — adding a day type is now one migration and a regenerate, and there is no second
 * list to forget.
 */

/** Day types, and the palette hangs off them: show orange, travel blue, off green. */
export type DayType = Enums<"day_type">;
export const DAY_TYPES = Constants.public.Enums.day_type;

/** Whole-record visibility. 'staff' resolves to Tour admins — see M1a-03. */
export type Visibility = Enums<"visibility">;
export const VISIBILITIES = Constants.public.Enums.visibility;

/** What a Person may do on a Tour. Distinct from `role`, which is a job title. */
export type TourAccess = Enums<"tour_access">;
export const TOUR_ACCESS_LEVELS = Constants.public.Enums.tour_access;

/**
 * Which Event the Day Sheet draws in orange, or null for an ordinary schedule row. Never inferred
 * from an Event's title — see the migration that adds it (M1c-04).
 */
export type EventKind = Enums<"event_kind">;
export const EVENT_KINDS = Constants.public.Enums.event_kind;

/** How a Travel moves people. */
export type TravelMode = Enums<"travel_mode">;
export const TRAVEL_MODES = Constants.public.Enums.travel_mode;

/**
 * An Event after midnight belongs to the Day it followed, and renders as "+1" rather than being
 * reordered onto the next Day (docs/adr/0001).
 *
 * This one is still narrowed by hand, and deliberately so. It is a smallint the schema constrains
 * to 0 or 1, not a named set of things — an enum of "zero" and "one" would be worse than the
 * CHECK. So this is the one remaining place where the type is a claim about the schema rather than
 * a reading of it: widen the CHECK and this stays a lie until someone edits it.
 */
export type DayOffset = 0 | 1;

export type Organization = Tables<"organization">;
export type Person = Tables<"person">;
export type Act = Tables<"act">;
export type Venue = Tables<"venue">;
export type Accommodation = Tables<"accommodation">;
export type Tour = Tables<"tour">;
export type ShareLink = Tables<"share_link">;
export type Day = Tables<"day">;
export type AccommodationBooking = Tables<"accommodation_booking">;
export type TourPerson = Tables<"tour_person">;

export type Event = Omit<Tables<"event">, "day_offset"> & {
  day_offset: DayOffset;
};

export type Travel = Omit<Tables<"travel">, "arrive_day_offset"> & {
  arrive_day_offset: DayOffset;
};

export type NewDay = TablesInsert<"day">;
export type NewEvent = TablesInsert<"event">;
export type DayUpdate = TablesUpdate<"day">;
export type EventUpdate = TablesUpdate<"event">;
