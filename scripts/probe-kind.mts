/**
 * What a Tour's kind changes on screen, checked against the checked-in functions (M3-23, #132).
 *
 * `npm run probe:kind`. Pure: no database and no network, so `npm run probe:pure` runs it in CI.
 *
 * **The first case reads the migration, because that is where the rule lives.** ADR 0009 puts the
 * guarantee in the database: `private.day_fits_tour_kind` refuses some day types on a trip. The day
 * editor offers a trip `DAY_TYPES_OF.trip`. If those two disagree, the editor offers a type the
 * database refuses, which is a failed save. So this parses the refused list out of the trigger and
 * checks the offered list is every other day type.
 */
import { readFileSync } from "node:fs";

import { DAY_TYPES } from "@/lib/supabase/types";
import type { SheetDay, SheetTravel } from "@/lib/tour/day-sheet";
import { daySheetText } from "@/lib/tour/day-sheet-text";
import { DAY_TYPES_OF, drawsDayTypeChip } from "@/lib/tour/kind";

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

/* The editor offers a trip what the database accepts ------------------------------------------- */

const migration = readFileSync(
  new URL("../supabase/migrations/20270101120000_tour_kind.sql", import.meta.url),
  "utf8",
);
const refusedList = migration.match(/new\.day_type in \(([^)]*)\)/)?.[1] ?? null;
const refused = (refusedList ?? "")
  .split(",")
  .map((value) => value.trim().replace(/^'|'$/g, ""))
  .filter(Boolean);

check("the trigger's refused day types were found", refusedList !== null, true);
check(
  "a trip is offered every day type the trigger does not refuse",
  [...DAY_TYPES_OF.trip].sort(),
  DAY_TYPES.filter((type) => !refused.includes(type)).sort(),
);
check("a tour is offered all five", DAY_TYPES_OF.touring, DAY_TYPES);

/* Which Days draw a chip ------------------------------------------------------------------------ */

check("an off Day on a trip draws no chip", drawsDayTypeChip("trip", "off"), false);
check("a travel Day on a trip draws one", drawsDayTypeChip("trip", "travel"), true);
check("an off Day on a tour still draws one", drawsDayTypeChip("touring", "off"), true);

/* The text a reader copies out of the Day Sheet ------------------------------------------------- */

/**
 * A real `SheetDay` with one staff-only leg and one leg for everyone, so the section is mixed and
 * the marker lands on the staff-only line rather than on the heading.
 */
function sheet(kind: "touring" | "trip", dayType: SheetDay["day_type"]): SheetDay {
  const travel = (id: string, visibility: SheetTravel["visibility"]): SheetTravel => ({
    id,
    mode: "drive",
    reference: null,
    carrier: null,
    origin: "Lisbon",
    destination: "Sintra",
    depart_at_local: null,
    depart_timezone: null,
    arrive_at_local: null,
    arrive_day_offset: 0,
    arrive_timezone: null,
    notes: null,
    visibility,
    updated_at: "2027-01-01T00:00:00Z",
    travel_person: [],
  });

  return {
    id: "d1",
    date: "2027-06-02",
    day_type: dayType,
    leg: null,
    city: "Sintra",
    timezone: "Europe/Lisbon",
    updated_at: "2027-01-01T00:00:00Z",
    notes: null,
    venue: null,
    tour: { id: "t1", name: "Lisbon 2027", kind, tour_person: [] },
    event: [],
    travel: [travel("l1", "staff"), travel("l2", "tour")],
    accommodation_booking: [],
  };
}

const heading = (text: string) => text.split("\n")[1];

check(
  "a trip's off Day names no day type in the copied text",
  heading(daySheetText(sheet("trip", "off"), "Lisbon 2027")),
  "WEDNESDAY 2 JUN 2027",
);
check(
  "a trip's travel Day still names it",
  heading(daySheetText(sheet("trip", "travel"), "Lisbon 2027")),
  "WEDNESDAY 2 JUN 2027 · TRAVEL",
);
check(
  "a trip's staff-only leg is marked for organisers",
  daySheetText(sheet("trip", "travel"), null).includes("(ORGANISERS ONLY)"),
  true,
);
check(
  "a tour's is marked for staff",
  daySheetText(sheet("touring", "travel"), null).includes("(STAFF ONLY)"),
  true,
);

console.log(`\n${ran - failed} passed, ${failed} failed`);

if (failed > 0) {
  process.exitCode = 1;
}
