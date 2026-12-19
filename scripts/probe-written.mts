/**
 * Where a written Changeset leads (M2-76): `writtenRecords`, `changedDayIds` and the Day link on a
 * reference, in `changeset-review.ts`.
 *
 * `npm run probe:written`, run by CI through `probe:pure`. Needs no database, no network and no
 * model call. The rows stand in for what `readTargets` would fetch for `writtenRecords(items)`.
 *
 * The negative cases were each made to fail before they were believed (AGENTS.md, "make the case
 * fail"): the mutation and what it did are in the comment beside each one.
 */

import {
  type ReviewItem,
  type TargetRow,
  type TargetRows,
  changedDayIds,
  describeItem,
  writtenRecords,
} from "@/lib/tour/changeset-review";

let ran = 0;
let failed = 0;

function check(label: string, actual: unknown, expected: unknown) {
  ran += 1;
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);

  if (a === b) {
    console.log(`ok   ${label.padEnd(64)} ${a}`);
  } else {
    failed += 1;
    console.log(`FAIL ${label.padEnd(64)} ${a}   expected ${b}`);
  }
}

let next = -1;

function item(
  target: ReviewItem["target"],
  proposed: Record<string, unknown>,
  extra: Partial<ReviewItem> = {},
): ReviewItem {
  next += 1;
  return {
    id: `i${next}`,
    sort_order: next,
    operation: "create",
    target,
    target_id: null,
    proposed,
    status: "approved",
    applied_at: "2026-12-18T10:00:00Z",
    applied_id: null,
    unsure: false,
    source_quote: null,
    ...extra,
  };
}

function rowsOf(entries: Partial<Record<ReviewItem["target"], TargetRow[]>>): TargetRows {
  const targets: ReviewItem["target"][] = [
    "day",
    "event",
    "travel",
    "travel_person",
    "accommodation_booking",
    "accommodation_booking_person",
    "venue",
    "venue_person",
    "accommodation",
    "person",
  ];

  return Object.fromEntries(
    targets.map((target) => [
      target,
      new Map((entries[target] ?? []).map((row) => [row.id, row] as const)),
    ]),
  ) as TargetRows;
}

/* writtenRecords ---------------------------------------------------------------------------------- */

const createdDay = item("day", { date: "2026-09-04" }, { applied_id: "d-new" });
const unwritten = item(
  "event",
  { day_id: "d1", title: "Doors" },
  { status: "rejected", applied_at: null },
);

check(
  "a written create is read back as its applied_id",
  writtenRecords([createdDay, unwritten]).map((each) => [each.target, each.target_id]),
  [["day", "d-new"]],
);

/* changedDayIds ----------------------------------------------------------------------------------- */

check(
  "a created Day is a changed Day",
  changedDayIds([createdDay], rowsOf({ day: [{ id: "d-new", date: "2026-09-04" }] })),
  ["d-new"],
);

// Mutation: dropping the row fallback (`ref("day_id")` alone) answered [] here, because an edit of
// the time alone proposes no `day_id`.
const timeEdit = item(
  "event",
  { starts_at_local: "16:00" },
  { operation: "update", target_id: "e1", applied_id: "e1" },
);
check(
  "an Event edit that proposed no day_id is on its row's Day",
  changedDayIds([timeEdit], rowsOf({ event: [{ id: "e1", day_id: "d1" }] })),
  ["d1"],
);

const onNewDay = item("event", { day_id: "item/0", title: "Soundcheck" }, { applied_id: "e2" });
check(
  "an Event created on item/0 is on the Day item 0 wrote",
  changedDayIds([createdDay, onNewDay], rowsOf({ event: [{ id: "e2", day_id: "d-new" }] })),
  ["d-new"],
);

check(
  "a seat is on its Travel's Day",
  changedDayIds(
    [item("travel_person", { travel_id: "t1", person_id: "p1" }, { applied_id: "tp1" })],
    rowsOf({
      travel_person: [{ id: "tp1", travel_id: "t1" }],
      travel: [{ id: "t1", day_id: "d2" }],
    }),
  ),
  ["d2"],
);

check(
  "a room is on its booking's Day",
  changedDayIds(
    [
      item(
        "accommodation_booking_person",
        { accommodation_booking_id: "b1", person_id: "p1" },
        { applied_id: "bp1" },
      ),
    ],
    rowsOf({
      accommodation_booking_person: [{ id: "bp1", accommodation_booking_id: "b1" }],
      accommodation_booking: [{ id: "b1", day_id: "d3" }],
    }),
  ),
  ["d3"],
);

