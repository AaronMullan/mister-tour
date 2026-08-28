/**
 * What each readiness mark means — asserted rather than claimed (M2-44).
 *
 * **The thresholds are choices, and a wrong one is silent.** Every other property of this feature
 * announces itself: a broken query throws, a missing glyph is a hole in a column of eight rows, a
 * mask that does not resolve draws a solid blob. Whether a booking with no confirmation code is
 * amber or green is a sentence in `readiness.ts` and nothing else, and it is exactly the kind of
 * thing that gets "simplified" a milestone later by somebody reading the code rather than the
 * backlog entry. So each one is a case here, with the reason in its label.
 *
 * The two that would otherwise be pure prose are the mixtures. **Travel takes the worst of its
 * legs** — a complete flight beside an untimed drive is partial, because judging only the first
 * would let the flight hide the drive on the screen whose whole job is finding it. **Assigned takes
 * the mixture** — a leg with the band on it beside a van with nobody is partial rather than
 * missing, which is the opposite rule to travel's and is deliberate: "missing" on that row reads as
 * nobody being on anything.
 *
 * `npm run probe:readiness`. Needs no database, no network and no model call: `dayReadiness` is a
 * pure function of rows, and the fixtures below are the shapes the query returns.
 */
import type { DayType } from "@/lib/supabase/types";
import type { ReadinessDay, ReadinessSlot, Requirement } from "@/lib/tour/readiness";
import { dayReadiness, readinessSentence } from "@/lib/tour/readiness";

let failed = 0;
let ran = 0;

function check(label: string, actual: unknown, expected: unknown) {
  ran += 1;
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  const ok = a === b;

  if (!ok) {
    failed += 1;
  }

  console.log(`${ok ? "ok  " : "FAIL"} ${label.padEnd(58)} ${a}${ok ? "" : `   expected ${b}`}`);
}

/* Fixtures ------------------------------------------------------------------------------------ */

const EMPTY: ReadinessDay = {
  id: "d1",
  travel: [],
  accommodation_booking: [],
  event: [],
  venue: null,
};

function day(over: Partial<ReadinessDay>): ReadinessDay {
  return { ...EMPTY, ...over };
}

/** A leg with both ends and both times, which is what done means. */
let nextLegId = 0;

function leg(over: Partial<ReadinessDay["travel"][number]> = {}): ReadinessDay["travel"][number] {
  nextLegId += 1;

  return {
    id: `l${nextLegId}`,
    mode: "flight",
    origin: "PDX",
    destination: "LAX",
    depart_at_local: "11:40:00",
    depart_timezone: null,
    arrive_at_local: "14:05:00",
    arrive_timezone: null,
    arrive_day_offset: 0,
    travel_person: [{ person_id: "p1" }],
    ...over,
  };
}

function booking(over: Partial<ReadinessDay["accommodation_booking"][number]> = {}) {
  return {
    /*
     * Anchored on the Day under test and undated, which is the fixture shape M2-45's `coversNight`
     * falls back for — so these cases keep asserting what they always asserted. The night question
     * itself is `npm run probe:nights`; this file is about what the marks mean once it is answered.
     */
    day_id: "d1",
    check_in_local: null,
    check_out_local: null,
    confirmation_code: "8830-VB",
    accommodation_booking_person: [{ person_id: "p1" }],
    ...over,
  };
}

/**
 * The Day itself. Its zone is the fallback every leg without one is sorted against, which is what
 * `inTravelOrder` needs and what the mode cases below turn on.
 */
function dated(day_type: DayType, timezone = "America/Los_Angeles") {
  return { day_type, date: "2026-08-31", timezone };
}

/** The state of one slot, which is what every case below is asking about. */
function state(
  requirement: Requirement,
  rows: ReadinessDay,
  dayType: DayType = "show",
  isLastDay = false,
) {
  return slotsOf(rows, dayType, isLastDay).find((slot) => slot.requirement === requirement)?.state;
}

function slotsOf(rows: ReadinessDay, dayType: DayType, isLastDay = false): ReadinessSlot[] {
  return dayReadiness(rows, dated(dayType), isLastDay);
}

/* The five slots are five slots ----------------------------------------------------------------- */

/*
 * The property the whole column rests on: a requirement that does not apply draws nothing and
 * keeps its place. Five slots in one order, on a Day where four of the five have no answer.
 */
const off = slotsOf(EMPTY, "off");

check("always five slots", off.length, 5);
check(
  "always the same five, in order",
  off.map((slot) => slot.requirement),
  ["travel", "accommodation", "schedule", "venue", "assigned"],
);
check(
  "a day off answers accommodation and nothing else",
  off.map((slot) => slot.state),
  [null, "missing", null, null, null],
);

