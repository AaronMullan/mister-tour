import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import type {
  ChangesetTarget,
  DayType,
  EventKind,
  TravelMode,
  Visibility,
} from "@/lib/supabase/types";
import { CHANGESET_TARGETS } from "@/lib/supabase/types";
import {
  calendarDateIn,
  matchLocalDateTime,
  parseCalendarDate,
  wallTimeLabel,
  weekdayLabel,
} from "@/lib/tour/dates";
import { todayDayId } from "@/lib/tour/day-list";
import { inScheduleOrder } from "@/lib/tour/day-sheet";
import { nightsOfBooking } from "@/lib/tour/nights";

/**
 * The Tour, written out for the extraction prompt (M2-03, docs/adr/0003).
 *
 * ADR 0003 buys one model call that "receives the Tour's existing Days, Venues, Accommodations and
 * People as context and emits proposed operations referencing those records by id". This is that
 * context, and a Correction's revision (M2-64) is the same call reading the same context again. M2-04 owns the call, the instructions and the output schema; this file owns what the
 * model is told already exists, and the mapping back from what it says to a row in the database.
 *
 * **There is no filtering here and there must not be** (docs/adr/0002). A staff-only booking is in
 * the context because the policies handed it over, not because this file decided it should be.
 * For extraction the reader is always a Tour admin — a Source is admin-only (M2-01) and extraction
 * hangs off dropping one — so there the answer is "everything on the Tour". **A question is read
 * by anybody on the Tour** (M2-68, `src/lib/tour/question.ts`), and for them the context narrows on
 * its own. That is measured rather than hoped for (M2-67):
 * `npm run probe:grounding-rls` builds this context for a `member` of the seeded Tour and finds the
 * staff-only Travel and booking, another Tour and another organization's rows all absent, while
 * the Tour admin or the secret key reads each of them — and each case went red when the policy it
 * names was loosened locally. The probe's header has the counts.
 *
 * **Which client `groundingRows` is given is the caller's to get right, and nothing here checks
 * it.** It takes any `SupabaseClient<Database>`; an earlier draft of this comment said the queries
 * "go through `createServerSupabaseClient`", which is a hope about a caller and not a property of
 * this file. Handed the secret-key client — the one `scripts/invite.mts` already builds — the same
 * four queries bypass RLS entirely and put every Venue, every Person with their email and every
 * staff-only booking into a request to a model provider, with nothing on fire.
 *
 * **That obligation is now discharged one layer up rather than left here as a sentence hoping to be
 * read** (M2-04). `extractChangeset` calls `requireSessionClient` before it reads anything, which
 * asks `getClaims` who the client is and throws on one that answers nothing — and a secret-key
 * client answers nothing, because it has no session. Every caller of `groundingRows` reaches it
 * through that check or through `scripts/probe-session.ts`, which builds a real session for the
 * same reason. What has not changed is this function: it still takes any client and still checks
 * none of this, so a fourth caller is a fourth place to get it right.
 *
 * **All ten `changeset_target` tables, not the four the ADR sentence names.** A model that
 * cannot see `event/4` cannot propose changing it, so "the set time moved to 21:30" would come
 * back as a second Event beside the first — and a set time off by an hour is the exact error ADR
 * 0003 was written about. The four in the sentence are the entity-resolution surface (which hotel,
 * which venue, which person); the other four are the records a Source most often *corrects*. The
 * section list is keyed by the enum, so an eleventh target fails the typecheck here until somebody has
 * decided how it reads.
 *
 * **Venues and Accommodations are the organisation's whole library, not this Tour's slice** —
 * which is not a widening this file chose. `venue_select_org_member` and
 * `accommodation_select_org_member` are org-scoped because, in the words of the migration that
 * wrote them, "the point of keeping them is that the next tour benefits from the last one's
 * notes". The band plays the same rooms every year; an advance naming one it played in 2024 must
 * resolve to that Venue rather than mint a second one.
 *
 * **People are narrower than that, and the first version of this paragraph said otherwise.**
 * `person` has no org-scoped select. `person_select_colleague` is `id = current_person_id() or
 * shares_tour_with_person(id)`, plus `person_select_venue_contact` for the contacts at Venues the
 * reader can see — so the People here are the reader's colleagues and those contacts, not the
 * organisation's directory. The sentence that was wrong quoted a migration comment sitting under a
 * header reading `-- Venue and Accommodation ---`. Measured rather than reasoned: a Person
 * inserted into the seeded organisation who is on no Tour and is nobody's venue contact does not
 * come back from this select read as `authenticated` with the seeded admin's claims — four rows,
 * and not the new one.
 *
 * The consequence is a real limit rather than a tidy one. An admin who has added a Person but not
 * yet put them on a Tour will see the model propose creating them again, because to this context
 * they do not exist. Widening it would mean a new policy, which is ADR 0002's to decide and not
 * this file's; it is recorded against M2-05, which is where a duplicate Person becomes a visible
 * choice rather than a silent one.
 *
 * **What is deliberately not here.** `id`, `organization_id`, `source_id`, `tour_id`,
 * `created_at`, `updated_at` and `auth_user_id` — the seven columns
 * `changeset_item_proposes_no_reserved_columns` refuses in a proposal (M2-01, widened by M2-06). A model shown a column it is forbidden to write will eventually
 * write it, and provenance is M2-06's to record rather than the model's to copy. `person.phone`
 * and `person.notes` are out too, and that is a judgement rather than a constraint: a phone number
 * is almost never what disambiguates two people, an email is (it is the string that arrives in the
 * forwarded header), and a proposal that restates a number already on file renders as an empty
 * before/after in M2-05 rather than as a wrong write.
 *
 * **That is a narrower claim than "no phone numbers leave the building", which is what an earlier
 * draft said.** Every `notes` column goes out verbatim — `day`, `event`, `travel`,
 * `accommodation_booking`, `accommodation`, `venue` and `venue_person` — and a venue contact's note
 * is exactly where somebody types a mobile number. What the exclusion buys is that the People
 * section is not a crew directory with numbers against it; it does not make this request
 * number-free, and a decision to redact free text would be a different and much larger one.
 */

/* What it reads ---------------------------------------------------------------------------------- */

/**
 * One query per root, four in all, because PostgREST embeds hang off a single table and the
 * library is not reachable from the Tour: a Venue the band played last year is joined to nothing
 * on this Tour by construction, and that is precisely why it needs to be in the context.
 *
 * Embeds are named after the **table** and not the column — M1a-09's foreign keys are composite,
 * so `venue(...)` resolves and `venue:venue_id(...)` is a PGRST200 (AGENTS.md).
 *
 * `venue_id` and `accommodation_id` are selected as raw columns rather than embedded, which is the
 * one place this file wants an id instead of a row: both point at library records that arrive in
 * full through their own query, and embedding them again would print the Ace Hotel's address once
 * per night the band sleeps there.
 */