// Mutation: `venue: (item) => item.applied_id` in DAY_OF answered ["v1"], a Venue's id offered as a
// Day.
check(
  "a Venue edit changes no Day",
  changedDayIds(
    [
      item(
        "venue",
        { name: "The Hall" },
        { operation: "update", target_id: "v1", applied_id: "v1" },
      ),
    ],
    rowsOf({ venue: [{ id: "v1", name: "The Hall" }] }),
  ),
  [],
);

// Mutation: dropping the `item.applied_id === null` skip answered ["d5"]: an edit rejected, so never
// written, offering the Day it proposed as a changed one.
check(
  "an edit that was not written changes no Day",
  changedDayIds(
    [
      item(
        "event",
        { day_id: "d5", starts_at_local: "16:00" },
        {
          operation: "update",
          target_id: "e1",
          status: "rejected",
          applied_at: null,
          applied_id: null,
        },
      ),
    ],
    rowsOf({ event: [{ id: "e1", day_id: "d1" }] }),
  ),
  [],
);

check(
  "two Events on one Day name it once",
  changedDayIds(
    [
      item("event", { day_id: "d1", title: "Doors" }, { applied_id: "e3" }),
      item("event", { day_id: "d1", title: "Set" }, { applied_id: "e4" }),
    ],
    rowsOf({
      event: [
        { id: "e3", day_id: "d1" },
        { id: "e4", day_id: "d1" },
      ],
    }),
  ),
  ["d1"],
);

check(
  "an edit that proposed no Day and could not be read back names none",
  changedDayIds(
    [
      item(
        "event",
        { starts_at_local: "16:00" },
        { operation: "update", target_id: "e9", applied_id: "e9" },
      ),
    ],
    rowsOf({}),
  ),
  [],
);

// Mutation: preferring the row (`row?.day_id ?? ref("day_id")`) answered ["d3"] — the night a later
// Changeset moved the Event to, which this one never touched (PR #93's review).
check(
  "an Event this moved to d2, since moved to d3, names d2",
  changedDayIds(
    [item("event", { day_id: "d2" }, { operation: "update", target_id: "e1", applied_id: "e1" })],
    rowsOf({ event: [{ id: "e1", day_id: "d3" }] }),
  ),
  ["d2"],
);

const newTravel = item("travel", { day_id: "d4", mode: "flight" }, { applied_id: "t-new" });
check(
  "a seat on item/N's Travel is on the Day that Travel was written to",
  changedDayIds(
    [
      newTravel,
      item(
        "travel_person",
        { travel_id: `item/${newTravel.sort_order}`, person_id: "p1" },
        { applied_id: "tp2" },
      ),
    ],
    rowsOf({
      travel_person: [{ id: "tp2", travel_id: "t-new" }],
      travel: [{ id: "t-new", day_id: "d4" }],
    }),
  ),
  ["d4"],
);

/* The Day link on a reference --------------------------------------------------------------------- */

function hrefs(subject: ReviewItem, rows: TargetRows, all: ReviewItem[] = [subject]) {
  return describeItem(subject, rows, new Map(all.map((each) => [each.sort_order, each])))
    .fields.filter((field) => field.after.href !== undefined)
    .map((field) => [field.column, field.after.href]);
}

check(
  "an existing Day named by day_id links to its sheet",
  hrefs(
    item("event", { day_id: "d1", title: "Doors" }, { status: "proposed", applied_at: null }),
    rowsOf({ day: [{ id: "d1", date: "2026-09-04" }] }),
  ),
  [["day_id", "/day/d1"]],
);

// Mutation: `hrefOf` ignoring its target answered [["venue_id","/day/v1"]] — a Venue sent to a Day
// sheet that does not exist.
check(
  "a Venue named by venue_id does not link",
  hrefs(
    item("day", { venue_id: "v1" }, { status: "proposed", applied_at: null }),
    rowsOf({ venue: [{ id: "v1", name: "The Hall" }] }),
  ),
  [],
);

const pendingDay = item(
  "day",
  { date: "2026-09-05" },
  { status: "proposed", applied_at: null, applied_id: null },
);
const onPendingDay = item(
  "event",
  { day_id: `item/${pendingDay.sort_order}`, title: "Doors" },
  { status: "proposed", applied_at: null },
);

// Mutation: linking a forward reference to `/day/item/N` whatever its state answered a link here.
check(
  "a Day not yet written does not link",
  hrefs(onPendingDay, rowsOf({}), [pendingDay, onPendingDay]),
  [],
);

const writtenDay = item("day", { date: "2026-09-06" }, { applied_id: "d-6" });
const onWrittenDay = item(
  "event",
  { day_id: `item/${writtenDay.sort_order}`, title: "Doors" },
  { applied_id: "e-6" },
);

check(
  "a Day created by the same Changeset links once written",
  hrefs(onWrittenDay, rowsOf({}), [writtenDay, onWrittenDay]),
  [["day_id", "/day/d-6"]],
);

console.log(`\n${ran - failed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
