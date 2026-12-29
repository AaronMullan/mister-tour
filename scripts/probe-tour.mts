/**
 * Which Tour a screen opens on (M2-55).
 *
 * `npm run probe:tour`. Needs no database and no network: `tourToOpen` is a pure function of the
 * Tours a reader can see, the id their browser last chose, and today. `adjacentDays` (M3-13), the
 * Day Sheet's previous/next, is a pure function of a Tour's Days and is checked at the end.
 */

import { adjacentDays, tourToOpen } from "@/lib/tour/day-list";

let ran = 0;
let failed = 0;

function check(label: string, actual: unknown, expected: unknown) {
  ran += 1;
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);

  if (a === b) {
    console.log(`ok   ${label.padEnd(60)} ${a}`);
  } else {
    failed += 1;
    console.log(`FAIL ${label.padEnd(60)} ${a}   expected ${b}`);
  }
}

/** Ordered by `starts_on`, as every caller passes them: one run finished, one about to start. */
const tours = [
  { id: "finished", starts_on: "2026-08-31", ends_on: "2026-09-07" },
  { id: "upcoming", starts_on: "2026-10-07", ends_on: "2026-10-11" },
];
const today = { earliest: "2026-10-01", latest: "2026-10-02" };

check(
  "with nothing chosen, the next Tour to start",
  tourToOpen(tours, null, today)?.id,
  "upcoming",
);

/** The case the switcher exists for: the finished run, which nothing else reaches. */
check(
  "a chosen Tour beats the one about to start",
  tourToOpen(tours, "finished", today)?.id,
  "finished",
);

/** The cookie is a hint: an id that is not among the readable Tours opens what it always did. */
check(
  "a chosen id the reader cannot see falls back",
  tourToOpen(tours, "elsewhere", today)?.id,
  "upcoming",
);

check("a chosen id with no Tours at all opens nothing", tourToOpen([], "finished", today), null);

/*
 * Handed over out of date order on purpose: the Day Sheet's caller passes them sorted, and the
 * function sorts for itself rather than relying on that. A list already in order would pass these
 * cases with the sort deleted, so it is not one.
 */
const days = [
  { id: "sep-02", date: "2026-09-02" },
  { id: "aug-31", date: "2026-08-31" },
  { id: "sep-01", date: "2026-09-01" },
];
const ids = (pair: { previous: { id: string } | null; next: { id: string } | null }) => [
  pair.previous?.id ?? null,
  pair.next?.id ?? null,
];

check("a middle Day has one either side, by date", ids(adjacentDays(days, "sep-01")), [
  "aug-31",
  "sep-02",
]);
check("the first Day has no previous", ids(adjacentDays(days, "aug-31")), [null, "sep-01"]);
check("the last Day has no next", ids(adjacentDays(days, "sep-02")), ["sep-01", null]);
check("an id not on the Tour has neither", ids(adjacentDays(days, "elsewhere")), [null, null]);
check("a Tour of one Day has neither", ids(adjacentDays([days[0]], "sep-02")), [null, null]);
check(
  "the caller's list is not reordered",
  days.map((day) => day.id),
  ["sep-02", "aug-31", "sep-01"],
);

console.log(`\n${ran - failed} passed, ${failed} failed`);

if (failed > 0) {
  process.exitCode = 1;
}
