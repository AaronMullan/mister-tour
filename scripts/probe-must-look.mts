/**
 * Which items need a look before a Changeset is approved as a set (M2-65): `lookReason` and
 * `setApproval` in `changeset-review.ts`.
 *
 * `npm run probe:must-look`, run by CI through `probe:pure`. Needs no database, no network and no
 * model call.
 *
 * The negative cases were each made to fail before they were believed (AGENTS.md, "make the case
 * fail"): the mutation and what it did are in the comment beside each one.
 */

import { lookReason, type ReviewItem, setApproval } from "@/lib/tour/changeset-review";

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

let next = 0;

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
    status: "proposed",
    applied_at: null,
    applied_id: null,
    unsure: false,
    source_quote: null,
    ...extra,
  };
}

check(
  "a new Event with a time needs a look at the time",
  lookReason(item("event", { day_id: "d1", title: "Doors", starts_at_local: "19:00" })),
  {
    edit: false,
    columns: ["starts_at_local"],
    flagged: [],
    dependsOnRejected: false,
    unsure: false,
  },
);

check(
  "a new Event with no time goes with the set",
  lookReason(item("event", { day_id: "d1", title: "Merch table", location: "Lobby" })),
  null,
);

// Mutation: `const edit = false` (an edit only needs a look if it touches a listed column) answered
// null here.
check(
  "an edit to notes alone still needs a look",
  lookReason(item("day", { notes: "Bring ear plugs" }, { operation: "update", target_id: "d1" })),
  { edit: true, columns: [], flagged: [], dependsOnRejected: false, unsure: false },
);

// Mutation: dropping the `value !== null` test answered `{"edit":false,"columns":["ends_at_local"],…}`.
check(
  "a null time proposes nothing to check",
  lookReason(item("event", { day_id: "d1", title: "Doors", ends_at_local: null })),
  null,
);

check(
  "a flight number needs a look",
  lookReason(item("travel", { day_id: "d1", mode: "flight", reference: "AS 1129" })),
  { edit: false, columns: ["reference"], flagged: [], dependsOnRejected: false, unsure: false },
);

check(
  "a confirmation number and check-in need a look",
  lookReason(
    item("accommodation_booking", {
      day_id: "d1",
      accommodation_id: "a1",
      confirmation_code: "HX4471",
      check_in_local: "2026-09-04T15:00",
    }),
  ),
  {
    edit: false,
    columns: ["confirmation_code", "check_in_local"],
    flagged: [],
    dependsOnRejected: false,
    unsure: false,
  },
);

check(
  "a phone number needs a look",
  lookReason(item("person", { full_name: "Sam Ortiz", phone: "+1 503 555 0147" })),
  { edit: false, columns: ["phone"], flagged: [], dependsOnRejected: false, unsure: false },
);

// Names are an accepted risk (owner, 2026-12-18, #32).
// Mutation: adding `full_name` to the list answered `{"edit":false,"columns":["full_name"],…}`.
check(
  "a new Person with only a name goes with the set",
  lookReason(item("person", { full_name: "Sam Ortiz", email: "sam@example.test" })),
  null,
);

check(
  "a room number needs a look",
  lookReason(
    item("accommodation_booking_person", {
      accommodation_booking_id: "b1",
      person_id: "p1",
      room: "412",
    }),
  ),
  { edit: false, columns: ["room"], flagged: [], dependsOnRejected: false, unsure: false },
);

// Assignments are an accepted risk too.
check(
  "an Assignment with no room goes with the set",
  lookReason(item("travel_person", { travel_id: "t1", person_id: "p1" })),
  null,
);

check(
  "a new Day needs a look at its date and zone",
  lookReason(item("day", { date: "2026-09-04", day_type: "show", timezone: "America/Denver" })),
  {
    edit: false,
    columns: ["date", "timezone"],
    flagged: [],
    dependsOnRejected: false,
    unsure: false,
  },
);

check(
  "a new Venue's time zone needs a look",
  lookReason(item("venue", { name: "The Hall", timezone: "America/Phoenix" })),
  { edit: false, columns: ["timezone"], flagged: [], dependsOnRejected: false, unsure: false },
);

check(
  "a seat number needs a look",
  lookReason(item("travel_person", { travel_id: "t1", person_id: "p1", seat: "12A" })),
  { edit: false, columns: ["seat"], flagged: [], dependsOnRejected: false, unsure: false },
);