export const GROUNDING_TOUR_COLUMNS = `
  id, name, starts_on, ends_on,
  act(name),
  tour_person(id, role, access, person(id, full_name)),
  day(id, date, day_type, leg, city, country, timezone, notes, venue_id,
      event(id, title, kind, starts_at_local, ends_at_local, day_offset, timezone, location,
            notes, sort_order),
      travel(id, mode, carrier, reference, origin, destination, depart_at_local, depart_timezone,
             arrive_at_local, arrive_day_offset, arrive_timezone, notes, visibility,
             travel_person(id, seat, notes, person(id, full_name))),
      accommodation_booking(id, day_id, accommodation_id, confirmation_code, room_count,
                            check_in_local, check_out_local, notes, visibility,
                            accommodation_booking_person(id, room, notes, person(id, full_name))))
`;

export const GROUNDING_VENUE_COLUMNS = `
  id, name, city, country, timezone, address, capacity, notes,
  venue_person(id, role, notes, person(id, full_name))
`;

export const GROUNDING_ACCOMMODATION_COLUMNS = `
  id, name, city, country, timezone, address, notes
`;

export const GROUNDING_PERSON_COLUMNS = `id, full_name, email`;

export type GroundingEvent = {
  id: string;
  title: string;
  kind: EventKind | null;
  starts_at_local: string | null;
  ends_at_local: string | null;
  day_offset: number;
  timezone: string | null;
  location: string | null;
  notes: string | null;
  sort_order: number;
};

/**
 * Who is on a leg or in a room (M2-22). One shape for both, because the two tables differ only in
 * which parent they hang off and in the word for the seat — and a section reading `seat` off one and
 * `room` off the other would be two near-identical blocks a hundred lines apart, which is the shape
 * this repo keeps finding one stale half of.
 */
export type GroundingAssignment = {
  id: string;
  notes: string | null;
  person: { id: string; full_name: string } | null;
};

export type GroundingTravelPerson = GroundingAssignment & { seat: string | null };
export type GroundingBookingPerson = GroundingAssignment & { room: string | null };

export type GroundingTravel = {
  id: string;
  mode: TravelMode;
  carrier: string | null;
  reference: string | null;
  origin: string | null;
  destination: string | null;
  depart_at_local: string | null;
  depart_timezone: string | null;
  arrive_at_local: string | null;
  arrive_day_offset: number;
  arrive_timezone: string | null;
  notes: string | null;
  visibility: Visibility;
  travel_person: GroundingTravelPerson[];
};

export type GroundingBooking = {
  id: string;
  /*
   * The ANCHOR Day, which is not the same question as which nights the stay covers — see
   * `nightsCovered` below. Selected rather than taken from the embed's nesting so this type is a
   * faithful record and `coversNight` can be handed one without fabricating a field.
   */
  day_id: string;
  accommodation_id: string;
  confirmation_code: string | null;
  room_count: number | null;
  check_in_local: string | null;
  check_out_local: string | null;
  notes: string | null;
  visibility: Visibility;
  accommodation_booking_person: GroundingBookingPerson[];
};

export type GroundingDay = {
  id: string;
  date: string;
  day_type: DayType;
  leg: string | null;
  city: string | null;
  country: string | null;
  timezone: string;
  notes: string | null;
  venue_id: string | null;
  event: GroundingEvent[];
  travel: GroundingTravel[];
  accommodation_booking: GroundingBooking[];
};

export type GroundingTour = {
  id: string;
  name: string;
  starts_on: string | null;
  ends_on: string | null;
  act: { name: string } | null;
  tour_person: {
    id: string;
    role: string | null;
    access: string;
    person: { id: string; full_name: string } | null;
  }[];
  day: GroundingDay[];
};

export type GroundingVenueContact = {
  id: string;
  role: string | null;
  notes: string | null;
  person: { id: string; full_name: string } | null;
};

export type GroundingVenue = {
  id: string;
  name: string;
  city: string | null;
  country: string | null;
  timezone: string | null;
  address: string | null;
  capacity: number | null;
  notes: string | null;
  venue_person: GroundingVenueContact[];
};

export type GroundingAccommodation = {
  id: string;
  name: string;
  city: string | null;
  country: string | null;
  timezone: string | null;
  address: string | null;
  notes: string | null;
};

export type GroundingPerson = { id: string; full_name: string; email: string | null };

/** Everything the builder needs, in the shape four queries return it. */
export type GroundingRows = {
  tour: GroundingTour;
  venues: GroundingVenue[];
  accommodations: GroundingAccommodation[];
  people: GroundingPerson[];
  /**
   * Rows the database holds that this read did not return, per target — PostgREST caps a request
   * at `max_rows`, which `supabase/config.toml` sets to 1000.
   *
   * **A cap that is not stated is the failure two other decisions in this file exist to prevent.**
   * `groundingRows` throws rather than degrading, and an empty section is written out rather than
   * omitted, both because a context that quietly stops mentioning records produces a confident
   * extraction rather than a worse one. A 1001st Venue arriving as a `200` with no marker is the
   * same failure with a different cause, so it is counted and said. Optional because
   * `groundingContext` is pure over rows and an eval builds them by hand (M2-10).
   */
  omitted?: Partial<Record<ChangesetTarget, number>>;
};

/**
 * **A failure here throws rather than degrading, which is the opposite of what the read screens
 * do**, and the difference is worth stating because it looks like an inconsistency.
 * `lastViewedAt` swallows an error and draws no markers, because the page underneath it is
 * entirely readable without them. There is no equivalent here: a context missing its Venues does
 * not produce a worse extraction, it produces a confident one — the model is told the library is
 * empty and proposes creating a Venue that already exists, and a human approving twenty lines at
 * midnight has no way to see that the twenty-first was never asked about. An ungrounded call is
 * worse than no call, so this fails loudly and M2-04 never gets a half-built prompt.
 */
