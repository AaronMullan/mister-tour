import type { DayType, EventKind, TourKind, TravelMode } from "@/lib/supabase/types";
import { inTravelOrder, setTimeOf } from "@/lib/tour/day-sheet";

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
 * One query with nested embeds rather than five, and it resolves. M2-44 measured that against the
 * local stack as the seeded admin — `error: null`, with `travel`, `accommodation_booking`, `event`
 * and `venue` populated per Day and `travel_person` inside `travel` — and M2-51 changed the string,
 * so that sentence was about a query that no longer existed. Re-measured on the running app against
 * the day-sheet fixtures: the sheet drew `Riverbend Cottage Inn · 5512-KR` and `Set 21:00` off real rows,
 * which is `accommodation(name)` and the widened `event` embed both resolving. Each embed is named after the *table* rather than the column, which is what M1a-09's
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
  "id, travel(id, mode, origin, destination, depart_at_local, depart_timezone, arrive_at_local, arrive_timezone, arrive_day_offset, travel_person(person_id)), accommodation_booking(day_id, check_in_local, check_out_local, confirmation_code, accommodation(name), accommodation_booking_person(person_id)), event(kind, starts_at_local, day_offset, timezone), venue(address, venue_person(person_id))";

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
    /**
     * Named so the sheet can say *where* rather than only *whether* (M2-51). Nullable because the
     * embed is: `accommodation_id` is `not null`, so a null here is a row the reader cannot see
     * rather than a booking with no place — and the reading falls back to the bare word.
     */
    accommodation: { name: string } | null;
    accommodation_booking_person: { person_id: string }[];
  }[];
  /**
   * `day_offset` and `timezone` are here for `setTimeOf`, which resolves "the first set" against
   * zone rather than against the stored strings (M2-51). Selecting `kind` and the time alone was
   * enough while this only asked WHETHER a set had a time; naming WHICH one needs the same columns
   * the Day Sheet uses, or the two screens can disagree.
   */
  event: {
    kind: EventKind | null;
    starts_at_local: string | null;
    day_offset: number;
    timezone: string | null;
  }[];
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
 * Same shape and same reasoning as `NIGHT_BOOKING_COLUMNS` on the Day Sheet, and narrower: no
 * notes and no `room_count`, because this screen counts rather than draws. It carried no
 * `accommodation` either until M2-51, which needs the name so the sheet can say *where* the party
 * is sleeping and not only *that* they are.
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
  accommodation(name),
  accommodation_booking_person(person_id),
  day!inner(tour_id)