// A value the card already draws amber, here an Event `kind` the column cannot hold. Its caveat says
// to check it before approving, so it cannot go with the set (PR #91's review).
// Mutation: `const flagged: string[] = []` answered null.
check(
  "a value the screen flags needs a look",
  lookReason(item("event", { day_id: "d1", title: "Soundcheck", kind: "soundcheck" })),
  { edit: false, columns: [], flagged: ["kind"], dependsOnRejected: false, unsure: false },
);

// A reference column's handle is not a flagged value. Positive only: no reference column shares a
// name with a column `renderValue` checks, so there is no mutation that turns this red.
check(
  "a handle in a reference column is not flagged",
  lookReason(item("event", { day_id: "day/3", title: "Merch table" })),
  null,
);

// An item naming a rejected item cannot be written, so WRITE must not carry it (PR #91's review).
// Mutation: `const dependsOnRejected = false` answered null.
check(
  "an item naming a rejected item needs a look",
  lookReason(item("travel_person", { travel_id: "item/0", person_id: "p1" }), new Set([0])),
  { edit: false, columns: [], flagged: [], dependsOnRejected: true, unsure: false },
);

check(
  "an item naming an undecided item goes with the set",
  lookReason(item("travel_person", { travel_id: "item/0", person_id: "p1" }), new Set([5])),
  null,
);

const parent = item("venue", { name: "The Hall" }, { status: "rejected", sort_order: 40 });
const child = item("venue_person", { venue_id: "item/40", person_id: "p1", role: "Promoter" });

check("a rejected parent holds its routine child back from WRITE", setApproval([parent, child]), {
  toLook: 1,
  routine: [],
  approved: 0,
});

const look = item("event", { day_id: "d1", title: "Doors", starts_at_local: "19:00" });
const routine = item("venue_person", { venue_id: "v1", person_id: "p1", role: "Promoter" });
const approvedRoutine = item("venue", { name: "The Hall" }, { status: "approved" });
const rejectedLook = item("travel", { reference: "AS 1129" }, { status: "rejected" });
const approvedLook = item("person", { phone: "555 0100" }, { status: "approved" });

// Mutation: counting every undecided item in `toLook` answered `{"toLook":2,…}`.
check(
  "only undecided must-look items hold the write back",
  setApproval([look, routine, approvedRoutine, rejectedLook, approvedLook]),
  { toLook: 1, routine: [routine.id], approved: 2 },
);

check(
  "with every look done, the write approves the routine rest",
  setApproval([{ ...look, status: "approved" }, routine, rejectedLook]),
  { toLook: 0, routine: [routine.id], approved: 1 },
);

/*
 * M2-65's second slice: the extraction's doubt adds to the list and never takes from it (owner, #32).
 * The routine items here are the same shape as `routine` above, so the only thing that differs from
 * an item that goes with the set is the flag.
 */

// Mutation: `const unsure = false` answered null.
check(
  "an item the extraction was unsure of needs a look",
  lookReason(
    item("venue_person", { venue_id: "v1", person_id: "p1", role: "Promoter" }, { unsure: true }),
  ),
  { edit: false, columns: [], flagged: [], dependsOnRejected: false, unsure: true },
);

// The column is fail-closed: a select that forgot it reads `undefined`. Mutation: `item.unsure ===
// true` answered null.
check(
  "an item whose unsure was never read needs a look",
  lookReason({
    ...item("venue_person", { venue_id: "v1", person_id: "p1", role: "Promoter" }),
    unsure: undefined as unknown as boolean,
  }),
  { edit: false, columns: [], flagged: [], dependsOnRejected: false, unsure: true },
);

// Never takes from it: a time the model was sure of still needs a look. Positive only — no
// mutation of `unsure` can remove the `columns` reason, which is the point.
check(
  "being sure does not excuse a time",
  lookReason(
    item("event", { day_id: "d1", title: "Doors", starts_at_local: "19:00" }, { unsure: false }),
  ),
  {
    edit: false,
    columns: ["starts_at_local"],
    flagged: [],
    dependsOnRejected: false,
    unsure: false,
  },
);

const doubted = item(
  "venue_person",
  { venue_id: "v1", person_id: "p2", role: "Production" },
  { unsure: true },
);

// Mutation: `const unsure = false` answered `{"toLook":0,"routine":["…","…"],…}`.
check(
  "an unsure item holds the write back rather than going with it",
  setApproval([routine, doubted]),
  {
    toLook: 1,
    routine: [routine.id],
    approved: 0,
  },
);

console.log(`\n${ran - failed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