export async function groundingRows(
  supabase: SupabaseClient<Database>,
  tourId: string,
): Promise<GroundingRows> {
  const [tour, venues, accommodations, people] = await Promise.all([
    supabase.from("tour").select(GROUNDING_TOUR_COLUMNS).eq("id", tourId).maybeSingle(),
    // `count: "exact"` on the three library reads, so the cap above can be noticed rather than
    // assumed away. The Tour read is one row and needs none.
    supabase.from("venue").select(GROUNDING_VENUE_COLUMNS, { count: "exact" }),
    supabase.from("accommodation").select(GROUNDING_ACCOMMODATION_COLUMNS, { count: "exact" }),
    supabase.from("person").select(GROUNDING_PERSON_COLUMNS, { count: "exact" }),
  ]);

  for (const [what, result] of [
    ["tour", tour],
    ["venue", venues],
    ["accommodation", accommodations],
    ["person", people],
  ] as const) {
    if (result.error) {
      throw new Error(
        `[grounding] could not read ${what}: ${result.error.code} ${result.error.message}`,
      );
    }
  }

  if (!tour.data) {
    // Empty is an answer on a read screen and is not one here. A Tour this reader cannot see is a
    // Tour they cannot drop a Source against, and building a context for it would ground the call
    // in nothing at all.
    throw new Error(`[grounding] no readable tour ${tourId}`);
  }

  return {
    tour: tour.data as GroundingTour,
    venues: (venues.data ?? []) as GroundingVenue[],
    accommodations: (accommodations.data ?? []) as GroundingAccommodation[],
    people: (people.data ?? []) as GroundingPerson[],
    omitted: {
      venue: dropped(venues),
      accommodation: dropped(accommodations),
      person: dropped(people),
    },
  };
}

/** How many rows the database holds beyond the ones this request returned. */
function dropped(result: { data: unknown[] | null; count: number | null }): number {
  return Math.max(0, (result.count ?? 0) - (result.data?.length ?? 0));
}

/* Handles ---------------------------------------------------------------------------------------- */

/**
 * `day/3` rather than `c1a5e000-0000-4000-8000-000000000003`, and the reason is not tokens.
 *
 * `changeset_item.target_id` has no foreign key, deliberately: `target` decides the table, so no
 * one constraint can point at eight of them (M2-01). The consequence is that a uuid the model got
 * *nearly* right is accepted by the database and matches no row when M2-06 applies it, weeks
 * later, on the record that mattered — `apply_changeset` refuses rather than skipping, so it is a
 * failed apply and not a silent no-op, but the reader is still holding an approval that did
 * nothing and an email nobody can now match to it. A handle cannot fail that way. It either
 * names something in this index or it does not, and `resolve` says which at parse time, before a
 * `changeset_item` row is written at all.
 *
 * The prefix is the `changeset_target` value on purpose, so the index can check the two halves of
 * a proposal against each other: an item claiming `target: "venue"` and `target_id: day/2` is
 * refused rather than written. That is one more place where a claim is an assertion instead.
 *
 * Numbering is per target, 1-based, in the order the sections below emit — which is a total order
 * over rows that does not depend on what Postgres returned, so the same Tour builds the same
 * context twice. M2-10's eval set and any prompt cache both need that.
 */
export type GroundingIndex = {
  /** The uuid this handle names, or null — optionally insisting it names a given target. */
  resolve(handle: string, target?: ChangesetTarget): string | null;
  /** The handle a row was written as, for M2-05 rendering a proposal back to a human. */
  handleOf(target: ChangesetTarget, id: string): string | null;
  /**
   * The Days a row is on, as uuids — empty for a row that belongs to no Day, or that this index
   * does not hold (M2-73). An Event or a Travel is on the Day it is filed under, **and on the Day
   * after where it is past midnight** (`day_offset` or `arrive_day_offset` of 1): a 00:30 van call
   * filed on the 2nd happens on the morning of the 3rd, and a Source saying so names the 3rd. A
   * booking is on its anchor `day_id` plus every night `nightsOfBooking` says it covers — the
   * anchor and `covers`, not `covers` alone, which can leave the anchor out. `resolveProposals`
   * refuses an update whose `on_day` is not in this set; `npm run probe:resolve` runs it against
   * the fixture's overnight van call and its two-night booking.
   */
  daysOf(target: ChangesetTarget, id: string): ReadonlySet<string>;
  /** How many rows the model was shown. */
  size: number;
};

type Handles = Record<ChangesetTarget, Map<string, string>>;

function emptyHandles(): Handles {
  return Object.fromEntries(CHANGESET_TARGETS.map((target) => [target, new Map()])) as Handles;
}

/* What each section says ------------------------------------------------------------------------- */

/**
 * The order the sections are written in, and the order handles are numbered in.
 *
 * The Tour's own records first, in the order somebody reads a day sheet, then the library the
 * model resolves names against. Not `CHANGESET_TARGETS` order, which is the order the enum was
 * declared in and means nothing to a reader.
 *
 * `satisfies` makes every entry a real target and `_EverySectionIsWritten` makes every target an
 * entry, so the two directions are checked the way `src/lib/supabase/types.ts` checks the enum
 * against the provenance columns. Adding a ninth `changeset_target` fails `npm run typecheck` in
 * this file until it has a section, rather than silently producing a context that never mentions
 * a table the model is allowed to write.
 */
const SECTION_ORDER = [
  "day",
  "event",
  "travel",
  "travel_person",
  "accommodation_booking",
  "accommodation_booking_person",
  "venue",
  "venue_person",
  "accommodation",
  "person",
] as const satisfies readonly ChangesetTarget[];

type Assert<T extends true> = T;
export type _EverySectionIsWritten = Assert<
  ChangesetTarget extends (typeof SECTION_ORDER)[number] ? true : false
>;

type Section = {
  /** The line under the heading. The heading itself is the target, so the two cannot disagree. */
  blurb: string;
  /** What an empty section says. Never omitted — see the note on `render` below. */
  empty: string;
  /**
   * The rows this target contributes, in handle order. `days` is set on the Day-bound targets
   * alone and is what `GroundingIndex.daysOf` answers from.
   */
  rows: (
    rows: GroundingRows,
  ) => { id: string; days?: string[]; line: (handles: Handles) => string[] }[];
};

