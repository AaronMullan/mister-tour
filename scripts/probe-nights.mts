/**
 * Which nights a booking covers (M2-45).
 *
 * `npm run probe:nights`. Needs no database, no network and no model call: `coversNight` is a pure
 * function of two records, which is the whole reason it is a function rather than a `.filter()`
 * inside a page.
 *
 * **Every case here is a shape that exists in one of the two databases**, not an invented one. The
 * dated stays are production's three bookings, read out of it while this was written, and the
 * Ventura booking in `supabase/fixtures/` since M2-48 gave it a spanning interval. The undated one
 * is the Riverbend Cottage Inn beside it, and that is the shape that would have gone unnoticed — a
 * screen drawing nothing because a column nobody fills in is null.
 */

import {
  bookingsForNight,
  coversNight,
  editorBookingForNight,
  nightsOfBooking,
  type NightBooking,
} from "@/lib/tour/nights";

let ran = 0;
let failed = 0;

function check(label: string, actual: unknown, expected: unknown) {
  ran += 1;
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);

  if (a === b) {
    console.log(`ok   ${label.padEnd(52)} ${a}`);
  } else {
    failed += 1;
    console.log(`FAIL ${label.padEnd(52)} ${a}   expected ${b}`);
  }
}

const day = (id: string, date: string) => ({ id, date });

const booking = (
  day_id: string,
  check_in_local: string | null,
  check_out_local: string | null,
): NightBooking => ({ day_id, check_in_local, check_out_local });

/* Production's Vineyard Court Inn — 3 Sep 15:00 to 5 Sep 11:00, anchored on the 3rd ------------------ */

const vineyardCourt = booking("d3", "2026-09-03T15:00:00", "2026-09-05T11:00:00");

check("the night it checks in", coversNight(vineyardCourt, day("d3", "2026-09-03")), true);
check("the night in between", coversNight(vineyardCourt, day("d4", "2026-09-04")), true);
check("NOT the night it checks out", coversNight(vineyardCourt, day("d5", "2026-09-05")), false);
check("not the night before", coversNight(vineyardCourt, day("d2", "2026-09-02")), false);

/**
 * **The asymmetry is the point and is easy to get backwards.** You sleep on the night you arrive and
 * you do not sleep on the night you leave, so the interval is closed at check-in and open at
 * check-out. A `<=` at both ends would put the party in a room on the 5th that the hotel had already
 * cleaned, and on the real tour it would claim 5 Sep — Sacramento, genuinely unbooked — was covered.
 */
check(
  "a one-night stay covers exactly one night",
  [
    coversNight(
      booking("d6", "2026-09-06T16:00:00", "2026-09-07T12:00:00"),
      day("d6", "2026-09-06"),
    ),
    coversNight(
      booking("d6", "2026-09-06T16:00:00", "2026-09-07T12:00:00"),
      day("d7", "2026-09-07"),
    ),
  ],
  [true, false],
);

/* The fixture shape: no dates at all ------------------------------------------------------------ */

/**
 * **The Riverbend Cottage Inn booking in `supabase/fixtures/` carries neither timestamp**, so this is not
 * a defensive
 * branch — it is the path the local stack takes on every render. It falls back to the anchor, which
 * is exactly the behaviour the app had before M2-45 and is therefore a change of nothing for a
 * booking nobody has dated.
 */
const undated = booking("d3", null, null);

check("no dates falls back to its anchor Day", coversNight(undated, day("d3", "2026-09-03")), true);
check("…and covers no other night", coversNight(undated, day("d4", "2026-09-04")), false);

/**
 * **One end is not half an interval.** A booking holding a check-in and no check-out could be read
 * as "one night" or "until further notice", and both are guesses about where a party sleeps — the
 * fabrication ADR 0003 refuses. It falls back to the anchor like any other undated booking.
 */
check(
  "check-in only falls back to the anchor",
  [
    coversNight(booking("d3", "2026-09-03T15:00:00", null), day("d3", "2026-09-03")),
    coversNight(booking("d3", "2026-09-03T15:00:00", null), day("d4", "2026-09-04")),
  ],
  [true, false],
);

check(
  "check-out only falls back to the anchor",
  [
    coversNight(booking("d3", null, "2026-09-05T11:00:00"), day("d3", "2026-09-03")),
    coversNight(booking("d3", null, "2026-09-05T11:00:00"), day("d4", "2026-09-04")),
  ],
  [true, false],
);

/**
 * **A malformed timestamp is treated as no timestamp**, not as a date that sorts oddly. `slice(0,10)`
 * of anything shorter or differently shaped fails the pattern and the booking falls back to its
 * anchor, so a bad value costs the covering nights rather than drawing a room on a night nobody is
 * in one.
 */
check(
  "a malformed timestamp falls back rather than guessing",
  [
    coversNight(booking("d3", "1999", "2026-09-05T11:00:00"), day("d4", "2026-09-04")),
    coversNight(booking("d3", "1999", "2026-09-05T11:00:00"), day("d3", "2026-09-03")),
  ],
  [false, true],
);

