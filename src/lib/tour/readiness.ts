import type { DayType, EventKind, TravelMode } from "@/lib/supabase/types";
import { inTravelOrder } from "@/lib/tour/day-sheet";

/**
 * Whether a Day is ready — the five questions the Tour view's trailing cluster answers (M2-44).
 *
 * Everything here is a pure function of rows that have already come back through RLS, the same
 * contract `day-list.ts` signs: no filtering, and which Day or which Travel a reader may see is
 * settled by the policies (docs/adr/0002). What this decides is only what the rows they were given
 * say about whether somebody still has work to do.
 *
 * **Read by an admin and nobody else, and that is load-bearing rather than a permission tidy-up.**
 * `travel_select_visible` and `accommodation_booking_select_visible` are
 * `can_admin_day(day_id) OR (visibility = 'tour' AND can_read_day(day_id))` — read out of
 * `pg_policies` on the local stack — so a crew member is answered with the subset of legs and
 * bookings marked `tour`, and a Day whose only booking is staff-only would come back to them with
 * no bookings at all. That is the right answer to *their* question and the wrong answer to this
 * one: this cluster would tell them a booked Day is missing its accommodation. An admin sees every
 * row on the Day, so the counts below are counts of everything, which is the only footing a
 * completeness claim can stand on.
 *
 * **Three thresholds here are choices and not readings.** The backlog entry says so, and it is
 * worth repeating at the code rather than only in the entry, because each of them looks like a
 * fact until you go looking for the column that settles it:
 *
 * - A booking is partial when it has no `confirmation_code`. The artboard also says "fewer rooms
 *   than people", and that is not implemented: `room_count` is a number of rooms and nothing in
 *   the schema says how many people sleep in one, so the comparison would need a party size and an
 *   occupancy rule, both invented here.
 * - The schedule is done on a `set` with a time. The artboard's done reads "A set time, and a van
 *   call to end the night" and the van call is not required — `event_kind` has exactly the two
 *   values, a van call is not a thing every Day has, and requiring it would draw amber on four of
 *   the five show Days on the seeded tour for something that is often not a gap.
 * - Assigned is about records rather than about people: done when every Travel and every booking
 *   on the Day carries at least one Person. The artboard says "everyone travelling and everyone
 *   sleeping", which again needs a party size — `tour_person` is the nearest thing and it counts
 *   the whole touring party, including the people who are not on this leg.
 *
 * Each of those is the weaker claim of the two available, deliberately: a mark that says done when
 * a human would say done is worth more than one that is amber down the whole column.
 */

/**
 * The columns the readiness query asks for, kept beside the type they produce so the two cannot
 * drift apart without the typecheck saying so — the same shape as `TOUR_DAY_COLUMNS`.
 *
 * One query with nested embeds rather than five, and it resolves: measured against the local stack
 * as the seeded admin, this exact string came back `error: null` with `travel`,
 * `accommodation_booking`, `event` and `venue` populated per Day and `travel_person` inside
 * `travel`. Each embed is named after the *table* rather than the column, which is what M1a-09's
 * composite foreign keys require — `venue:venue_id(...)` answers PGRST200 (AGENTS.md).
 *
 * `person` is not embedded anywhere below, and it is the one table that would need a constraint
 * name if it were: `source` and `person` reference each other, so PostgREST cannot name that
 * relationship after the table (M2-01). Nothing here needs a Person's name — every question is
 * about how many, so the link rows answer it and the join to `person` is not made.
 */
/*
 * One line and over the print width on purpose. supabase-js reads the select string as a *literal*
 * type to work out what the query returns, and `[…].join(", ")` — the readable way to write this —
 * widens it to `string`, which costs the rows their type.
 *
 * **It fails loudly, and the first version of this comment said it failed silently.** That was
 * reasoned from the widening rather than run. Measured, by writing the column list as a `.join`
 * and running `tsc --noEmit`: `page.tsx` fails with `TS2339: Property 'id' does not exist on type
 * 'GenericStringError'` and `TS2345: Argument of type 'GenericStringError' is not assignable to
 * parameter of type 'ReadinessDay'`. So the drift check `ReadinessDay` exists to be is not lost —
 * it is the error you get. What the error does not do is name the string or the fix, which is the
 * only reason this comment is worth its length. PR #78's review measured it.
 */
// prettier-ignore
export const DAY_READINESS_COLUMNS =
  "id, travel(id, mode, origin, destination, depart_at_local, depart_timezone, arrive_at_local, arrive_timezone, arrive_day_offset, travel_person(person_id)), accommodation_booking(day_id, check_in_local, check_out_local, confirmation_code, accommodation_booking_person(person_id)), event(kind, starts_at_local), venue(address, venue_person(person_id))";

