import type { EventKind, TravelMode, Visibility } from "@/lib/supabase/types";
import {
  instantOfWallTime,
  parseCalendarDate,
  wallTimeLabel,
  zoneAbbreviation,
} from "@/lib/tour/dates";
import type { TourDay } from "@/lib/tour/day-list";

/**
 * What the Day Sheet makes of one Day (M1c-04).
 *
 * Pure functions over rows that have already come back through RLS, exactly as `day-list.ts` is.
 * There is no filtering here and there must never be — whether a reader sees a staff-only booking
 * is settled by the policies, per query (docs/adr/0002). A hidden record does not arrive marked
 * hidden; it does not arrive. So every section below renders what it was handed and draws nothing
 * where it was handed nothing, which is the same shape an absent record and an unbooked hotel
 * both have, and deliberately so: a "hidden" placeholder would leak the fact of the record.
 */

/**
 * One query, and the embeds carry their own policies.
 *
 * PostgREST resolves an embedded resource as the same role in the same statement, so `event`,
 * `travel` and `accommodation_booking` are each filtered by their own policies on the way out —
 * the staff/tour split included. That is why this is one round trip rather than four with a
 * `visibility` filter written four times, and why there is nothing here to forget.
 *
 * Every embed is named after the **table** and not the column, because M1a-09 made these foreign
 * keys composite: `venue(...)` resolves and `venue:venue_id(...)` is a PGRST200.
 *
 * Broken across lines on purpose, and it is safe to do so — which is worth stating because the
 * first version of this comment said the opposite and was wrong. supabase-js parses this string as
 * a *type* to infer the result shape, and both halves of it eat whitespace: the type-level parser
 * defines `Whitespace` as space, newline or tab and strips it before every identifier
 * (`postgrest-js/dist/index.d.mts`), and `select()` strips every unquoted whitespace character at
 * runtime before the URL is built. What it does need is a string *literal* — a `const` template
 * literal is one, so the inference is identical either way. Checked at both levels rather than
 * assumed, after the claim to the contrary survived into a merged branch.
 */
export const DAY_SHEET_COLUMNS = `
  id, date, day_type, leg, city, timezone, notes, updated_at,
  venue(name, city, address, notes, venue_person(id, role, person(full_name, phone))),
  tour(name, tour_person(id, role, access, person(full_name, phone))),
  event(id, title, starts_at_local, day_offset, timezone, location, notes, sort_order, kind,
        updated_at),
  travel(id, mode, reference, carrier, origin, destination,
         depart_at_local, depart_timezone,
         arrive_at_local, arrive_day_offset, arrive_timezone,
         notes, visibility, updated_at,
         travel_person(id, seat, person(full_name))),
  accommodation_booking(id, confirmation_code, room_count, notes, visibility, updated_at,
                        accommodation(name, address),
                        accommodation_booking_person(id, room, person(full_name)))
`;

export type SheetEvent = {
  id: string;
  title: string;
  starts_at_local: string | null;
  /*
   * `number`, not the `DayOffset` in `src/lib/supabase/types.ts`. That narrowing is a claim about
   * a CHECK constraint the type generator cannot see, so asserting it here would mean casting the
   * query result to make a promise the database is keeping anyway — and this screen only ever
   * asks whether it is 1.
   */
  day_offset: number;
  timezone: string | null;
  location: string | null;
  notes: string | null;
  sort_order: number;
  kind: EventKind | null;
  updated_at: string;
};

export type SheetTravel = {
  id: string;
  mode: TravelMode;
  reference: string | null;
  carrier: string | null;
  origin: string | null;
  destination: string | null;
  depart_at_local: string | null;
  depart_timezone: string | null;
  arrive_at_local: string | null;
  arrive_day_offset: number;
  arrive_timezone: string | null;
  notes: string | null;
  visibility: Visibility;
  updated_at: string;
  travel_person: SheetTravelPerson[];
};

export type SheetBooking = {
  id: string;
  confirmation_code: string | null;
  room_count: number | null;
  notes: string | null;
  visibility: Visibility;
  updated_at: string;
  accommodation: { name: string; address: string | null } | null;
  accommodation_booking_person: SheetBookingPerson[];
};