/**
 * **A degenerate interval falls back to the anchor rather than covering nothing.** Both dates are
 * present and well-formed, so the guard above does not fire, and the half-open test is satisfied by
 * no date at all — so before PR #81's review this booking vanished from every screen including the
 * Day it is filed on. Nothing stops it existing: no CHECK constraint on the pair, no editor writing
 * these columns, and a model proposal where both are free strings.
 */
check(
  "check-out before check-in falls back to the anchor",
  [
    coversNight(
      booking("d3", "2026-09-05T15:00:00", "2026-09-03T11:00:00"),
      day("d3", "2026-09-03"),
    ),
    coversNight(
      booking("d3", "2026-09-05T15:00:00", "2026-09-03T11:00:00"),
      day("d4", "2026-09-04"),
    ),
  ],
  [true, false],
);

check(
  "in and out on the same day falls back to the anchor",
  [
    coversNight(
      booking("d3", "2026-09-03T15:00:00", "2026-09-03T18:00:00"),
      day("d3", "2026-09-03"),
    ),
    coversNight(
      booking("d3", "2026-09-03T15:00:00", "2026-09-03T18:00:00"),
      day("d4", "2026-09-04"),
    ),
  ],
  [true, false],
);

/* Across a month boundary, which string comparison has to get right ----------------------------- */

/**
 * **31 Aug to 2 Sep is the Hotel Saltgrass**, and it is the case that would fail if any of this went
 * through a `Date` in the server's zone: the tour starts on the 31st, the app deploys in UTC, and
 * California is eight hours behind it. `dates.ts` opens with that failure. Compared as `YYYY-MM-DD`
 * text, the month boundary is not a special case at all.
 */
const saltgrass = booking("d31", "2026-08-31T15:00:00", "2026-09-02T12:00:00");

check(
  "a stay across a month boundary",
  [
    coversNight(saltgrass, day("d31", "2026-08-31")),
    coversNight(saltgrass, day("d1", "2026-09-01")),
    coversNight(saltgrass, day("d2", "2026-09-02")),
  ],
  [true, true, false],
);

/* The whole tour at once ------------------------------------------------------------------------ */

/**
 * The real routing, and the answer this task exists to change. Before M2-45 the 1st and the 4th
 * returned nothing, because their bookings are filed on the 31st and the 3rd.
 */
const tour = [
  saltgrass,
  vineyardCourt,
  booking("d6", "2026-09-06T16:00:00", "2026-09-07T12:00:00"),
];

const nights = [
  ["d31", "2026-08-31"],
  ["d1", "2026-09-01"],
  ["d2", "2026-09-02"],
  ["d3", "2026-09-03"],
  ["d4", "2026-09-04"],
  ["d5", "2026-09-05"],
  ["d6", "2026-09-06"],
  ["d7", "2026-09-07"],
].map(([id, date]) => bookingsForNight(tour, day(id!, date!)).length);

check("every night on the real tour", nights, [1, 1, 0, 1, 1, 0, 1, 0]);

/**
 * **A Day covered by nothing is an answer and not a failure**, the same way an empty Tour is
 * (ADR 0002). 2 Sep and 5 Sep are genuinely unbooked on the real routing and 7 Sep is the flight
 * home; the screen says so rather than erroring, and the readiness column draws its gap.
 */
check(
  "an uncovered night returns an empty list",
  bookingsForNight(tour, day("d5", "2026-09-05")),
  [],
);

/* The other direction, which the grounding context asks (M2-48) ---------------------------------
 *
 * `nightsOfBooking` is `bookingsForNight` with the arguments swapped, so these cases are about the
 * two answers a caller cannot get from the other function: how MANY nights a stay covers, and the
 * empty set.
 *
 * **Mutation-tested both ways, because one mutation does not red all four.** Anchor-only —
 * `days.filter((day) => day.id === booking.day_id)`, which is exactly the pre-M2-48 behaviour —
 * takes the suite 19 to 17, reddening the spanning case and the outside-the-Tour case. `return
 * days` takes it 19 to 15 and reds all four. So the two anchor cases discriminate against the
 * over-broad implementation and not against the under-broad one, which is worth knowing rather
 * than covering with the word 'each' — a review had to invent the second mutation to find it.
 */

const tourNights = [
  ["d31", "2026-08-31"],
  ["d1", "2026-09-01"],
  ["d2", "2026-09-02"],
  ["d3", "2026-09-03"],
].map(([id, date]) => day(id!, date!));

/**
 * The fixture's Ventura stay: anchored on the travel-in Day, covering that night and the show
 * night after it. This is the shape that had no instance in this repo's fixtures until M2-48 put one in
 * `supabase/fixtures/day-sheet.sql` — which is why the grounding gap went unseen.
 */