export type ReadinessDay = {
  id: string;
  travel: {
    id: string;
    mode: TravelMode;
    origin: string | null;
    destination: string | null;
    depart_at_local: string | null;
    depart_timezone: string | null;
    arrive_at_local: string | null;
    arrive_timezone: string | null;
    arrive_day_offset: number;
    travel_person: { person_id: string }[];
  }[];
  accommodation_booking: {
    day_id: string;
    check_in_local: string | null;
    check_out_local: string | null;
    confirmation_code: string | null;
    accommodation_booking_person: { person_id: string }[];
  }[];
  event: { kind: EventKind | null; starts_at_local: string | null }[];
  venue: { address: string | null; venue_person: { person_id: string }[] } | null;
};

/**
 * What `dayReadiness` needs about the Day *itself*, as opposed to the records hanging off it —
 * structural rather than `TourDay`, the same contract `NamedDay` and `DatedDay` sign in
 * `day-list.ts` and for the same reason. The zone and the date are here because `inTravelOrder`
 * sorts by instant and a leg's own zone is nullable, so the Day's is the fallback.
 */
export type ReadinessOf = { day_type: DayType; date: string; timezone: string };

/**
 * The Tour's bookings, asked for across the routing rather than embedded per Day (M2-45).
 *
 * **The accommodation slot asks "is there a bed here", and the embed answers "is a booking filed
 * here".** Those were the same question until a stay spanned nights. On the real tour they differ on
 * two Days of eight, and both were drawn as a gap under a party asleep in a booked room — which is
 * the worst thing this column can do, because the whole point of it is that a mark means somebody
 * still has work to do.
 *
 * Same shape and same reasoning as `NIGHT_BOOKING_COLUMNS` on the Day Sheet, narrower because this
 * screen counts rather than draws: no `accommodation`, no notes, no `room_count`.
 */
/*
 * **This changes the `assigned` slot as well as the `accommodation` one, and the first draft of this
 * comment said only the second.** `assignedState` reads the same `accommodation_booking` list, so a
 * two-night stay with nobody in it now marks assigned on both nights rather than on its anchor
 * alone. That is intended — the question is "does every booking on this Day carry a Person", and a
 * booking the party sleeps in on Tuesday is on the Day for Tuesday — but it was a consequence rather
 * than a decision until PR #81's review named it.
 */
export const READINESS_BOOKING_COLUMNS = `
  day_id, check_in_local, check_out_local, confirmation_code,
  accommodation_booking_person(person_id),
  day!inner(tour_id)
`;

/** The five slots, in the order they are drawn. A slot never moves and never disappears. */
export const REQUIREMENTS = ["travel", "accommodation", "schedule", "venue", "assigned"] as const;

export type Requirement = (typeof REQUIREMENTS)[number];

/**
 * `null` is the fifth state and the one that makes the column readable: a requirement that does not
 * apply to this Day draws nothing and keeps its slot, so the five glyphs line up down eight rows
 * and a gap is findable without reading any of them.
 */
export type ReadinessState = "missing" | "partial" | "done";

export type ReadinessSlot = {
  requirement: Requirement;
  state: ReadinessState | null;
  /**
   * The travel slot draws the Travel record's own mode, and only the travel slot carries one.
   * `travel.mode` is `not null default 'flight'`, so a plane is the schema's own default rather
   * than a fallback invented here — and it is what the missing state draws too, because a Day with
   * no Travel row has no mode to read.
   */
  mode: TravelMode | null;
};

/** Free text, trimmed, and empty is the same as absent — `day-list.ts` argues this at length. */
function present(value: string | null | undefined): boolean {
  return (value?.trim() ?? "") !== "";
}

/**
 * Worst-first, so a Day with one complete leg and one empty one says partial rather than done.
 *
 * The artboard names the *first* leg by departure time as the one the glyph is shaped like, which
 * is about which mode to draw and not about which leg decides the state. Judging only the first
 * would let a flight with both ends and both times hide the drive from the airport that nobody has
 * filled in, on the screen whose whole job is to find that.
 */
function worst(states: ReadinessState[]): ReadinessState {
  if (states.includes("missing")) {
    return "missing";
  }

  return states.includes("partial") ? "partial" : "done";
}

/**
 * A leg is done when it says where from, where to, and when at both ends.
 *
 * `mode` is not in the test because it cannot fail one: the column is `not null default 'flight'`.
 */
