import { Constants } from "./database.types";
import type { Database, Enums, Tables, TablesInsert, TablesUpdate } from "./database.types";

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

/** `touring` or `trip`, fixed when the Tour is created (ADR 0009). `src/lib/tour/kind.ts` says what each allows. */
export type TourKind = Enums<"tour_kind">;
export const TOUR_KINDS = Constants.public.Enums.tour_kind;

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

/** What a human dropped into the chat — a paste, a screenshot, a PDF advance (M2-01). */
export type SourceKind = Enums<"source_kind">;
export const SOURCE_KINDS = Constants.public.Enums.source_kind;

/** Where a Changeset got to, and the human's decision on one of its items (M2-05, M2-06). */
export type ChangesetStatus = Enums<"changeset_status">;
export const CHANGESET_STATUSES = Constants.public.Enums.changeset_status;
export type ChangesetItemStatus = Enums<"changeset_item_status">;
export const CHANGESET_ITEM_STATUSES = Constants.public.Enums.changeset_item_status;

/** What one proposed line does, and to which table. Deletion is deliberately not in the set. */
export type ChangesetOperation = Enums<"changeset_operation">;
export const CHANGESET_OPERATIONS = Constants.public.Enums.changeset_operation;

/**
 * What a model was asked to do, and how the request ended (M2-11).
 *
 * The five statuses are one per branch `extractChangeset` can actually reach, so they read against
 * that function rather than as generic outcomes — `truncated` is the AI SDK's
 * `NoOutputGeneratedError` and `schema_violation` is `NoObjectGeneratedError`, which are different
 * classes with different cost profiles. `repaired` is the fifth and was four until M2-15: a
 * `NoObjectGeneratedError` whose payload came back out of a double-encoded envelope, so the call
 * both violated the schema and produced a Changeset.
 */
export type ModelCallPurpose = Enums<"model_call_purpose">;
export const MODEL_CALL_PURPOSES = Constants.public.Enums.model_call_purpose;
export type ModelCallStatus = Enums<"model_call_status">;
export const MODEL_CALL_STATUSES = Constants.public.Enums.model_call_status;

/**
 * The tables extraction may write (M2-01, docs/adr/0003).
 *
 * The two assertions below are the whole point of this block. `changeset_target` and the ten
 * `source_id` provenance columns are one decision written down in two places, and nothing in
 * Postgres makes them agree — so a migration that adds a value to the enum without adding the
 * column, or the column without the value, would be accepted by the database and discovered by
 * M2-06 at apply time. Here they are checked against each other on every `npm run typecheck`,
 * derived from the generated types rather than restated, so neither list can drift.
 */
export type ChangesetTarget = Enums<"changeset_target">;
export const CHANGESET_TARGETS = Constants.public.Enums.changeset_target;

/**
 * Every table in `public` whose row carries a `source_id`, read off the generated types — minus the
 * two whose `source_id` is not provenance at all. `changeset.source_id` names the Source a proposal
 * was made *from* and `model_call.source_id` names the Source a request to a model provider was
 * *about*; the ten below name the Source a record was extracted *out of*. Same column name, three
 * different facts, and conflating them is what this exclusion exists to prevent.
 *
 * The exclusion list is the cost of the assertion and worth stating as such: a table added later
 * with a `source_id` that means something else again fails the typecheck until it is named here,
 * which is the failure this is for — it is a prompt to decide, not a rule to satisfy. M2-11 was
 * exactly that. `model_call` was added, `npm run typecheck` failed on
 * `_EveryProvenanceIsATarget` with no human having thought about it, and the answer was that a
 * meter is not a record extracted out of an email. M2-63 was the second: `thread_message.source_id`
 * names the Source a card in a Thread is *for*, and a card is not extracted out of anything.
 * M2-64 was the third: `correction.source_id` names the Source a Correction *amends*.
 */
type PublicTables = Database["public"]["Tables"];
type TableWithSourceId = {
  [K in keyof PublicTables & string]: "source_id" extends keyof PublicTables[K]["Row"] ? K : never;
}[keyof PublicTables & string];
type ProvenanceTable = Exclude<
  TableWithSourceId,
  "changeset" | "correction" | "model_call" | "thread_message"
>;

/**
 * Both directions, because each catches a different mistake: the first fails when a target has no
 * provenance column, the second when a table grows one without becoming a target.
 *
 * The conditionals yield `false` rather than `never` on purpose. `Assert<T extends true>` accepts
 * `never` — it is assignable to everything — so a `? true : never` form compiles no matter what
 * and asserts nothing. Both probes were run against a deliberately broken pair to confirm they
 * fail; the `never` version did not. Type-only, emits nothing.
 */
type Assert<T extends true> = T;
export type _EveryTargetHasProvenance = Assert<
  ChangesetTarget extends ProvenanceTable ? true : false
>;
export type _EveryProvenanceIsATarget = Assert<
  ProvenanceTable extends ChangesetTarget ? true : false
>;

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
export type Source = Tables<"source">;
export type Changeset = Tables<"changeset">;
export type ChangesetItem = Tables<"changeset_item">;
export type ModelCall = Tables<"model_call">;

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