`;

/**
 * Why a slot draws nothing, said out loud (M2-51).
 *
 * The cluster's answer to "does this apply" is an empty 14px box, which is the right answer there
 * and no answer at all. Each of these is one of M2-44's three open questions wearing a sentence, so
 * a reader who disagrees with the rule can now see the rule rather than infer it from a blank.
 */
const NOT_ASKED: Record<Requirement, string> = {
  travel: "Not asked · travel days",
  accommodation: "Not asked · last day",
  schedule: "Not asked · show days",
  venue: "Not asked · show days",
  assigned: "Not asked · nothing to assign",
};

/** The five slots, in the order they are drawn. A slot never moves and never disappears. */
export const REQUIREMENTS = ["travel", "accommodation", "schedule", "venue", "assigned"] as const;

export type Requirement = (typeof REQUIREMENTS)[number];

/**
 * The slots a Tour of each kind draws (M3-23, decided on #132).
 *
 * **A trip draws three: travel, accommodation and assigned.** Schedule and venue ask about a show:
 * a set time and a Venue with an address and a contact. A trip has no show Day, no set and no
 * Venue (ADR 0009), so on a trip those two slots could only ever be empty. Five slots with two
 * always blank would be a column of gaps that never mean anything. "A slot never moves" still
 * holds inside one Tour, because a Tour's kind never changes.
 *
 * The three that stay ask the same questions on a trip as on a tour. Travel on a travel Day, a bed
 * on every night but the last, and somebody on every Travel and booking.
 */
export const REQUIREMENTS_OF: Record<TourKind, readonly Requirement[]> = {
  touring: REQUIREMENTS,
  trip: ["travel", "accommodation", "assigned"],
};

/**
 * `null` is the fifth state and the one that makes the column readable: a requirement that does not
 * apply to this Day draws nothing and keeps its slot, so the five glyphs line up down eight rows
 * and a gap is findable without reading any of them.
 */
export type ReadinessState = "missing" | "partial" | "done";

/**
 * A state and the sentence the sheet reads out for it (M2-51). The two are computed together and
 * returned together on purpose: they are one answer to one question, and the failure worth
 * designing out is a mark saying amber beside a line saying everything is fine.
 */
type Scored = { state: ReadinessState | null; detail: string };

export type ReadinessSlot = {
  requirement: Requirement;
  state: ReadinessState | null;
  /**
   * What the sheet says about this slot — `Missing: Contact`, `Set 21:00`, `Not asked · show days`
   * (M2-51). Always a string, including for a slot that draws nothing: "not asked" is the reading
   * a reader most needs, because it is the one the cluster cannot show them at all.
   */
  detail: string;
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

/**
 * `Missing: Address, Contact` — the sheet's entire vocabulary for a gap.
 *
 * **These are NOT the words `readinessSentence` speaks, and M2-51 claimed they were.** That helper
 * names REQUIREMENTS, lowercase, split across `Missing:` and `Half done:` — "Half done: venue".
 * This names FIELDS, capitalised, always under `Missing:` — "Missing: Contact". PR #93's review
 * caught the claim by reading the probe's own checked-in expectations, which assert both strings.
 *
 * They are different on purpose and the difference is the granularity: a summary of five slots can
 * only say which slot, and the sheet exists precisely to say which field inside it. What that costs
 * is real and worth knowing — a screen reader hears "Half done: venue" on the button and "Missing:
 * Contact" in the row it opens, so the same Venue is half done and missing something in one breath.
 * Both are true of different objects. Reconciling them means changing what `readinessSentence`
 * says, which is a different task from this one.
 */
function missing(...fields: string[]): string {
  return `Missing: ${fields.join(", ")}`;
}

/**
 * The four fields `legState` tests, in the order the sheet names them when they are absent.
 *
 * Read across every leg rather than per leg, which matches the state: `worst` already says a Day
 * with one complete flight and one untimed drive is partial, so the reading has to be about the
 * Day and not about a leg the reader cannot see from here.
 */
const LEG_FIELDS: { name: string; of: (leg: ReadinessDay["travel"][number]) => string | null }[] = [
  { name: "Origin", of: (leg) => leg.origin },
  { name: "Destination", of: (leg) => leg.destination },
  { name: "Departure time", of: (leg) => leg.depart_at_local },
  { name: "Arrival time", of: (leg) => leg.arrive_at_local },
];

function travelState(legs: ReadinessDay["travel"]): Scored {
  if (legs.length === 0) {
    return { state: "missing", detail: missing("Legs") };
  }

  const state = worst(legs.map(legState));

  if (state === "done") {
    const first = legs[0];

    return {
      state,
      detail:
        legs.length === 1
          ? `${first.origin?.trim()} → ${first.destination?.trim()}`
          : `${legs.length} legs, complete`,
    };
  }

  return {
    state,
    detail: missing(
      ...LEG_FIELDS.filter((f) => legs.some((leg) => !present(f.of(leg)))).map((f) => f.name),
    ),
  };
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
/**
 * `Hotel Saltgrass` — or the bare word, when the embed came back null.
 *
 * `accommodation_id` is `not null`, so a null embed is a row this reader may not see rather than a
 * booking with nowhere to sleep. Saying "Booked" is the honest answer to that: something is booked
 * and this reader is not being told where.
 */
function placeOfBooking(booking: ReadinessDay["accommodation_booking"][number]): string {
  return booking.accommodation?.name?.trim() || "Booked";
}

function accommodationState(bookings: ReadinessDay["accommodation_booking"]): Scored {
  if (bookings.length === 0) {
    return { state: "missing", detail: missing("Booking") };
  }

  const state = worst(
    bookings.map((booking) => (present(booking.confirmation_code) ? "done" : "partial")),
  );

  if (state !== "done") {
    return { state, detail: missing("Confirmation code") };
  }

  const first = bookings[0];

  return {
    state,
    detail:
      bookings.length === 1
        ? `${placeOfBooking(first)} · ${first.confirmation_code?.trim()}`
        : `${bookings.length} bookings, confirmed`,
  };
}

/**
 * No Events at all is missing — the Day has no spine. Events without a set time is partial: doors
 * and a soundcheck are a schedule, and they are not the thing everybody plans the day backwards
 * from.
 *
 * A `set` carrying no `starts_at_local` is partial rather than done for the same reason. The row is
 * the tour manager saying there is a set; the time is the answer the screen was opened for.
 */
/**
 * **`setTimeOf` rather than a `find`, which is the whole of this function and is a correction.**
 *
 * The state this returns never cared WHICH set it found — `some` is order-independent — so a `find`
 * over the embed was right for as long as the answer was a boolean. Naming the time is a different
 * question with a different failure: the embed carries no `.order()`, so PostgREST hands back heap
 * order, and this screen's own `set 21:00` on today's row comes from `setTimeOf`, which sorts by
 * INSTANT. Two sets on one Day and the row and the sheet could name different ones, with which is
 * which moving when an unrelated column updates.
 *
 * Two implementations of "which set is first" is one more than this app should have — the same
 * conclusion PR #78 reached about `firstMode` and `inTravelOrder`, one requirement over. So this
 * calls the Day Sheet's helper, which is also why `wallTimeLabel` is no longer called here: that
 * helper already applies it.
 */
function scheduleState(events: ReadinessDay["event"], dated: ReadinessOf): Scored {
  if (events.length === 0) {
    return { state: "missing", detail: missing("Schedule") };
  }

  const at = setTimeOf(events, dated);

  return at === null
    ? { state: "partial", detail: missing("Set time") }
    : { state: "done", detail: `Set ${at}` };
}

/**
 * A Venue is done when it is linked, addressed, and has somebody to ring. Those are three separate
 * failures with one mark between them, so the amber says "look here" rather than which of them —
 * which is what a 14px glyph can honestly carry, and the Day Sheet one tap away says the rest.
 */
function venueState(venue: ReadinessDay["venue"]): Scored {
  if (venue === null) {
    return { state: "missing", detail: missing("Venue") };
  }

  /*
   * The one place the sheet says more than the mark could. M2-44 wrote that the amber says "look
   * here" rather than which of three failures it is, because that is what a 14px glyph can honestly
   * carry — the sheet is not a 14px glyph, so it names them. The Venue's own identity is already
   * the row's title, so this says which FIELD is missing rather than which venue.
   */
  const gaps = [
    !present(venue.address) && "Address",
    venue.venue_person.length === 0 && "Contact",
  ].filter((name): name is string => name !== false);

  return gaps.length === 0
    ? { state: "done", detail: "Addressed, with a contact" }
    : { state: "partial", detail: missing(...gaps) };
}

/**
 * Who is on what. Applies to a Day holding any Travel or any booking, whatever type of Day it is —
 * a show Day with a drive to the next city has people to put in the van.
 *
 * `null` when there is nothing to be assigned to, which is not the same as nobody being assigned:
 * a Day with no Travel and no booking has no question here, and drawing missing on one would put a
 * permanent grey mark on every off Day of every tour.
 */
function assignedState(day: ReadinessDay): Scored {
  const parties = [
    ...day.travel.map((leg) => leg.travel_person.length),
    ...day.accommodation_booking.map((booking) => booking.accommodation_booking_person.length),
  ];

  if (parties.length === 0) {
    return { state: null, detail: NOT_ASKED.assigned };
  }

  /*
   * Counted rather than run through `worst`, because this is the one requirement whose partial is
   * a *mixture* rather than a weaker record. A flight with the whole band on it beside a van with
   * nobody is half done — `worst` would call it missing, which reads as "nobody is on anything"
   * and is the more alarming of the two wrong answers.
   */
  const filled = parties.filter((count) => count > 0).length;

  if (filled === 0) {
    return { state: "missing", detail: missing("Assignments") };
  }

  return filled === parties.length
    ? { state: "done", detail: "Everyone placed" }
    : { state: "partial", detail: `${filled} of ${parties.length} records have somebody` };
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
 * The slots for one Day, in order: five on a tour, three on a trip (`REQUIREMENTS_OF`).
 *
 * Which ones apply is per day type and is the design's call rather than a reading of the schema.
 * Two of them are worth stating because they are the ones somebody will want to overturn, and both
 * are open questions, tracked as M2-57 (issue #151):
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
  kind: TourKind,
): ReadinessSlot[] {
  const dayType = dated.day_type;

  /** A requirement this Day is not asked: no state, and the reason in place of a reading. */
  const notAsked = (requirement: Requirement): Scored => ({
    state: null,
    detail: NOT_ASKED[requirement],
  });

  const applies: Record<Requirement, Scored> = {
    travel: dayType === "travel" ? travelState(day.travel) : notAsked("travel"),
    accommodation: isLastDay
      ? notAsked("accommodation")
      : accommodationState(day.accommodation_booking),
    schedule: dayType === "show" ? scheduleState(day.event, dated) : notAsked("schedule"),
    venue: dayType === "show" ? venueState(day.venue) : notAsked("venue"),
    assigned: assignedState(day),
  };

  return REQUIREMENTS_OF[kind].map((requirement) => ({
    requirement,
    state: applies[requirement].state,
    detail: applies[requirement].detail,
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
