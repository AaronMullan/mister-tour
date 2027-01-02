import type { EventKind, TourKind, TravelMode, Visibility } from "@/lib/supabase/types";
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
  venue(name, city, address, notes, venue_person(id, role, person(id, full_name, phone))),
  tour(id, name, kind, tour_person(id, person_id, role, access, person(id, full_name, phone))),
  event(id, title, starts_at_local, day_offset, timezone, location, notes, sort_order, kind,
        updated_at),
  travel(id, mode, reference, carrier, origin, destination,
         depart_at_local, depart_timezone,
         arrive_at_local, arrive_day_offset, arrive_timezone,
         notes, visibility, updated_at,
         travel_person(id, person_id, seat, person(id, full_name))),
  accommodation_booking(id, day_id, check_in_local, check_out_local,
                        confirmation_code, room_count, notes, visibility, updated_at,
                        accommodation(name, address),
                        accommodation_booking_person(id, person_id, room, person(id, full_name)))
`;

/**
 * The same booking shape, asked for across a Tour rather than embedded under one Day (M2-45).
 *
 * **A Day Sheet needs the bookings covering its night, and an embed can only return the ones filed
 * on it.** `accommodation_booking.day_id` is the anchor; a two-night stay is anchored once and
 * covers two Days, so the Day Sheet asks a second question over the Tour and filters it with
 * `coversNight`. RLS answers it the same way it answers the embed — `can_admin_day(day_id)` or
 * `visibility = 'tour'` and `can_read_day(day_id)`, decided against the ANCHOR Day rather than the
 * covered one, which is the same row and therefore the same answer either way.
 *
 * **`day!inner(tour_id)` is what scopes it**, and the embed is named after the table because M1a-09
 * made that foreign key composite — `day:day_id(...)` answers PGRST200 (AGENTS.md).
 */
export const NIGHT_BOOKING_COLUMNS = `
  id, day_id, check_in_local, check_out_local,
  confirmation_code, room_count, notes, visibility, updated_at,
  accommodation(name, address),
  accommodation_booking_person(id, person_id, room, person(id, full_name)),
  day!inner(tour_id)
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
  /** The Day it is filed on, which is not the same as the nights it covers — see `NightBooking`. */
  day_id: string;
  check_in_local: string | null;
  check_out_local: string | null;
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
 * PostgREST answers with, and `peopleOn` drops such a row rather than printing a seat with nobody in
 * it. The same call `venueContactsOf` makes, for the same reason.
 *
 * **What a dropped row MEANS changed at M2-41, and the consequence is written where it bites.** For
 * a booking it is still a name that does not print. For a leg it decides which group the leg lands
 * in, and a leg whose riders ALL fail to resolve must not fall into the bucket labelled `Not
 * assigned` — somebody is on it, the reader just may not read who. `travelGroups` keys those
 * separately for that reason; PR #77's review is why the distinction exists.
 */
export type SheetAssignment = {
  /** The JUNCTION row's id — a fresh uuid per assignment, so it differs on every leg. */
  id: string;
  /**
   * The PERSON's id, and the distinction is not pedantry: `travelGroups` keys its groups on this,
   * and keying on `id` above is the defect PR #77's review caught. The two are both uuids and both
   * typecheck, so nothing but this sentence and `probe:travel` tells them apart.
   */
  person_id: string;
  person: { id: string; full_name: string } | null;
};
export type SheetTravelPerson = SheetAssignment & { seat: string | null };
export type SheetBookingPerson = SheetAssignment & { room: string | null };

/**
 * `Rae Whitcombe 12A`, in the order the names sort — for a booking, and for anything wanting one
 * flat list of names. **Not for a Travel leg since M2-41**, which groups by who and puts the name in
 * the heading; `peopleOn` below is the half the two still share.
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
  return peopleOn(rows).map((row) => joinParts([row.name, row.detail], " ") ?? row.name);
}

/**
 * The people on a set of link rows — resolved, ordered, and with their free-text column beside them.
 *
 * **One implementation, because there were briefly two.** `travelGroups` copied this body out while
 * its docstring said the ordering "is `assignmentLabels`' rule", which is the sentence that stops
 * being true the first time either copy changes — the argument `travelLegs` makes a few lines up
 * about its own extraction. Caught by PR #77's review.
 *
 * A row whose Person did not resolve is dropped, which is `person_select_colleague` failing rather
 * than a missing assignment, and matters to `travelGroups`: a leg whose riders ALL fail to resolve
 * is not a leg nobody is on, and must not be labelled as one.
 */
