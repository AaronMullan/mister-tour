/**
 * Which nights a booking covers (M2-45).
 *
 * `npm run probe:nights`. Needs no database, no network and no model call: `coversNight` is a pure
 * function of two records, which is the whole reason it is a function rather than a `.filter()`
 * inside a page.
 *
 * **Every case here is a shape that exists in one of the two databases**, not an invented one. The
 * dated stays are production's three bookings, read out of it while this was written; the undated
 * pair is `supabase/fixtures/`, where both bookings carry neither timestamp. The fixture shape is
 * the one that would have gone unnoticed — a screen drawing nothing because a column nobody fills in
 * is null.
 */

import { bookingsForNight, coversNight, type NightBooking } from "@/lib/tour/nights";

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
 * **Both bookings in `supabase/fixtures/` carry neither timestamp**, so this is not a defensive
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
const tour = [saltgrass, vineyardCourt, booking("d6", "2026-09-06T16:00:00", "2026-09-07T12:00:00")];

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

console.log(`\n${ran - failed} passed, ${failed} failed`);

if (failed > 0) {
  process.exitCode = 1;
}
