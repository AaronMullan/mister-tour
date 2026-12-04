/**
 * Which columns an edit may write (M2-53).
 *
 * `npm run probe:changed`. Needs no database and no network: `changedOnly` is a pure function of a
 * request and the record it validated.
 */

import { changedOnly } from "@/lib/tour/changed-fields";

let ran = 0;
let failed = 0;

function check(label: string, actual: unknown, expected: unknown) {
  ran += 1;
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);

  if (a === b) {
    console.log(`ok   ${label.padEnd(58)} ${a}`);
  } else {
    failed += 1;
    console.log(`FAIL ${label.padEnd(58)} ${a}   expected ${b}`);
  }
}

function form(changed?: string) {
  const formData = new FormData();

  if (changed !== undefined) {
    formData.set("changed", changed);
  }

  return formData;
}

/** The Venue card as PR #103's review left it: an address typed, `notes` and `capacity` stale. */
const venue = { address: "1 Main St", capacity: null, timezone: null, notes: null };

check("one touched field writes that column alone", changedOnly(form("address"), venue), {
  address: "1 Main St",
});

/** A cleared box is a real value, so a named field whose value is null is still written. */
check("a touched field cleared to null is written as null", changedOnly(form("notes"), venue), {
  notes: null,
});

check("two touched fields write both", changedOnly(form("address,capacity"), venue), {
  address: "1 Main St",
  capacity: null,
});

check("nothing touched writes nothing", changedOnly(form(""), venue), {});

/** The direction M2-53 asked for: a request that says nothing about what it changed changes nothing. */
check("no `changed` field at all writes nothing", changedOnly(form(), venue), {});

/**
 * `changed` is the caller's, so it can only pick among the columns the action validated.
 *
 * Compared by key and not by `JSON.stringify` of the object, which is what this was until PR #107's
 * review: a build that walks the names instead of the fields answers `organization_id: undefined`,
 * and stringifying drops that key, so the case passed against the implementation it forbids.
 */
check(
  "a name the action did not validate is not written",
  Object.keys(changedOnly(form("address,organization_id"), venue)),
  ["address"],
);

console.log(`\n${ran - failed} passed, ${failed} failed`);

if (failed > 0) {
  process.exitCode = 1;
}