const SECTIONS: Record<ChangesetTarget, Section> = {
  day: {
    blurb: "Every Day on this Tour, in date order. A Day is a calendar date, not an instant.",
    empty: "This Tour has no Days yet.",
    rows: ({ tour }) =>
      daysInOrder(tour).map((day) => ({
        id: day.id,
        line: (handles) => [
          field(handles.day.get(day.id), [
            ["date", day.date],
            ["weekday", weekdayOf(day.date)],
            ["day_type", day.day_type],
            ["timezone", day.timezone],
            ["city", day.city],
            ["country", day.country],
            ["leg", day.leg],
            ["venue_id", ref(handles.venue, day.venue_id)],
          ]),
          ...note(day.notes),
        ],
      })),
  },

  event: {
    blurb:
      "Everything scheduled on a Day — doors, load-in, the set. An Event with no time is malformed.",
    empty: "Nothing is scheduled anywhere on this Tour.",
    rows: ({ tour }) =>
      daysInOrder(tour).flatMap((day) =>
        inScheduleOrder(day.event, day).map((event) => ({
          id: event.id,
          days: [day.id, ...(event.day_offset === 1 ? dayAfter(tour, day) : [])],
          line: (handles) => [
            field(handles.event.get(event.id), [
              ["day_id", ref(handles.day, day.id)],
              ["starts_at_local", wallTime(event.starts_at_local)],
              ["ends_at_local", wallTime(event.ends_at_local)],
              /*
               * One `day_offset` for the record rather than a `+1` glued to each time, which is
               * what the schema says: there is one offset column and it covers both ends, so an
               * Event that starts at 00:30 ends at 01:15 on the same side of midnight. The first
               * version wrote `time(event.ends_at_local, 0)` and rendered that van call as ending
               * at a bare 01:15, which under this file's own legend read as 23h15m before it
               * started.
               */
              ["day_offset", event.day_offset === 1 ? 1 : null],
              ["kind", event.kind],
              ["title", event.title],
              ["location", event.location],
              ["timezone", zoneUnless(event.timezone, day.timezone)],
            ]),
            ...note(event.notes),
          ],
        })),
      ),
  },

  travel: {
    blurb: "How the party moves. Each end is a wall time in its own zone.",
    empty: "No Travel is recorded on this Tour.",
    rows: ({ tour }) =>
      daysInOrder(tour).flatMap((day) =>
        [...day.travel]
          // A Travel with no departure time sorts last; `99:` is after every `HH:MM:SS`.
          .sort(
            byText((travel) => `${travel.depart_at_local ?? "99:"}${SORT_SEPARATOR}${travel.id}`),
          )
          .map((travel) => ({
            id: travel.id,
            days: [day.id, ...(travel.arrive_day_offset === 1 ? dayAfter(tour, day) : [])],
            line: (handles) => [
              field(handles.travel.get(travel.id), [
                ["day_id", ref(handles.day, day.id)],
                ["mode", travel.mode],
                ["origin", travel.origin],
                ["destination", travel.destination],
                ["depart_at_local", wallTime(travel.depart_at_local)],
                ["depart_timezone", zoneUnless(travel.depart_timezone, day.timezone)],
                ["arrive_at_local", wallTime(travel.arrive_at_local)],
                ["arrive_day_offset", travel.arrive_day_offset === 1 ? 1 : null],
                ["arrive_timezone", zoneUnless(travel.arrive_timezone, day.timezone)],
                ["carrier", travel.carrier],
                ["reference", travel.reference],
                ["visibility", travel.visibility],
              ]),
              ...note(travel.notes),
            ],
          })),
      ),
  },

  /*
   * Who is on a leg (M2-22). Read under the Travel it hangs off rather than as a flat list, so a
   * model looking at `travel/3` finds its passengers in the section immediately below it.
   *
   * **The section exists even where the Travel it names does not reach this reader**, which is not a
   * leak and is worth stating: `day.travel` was filtered by `travel_select_visible` on the way in
   * (docs/adr/0002), and `travel_person` is embedded under it, so an assignment on a Travel the
   * reader cannot see is not in `rows` at all. There is no filtering written here.
   */
  travel_person: {
    blurb:
      "Who is on a Travel. `seat` is whatever the itinerary calls it — a seat number, a bench, a driver.",
    empty: "No Travel on this Tour says who is on it.",
    rows: ({ tour }) =>
      daysInOrder(tour).flatMap((day) =>
        [...day.travel]
          .sort(
            byText((travel) => `${travel.depart_at_local ?? "99:"}${SORT_SEPARATOR}${travel.id}`),
          )
          .flatMap((travel) =>
            [...travel.travel_person]
              .sort(
                byText((rider) => `${rider.person?.full_name ?? ""}${SORT_SEPARATOR}${rider.id}`),
              )
              .map((rider) => ({
                id: rider.id,
                line: (handles: Handles) =>
                  assignmentLine(handles.travel_person.get(rider.id), handles, rider, [
                    ["travel_id", ref(handles.travel, travel.id)],
                    ["seat", rider.seat],
                  ]),
              })),
          ),
      ),
  },

  accommodation_booking: {
    blurb:
      "Which nights the party sleeps where. The booking is the sensitive record, not the hotel. " +
      "A stay across several nights is ONE record, anchored on `day_id` and covering every night " +
      "in `covers` — so a night listed there is already booked and needs no second booking.",
    empty: "No nights are booked on this Tour.",
    rows: ({ tour }) =>
      daysInOrder(tour).flatMap((day) =>
        [...day.accommodation_booking].sort(byText((booking) => booking.id)).map((booking) => ({
          id: booking.id,
          days: [day.id, ...nightsOfBooking(booking, daysInOrder(tour)).map((night) => night.id)],
          line: (handles) => [
            field(handles.accommodation_booking.get(booking.id), [
              ["day_id", ref(handles.day, day.id)],
              ["covers", nightsCovered(booking, tour, handles)],
              ["accommodation_id", ref(handles.accommodation, booking.accommodation_id)],
              ["check_in_local", localDateTime(booking.check_in_local)],
              ["check_out_local", localDateTime(booking.check_out_local)],
              ["room_count", booking.room_count],
              ["confirmation_code", booking.confirmation_code],
              ["visibility", booking.visibility],
            ]),
            ...note(booking.notes),
          ],
        })),
      ),
  },

  /* Whose room is 412 (M2-22), and the twin of the section above in every respect. */
  accommodation_booking_person: {
    blurb: "Who is in which room on a booking. `room` is whatever the confirmation calls it.",
    empty: "No booking on this Tour says who is in it.",
    rows: ({ tour }) =>
      daysInOrder(tour).flatMap((day) =>
        [...day.accommodation_booking].sort(byText((booking) => booking.id)).flatMap((booking) =>
          [...booking.accommodation_booking_person]
            .sort(byText((guest) => `${guest.person?.full_name ?? ""}${SORT_SEPARATOR}${guest.id}`))
            .map((guest) => ({
              id: guest.id,
              line: (handles: Handles) =>
                assignmentLine(handles.accommodation_booking_person.get(guest.id), handles, guest, [
                  ["accommodation_booking_id", ref(handles.accommodation_booking, booking.id)],
                  ["room", guest.room],
                ]),
            })),
        ),
      ),
  },

  venue: {
    blurb:
      "Every room this organisation knows, not only the ones on this Tour. Resolve a named room to one of these before proposing a new one.",
    empty: "This organisation has no Venues on file.",
    rows: ({ venues }) =>
      [...venues]
        .sort(byText((venue) => `${venue.name}${SORT_SEPARATOR}${venue.id}`))
        .map((venue) => ({
          id: venue.id,
          line: (handles) => [
            field(handles.venue.get(venue.id), [
              ["name", venue.name],
              ["city", venue.city],
              ["country", venue.country],
              ["timezone", venue.timezone],
              ["address", venue.address],
              ["capacity", venue.capacity],
            ]),
            ...note(venue.notes),
          ],
        })),
  },

  venue_person: {
    blurb: "Who to ask about a room. A Person may be a contact at more than one Venue.",
    empty: "No Venue has a contact on file.",
    rows: ({ venues }) =>
      [...venues]
        .sort(byText((venue) => `${venue.name}${SORT_SEPARATOR}${venue.id}`))
        .flatMap((venue) =>
          [...venue.venue_person]
            .sort(
              byText(
                (contact) => `${contact.person?.full_name ?? ""}${SORT_SEPARATOR}${contact.id}`,
              ),
            )
            .map((contact) => ({
              id: contact.id,
              line: (handles) => [
                field(handles.venue_person.get(contact.id), [
                  ["venue_id", ref(handles.venue, venue.id)],
                  ["person_id", ref(handles.person, contact.person?.id ?? null)],
                  ["role", contact.role],
                ]),
                ...note(contact.notes),
              ],
            })),
        ),
  },

  accommodation: {
    blurb:
      "Every place this organisation has stayed, not only on this Tour. A hotel that exists says nothing about who is in it.",
    empty: "This organisation has no Accommodations on file.",
    rows: ({ accommodations }) =>
      [...accommodations]
        .sort(
          byText((accommodation) => `${accommodation.name}${SORT_SEPARATOR}${accommodation.id}`),
        )
        .map((accommodation) => ({
          id: accommodation.id,
          line: (handles) => [
            field(handles.accommodation.get(accommodation.id), [
              ["name", accommodation.name],
              ["city", accommodation.city],
              ["country", accommodation.country],
              ["timezone", accommodation.timezone],
              ["address", accommodation.address],
            ]),
            ...note(accommodation.notes),
          ],
        })),
  },

  person: {
    blurb: [
      "Everyone this reader can see. `role_on_tour` is derived and is not a column: who is on a",
      "Tour is `tour_person`, which is not a target and may not be proposed at all.",
    ].join("\n"),
    empty: "There is nobody on file.",
    rows: (rows) =>
      peopleInOrder(rows).map(({ person, role }) => ({
        id: person.id,
        line: (handles) => [
          field(handles.person.get(person.id), [
            ["full_name", person.full_name],
            ["email", person.email],
            /*
             * The job title, and deliberately not `access`. Knowing Rae is the tour manager is how
             * "TM" in an advance resolves to a Person; knowing she is an admin does nothing for
             * extraction, and it is the fact M2-01 kept a Source away from by leaving
             * `tour_person` out of the target enum. The name is a column on neither table, so a
             * model copying the vocabulary it was shown cannot land on a real one.
             */
            ["role_on_tour", role],
          ]),
        ],
      })),
  },
};