function legState(leg: ReadinessDay["travel"][number]): ReadinessState {
  return present(leg.origin) &&
    present(leg.destination) &&
    present(leg.depart_at_local) &&
    present(leg.arrive_at_local)
    ? "done"
    : "partial";
}

function travelState(legs: ReadinessDay["travel"]): ReadinessState {
  return legs.length === 0 ? "missing" : worst(legs.map(legState));
}

/**
 * **This slot asks "is the party asleep somewhere tonight", which M2-45 made it able to.** It asked
 * "does a booking hang off this Day" until then — `accommodation_booking.day_id` is singular and
 * `not null`, so a stay spanning two nights sat on one of them and the other drew missing. That was
 * 1 Sep on the real tour: the Hotel Saltgrass in Ventura is one booking from 31 Aug to 2 Sep, anchored
 * at check-in, and the show Day the party sleeps through had no bed on it. **The caller now hands
 * this the bookings COVERING the Day** rather than the ones filed on it (`bookingsForNight`), so a
 * grey bed means nobody has booked anywhere.
 *
 * **This comment described M2-45 as future work for the length of the PR that did it**, which is the
 * gone-stale shape and is one AGENTS.md's widening grep structurally cannot catch: the sentence
 * lives in a file the diff touched, so `grep -vxF "$CHANGED"` filters it out. Caught by PR #81's
 * review instead, which is what an adversarial reader is for.
 */
function accommodationState(bookings: ReadinessDay["accommodation_booking"]): ReadinessState {
  return bookings.length === 0
    ? "missing"
    : worst(bookings.map((booking) => (present(booking.confirmation_code) ? "done" : "partial")));
}

/**
 * No Events at all is missing — the Day has no spine. Events without a set time is partial: doors
 * and a soundcheck are a schedule, and they are not the thing everybody plans the day backwards
 * from.
 *
 * A `set` carrying no `starts_at_local` is partial rather than done for the same reason. The row is
 * the tour manager saying there is a set; the time is the answer the screen was opened for.
 */
function scheduleState(events: ReadinessDay["event"]): ReadinessState {
  if (events.length === 0) {
    return "missing";
  }

  return events.some((event) => event.kind === "set" && present(event.starts_at_local))
    ? "done"
    : "partial";
}

/**
 * A Venue is done when it is linked, addressed, and has somebody to ring. Those are three separate
 * failures with one mark between them, so the amber says "look here" rather than which of them —
 * which is what a 14px glyph can honestly carry, and the Day Sheet one tap away says the rest.
 */
function venueState(venue: ReadinessDay["venue"]): ReadinessState {
  if (venue === null) {
    return "missing";
  }

  return present(venue.address) && venue.venue_person.length > 0 ? "done" : "partial";
}

/**
 * Who is on what. Applies to a Day holding any Travel or any booking, whatever type of Day it is —
 * a show Day with a drive to the next city has people to put in the van.
 *
 * `null` when there is nothing to be assigned to, which is not the same as nobody being assigned:
 * a Day with no Travel and no booking has no question here, and drawing missing on one would put a
 * permanent grey mark on every off Day of every tour.
 */
function assignedState(day: ReadinessDay): ReadinessState | null {
  const parties = [
    ...day.travel.map((leg) => leg.travel_person.length),
    ...day.accommodation_booking.map((booking) => booking.accommodation_booking_person.length),
  ];

  if (parties.length === 0) {
    return null;
  }

  /*
   * Counted rather than run through `worst`, because this is the one requirement whose partial is
   * a *mixture* rather than a weaker record. A flight with the whole band on it beside a van with
   * nobody is half done — `worst` would call it missing, which reads as "nobody is on anything"
   * and is the more alarming of the two wrong answers.
   */
  const filled = parties.filter((count) => count > 0).length;

  if (filled === 0) {
    return "missing";
  }

  return filled === parties.length ? "done" : "partial";
}

/**
 * Which Travel record's mode the slot draws: the first by departure.
 *
 * **`inTravelOrder` rather than a comparison written here**, which is the whole of this function.
 * The first version sorted `depart_at_local` as text under a comment saying a Day is one date in
 * one zone — which `travel.depart_timezone` and `travel.arrive_timezone` exist to contradict, and
 * which `day-sheet.ts` had settled one commit earlier for the Day Sheet's own list: a leg leaving
 * Tokyo at 10:00 JST beside one leaving Los Angeles at 09:00 PDT is not in the order the strings
 * are. Two implementations of "which leg is first" is one more than this app should have, and the
 * one it keeps is the one that sorts by instant, puts an untimed leg last, and breaks the final tie
 * on the id — so the glyph does not change when PostgREST returns the embed in a different heap
 * order. PR #78's review found this.
 */