function peopleOn(rows: (SheetAssignment & { seat?: string | null; room?: string | null })[]) {
  return rows
    .flatMap((row) => {
      /*
       * **A blank name is dropped exactly as an unresolved row is**, one rule rather than two.
       * `person.full_name` is `text not null` with no non-empty CHECK, and `extract.ts` validates it
       * as `z.string().optional()`, so a model-proposed Person can carry `""`. On a Day Sheet's TRAVEL
       * block it was invisible before M2-41, because every consumer went through `joinParts`, which
       * drops a blank — until this task
       * promoted the string to a heading, where it drew an empty `<h3>` over a hairline and led a
       * pair with the separator (`" · Rae Okafor"`, measured). AGENTS.md's widening rule; found by
       * PR #77's third review.
       *
       * **It was NOT invisible on the HOTEL card, and dropping it here changes that block too** —
       * the one thing in M2-41 that reaches beyond TRAVEL, so it is said out loud rather than left
       * for somebody to find. `assignmentLabels` falls back to the bare name, so a blank-named guest
       * in room 412 printed as `412`: a room number with nobody against it, which is the "labelled
       * blank" that function's own docstring says it drops. Measured both ways by PR #77's fourth
       * review — `["412", "Rae Okafor 413"]` before, `["Rae Okafor 413"]` after. `room_count` is a
       * separate fact in `meta`, so the booking still says how many rooms there are.
       */
      const name = present(row.person?.full_name ?? null);

      return name === null
        ? []
        : [
            {
              id: row.id,
              person_id: row.person_id,
              name,
              detail: present(row.seat ?? row.room ?? null),
            },
          ];
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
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
    id: string;
    name: string;
    /** Decides the chip, the badge's words and the empty schedule's copy (M3-23). */
    kind: TourKind;
    tour_person: {
      id: string;
      /** Who is on the Tour, which is what `travelGroups` measures `Everyone` against. */
      person_id: string;
      role: string | null;
      access: string;
      person: SheetPerson | null;
    }[];
  } | null;
  event: SheetEvent[];
  travel: SheetTravel[];
  /**
   * **The bookings this Day should SHOW, which since M2-45 is the ones covering its night** and not
   * the ones filed on it. `DAY_SHEET_COLUMNS` fills this from the embed, which answers the narrower
   * question; `src/app/day/[id]/page.tsx` replaces it with the covering set before anything reads it,
   * so `bookingLines` and `day-sheet-text.ts` both got the change without a signature between them.
   * A `SheetDay` built anywhere else still holds a true, narrower answer rather than a wrong one.
   */
  accommodation_booking: SheetBooking[];
};

type SheetPerson = { id: string; full_name: string; phone: string | null };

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
 *
 * `zone === day.timezone` is an exact comparison, so it relies on zones being written in one
 * spelling. Both app write paths store `resolveTimeZone`'s answer: the Day editor's Venue and
 * Travel actions (read), and `resolveProposals` for a Changeset extracted since M2-59
 * (`probe:zones`). SQL — `seed.sql`, the fixtures, a hand-run statement — goes through neither;
 * its literals were all in that spelling on 2026-12-08 (read, PR #23's review).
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
 * `design/DayEditor.dc.html` has no field for one either. The backlog asks the Day Sheet for travel
 * and ADR 0002 makes it one of the two records the whole visibility split exists for, so leaving it
 * out would be leaving out the half of the screen that decision was written about.
 *
 * **It was built in HOTEL's shape until M2-41 and no longer is**, which is worth saying because the
 * borrowed shape is what went wrong. HOTEL is one record a Day, so a headline and a mono line under
 * it are enough; travel is several records with different people on them, and in that shape the
 * person came out beneath the paperwork. It is grouped by who now — see `travelGroups`. This
 * paragraph said "a headline and a mono line under it" until the change that stopped it being true,
 * and was caught by the widening grep rather than by the review, because the sentence is nowhere
 * near the lines that falsified it.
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
  /**
   * `11:40 – 14:05`, split out of `meta` by M2-41 and rendered beside the route rather than at the
   * end of it.
   *
   * It used to be the last of three things joined into one mono line, so on a real leg — a carrier
   * name, "(operated by Alaska Airlines)" and a record locator ahead of it — the time wrapped onto a
   * second line and was the least findable fact in the block. A time is the second question anybody
   * asks of a leg, after whether it is theirs, so it travels with the route.
   */
  times: string | null;
  meta: string | null;
  arrivesNextDay: boolean;
  notes: string | null;
  /**
   * The per-person free-text column — a seat, `driver` — for the people on THIS leg (M2-41).
   *
   * Not the names, mostly. Those moved up to the group heading, which is the whole of M2-41: a name
   * repeated on every leg under a heading that already says it is noise, and a seat is not. `name`
   * is null where the group holds one person, because under a heading naming them `12A` needs no
   * subject; it is filled where the group holds several and is then the only thing saying whose seat
   * is whose. Empty where nobody on the leg has a detail, which is every leg on a Day whose
   * assignments carry no seats.
   *
   * **A pair rather than a joined string**, so the screen can draw the name in body face and the
   * seat in mono. It was one string, which made the sheet print a person's name in `font-mono
   * text-dim` one line under a heading arguing that a name is content and takes body face — the
   * task's own principle broken by the task, found by PR #77's review.
   */
  details: { name: string | null; detail: string }[];
  visibility: Visibility;
  /** Carried through so the Day Sheet can mark a leg that moved since the reader last read it. */
  updated_at: string;
};

/**
 * The legs one set of people is on (M2-41), which is how the TRAVEL block is drawn rather than how
 * it is stored.
 *
 * **Raised from use, against a Day carrying three flights and a van**: "the main concern is who —
 * each person needs to know what is happening to them." The block was drawn leg-first, so the
 * person was `text-13 ink-soft` beneath a full-width mono line of carrier and record locator, and
 * the loudest fact about a 05:07 flight was which aircraft type it is.
 *
 * **Grouped by the passenger SET and not by person, which is the decision that makes this work.**
 * Filing each leg under every person on it would print the van twice on a Day where two people
 * share it — the shape the request explicitly asked to avoid ("Rae with his flights, Mari with
 * his, and then all of them with the van"). A set has exactly one home, so every leg is drawn once
 * whatever the size of the group.
 *
 * **A Day where nothing is assigned comes back as one group with no heading**, so it gains no
 * heading it has no answer for. That matters more than it looks: M2-22 shipped the capability a
 * fortnight ago and most legs on the real tour still carry nobody, so a version that headed every
 * one of them "Not assigned" would have made the common Day worse to read in order to improve the
 * rare one. The bucket earns its label only when some other group has one.
 *
 * **The STRUCTURE is unchanged for that Day and the TYPOGRAPHY is not**, which is a correction: this
 * paragraph and two others said such a Day "renders exactly as it did before", and read off the diff
 * every line of a headingless leg moved — the headline `text-15` to `text-14 text-ink-soft`, `meta`
 * `text-14` to `text-13`, the note `text-ink-soft` to `text-dim`, the gap `gap-1` to `gap-0.5`, and
 * the time out of `meta` into its own span. That re-weighting is the point of the task and applies to
 * every Day; what does not change is that nothing sprouts a heading. Since most real legs carry
 * nobody, the sentence was telling a reader not to look at the common case. Found by PR #77's
 * review.
 */
export type TravelGroup = {
  /**
   * The Person ids on the leg, sorted as ids and joined — NOT in the order the names sort, which is
   * what this line said while the paragraph below it explained why it must not be.
   *
   * **This is the grouping key and the whole feature turns on it**, which is what the sentence here
   * denied — it read "a React key, nothing more", and said "sorted Person ids" of a value that was
   * neither sorted by id nor made of Person ids. It was built from `travel_person.id`, the junction
   * row, which is unique per assignment: two legs carrying the same person could not share a key, so
   * nothing ever merged and the Day that raised M2-41 drew one heading per flight with the same name
   * over each. Measured by PR #77's review and independently before it.
   *
   * `""` is the legs nobody is on. `unnamed` is the legs the app will not attribute, which is a
   * different thing and is not the same as nobody — see `heading`. (This said `unresolved` until PR
   * #77's third review: that was round two's value, renamed by round three, in the one docstring
   * that exists to explain the key.)
   */
  key: string;
  /**
   * What to draw over the legs, and what KIND of thing it is — or null, which means this is the only
   * group on the Day and its legs are drawn bare.
   *
   * **One field rather than a string beside a count**, because the two can disagree and did: `size`
   * was "how many people the heading names", which is false of `Everyone` (names none, counted two)
   * and of every label. Its only consumer used it to choose body face or label face, so that is what
   * it says now and the wrong branch is unrepresentable. PR #77's second review asked for exactly
   * this.
   *
   * `people` is a name, a list of names, or `Everyone` — content, in body face. `label` is the app
   * talking about the record instead: `Not assigned`, `Nobody named`.
   */
  heading: { text: string; kind: "people" | "label" } | null;
  legs: TravelLines[];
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

function travelLines(day: SheetDay): TravelLines[] {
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
      // Out of `meta` as of M2-41, for the reason written on the field.
      times,
      meta: joinParts([route ? mode : null, joinParts([travel.carrier, travel.reference], " ")]),
      arrivesNextDay: travel.arrive_day_offset === 1,
      notes: present(travel.notes),
      // Filled in by `travelGroups`, which is the only thing that knows how many people the leg's
      // heading names and therefore whether a detail needs a name in front of it.
      details: [],
      visibility: travel.visibility,
      updated_at: travel.updated_at,
    };
  });
}