/**
 * Who is on a leg, or in a room (M2-22) — one shape for both, because the sheet prints them the same
 * way and the only difference is the word for the free-text column.
 *
 * `person` is nullable because the embed is: `person_select_colleague` admits everyone who shares a
 * Tour with the reader, so on a Day Sheet this is never null in practice — but it is the shape
 * PostgREST answers with, and `assignmentLabels` drops such a row rather than printing a seat with
 * nobody in it. The same call `venueContactsOf` makes, for the same reason.
 */
export type SheetAssignment = { id: string; person: { full_name: string } | null };
export type SheetTravelPerson = SheetAssignment & { seat: string | null };
export type SheetBookingPerson = SheetAssignment & { room: string | null };

/**
 * `Rae Whitcombe 12A`, in the order the names sort, for a leg or a booking.
 *
 * **Printed as names and not as a count**, which is the whole of M2-22: `room_count = 6` was already
 * on the booking and answered nothing, and "6 rooms" beside six names is two facts rather than one
 * restated. A row whose Person did not resolve is dropped — a seat number with nobody against it is
 * a labelled blank, which `venue_contact`'s migration argues at length is worse than an absence.
 *
 * Sorted by name then id, so the list is stable across renders: PostgREST returns an embed in heap
 * order, which moves when a row is updated, and this one is now written from a screen.
 */