check(
  "a spanning stay covers its anchor AND the night after",
  nightsOfBooking(booking("d31", "2026-08-31T15:00:00", "2026-09-02T11:00:00"), tourNights).map(
    (night) => night.id,
  ),
  ["d31", "d1"],
);

check(
  "a one-night stay covers exactly its anchor",
  nightsOfBooking(booking("d3", "2026-09-03T15:00:00", "2026-09-04T11:00:00"), tourNights).map(
    (night) => night.id,
  ),
  ["d3"],
);

/**
 * **A booking whose dates fall outside the Tour covers nothing — including its own anchor** — and
 * the grounding context prints `covers=none` for it rather than falling silent. Silence is the
 * exact reading M2-48 exists to remove, so an empty answer here has to be distinguishable from a
 * stay that simply did not span.
 */
check(
  "dates outside the Tour cover no night at all, not even the anchor",
  nightsOfBooking(booking("d31", "2026-07-01T15:00:00", "2026-07-03T11:00:00"), tourNights),
  [],
);

/** An undated booking falls back to its anchor, which is the shape the Riverbend Cottage Inn booking still has. */
check(
  "an undated booking covers its anchor and nothing else",
  nightsOfBooking(booking("d1", null, null), tourNights).map((night) => night.id),
  ["d1"],
);

/* The day editor's HOTEL card, which has to agree with the Day Sheet (M2-75) --------------------
 *
 * The fixture's two bookings: the Seaward Beach Hotel, filed on 31 Aug and running to 2 Sep, and
 * the Riverbend Cottage Inn, undated and filed on the 2nd. Before M2-75 the editor read only the
 * bookings filed on its Day, so Tue 1 Sep's editor said "Nothing booked for this night" over a
 * sheet showing the Seaward.
 *
 * **Mutated, as the issue asks**: swapping the body of `editorBookingForNight` for the pre-M2-75
 * `bookings.find((booking) => booking.day_id === day.id) ?? null` reddens both cases below — the
 * 1 Sep pick and the every-night agreement — and leaves the rest green.
 */

const fixtureBookings = [
  {
    ...booking("d31", "2026-08-31T15:00:00", "2026-09-02T11:00:00"),
    id: "seaward",
    created_at: "2026-11-01T00:00:00",
  },
  { ...booking("d2", null, null), id: "riverbend", created_at: "2026-11-01T00:00:00" },
];

const fixtureNights = [
  ["d31", "2026-08-31"],
  ["d1", "2026-09-01"],
  ["d2", "2026-09-02"],
  ["d3", "2026-09-03"],
].map(([id, date]) => day(id!, date!));

check(
  "1 Sep's editor draws the stay filed on 31 Aug",
  editorBookingForNight(fixtureBookings, day("d1", "2026-09-01"))?.id ?? null,
  "seaward",
);

/**
 * **The editor says a night is booked exactly when the sheet does**, on every night of the fixture.
 * This is the check the issue asks for: "is this night booked?" must be one answer on both screens.
 */
check(
  "editor and sheet agree on every fixture night",
  fixtureNights.map((night) => editorBookingForNight(fixtureBookings, night) !== null),
  fixtureNights.map((night) => bookingsForNight(fixtureBookings, night).length > 0),
);

/**
 * **A booking filed on this Day wins over one that merely covers it**, because only the first is
 * editable here. Aimed: the stay filed elsewhere is the OLDER of the two, so the plain oldest-first
 * order the editor used before would pick it — mutating the sort to drop `filedHere` reddens this.
 */
check(
  "a booking filed here wins over an older covering stay",
  editorBookingForNight(
    [
      {
        ...booking("d31", "2026-08-31T15:00:00", "2026-09-02T11:00:00"),
        id: "older-stay",
        created_at: "2026-10-01T00:00:00",
      },
      { ...booking("d1", null, null), id: "filed-here", created_at: "2026-11-01T00:00:00" },
    ],
    day("d1", "2026-09-01"),
  )?.id ?? null,
  "filed-here",
);

/**
 * **A booking filed here and dated on other nights stays on its own Day's editor** — the one place
 * the editor and the sheet answer differently, on purpose (PR #52's review). Filed on the 3rd and
 * dated 5–7 Sep, it covers the 5th and 6th, whose editors draw it read-only and link back to the
 * 3rd; dropping it on the 3rd left a record no screen could edit. Aimed: the sheet's
 * `bookingsForNight` alone returns nothing here, so filtering with it before the pick — the first
 * version of this function — reddens this case.
 */
check(
  "a booking dated away from its own Day is still drawn there",
  editorBookingForNight(
    [
      {
        ...booking("d3", "2026-09-05T15:00:00", "2026-09-07T11:00:00"),
        id: "dated-away",
        created_at: "2026-11-01T00:00:00",
      },
    ],
    day("d3", "2026-09-03"),
  )?.id ?? null,
  "dated-away",
);

console.log(`\n${ran - failed} passed, ${failed} failed`);

if (failed > 0) {
  process.exitCode = 1;
}