/**
 * `travelLines` filed under who is on each leg (M2-41). The type carries the argument; this is the
 * mechanics.
 *
 * **A group takes the position of its earliest leg, within its band**, because `travelLines` already
 * returns departure order and a Day Sheet is a timeline before it is a directory. **There are two
 * bands since M2-47** — the groups carrying the Act, then everyone else — so chronology is what
 * orders groups against their own kind and not what orders the block as a whole. This paragraph
 * asserted the rule unconditionally until PR #80's review: the doc a caller reads sat above a
 * function that had stopped obeying it, and the PR's own probe case (`act-flight`, `shared-van`,
 * `tm-early`, `tm-second`) is a direct counterexample to the sentence.
 *
 * **That orders the GROUPS and not the legs, and the difference is visible**: grouping by who means
 * a person's whole day is contiguous, so their late leg is drawn above somebody else's early one.
 * Rae at 04:00 and 20:00 with Casey at 05:07 draws Rae's 20:00 above Casey's 05:07 — which is a
 * `probe:travel` case rather than a sentence, because this one was got wrong once already: it read
 * "a 05:07 flight sorts above an 08:49 one whoever is on them", true inside a group and false across
 * them. **The correction then cited a measurement that had not been taken** — PR #77's fourth review
 * reasoned it out by reading, reported it as measured, and retracted that. The behaviour was right
 * and the provenance was not, so it is asserted now and cited from nowhere. It is the trade the whole
 * task makes: a reader looking for their own name finds one block rather than three scattered rows.
 *
 * The other exception is the housekeeping buckets, which go last however early their legs are:
 * "nobody has said yet" is not a person's morning, and putting it between two of them would
 * interrupt the thing this task exists to make readable. **They go last after the Act float too**,
 * which is the interaction worth knowing: a leg the Act is on whose riders do not all resolve is
 * filed under `unnamed`, so it lands in the bucket at the bottom rather than at the top with the
 * Act. "Everything the Act is on, first" is therefore true of groups this function could name and
 * not of every leg — measured by PR #80'"'"'s review, and asserted in `probe:travel`.
 *
 * **Names inside a heading sort by name**, which is `peopleOn`'s rule and is here for the
 * same reason: PostgREST returns an embed in heap order, that order moves when a row is written,
 * and `travel_person` is written from a screen. Two loads of the same Day naming the same pair in a
 * different order would look like two different groups.
 */
