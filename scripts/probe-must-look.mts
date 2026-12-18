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
    ...extra,
  };
}

check(
  "a new Event with a time needs a look at the time",
  lookReason(item("event", { day_id: "d1", title: "Doors", starts_at_local: "19:00" })),
  { edit: false, columns: ["starts_at_local"] },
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
  { edit: true, columns: [] },
);

// Mutation: dropping the `value !== null` test answered `{"edit":false,"columns":["ends_at_local"]}`.
check(
  "a null time proposes nothing to check",
  lookReason(item("event", { day_id: "d1", title: "Doors", ends_at_local: null })),
  null,
);

check(
  "a flight number needs a look",
  lookReason(item("travel", { day_id: "d1", mode: "flight", reference: "AS 1129" })),
  { edit: false, columns: ["reference"] },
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
  { edit: false, columns: ["confirmation_code", "check_in_local"] },
);

check(
  "a phone number needs a look",
  lookReason(item("person", { full_name: "Sam Ortiz", phone: "+1 503 555 0147" })),
  { edit: false, columns: ["phone"] },
);

// Names are an accepted risk (owner, 2026-12-18, #32).
// Mutation: adding `full_name` to the list answered `{"edit":false,"columns":["full_name"]}`.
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
  { edit: false, columns: ["room"] },
);

// Assignments are an accepted risk too.
check(
  "an Assignment with no room goes with the set",
  lookReason(item("travel_person", { travel_id: "t1", person_id: "p1" })),
  null,
);

check(
  "a new Day needs a look at its date",
  lookReason(item("day", { date: "2026-09-04", day_type: "show", timezone: "America/Denver" })),
  { edit: false, columns: ["date"] },
);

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

console.log(`\n${ran - failed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