export function assignmentLabels(
  rows: (SheetAssignment & { seat?: string | null; room?: string | null })[],
): string[] {
  return rows
    .filter((row) => row.person !== null)
    .map((row) => ({
      id: row.id,
      name: row.person!.full_name,
      detail: present(row.seat ?? row.room ?? null),
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map((row) => joinParts([row.name, row.detail], " ") ?? row.name);
}

/**
 * Structurally a `TourDay` and more, so the four helpers in `day-list.ts` — `titleOf`,
 * `placeDetailOf`, `unresolvedLabel`, `venueOf` — read this without a second implementation. Two
 * screens naming the same Day differently is the drift M1a-10 spent a migration deleting.
 */
export type SheetDay = TourDay & {
  notes: string | null;
  venue: {
    name: string;
    city: string | null;
    address: string | null;
    notes: string | null;
    venue_person: { id: string; role: string | null; person: SheetPerson | null }[];
  } | null;
  tour: {
    name: string;
    tour_person: {
      id: string;
      role: string | null;
      access: string;
      person: SheetPerson | null;
    }[];
  } | null;
  event: SheetEvent[];
  travel: SheetTravel[];
  accommodation_booking: SheetBooking[];
};

type SheetPerson = { full_name: string; phone: string | null };

/** Free text, trimmed, and empty is the same as absent — the rule `day-list.ts` sets out. */
function present(value: string | null | undefined): string | null {
  return value?.trim() || null;
}

/**
 * Whether a whole section is staff-only, which is what decides where the STAFF ONLY marker goes.
 *
 * On the section when it speaks for everything under it, on the individual record when it does not
 * — see the note where the Day Sheet renders it. Shared with the plain-text export (M1c-05) rather
 * than decided twice: the two would disagree the first time either changed, and the one that got it
 * wrong would be the one leaving the app.
 */
export function isAllStaff(records: { visibility: Visibility }[]): boolean {
  return records.every((record) => record.visibility === "staff");
}

/** Joins the parts that are actually there with the artboard's separator, or nothing at all. */
export function joinParts(parts: (string | null | undefined)[], separator = " · "): string | null {
  const written = parts.map(present).filter((part): part is string => part !== null);
  return written.length === 0 ? null : written.join(separator);
}

/* Schedule ------------------------------------------------------------------------------------ */

export type ScheduleRow = {
  event: SheetEvent;
  /** `21:00`, or null for an Event with no time — which CONTEXT.md says is not an Event. */
  time: string | null;
  /** The Event's own zone, shown only where it differs from the Day's (docs/adr/0001). */
  zone: string | null;
  detail: string | null;
  location: string | null;
};

/**
 * The fields a schedule sort needs, structurally — so the Day Sheet's `SheetEvent` and the day
 * editor's `EditorEvent` both satisfy it without either importing the other's shape.
 */
export type SortableEvent = {
  id: string;
  starts_at_local: string | null;
  timezone: string | null;
  day_offset: number;
  sort_order: number;
};

/**
 * Put a Day's Events in the order they happen. **Both screens sort through this one function.**
 *
 * It is exported because the day editor got this wrong by not doing it at all (M1c-07). Its query
 * embedded `event(...)` with no ordering, and PostgREST hands back an embed in whatever order
 * Postgres returns — which is heap order, and which *changes when a row is updated*. So every save
 * quietly reshuffled the editor's table: a 14:00 load-in ended up below the 00:30 van call, while
 * the Day Sheet beside it stayed correct because it sorted. Reproduced against the local stack
 * before it was believed, and it had already happened to the seeded Day by then.
 *
 * The fix is not a second sort in the editor. Two implementations of one rule is the drift M1a-10
 * spent a migration deleting from the type layer, and here it would mean the screen you edit on
 * and the screen you print could disagree about what order the night runs in.
 *
 * **Sorted by instant, not by string**, which is docs/adr/0001 spelled out: "chronological sorting
 * must resolve wall time against zone rather than comparing stored strings". A Day that crosses
 * zones is an ordinary travel day, and on one of them the strings lie — leave Tokyo at 10:00 JST
 * and land in Los Angeles at 04:00 PDT on the same Day, and sorting text puts the landing first.
 * `day_offset` rides inside the instant rather than sorting ahead of it, so a 00:30 van call lands
 * after a 22:30 load-out without a second rule.
 *
 * An Event with no time sorts last rather than being dropped. It is malformed under CONTEXT.md —
 * "anything without a time is not an Event" — and the honest thing to do with a malformed row is
 * show it, at the end, with an empty time column, rather than lose it silently off a screen
 * somebody is relying on. `sort_order` then `id` breaks every remaining tie, so the order is stable
 * across renders instead of inheriting whatever Postgres returned.
 */
export function inScheduleOrder<T extends SortableEvent>(
  events: T[],
  day: { date: string; timezone: string },
): T[] {
  return [...events].sort((a, b) => {
    const at = instantOfWallTime(
      day.date,
      a.starts_at_local,
      a.timezone ?? day.timezone,
      a.day_offset,
    );
    const bt = instantOfWallTime(
      day.date,
      b.starts_at_local,
      b.timezone ?? day.timezone,
      b.day_offset,
    );

    if (at !== bt) {
      if (at === null) return 1;
      if (bt === null) return -1;
      return at - bt;
    }

    return a.sort_order - b.sort_order || a.id.localeCompare(b.id);
  });
}

/**
 * The minimum a schedule needs to be drawn: a calendar date, a zone to read the times against, and
 * the Events. Structural rather than `SheetDay` because the Share Link sheet has its own select and
 * its own row type (M1c-08) and draws the identical schedule — one artboard's worth of rows, sorted
 * by the one function that sorts them, rather than a second implementation for the population least
 * able to complain about it being wrong.
 */
export type ScheduleContext = { date: string; timezone: string; event: SheetEvent[] };

export function scheduleRows(day: ScheduleContext): ScheduleRow[] {
  const ordered = inScheduleOrder(day.event, day);

  return ordered.map((event) => ({
    event,
    time: event.starts_at_local ? wallTimeLabel(event.starts_at_local) : null,
    zone: eventZoneLabel(day, event),
    detail: present(event.notes),
    location: present(event.location),
  }));
}

/**
 * `EDT` beside an Event that is not in the Day's own zone, and nothing at all when it is.
 *
 * ADR 0001 requires a Day Sheet to render each Event in its own zone, and a time printed in a zone
 * the header does not name is a time nobody can act on. Shown only on the rows that differ,
 * because a column of "PDT" against a header that already says PDT is noise on the one screen that
 * has to be readable at a glance in the dark.
 */
function eventZoneLabel(day: DayZone, event: SheetEvent): string | null {
  return zoneLabel(day, event.timezone);
}

/**
 * A zone's abbreviation, or nothing when it is the Day's own.
 *
 * Falls back to the raw IANA name when `Intl` will not take it — `zoneAbbreviation` answers null
 * for an unusable zone rather than guessing, and `America/Nowhere` printed literally is at least
 * a true statement about the record, and visibly a typo.
 */
type DayZone = { date: string; timezone: string };

function zoneLabel(day: DayZone, timeZone: string | null): string | null {
  const zone = present(timeZone);

  if (!zone || zone === day.timezone) {
    return null;
  }

  const on = parseCalendarDate(day.date);
  return (on && zoneAbbreviation(zone, on)) ?? zone;
}

/**
 * `21:00` — when the Act goes on, for the Tour view's today row (M1c-03's artboard).
 *
 * The first set of the Day, because nothing forbids two: a matinee and an evening show is a real
 * day, the sheet renders both without knowing it did anything unusual, and the row that has space
 * for one time takes the one that comes first. See the migration for why that is not a constraint.
 *
 * "First" is resolved against zone, the same way `scheduleRows` orders the sheet — comparing the
 * stored strings is the thing docs/adr/0001 names and this file refuses twelve lines above, and it
 * would be no more correct for being a shorter list. So the caller passes the Day this belongs to,
 * and the Events carry their own zones. That matters in exactly the case the migration allowed:
 * two sets on one Day in different zones, where the string order and the real order disagree and
 * the Tour view would otherwise contradict the Day Sheet's first orange row.
 */
type SetCandidate = Pick<SheetEvent, "starts_at_local" | "day_offset" | "timezone" | "kind">;

export function setTimeOf(
  events: SetCandidate[],
  day: { date: string; timezone: string },
): string | null {
  const sets = events
    .filter((event) => event.kind === "set" && event.starts_at_local !== null)
    .map((event) => ({
      event,
      at: instantOfWallTime(
        day.date,
        event.starts_at_local,
        event.timezone ?? day.timezone,
        event.day_offset,
      ),
    }))
    .sort((a, b) => {
      if (a.at === b.at) return 0;
      if (a.at === null) return 1;
      if (b.at === null) return -1;
      return a.at - b.at;
    });

  return sets[0] ? wallTimeLabel(sets[0].event.starts_at_local!) : null;
}

/* The venue's contacts -------------------------------------------------------------------------- */

export type SheetContact = { id: string; label: string; name: string; phone: string | null };

/**
 * Who to call, out of what the schema can actually answer.
 *
 * This is the Tour's own people. The venue's production manager is a different question and it has
 * an answer now — `venueContactsOf` below, filling the gap M1c-04 recorded and M1c-07 closed with
 * the `venue_person` table. The two stay separate deliberately: filing a tour manager under a
 * heading that says VENUE would say she works at the Juniper Ridge Library.
 *
 * What the schema does hold is who is running this tour, and the other approved artboard draws
 * exactly that in exactly this slot: `design/ShareLink.dc.html` prints `TOUR MGR · Rae Okafor` and
 * a phone number under the venue. So this renders the Tour's admins, labelled with the `role` they
 * carry — the free-text job title, which is the label and never the access test (M1a-01).
 *
 * Admins rather than everyone on the Tour, because a day sheet listing twelve crew with their
 * mobile numbers is a directory, and `tour_person.access` is the only thing in the schema that
 * means somebody is running this. `tour_person_select_member` already says a tour manager's number
 * on a day sheet is the normal case rather than a leak (M1a-02).
 */
export function contactsOf(day: SheetDay): SheetContact[] {
  return (day.tour?.tour_person ?? [])
    .filter((member) => member.access === "admin" && member.person)
    .map((member) => ({
      // `tour_person.id`, so two admins with the same role and the same name are still two rows.
      id: member.id,
      label: present(member.role) ?? "Contact",
      name: member.person!.full_name,
      phone: present(member.person!.phone),
    }))
    .filter((contact) => present(contact.name) !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The venue's own people — `PRODUCTION  Dana Whitfield · +1 831 555 0147`, which is what
 * `design/Main.dc.html` draws inside the VENUE block (M1c-07).
 *
 * The same `SheetContact` shape as `contactsOf`, so `Contact` renders both and there is one
 * `tel:` normaliser rather than two. They are still two functions because they answer two
 * questions — who is running this tour, and who to ask about the room — and M1c-04's argument for
 * keeping the tour's people out of a heading marked VENUE cuts the same way in reverse.
 *
 * A contact with no readable Person is dropped rather than rendered as a blank label. That is not
 * a defensive nicety: `person_select_venue_contact` is what makes the embed resolve at all, and if
 * that policy is ever narrowed this fails by showing nothing instead of by printing a row with no
 * name in it.
 */
export function venueContactsOf(day: SheetDay): SheetContact[] {
  return (day.venue?.venue_person ?? [])
    .filter((link) => link.person && present(link.person.full_name))
    .map((link) => ({
      id: link.id,
      label: present(link.role) ?? "Contact",
      name: link.person!.full_name,
      phone: present(link.person!.phone),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/* Travel ----------------------------------------------------------------------------------------- */

/**
 * No artboard draws a Travel record — `design/Main.dc.html` has SCHEDULE, VENUE and HOTEL, and
 * `design/DayEditor.dc.html` has no field for one either — so this section is built in HOTEL's
 * shape rather than invented from nothing: a section rule that carries the STAFF ONLY badge when
 * the record is staff-only, then a headline and a mono line under it. The backlog asks the Day
 * Sheet for travel and ADR 0002 makes it one of the two records the whole visibility split exists
 * for, so leaving it out would be leaving out the half of the screen that decision was written
 * about.
 */
const TRAVEL_MODE_LABEL: Record<TravelMode, string> = {
  flight: "Flight",
  drive: "Drive",
  bus: "Bus",
  train: "Train",
  ferry: "Ferry",
  other: "Travel",
};

export type TravelLines = {
  id: string;
  headline: string;
  meta: string | null;
  arrivesNextDay: boolean;
  notes: string | null;
  /** Who is on it (M2-22). Empty where nobody has been assigned, which is most legs today. */
  people: string[];
  visibility: Visibility;
  /** Carried through so the Day Sheet can mark a leg that moved since the reader last read it. */
  updated_at: string;
};

/**
 * Travel on a Day, in departure order — the sort `inScheduleOrder` is for Events, and it exists for
 * the same reason one level over (M2-28 item 4).
 *
 * **The Day Sheet has been rendering this list in heap order since M1c-04 and it never showed**,
 * which is the AGENTS.md widening rule almost word for word: PostgREST returns an embed in whatever
 * order Postgres gives it, that order moves when a row is updated, and until this task nothing under
 * `src/` wrote `travel` at all. So the order was stable by accident. The editor writes it now, and a
 * tour manager who corrects a landing time and watches the two legs swap places is watching the bug
 * `inScheduleOrder` was written about.
 *
 * **Sorted by instant and not by string**, which is docs/adr/0001 and matters more here than it does
 * for Events: Travel is the record that *crosses* zones, and it is the one carrying a zone per end.
 * Leave Tokyo at 10:00 JST and land in Los Angeles at 04:00 PDT on the same Day and sorting text
 * puts the landing first.
 *
 * **Departure, then arrival, then id.** A leg with no departure time sorts last rather than being
 * dropped, exactly as a timeless Event does — on this tour both travel Days have a Travel record
 * with neither end filled in, which `travelLines` already calls "the ordinary state of both travel
 * Days", so this is the common case and not an edge one. Arrival breaks the tie because two legs
 * leaving at once and landing at different times are in a real order; the id breaks what is left, so
 * the list is stable across renders rather than inheriting whatever Postgres returned.
 */
export function inTravelOrder<T extends SortableTravel>(
  travel: T[],
  day: { date: string; timezone: string },
): T[] {
  const at = (leg: T, end: "depart" | "arrive") =>
    end === "depart"
      ? instantOfWallTime(day.date, leg.depart_at_local, leg.depart_timezone ?? day.timezone, 0)
      : instantOfWallTime(
          day.date,
          leg.arrive_at_local,
          leg.arrive_timezone ?? day.timezone,
          leg.arrive_day_offset,
        );

  return [...travel].sort((a, b) => {
    for (const end of ["depart", "arrive"] as const) {
      const left = at(a, end);
      const right = at(b, end);

      if (left !== right) {
        // Null last, on both ends, rather than sorting as zero — a leg whose time nobody has yet is
        // not a leg that leaves at midnight.
        if (left === null) return 1;
        if (right === null) return -1;
        return left - right;
      }
    }

    return a.id.localeCompare(b.id);
  });
}

/** What `inTravelOrder` needs, so the editor's row type and the sheet's both satisfy it. */
export type SortableTravel = {
  id: string;
  depart_at_local: string | null;
  depart_timezone: string | null;
  arrive_at_local: string | null;
  arrive_timezone: string | null;
  arrive_day_offset: number;
};

export function travelLines(day: SheetDay): TravelLines[] {
  return inTravelOrder(day.travel, day).map((travel) => {
    const route = joinParts([travel.origin, travel.destination], " → ");
    const mode = TRAVEL_MODE_LABEL[travel.mode];

    /*
     * Each end printed in its own zone, and named whenever that is not the Day's.
     *
     * Travel is the record most likely to cross zones — it is usually the thing doing the
     * crossing — so the rule `eventZoneLabel` applies to Events matters more here, not less. Left
     * bare, a JFK→LAX leg reads `08:00 – 11:00` under a header naming one zone, which turns a
     * six-hour flight into a three-hour one. `depart_timezone` and `arrive_timezone` are separate
     * columns for exactly this, and the first version of this function fetched both and printed
     * neither.
     */
    const depart = zonedTime(day, travel.depart_at_local, travel.depart_timezone);
    const arrive = zonedTime(day, travel.arrive_at_local, travel.arrive_timezone);
    const times = joinParts([depart, arrive], " – ");

    return {
      id: travel.id,
      // The route is the fact; the mode is the fallback when both ends are still open, which on
      // this tour is the ordinary state of both travel Days.
      headline: route ?? mode,
      meta: joinParts([
        route ? mode : null,
        joinParts([travel.carrier, travel.reference], " "),
        times,
      ]),
      arrivesNextDay: travel.arrive_day_offset === 1,
      notes: present(travel.notes),
      people: assignmentLabels(travel.travel_person),
      visibility: travel.visibility,
      updated_at: travel.updated_at,
    };
  });
}

/** `11:40` in the Day's own zone, `14:05 EDT` in any other. */
function zonedTime(day: SheetDay, time: string | null, timeZone: string | null): string | null {
  if (!time) {
    return null;
  }

  return joinParts([wallTimeLabel(time), zoneLabel(day, timeZone)], " ");
}

/* Accommodation ------------------------------------------------------------------------------------ */

export type BookingLines = {
  id: string;
  headline: string;
  meta: string | null;
  /** Whose room is which (M2-22), beside `room_count` rather than instead of it. */
  people: string[];
  visibility: Visibility;
  /** As on `TravelLines`, and for the same marker. */
  updated_at: string;
};

/**
 * `Riverbend Cottage Inn · 4 Riverbend Ln, Carmel` over `Conf. 5512-KR · 6 rooms · late arrival
 * flagged`, which is the artboard exactly.
 *
 * A booking whose Accommodation somehow did not come back still renders — the booking is the
 * sensitive record and the hotel is not, so the two are filtered by different policies and a
 * booking without its place is possible rather than impossible. Saying "6 rooms, confirmation
 * 5512-KR" with no name is worse than useless on a phone at midnight, so it says so.
 */
export function bookingLines(day: SheetDay): BookingLines[] {
  return day.accommodation_booking.map((booking) => ({
    id: booking.id,
    headline:
      joinParts([booking.accommodation?.name, booking.accommodation?.address]) ??
      "Booked — the accommodation is not on this record",
    meta: joinParts([
      booking.confirmation_code ? `Conf. ${booking.confirmation_code}` : null,
      booking.room_count
        ? `${booking.room_count} ${booking.room_count === 1 ? "room" : "rooms"}`
        : null,
      booking.notes,
    ]),
    /*
     * `room_count` stays in `meta` and the names are their own line. Six rooms and four names is an
     * ordinary state of an advance halfway through, so neither number is derived from the other and
     * a sheet that printed one of them would be answering a question nobody asked.
     */
    people: assignmentLabels(booking.accommodation_booking_person),
    visibility: booking.visibility,
    updated_at: booking.updated_at,
  }));
}