/* Travel ---------------------------------------------------------------------------------------- */

check("no leg on a travel day is missing", state("travel", EMPTY, "travel"), "missing");
check(
  "a leg with both ends and both times is done",
  state("travel", day({ travel: [leg()] }), "travel"),
  "done",
);
check(
  "a leg with no arrival time is partial",
  state("travel", day({ travel: [leg({ arrive_at_local: null })] }), "travel"),
  "partial",
);
check(
  "a leg with no destination is partial",
  state("travel", day({ travel: [leg({ destination: null })] }), "travel"),
  "partial",
);
check(
  "an empty string is as absent as a null",
  state("travel", day({ travel: [leg({ origin: "   " })] }), "travel"),
  "partial",
);
check(
  "one complete leg does not cover for an incomplete one",
  state("travel", day({ travel: [leg(), leg({ depart_at_local: null })] }), "travel"),
  "partial",
);
check("travel is not asked of a show day", state("travel", day({ travel: [leg()] }), "show"), null);

/*
 * The glyph is the mode of the earliest leg by departure — a flight and the drive from the airport
 * is the ordinary case, and the flight is the one that decides whether anybody makes it. An
 * untimed leg sorts last rather than first, so an empty record cannot choose the glyph for a
 * flight that is fully booked.
 */
const modeOf = (rows: ReadinessDay, timezone?: string) =>
  dayReadiness(rows, dated("travel", timezone), false).find((slot) => slot.requirement === "travel")
    ?.mode;

check(
  "the earliest departure names the glyph",
  modeOf(day({ travel: [leg({ mode: "drive", depart_at_local: "15:00:00" }), leg()] })),
  "flight",
);
check(
  "an untimed leg does not name the glyph",
  modeOf(day({ travel: [leg({ mode: "drive", depart_at_local: null }), leg()] })),
  "flight",
);
check("a day with no leg has no mode to read", modeOf(EMPTY), null);

/*
 * **Sorted by instant, not by string** — `inTravelOrder`, which is the Day Sheet's own rule
 * (docs/adr/0001, M2-28 item 4). A leg out of Tokyo at 10:00 JST is away hours before a drive out
 * of Los Angeles at 09:00 PDT, and the strings say the opposite. PR #78's review found the first
 * version of this file comparing the two as text, under a comment claiming a Day is one date in one
 * zone — which `travel.depart_timezone` exists to contradict.
 */
check(
  "a leg's own zone beats the clock face",
  modeOf(
    day({
      travel: [
        leg({ mode: "drive", depart_at_local: "09:00:00", depart_timezone: "America/Los_Angeles" }),
        leg({ mode: "flight", depart_at_local: "10:00:00", depart_timezone: "Asia/Tokyo" }),
      ],
    }),
  ),
  "flight",
);
check(
  "the Day's zone is the fallback for a leg without one",
  modeOf(
    day({
      travel: [
        leg({ mode: "drive", depart_at_local: "09:00:00" }),
        leg({ mode: "flight", depart_at_local: "10:00:00", depart_timezone: "Asia/Tokyo" }),
      ],
    }),
    "America/Los_Angeles",
  ),
  "flight",
);
/*
 * With neither leg timed there is nothing to sort on, and `travelLines` calls that "the ordinary
 * state of both travel Days" on this tour. `inTravelOrder` breaks the tie on the id, so the glyph
 * is stable across renders rather than inheriting whatever order PostgREST returned the embed in.
 */
check(
  "two untimed legs still choose the same one twice",
  [
    modeOf(
      day({
        travel: [
          leg({ id: "b", mode: "drive", depart_at_local: null, arrive_at_local: null }),
          leg({ id: "a", mode: "bus", depart_at_local: null, arrive_at_local: null }),
        ],
      }),
    ),
    modeOf(
      day({
        travel: [
          leg({ id: "a", mode: "bus", depart_at_local: null, arrive_at_local: null }),
          leg({ id: "b", mode: "drive", depart_at_local: null, arrive_at_local: null }),
        ],
      }),
    ),
  ],
  ["bus", "bus"],
);

/* Accommodation --------------------------------------------------------------------------------- */

check("nowhere booked is missing", state("accommodation", EMPTY), "missing");
check(
  "booked and coded is done",
  state("accommodation", day({ accommodation_booking: [booking()] })),
  "done",
);
check(
  "a booking with no confirmation code is partial",
  state("accommodation", day({ accommodation_booking: [booking({ confirmation_code: null })] })),
  "partial",
);

