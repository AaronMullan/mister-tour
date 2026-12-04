/**
 * Which Tour a screen opens on (M2-55).
 *
 * `npm run probe:tour`. Needs no database and no network: `tourToOpen` is a pure function of the
 * Tours a reader can see, the id their browser last chose, and today.
 */

import { tourToOpen } from "@/lib/tour/day-list";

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

console.log(`\n${ran - failed} passed, ${failed} failed`);

if (failed > 0) {
  process.exitCode = 1;
}