/* Building it ------------------------------------------------------------------------------------ */

export type GroundingContext = {
  /** The block M2-04 puts in the prompt. */
  text: string;
  /** How to get from what the model said back to a row. */
  index: GroundingIndex;
  /** Rows shown, per target, for the log line M2-04 writes beside the call. */
  counts: Record<ChangesetTarget, number>;
};

/**
 * **`now` is passed in rather than read**, the way every other date decision in this app is
 * (`src/lib/tour/dates.ts`), and it is the instant the context was *built* — not the date on the
 * email. An advance forwarded on Friday and pasted on Monday means something different by
 * "tomorrow", and this file cannot tell the difference. It states the instant it knows and says
 * what it is; deciding how much to trust a relative date in a Source is M2-04's prompt to write,
 * and since M2-62 that prompt answers differently for an email and a typed instruction.
 */
export function groundingContext(rows: GroundingRows, now: Date): GroundingContext {
  const handles = emptyHandles();
  const byHandle = new Map<string, { target: ChangesetTarget; id: string }>();
  const daysByRow = new Map<string, ReadonlySet<string>>();
  const sections = SECTION_ORDER.map((target) => ({ target, rows: SECTIONS[target].rows(rows) }));

  // Handles are assigned across every section before any line is written, because a line refers
  // forwards as often as backwards: `day/1` names `venue/2`, and the Venues are printed last.
  for (const section of sections) {
    for (const row of section.rows) {
      const map = handles[section.target];

      if (!map.has(row.id)) {
        const handle = `${section.target}/${map.size + 1}`;
        map.set(row.id, handle);
        byHandle.set(handle, { target: section.target, id: row.id });
      }

      if (row.days) {
        daysByRow.set(`${section.target}${SORT_SEPARATOR}${row.id}`, new Set(row.days));
      }
    }
  }

  const blocks = [heading(rows, now), HOW_TO_READ];

  for (const section of sections) {
    const { blurb, empty } = SECTIONS[section.target];
    const lines = section.rows.flatMap((row) => row.line(handles));

    /*
     * An empty section is written out, and that is the decision this loop exists to hold on to.
     * The seeded tour has no Travel, no Accommodation and no bookings — the real routing has none
     * and M1a-08 refused to invent any (docs/adr/0003) — so on the tour this app is dogfooded
     * against, three of these eight sections are empty today. Dropping a heading would tell the
     * model this app has no concept of a hotel booking, and the first advance to arrive would be
     * extracted into a Day note instead of the booking it describes. Saying "none yet" says the
     * true thing: the concept exists, nothing has one, propose one.
     */
    const omitted = rows.omitted?.[section.target] ?? 0;

    blocks.push(
      [
        `## ${section.target}`,
        blurb,
        "",
        // `empty` only when the section really is empty. A section that returned nothing *and*
        // reports rows it did not return is not a section with none — it is a cap, and saying
        // both would contradict itself.
        ...(lines.length > 0 ? lines : omitted > 0 ? [] : [empty]),
        ...(omitted > 0
          ? [`(and ${omitted} more this request did not return — see the note on \`omitted\`)`]
          : []),
      ].join("\n"),
    );
  }

  return {
    text: blocks.join("\n\n"),
    index: {
      resolve(handle, target) {
        const found = byHandle.get(handle.trim());
        return !found || (target !== undefined && found.target !== target) ? null : found.id;
      },
      handleOf: (target, id) => handles[target].get(id) ?? null,
      daysOf: (target, id) => daysByRow.get(`${target}${SORT_SEPARATOR}${id}`) ?? new Set(),
      size: byHandle.size,
    },
    counts: Object.fromEntries(
      SECTION_ORDER.map((target) => [target, handles[target].size]),
    ) as Record<ChangesetTarget, number>,
  };
}