function firstMode(day: ReadinessDay, dated: ReadinessOf): TravelMode | null {
  return inTravelOrder(day.travel, dated).at(0)?.mode ?? null;
}

/**
 * The five slots for one Day, in order, always five of them.
 *
 * Which ones apply is per day type and is the design's call rather than a reading of the schema.
 * Two of them are worth stating because they are the ones somebody will want to overturn, and both
 * are recorded against M2-44 in `docs/BACKLOG.md` as open:
 *
 * - **Accommodation does not apply on the last Day of the tour**, because the party goes home.
 *   Wrong for anybody who overnights before an early flight out.
 * - **Travel applies on travel Days only**, so a show Day with a four-hour drive draws an empty
 *   slot. Requiring it everywhere would put a permanent gap on five of the eight rows of the
 *   seeded tour, which is the whole argument against.
 * - **The last Day is asymmetric and knowingly so**, which PR #78's review found: accommodation is
 *   not asked there, and `assignedState` still counts a booking sitting on it — so a last-Day
 *   booking with nobody on it draws no bed and says "Missing: assignments" about a record the
 *   cluster has just declined to ask about. Left as it is rather than silenced, because the two
 *   slots are asking different questions and only one of them is guessing: "the party goes home"
 *   is the assumption, and a booking that exists on that Day is evidence against it, which makes
 *   the assignment question the more honest of the two. It is the same open question as the first
 *   one above and resolving that resolves this.
 *
 * Venue and schedule apply on show Days. That follows the artboard, and it is narrower than the
 * amber chip already on this row: `unresolvedLabel` asks a press or a rehearsal Day for a Venue
 * too. The two are answering different questions — the chip asks whether the Day knows where it
 * is, this asks whether the Day is ready to be worked — and widening one to match the other is a
 * design decision rather than a consistency fix.
 */
export function dayReadiness(
  day: ReadinessDay,
  dated: ReadinessOf,
  isLastDay: boolean,
): ReadinessSlot[] {
  const dayType = dated.day_type;

  const applies: Record<Requirement, ReadinessState | null> = {
    travel: dayType === "travel" ? travelState(day.travel) : null,
    accommodation: isLastDay ? null : accommodationState(day.accommodation_booking),
    schedule: dayType === "show" ? scheduleState(day.event) : null,
    venue: dayType === "show" ? venueState(day.venue) : null,
    assigned: assignedState(day),
  };

  return REQUIREMENTS.map((requirement) => ({
    requirement,
    state: applies[requirement],
    mode: requirement === "travel" ? firstMode(day, dated) : null,
  }));
}

/**
 * What the row says out loud, and only about what is not done.
 *
 * The glyphs sit inside a link whose accessible name is already the day, the place and the day
 * type. Naming all five would make that name fifteen words on every row; hiding all five would put
 * the information nowhere for a reader who cannot see it. So the sentence names the gaps and
 * nothing else, and a Day with no gaps says nothing at all — which is the same answer the changed
 * dot gives, and the reason `icons.tsx` can keep every glyph in it `aria-hidden`.
 *
 * Null when there is nothing to say, so the caller renders no element rather than an empty one.
 */
const SPOKEN: Record<Requirement, string> = {
  travel: "travel",
  accommodation: "accommodation",
  schedule: "schedule",
  venue: "venue",
  // `CONTEXT.md`'s word for it, which is also the one that survives being put in a list: "missing
  // accommodation and assignments" reads, where "missing accommodation and who is on what" does not.
  assigned: "assignments",
};

export function readinessSentence(slots: ReadinessSlot[]): string | null {
  const named = (state: ReadinessState) =>
    slots.filter((slot) => slot.state === state).map((slot) => SPOKEN[slot.requirement]);

  const clauses = [
    { lead: "Missing", names: named("missing") },
    { lead: "Half done", names: named("partial") },
  ].filter((clause) => clause.names.length > 0);

  if (clauses.length === 0) {
    return null;
  }

  return clauses.map((clause) => `${clause.lead}: ${list(clause.names)}`).join(". ") + ".";
}

/** `a`, `a and b`, `a, b and c` — an Oxford-free list, because this one is read aloud. */
function list(names: string[]): string {
  if (names.length <= 1) {
    return names.join("");
  }

  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