/**
 * **A booking anchored on ANOTHER Day still marks this one, which is the whole of M2-45.** The
 * factory above is the fixture shape — anchored here, undated, taking `coversNight`'s fallback — so
 * every other case in this file exercises the pre-M2-45 path and none of them would notice the
 * change. This one carries a real interval and an anchor that is not `d1`.
 *
 * **What it does NOT assert is the wiring**: `src/app/page.tsx` calls `bookingsForNight` and hands
 * the result to `dayReadiness`, and nothing here or anywhere else checks that it does. This function
 * takes whatever list it is given. PR #81's review named that gap and it is recorded against M2-45
 * rather than closed — the honest check would be an integration test this repo has no shape for yet.
 */
check(
  "a stay anchored elsewhere still marks the night it covers",
  state(
    "accommodation",
    day({
      accommodation_booking: [
        booking({
          day_id: "somewhere-else",
          check_in_local: "2026-08-31T15:00:00",
          check_out_local: "2026-09-02T12:00:00",
        }),
      ],
    }),
  ),
  "done",
);
check("the last day of the tour is not asked", state("accommodation", EMPTY, "show", true), null);

/* Schedule -------------------------------------------------------------------------------------- */

check("no events at all is missing", state("schedule", EMPTY), "missing");
check(
  "events without a set are partial",
  state("schedule", day({ event: [{ kind: null, starts_at_local: "18:00:00" }] })),
  "partial",
);
check(
  "a set with no time is partial",
  state("schedule", day({ event: [{ kind: "set", starts_at_local: null }] })),
  "partial",
);
check(
  "a set and a van call is done",
  state(
    "schedule",
    day({
      event: [
        { kind: "set", starts_at_local: "21:00:00" },
        { kind: "van_call", starts_at_local: "23:30:00" },
      ],
    }),
  ),
  "done",
);
/*
 * The artboard's done reads "a set time, and a van call to end the night", and the van call is not
 * required — the case above and the case below differ by exactly that Event and agree. Pinned so
 * the next reader knows it was decided rather than missed.
 */
check(
  "a set with no van call is done as well",
  state("schedule", day({ event: [{ kind: "set", starts_at_local: "21:00:00" }] })),
  "done",
);
check(
  "schedule is not asked of a travel day",
  state("schedule", day({ event: [] }), "travel"),
  null,
);

/* Venue ----------------------------------------------------------------------------------------- */

const venue = (over: Partial<NonNullable<ReadinessDay["venue"]>> = {}) => ({
  address: "12 Juniper Ridge Rd, Big Sur",
  venue_person: [{ person_id: "p2" }],
  ...over,
});

check("no venue on the day is missing", state("venue", EMPTY), "missing");
check("addressed with somebody to ring is done", state("venue", day({ venue: venue() })), "done");
check(
  "a venue with no address is partial",
  state("venue", day({ venue: venue({ address: null }) })),
  "partial",
);
check(
  "a venue with nobody to ring is partial",
  state("venue", day({ venue: venue({ venue_person: [] }) })),
  "partial",
);
check("venue is not asked of a day off", state("venue", day({ venue: null }), "off"), null);

/* Assigned -------------------------------------------------------------------------------------- */

check("nothing to be assigned to is not a question", state("assigned", EMPTY), null);
check(
  "a leg with nobody on it is missing",
  state("assigned", day({ travel: [leg({ travel_person: [] })] })),
  "missing",
);
check("a leg with somebody on it is done", state("assigned", day({ travel: [leg()] })), "done");
check(
  "some assigned and some not is partial, not missing",
  state("assigned", day({ travel: [leg(), leg({ travel_person: [] })] })),
  "partial",
);
check(
  "a booking counts the same as a leg",
  state(
    "assigned",
    day({ accommodation_booking: [booking({ accommodation_booking_person: [] })] }),
  ),
  "missing",
);
check(
  "assigned is asked of a show day with a drive on it",
  state("assigned", day({ travel: [leg()] }), "show"),
  "done",
);

/* What the row says out loud -------------------------------------------------------------------- */

check(
  "a ready day says nothing",
  readinessSentence(
    slotsOf(
      day({
        event: [{ kind: "set", starts_at_local: "21:00:00" }],
        venue: venue(),
        accommodation_booking: [booking()],
      }),
      "show",
    ),
  ),
  null,
);

check(
  "only the gaps are named, missing before partial",
  readinessSentence(
    slotsOf(
      day({
        accommodation_booking: [booking({ confirmation_code: null })],
        event: [{ kind: "set", starts_at_local: "21:00:00" }],
        venue: venue({ address: null }),
      }),
      "show",
    ),
  ),
  "Half done: accommodation and venue.",
);

check(
  "two clauses when there is one of each",
  readinessSentence(slotsOf(day({ venue: venue({ address: null }) }), "show")),
  "Missing: accommodation and schedule. Half done: venue.",
);

console.log(`\n${ran - failed} passed, ${failed} failed`);

if (failed > 0) {
  process.exitCode = 1;
}