export function travelGroups(day: SheetDay): TravelGroup[] {
  /*
   * Looked up by id rather than zipped by index. `travelLines` and this both walk `inTravelOrder`,
   * so the two lists are in the same order today and pairing them positionally would work — and
   * would be a silent coupling to that fact, which is the shape AGENTS.md's widening rule keeps
   * catching. A `Map` costs nothing and cannot come apart.
   */
  const ridersOf = new Map(day.travel.map((leg) => [leg.id, leg.travel_person]));
  const groups = new Map<
    string,
    { key: string; names: string[]; ids: string[]; legs: TravelLines[] }
  >();

  for (const leg of travelLines(day)) {
    const rows = ridersOf.get(leg.id) ?? [];
    const people = peopleOn(rows);
    /*
     * **A leg is filed under its passenger set only if EVERY rider on it resolves.** `peopleOn` drops
     * a row whose Person did not come back, so a leg carrying three riders one of whom is orphaned
     * would otherwise be headed by the two that did — a set that is wrong rather than partial, and
     * merged with a genuinely different leg carrying only those two. A heading names the set or it
     * does not name it. PR #77's second review measured that; the round before had fixed the
     * all-null case and left this one.
     */
    const named = people.length > 0 && people.length === rows.length;

    /*
     * KEYED ON THE PERSON AND NOT ON THE JUNCTION ROW, which is the defect this function shipped
     * with — see `key` on the type for what it cost. `person_id` is stable across legs; `row.id` is
     * a fresh uuid per assignment, so it can only ever produce one group per leg.
     *
     * **Sorted, and not left in the display order**, which is the same confusion surviving in the
     * tiebreak: `peopleOn` orders by name and breaks ties on the junction row's id, so two Persons
     * sharing a `full_name` came out in a different order on each leg and split one passenger set
     * into two identically-headed groups. Sorting the ids makes the key independent of how the names
     * happen to read.
     */
    const key = named
      ? [...people.map((person) => person.person_id)].sort().join(",")
      : rows.length > 0
        ? "unnamed"
        : "";

    const group = groups.get(key) ?? {
      key,
      names: named ? people.map((person) => person.name) : [],
      ids: named ? people.map((person) => person.person_id) : [],
      legs: [],
    };

    group.legs.push({
      ...leg,
      /*
       * The name rides with a detail only where the heading names more than one person. Under
       * `Rae Okafor` a line reading `Rae Okafor 12A` says the name twice and the seat once; under
       * `Casey Lindqvist · Rae Okafor` it is the only thing that says whose seat 12A is.
       */
      details: (named ? people : [])
        .filter((person) => person.detail !== null)
        .map((person) => ({
          name: people.length > 1 ? person.name : null,
          detail: person.detail!,
        })),
    });
    groups.set(key, group);
  }

  /*
   * WHO IS ON THE TOUR, which is what `Everyone` is measured against (M2-41, asked for from use).
   *
   * `day.tour.tour_person` is already in `DAY_SHEET_COLUMNS` because the CONTACTS section renders
   * it, so this costs no second query. Empty when the embed did not come back, and an empty roster
   * never answers `Everyone` — a sheet that could not read the party must not claim to know it.
   */
  const roster = new Set((day.tour?.tour_person ?? []).map((member) => member.person_id));

  /*
   * WHO THE ACT IS, read off `tour_person.role` (M2-47).
   *
   * The glossary word is **Act** and CONTEXT.md puts "Artist" on the _Avoid_ line, but `role` is
   * free text and what the seed and the real Tour both hold is the string `artist`. So this matches
   * a small closed set exactly, after a trim and a lowercase, rather than reading the Act's name off
   * `act` — a band is one Act and four Persons, and none of their names is the Act's.
   *
   * **Exact equality and not containment**, which is the whole care here: `artist manager` and
   * `artist liaison` are ordinary crew roles that a `.includes("artist")` would float to the top of
   * every travel Day, and they are the people least likely to be on the Act's flights.
   *
   * **The limit is real and is not worth hiding**: a band whose members are on the Tour as `guitar`
   * and `drums` matches nothing here and gets no float. Role is free text, so no list is complete —
   * this is a heuristic over a field that carries no such promise, and the fix if it starts mattering
   * is a column that says so rather than a longer list. Recorded against M2-47.
   */
  const actPeople = new Set(
    (day.tour?.tour_person ?? [])
      .filter((member) => isActRole(member.role))
      .map((member) => member.person_id),
  );

  /*
   * Named groups keep the legs' own departure order; the two buckets follow, in a fixed order. Left
   * to `Map` insertion the two could interleave, which put three legs on screen as 05:00, 07:00,
   * 06:00 — measured by PR #77's second review. Housekeeping goes last and goes in one place.
   *
   * **A group carrying the Act goes above one that does not, and that is a deliberate break with
   * "a Day Sheet is a timeline before it is a directory" (M2-47).** M2-41 ordered every named group
   * by its earliest leg; on the real tour's 31 Aug that draws the tour manager's 05:07 and 07:31
   * above the Act's 08:49, so the first thing on the screen is not the thing the screen is opened
   * for. Chronology still orders the legs inside a group and still orders the groups within each of
   * the two bands, so the only order this changes is between an Act group and a non-Act one.
   *
   * **The Act's own groups can therefore be non-contiguous with the rest of the morning**: on that
   * same Day the shared van at 10:00 carries the Act, so it floats too and lands above the tour
   * manager's 05:07 flights. That is the intended reading — everything the Act is on, first — and it
   * is the cost of the trade rather than a bug in it.
   */
  const ordered = [...groups.values()];
  const byName = ordered.filter((group) => group.names.length > 0);
  /*
   * One predicate, partitioned structurally. Written as two independent `filter`s until PR #80's
   * review: they had to stay exact complements by hand, and editing one alone would silently drop a
   * group or draw it twice.
   */
  const carriesAct: typeof byName = [];
  const everyoneElse: typeof byName = [];

  for (const group of byName) {
    (group.ids.some((id) => actPeople.has(id)) ? carriesAct : everyoneElse).push(group);
  }
  const noRiders = ordered.filter((group) => group.key === "");
  const unnamed = ordered.filter((group) => group.key === "unnamed");
  const all = [...carriesAct, ...everyoneElse, ...noRiders, ...unnamed];

  return all.map((group) => ({
    key: group.key,
    heading: headingFor(group, roster, all.length > 1),
    legs: group.legs,
  }));
}