/**
 * The legend, and it is short on purpose.
 *
 * **Every field name is the column name**, which is a decision and not a formatting accident. The
 * first version wrote `type`, `tz`, `time`, `conf`, `rooms`, `ref`, `from`/`to` and `name` — none
 * of which is a column, on a record whose `changeset_item.proposed` is "column values for
 * `target`" (M2-01). A model reuses the vocabulary it was shown, so shortening the names here was
 * quietly asking M2-04 to translate twelve of them back. The three exceptions are named in the text
 * rather than left to be noticed: `weekday` is derived from `date`, `covers` is derived from the
 * two check timestamps (M2-48), and `role_on_tour` is a `tour_person` column deliberately given a
 * name that is not one, because who is on a Tour is not proposable at all. **A derived field that
 * is not named here is one the model may reuse as a column**, which is what this paragraph exists
 * to prevent — `covers` was added without this line and a review caught it before it shipped.
 *
 * Everything it explains is a shape this file actually emits, so it stays true by being about the
 * format rather than about the domain — what a Day *is* belongs in M2-04's instructions beside
 * CONTEXT.md's vocabulary, and restating it here would be the same sentence in two prompts drifting
 * apart. The one domain fact that has to be here is the wall-time rule, because a reader who takes
 * `time=21:00` for an instant will convert it (docs/adr/0001).
 */
const HOW_TO_READ = [
  "# how to read this",
  "",
  "Every record already in the database is named by a handle: `day/2`, `venue/1`.",
  "Refer to an existing record only by its handle, exactly as written. Never invent one, and",
  "never write a handle for a record you are proposing to create.",
  "",
  "Fields are `name=value`, separated by two spaces, and every field name is the column name on",
  "that record — except `weekday`, `covers` and `role_on_tour`, which are derived and are not",
  "columns. A field that is missing from a line has no value on that record. A line beginning",
  "`note:` is free text a human typed about the record above it.",
  "",
  "`covers` is the one field whose absence is not emptiness. It is a space-separated list of the",
  "Day handles a booking covers, and it is written only where those are not exactly the one Day in",
  "`day_id` — so a booking with no `covers` field covers its `day_id` and nothing else, and one",
  "that names a single other Day covers that Day instead. `covers=none` covers no Day on this",
  "Tour at all.",
  "",
  "A field whose value is `unreadable` names a record that exists and did not come back. Do not",
  "propose anything about it.",
  "",
  "Times are local wall times at the place the record happens, never instants and never UTC.",
  "`day_offset=1` and `arrive_day_offset=1` mean the record is after midnight and still belongs to",
  "the Day it is written under. `check_in_local` and `check_out_local` carry a date as well as a",
  "time, because a check-out is routinely on a different date from that Day.",
  "`timezone=` appears only where a record is in a different zone from its Day.",
  "`visibility=staff` means the record is readable by Tour admins only; `tour` means everyone on",
  "the Tour.",
].join("\n");

function heading(rows: GroundingRows, now: Date): string {
  const { tour } = rows;
  const days = daysInOrder(tour);
  const today = todayDayId(days, now);
  // Null on a Tour with no Days, which then names no `local_date` and says nothing about one.
  const local = localDate(days, now);
  const starts = tour.starts_on ?? days.at(0)?.date;
  const ends = tour.ends_on ?? days.at(-1)?.date;

  return [
    "# tour",
    "",
    field(null, [
      ["act", tour.act?.name],
      ["tour", tour.name],
      /*
       * ISO, and not `dateRangeLabel` — which is `31 Aug – 7 Sep` and drops the year. A screen can
       * drop it because the tour is picked and on the header above; a model resolving "the 4th" out
       * of an email cannot. Falling back to the first and last Day is the same fallback that
       * function documents: a run whose last date is not booked yet is a real record.
       */
      ["starts", starts],
      ["ends", ends],
      ["days", days.length],
    ]),
    field(null, [
      ["context_built_at", now.toISOString()],
      ["today", today ? (todayDate(days, today) ?? null) : null],
      /*
       * Only where no Day is today, so the heading every in-run extraction is graded on is
       * unchanged. Without it the one date a model could read off this heading was the UTC date of
       * `context_built_at`, which is already tomorrow on a California evening (M2-87, #117).
       * Measured 2026-12-27 with `npm run probe:eval`: "Lobby call tomorrow at 6pm." typed at 20:00
       * the evening before the first Day went on the second Day in 6 of 6 runs with this field
       * mutated to the UTC date, and in 2 of 6 with it as written. `npm run probe:question` asserts
       * the date. It is not what moved the old case's "Lobby call tomorrow at 9.", which went on the
       * second Day either way; `instruction-names-tomorrow-before-the-tour` says why.
       */
      ...(today || !local
        ? []
        : ([
            ["local_date", local.date],
            ["local_zone", local.zone],
          ] satisfies [string, FieldValue][])),
    ]),
    /*
     * Only where there are dates to point at. A Tour with no `starts_on`, no `ends_on` and no Days
     * prints neither field — `field` drops an absent pair — and the sentence then referred the
     * reader to dates that are not above it.
     *
     * **Written for extraction, and a question reads it too** (M2-68). A question has no Source, and
     * "what's on tomorrow?" asked the evening before a run is about the asker's date, so
     * `src/lib/tour/question.ts` adds the date it was asked on and tells the model to read relative
     * dates from that rather than from this sentence (PR #96's review).
     */
    ...(today
      ? []
      : local
        ? [
            "",
            "No Day on this Tour is today. `local_date` is the date where the Tour is as this was",
            "built. A relative date in an email resolves against the dates above, not against the",
            "day you are reading it.",
          ]
        : starts || ends
          ? [
              "",
              "No Day on this Tour is today. A relative date in a Source resolves against the dates",
              "above, not against the day you are reading it.",
            ]
          : ["", "This Tour has no dates and no Days. Nothing here anchors a relative date."]),
  ].join("\n");
}

