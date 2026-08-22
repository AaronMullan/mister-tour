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
  id, date, day_type, leg, city, timezone, notes,
  venue(name, city, address, notes),
  tour(name, tour_person(id, role, access, person(full_name, phone))),
  event(id, title, starts_at_local, day_offset, timezone, location, notes, sort_order, kind),
  travel(id, mode, reference, carrier, origin, destination,
         depart_at_local, depart_timezone,
         arrive_at_local, arrive_day_offset, arrive_timezone,
         notes, visibility),
  accommodation_booking(id, confirmation_code, room_count, notes, visibility,
                        accommodation(name, address))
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
};

export type SheetBooking = {
  id: string;
  confirmation_code: string | null;
  room_count: number | null;
  notes: string | null;
  visibility: Visibility;
  accommodation: { name: string; address: string | null } | null;
};

/**
 * Structurally a `TourDay` and more, so the four helpers in `day-list.ts` — `titleOf`,
 * `placeDetailOf`, `unresolvedLabel`, `venueOf` — read this without a second implementation. Two
 * screens naming the same Day differently is the drift M1a-10 spent a migration deleting.
 */
export type SheetDay = TourDay & {
  notes: string | null;
  venue: { name: string; city: string | null; address: string | null; notes: string | null } | null;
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
 * The schedule, in the order it happens.
 *
 * **Sorted by instant, not by string**, which is docs/adr/0001 spelled out: "chronological sorting
 * must resolve wall time against zone rather than comparing stored strings". A Day that crosses
 * zones is an ordinary travel day, and on one of them the strings lie — leave Tokyo at 10:00 JST
 * and land in Los Angeles at 04:00 PDT on the same Day, and sorting text puts the landing first.
 * `day_offset` rides inside the instant rather than sorting ahead of it, so a 00:30 van call lands
 * after a 22:30 load-out without a second rule.
 *
 * An Event with no time sorts last rather than being dropped. It is malformed under CONTEXT.md —
 * "anything without a time is not an Event" — and the honest thing to do with a malformed row on
 * a day sheet is show it, at the end, with an empty time column, rather than lose it silently off
 * a screen somebody is relying on. `sort_order` then `id` breaks every remaining tie, so the order
 * is stable across renders instead of inheriting whatever Postgres returned.
 */
export function scheduleRows(day: SheetDay): ScheduleRow[] {
  const dayZone = day.timezone;

  const ordered = [...day.event].sort((a, b) => {
    const at = instantOfWallTime(day.date, a.starts_at_local, a.timezone ?? dayZone, a.day_offset);
    const bt = instantOfWallTime(day.date, b.starts_at_local, b.timezone ?? dayZone, b.day_offset);

    if (at !== bt) {
      if (at === null) return 1;
      if (bt === null) return -1;
      return at - bt;
    }

    return a.sort_order - b.sort_order || a.id.localeCompare(b.id);
  });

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
function eventZoneLabel(day: SheetDay, event: SheetEvent): string | null {
  return zoneLabel(day, event.timezone);
}

/**
 * A zone's abbreviation, or nothing when it is the Day's own.
 *
 * Falls back to the raw IANA name when `Intl` will not take it — `zoneAbbreviation` answers null
 * for an unusable zone rather than guessing, and `America/Nowhere` printed literally is at least
 * a true statement about the record, and visibly a typo.
 */
function zoneLabel(day: SheetDay, timeZone: string | null): string | null {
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
 * `design/Main.dc.html` draws a PRODUCTION contact here — the venue's own production manager — and
 * there is no table for one. `venue` has a name, an address and a note, and a Person is
 * organization-scoped with no link to a room, so rendering that line would mean a migration
 * inventing a relationship that not even `design/DayEditor.dc.html` has a field for. That gap is
 * recorded in docs/BACKLOG.md rather than guessed at.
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
  visibility: Visibility;
};

export function travelLines(day: SheetDay): TravelLines[] {
  return day.travel.map((travel) => {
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
      visibility: travel.visibility,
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
  visibility: Visibility;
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
    visibility: booking.visibility,
  }));
}