/**
 * The Roles that mean "this Person is the Act", matched exactly after a trim and a lowercase.
 *
 * Free text by schema and by decision — `supabase/seed.sql` says Role "stays free text and carries
 * no access" — so this is a reading of a convention rather than of a constraint. See `travelGroups`
 * for why it is equality and what it misses.
 */
const ACT_ROLES = new Set(["artist", "act", "performer", "band", "band member"]);

function isActRole(role: string | null): boolean {
  return role !== null && ACT_ROLES.has(role.trim().toLowerCase());
}

/**
 * What a group of people is called.
 *
 * **`Everyone` is set equality and never a count match.** A leg carrying three riders one of whom is
 * not on the roster is not everyone, even where the roster is also three — so the test is that every
 * rider is on the roster AND the two are the same size.
 *
 * **And never for a group of one**, which is the case worth stating: on a solo tour the single
 * Person is technically the whole party, and `Everyone` there is strictly less useful than their
 * name. The word earns its place by standing in for a list, so there has to be a list.
 */
function headingFor(
  group: { names: string[]; ids: string[]; key: string },
  roster: Set<string>,
  hasCompany: boolean,
): TravelGroup["heading"] {
  if (group.names.length > 0) {
    const whole =
      group.names.length > 1 &&
      roster.size === group.ids.length &&
      group.ids.every((id) => roster.has(id));

    return { text: whole ? "Everyone" : group.names.join(" · "), kind: "people" };
  }

  /*
   * **A bucket is labelled unless it is the only group on the Day**, which is one rule covering
   * every case and replaces two that did not. A Day with nothing assigned — most Days on the real
   * tour — is still one bare group, so the block keeps the shape it had. The moment there is
   * anything to confuse it with, it says which it is.
   *
   * **Neither label is a claim about people.** `Not assigned` says the rows are not there.
   * `Nobody named` is a POLICY and not a fact about readability: the app will not attribute a leg it
   * cannot fully read, so it names nobody on it and shows no seats. **That distinction is load-bearing
   * and the first draft of this sentence got it wrong** — it said the riders "could not be read",
   * which is false of a leg carrying one rider who resolved and one who did not. Whether the policy
   * is right, and what it costs in dropped seats, is M2-43.
   *
   * Round two of PR #77 drew this bucket as a headingless group directly beneath a person's name, so
   * its legs read as that person's — a stronger false statement than the one it was fixing, and a
   * label is the fix.
   */
  if (!hasCompany) {
    return null;
  }

  return group.key === "unnamed"
    ? { text: "Nobody named", kind: "label" }
    : { text: "Not assigned", kind: "label" };
}

/**
 * The legs out of their groups, in the order they are drawn (M2-41).
 *
 * Both consumers need this and neither needs it for layout: `isAllStaff` and `entryMarker` ask
 * whether every RECORD in the section is staff-only, and a group is not a record — a group of one
 * leg and a group of four would otherwise weigh the same. Kept here rather than written out twice,
 * because the two would answer differently the first time either changed and the one that got it
 * wrong would be the copy leaving the building.
 */
export function travelLegs(groups: TravelGroup[]): TravelLines[] {
  return groups.flatMap((group) => group.legs);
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
  /**
   * The two halves of `headline`, kept apart so the Day Sheet can make the address alone a map link
   * (M3-15). `headline` is still what the copied text says.
   */
  name: string | null;
  address: string | null;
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
    name: present(booking.accommodation?.name),
    address: present(booking.accommodation?.address),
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