/**
 * The date where the tour is: in the zone of the next Day if the run has not reached today,
 * otherwise the last Day's (PR #96's review, for questions; M2-87, #117, for extraction). Null for
 * a Tour with no Days, which has no zone to read a date in.
 *
 * During the run the heading's own `today` already answers, and this agrees with it. It is the
 * reader's date and not a Day: the evening before a run it is the day before the first Day.
 */
export function localDate(
  days: readonly { date: string; timezone: string }[],
  now: Date,
): { date: string; zone: string } | null {
  const ordered = [...days].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const next = ordered.find((day) => day.date >= calendarDateIn(day.timezone, now));
  const zone = (next ?? ordered.at(-1))?.timezone;

  return zone ? { date: calendarDateIn(zone, now), zone } : null;
}

/**
 * Today's date rather than today's handle, because the heading is written before handles exist.
 *
 * Which Day is today is `todayDayId`'s answer and it is per-Day against that Day's own zone — a
 * show in Big Sur is still tonight's show to somebody two zones away (docs/adr/0001). The heading
 * names the date; the `day` section names the handle.
 */
function todayDate(days: GroundingDay[], todayId: string): string | undefined {
  return days.find((day) => day.id === todayId)?.date;
}

/* Shaping one line -------------------------------------------------------------------------------- */

type FieldValue = string | number | null | undefined;

/**
 * `day/2  date=2026-09-01  type=show`, with absent fields absent rather than filled with a dash.
 *
 * A placeholder would need explaining in the legend and would cost a token on every empty field of
 * every row; leaving the field out says the same thing and says it in the format's own terms. Two
 * spaces separate fields so a value containing one (`city=Big Sur`) still reads unambiguously,
 * which is why every value is collapsed to single spaces on the way in.
 */
function field(handle: string | null | undefined, pairs: [string, FieldValue][]): string {
  const written = pairs
    .filter(([, value]) => value !== null && value !== undefined && `${value}`.trim() !== "")
    .map(([name, value]) => `${name}=${inline(`${value}`)}`);

  return [handle, ...written].filter(Boolean).join("  ");
}

/**
 * A note, indented and kept whole.
 *
 * `day.notes` is where the tour manager writes the thing no column holds — "Airport not decided —
 * LAX or Burbank" is the seeded example, and it is the sentence an incoming advance answers. It
 * keeps its own line breaks because a note is prose and a collapsed paragraph reads worse for no
 * saving; it is indented so a multi-line note cannot be mistaken for the next record.
 */
function note(value: string | null | undefined): string[] {
  const written = value?.trim();
  return written
    ? written.split("\n").map((line, at) => (at === 0 ? `  note: ${line}` : `  ${line}`))
    : [];
}

/** Whitespace collapsed, so a field never breaks the two-space separator or the line. */
function inline(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

/** `21:00` from the `HH:MM:SS` a Postgres `time` column arrives as. */
function wallTime(value: string | null): string | null {
  return value ? wallTimeLabel(value) : null;
}

/**
 * `2026-09-02 15:00` for the two `timestamp` columns, wrapping `matchLocalDateTime`.
 *
 * **The function moved to `src/lib/tour/dates.ts` in M2-05 and the reason it moved is worth the
 * line.** It was written here, privately, when M2-03 found `check_in_local` rendering as raw ISO in
 * the grounding context — and being private is exactly why M2-05 reproduced the identical bug on
 * the review screen, rendering the same two columns from the same table with the `T` still in them.
 * A fix nobody else can find is a fix that gets made twice. `dates.ts` is where AGENTS.md says date
 * handling lives, and it is where `wallTimeLabel` — whose "returns anything else unchanged" is the
 * whole reason this exists — already was.
 *
 * The null handling stays here because that is this file's shape: every `field` value is nullable
 * and a section renders nothing for a null.
 */
function localDateTime(value: string | null): string | null {
  // `?? value` keeps the echo-on-decline SHAPE: a value that is not a local date-time is emitted as
  // it came, and `field` drops it if it is blank. `matchLocalDateTime` answers null for "declined"
  // rather than echoing its input — see the note on it in `dates.ts`.
  //
  // Not "behaviour exactly as it was", which is what this said until the comment audit. What counts
  // as a local date-time narrowed in the same commit, so `"2026-02-31T15:00"` and an offset-bearing
  // value are declined now where they used to be converted. No value from the database can be
  // either — both columns are `timestamp` — so the emitted context is unchanged in practice, and
  // "in practice" is the honest qualifier the first version left out.
  return value === null ? null : (matchLocalDateTime(value) ?? value);
}

/**
 * A reference to another record: its handle, or `unreadable` when the row it names did not arrive.
 *
 * **An absent field and an unresolvable one had the same shape, and one of them is impossible.**
 * `field` drops a pair whose value is null, which the legend explains as "this record has no
 * value there" — true for `day.venue_id`, and untrue for `accommodation_booking.accommodation_id`,
 * which is `not null` in the schema. A booking whose Accommodation did not come back was printing
 * as a booking with no hotel at all, which is not a state the database can hold.
 *
 * Every reference resolves today: the composite foreign keys carry `organization_id`, so a parent
 * a reader can see has a referent they can see. That is a property of the current policies rather
 * than a guarantee, and this is what says so out loud if it ever stops being one.
 */
function ref(handles: Map<string, string>, id: string | null): string | null {
  return id ? (handles.get(id) ?? "unreadable") : null;
}

/**
 * One assignment row, written the same way for both of M2-22's tables.
 *
 * They differ in exactly two fields — which parent they name and whether the free-text column is
 * called `seat` or `room` — so those arrive as pairs and everything else is written once. Two
 * near-identical blocks a hundred lines apart is the shape this repo keeps finding one stale half
 * of; `person_id` in particular is the field that must resolve, and it resolves in one place.
 */
function assignmentLine(
  handle: string | undefined,
  handles: Handles,
  assignment: GroundingAssignment,
  own: [string, FieldValue][],
): string[] {
  const [parent, ...rest] = own;

  return [
    field(handle, [
      parent,
      ["person_id", ref(handles.person, assignment.person?.id ?? null)],
      ...rest,
    ]),
    ...note(assignment.notes),
  ];
}

/**
 * The nights this booking covers, as Day handles — and null where that is just the anchor.
 *
 * **The context answered "which bookings are FILED on this Day" and called it "which nights the
 * party sleeps where" (M2-48).** Those are the same question only for a one-night stay: a booking
 * spanning several nights is one row anchored on one `day_id`, so the section's own blurb was false
 * of every night after the first. This makes it true.
 *
 * **It does NOT fix a measured failure, and M2-48 opened claiming it would.** The task was written
 * against a duplicate booking — the model told a Day has nowhere to sleep, proposing a second room
 * for a night already covered — and that did not reproduce over 18 runs on `opus-4.8`. A two-by-two
 * of 12, a leading Source and a neutral one against a build carrying this field and a build with it
 * stripped, declined the duplicate in all four cells. PR #91's review then found the confound: the
 * Source quoted the existing booking's own confirmation code, so a string match explained the
 * result. Removing it changed nothing (3 of 3, field stripped), and asking for the SAME hotel on a
 * night the stay does NOT cover produced the booking (3 of 3, field stripped) — so the model is
 * reading the interval per night rather than matching a hotel, using columns that were always here.
 * So this is the implicit made explicit and the blurb made honest, not a bug fix, and
 * `already-booked-that-night` in `scripts/eval-cases.ts` guards the behaviour rather than
 * evidencing this field.
 *
 * **Emitted only where it differs from `day_id`**, the way `day_offset` and `zoneUnless` are, so
 * the one-night stays that are most of any tour stay quiet and a spanning one is visible as such.
 * A booking covering nothing says so rather than falling silent: dates that land outside the Tour
 * are a data error, and silence is the very reading this function exists to remove.
 *
 * `coversNight` is M2-45's, asserted by `npm run probe:nights` — the half-open interval, the anchor
 * fallback for an undated booking and the degenerate check-out-before-check-in case are all settled
 * there, and none of that is re-decided here.
 */
function nightsCovered(
  booking: GroundingBooking,
  tour: GroundingTour,
  handles: Handles,
): string | null {
  const covered = nightsOfBooking(booking, daysInOrder(tour));

  if (covered.length === 0) return "none";
  if (covered.length === 1 && covered[0]!.id === booking.day_id) return null;

  return covered.map((day) => ref(handles.day, day.id)).join(" ");
}

/**
 * A zone worth printing: the record's own, and only where it is not the Day's.
 *
 * Compared as exact strings, which relies on one spelling — see `zoneLabel` in `day-sheet.ts` for
 * which writers guarantee it and which do not.
 */
function zoneUnless(zone: string | null, dayZone: string): string | null {
  return zone && zone !== dayZone ? zone : null;
}

/** The Day dated the calendar day after `day`, if this Tour has one — for `daysOf` (M2-73). */
function dayAfter(tour: GroundingTour, day: GroundingDay): string[] {
  const parsed = parseCalendarDate(day.date);

  if (!parsed) return [];

  parsed.setUTCDate(parsed.getUTCDate() + 1);
  const next = parsed.toISOString().slice(0, 10);

  return daysInOrder(tour)
    .filter((other) => other.date === next)
    .map((other) => other.id);
}

function weekdayOf(date: string): string | null {
  const parsed = parseCalendarDate(date);
  return parsed ? weekdayLabel(parsed) : null;
}

/**
 * A total order, from a string, so a section built twice is built the same.
 *
 * **The separator is load-bearing and its absence was a bug.** Concatenating a name and an id
 * bare puts `"Chris" + id` *after* `"Chris Turner" + id`, because a space is below every hex
 * character — so "sorted by name" was not sorted by name. A NUL cannot appear in either half.
 *
 * Every sort here ends in the row's `id` for the same reason `inScheduleOrder` does: PostgREST
 * hands back an embed in heap order, which changes when a row is updated (M1c-07), and a handle
 * that moves between two builds is a handle M2-10 cannot diff and a prompt cache cannot hit.
 *
 * **Code points rather than `localeCompare`**, which is the one place this file disagrees with the
 * screens beside it. `localeCompare` with no locale reads the runtime's, and a handle that depends
 * on the runtime's locale is a handle that can differ between a laptop and CI — which is exactly
 * the reproducibility M2-10 needs. A screen sorting people by name wants the reader's collation and
 * is right to; a prompt wants the same answer everywhere.
 *
 * **Nine of the ten sections, not all ten.** `event` does not sort through this at all: it
 * delegates to `inScheduleOrder`, whose final tie-break is `a.id.localeCompare(b.id)`
 * (`day-sheet.ts`). That is deliberate — one function decides what order the night runs in, for
 * this and for three screens — so making the sentence literally true would mean changing a shared
 * sort for a reason none of its other callers has. The tie-break only fires between two Events at
 * the same instant with the same `sort_order`, and only then over two uuids; recorded against
 * M2-10 rather than papered over here.
 */
const SORT_SEPARATOR = "\u0000";

function byText<T>(key: (row: T) => string): (a: T, b: T) => number {
  return (a, b) => {
    const left = key(a);
    const right = key(b);
    return left < right ? -1 : left > right ? 1 : 0;
  };
}

function daysInOrder(tour: GroundingTour): GroundingDay[] {
  return [...tour.day].sort(byText((day) => `${day.date}${SORT_SEPARATOR}${day.id}`));
}

/**
 * The People, merged from the library and from the embeds that mention them.
 *
 * The two should be the same set — `person_select_colleague` and `person_select_venue_contact` are
 * exactly who a reader may see, and the library query asks for all of them. The merge is here so
 * that if they ever come apart, a Person named by `venue_person/2` still has a line of their own
 * rather than a handle pointing at nothing. Sorted by name, with the id breaking ties, so two
 * people called Chris Turner keep their handles between builds.
 */
function peopleInOrder(rows: GroundingRows): {
  person: GroundingPerson;
  role: string | null;
}[] {
  const byId = new Map<string, GroundingPerson>();

  for (const person of rows.people) {
    byId.set(person.id, person);
  }

  for (const member of rows.tour.tour_person) {
    if (member.person && !byId.has(member.person.id)) {
      byId.set(member.person.id, { ...member.person, email: null });
    }
  }

  for (const venue of rows.venues) {
    for (const contact of venue.venue_person) {
      if (contact.person && !byId.has(contact.person.id)) {
        byId.set(contact.person.id, { ...contact.person, email: null });
      }
    }
  }

  const onTour = new Map(
    rows.tour.tour_person
      .filter((member) => member.person)
      .map((member) => [member.person!.id, member] as const),
  );

  return [...byId.values()]
    .sort(byText((person) => `${person.full_name}${SORT_SEPARATOR}${person.id}`))
    .map((person) => ({ person, role: onTour.get(person.id)?.role ?? null }));
}
