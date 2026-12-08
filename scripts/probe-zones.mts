/**
 * What `resolveProposals` writes into a zone column — asserted rather than claimed (M2-59).
 *
 * `zoneLabel` in `day-sheet.ts` and `zoneUnless` in `grounding.ts` compare zones as exact strings,
 * so a proposal is rewritten to `Intl`'s spelling before `create_changeset` stores it. The
 * positive cases fail by themselves if that rewrite is removed. **The negative cases are the ones
 * that need aiming**: a value `resolveTimeZone` declines must reach the database exactly as the
 * model wrote it, because the review screen flags that string and an approver reads it.
 *
 * Measured by mutating `resolveProposals` and running this: dropping the rewrite fails the four
 * positive cases; `resolveTimeZone(value.trim())` fails the leading-space case alone; asking
 * `Intl` directly instead of `resolveTimeZone` fails the `EST` case alone, which it stores as
 * `America/Panama`. The misspelt-region case discriminates against none of those — `Intl` throws
 * on it too — and is here as a baseline, not as a guard.
 *
 * `npm run probe:zones`, gating CI through `probe:pure`. Needs no database, no network and no model
 * call: the index is a stub, since resolution of handles is not what is under test.
 */
import type { GroundingIndex } from "@/lib/tour/grounding";
import { resolveProposals, type Proposals } from "@/lib/tour/extract";

const index: GroundingIndex = {
  resolve: (handle) => (handle === "day/1" ? "00000000-0000-4000-8000-000000000001" : null),
  handleOf: () => null,
  size: 1,
};

/** One proposal per case, each a single zone column, so a failure names its own value. */
const CASES: {
  what: string;
  target: "day" | "event" | "venue" | "travel";
  column: string;
  value: string;
  stored: string;
  why: string;
}[] = [
  {
    what: "a lower-case region name",
    target: "day",
    column: "timezone",
    value: "america/los_angeles",
    stored: "America/Los_Angeles",
    why: "the spelling zoneLabel compares against",
  },
  {
    what: "a legacy link",
    target: "event",
    column: "timezone",
    value: "US/Pacific",
    stored: "America/Los_Angeles",
    why: "the case the issue names",
  },
  {
    what: "a travel leg's departure",
    target: "travel",
    column: "depart_timezone",
    value: "US/Eastern",
    stored: "America/New_York",
    why: "the prefixed columns are zones too",
  },
  {
    what: "a travel leg's arrival",
    target: "travel",
    column: "arrive_timezone",
    value: "america/new_york",
    stored: "America/New_York",
    why: "the prefixed columns are zones too",
  },
  {
    what: "a venue's zone, already standard",
    target: "venue",
    column: "timezone",
    value: "Europe/Paris",
    stored: "Europe/Paris",
    why: "a value already in Intl's spelling is unchanged",
  },
  {
    what: "an abbreviation",
    target: "event",
    column: "timezone",
    value: "EST",
    stored: "EST",
    why: "Intl alone would store America/Panama; the screen flags EST and the CHECK refuses it",
  },
  {
    what: "a misspelt region",
    target: "event",
    column: "timezone",
    value: "Amercia/Los_Angeles",
    stored: "Amercia/Los_Angeles",
    why: "flagged on the screen as written; nothing to rewrite it to",
  },
  {
    what: "a region name with a leading space",
    target: "event",
    column: "timezone",
    value: " America/New_York",
    stored: " America/New_York",
    why: "trimming here would store a value other than the one the screen flagged",
  },
];

const proposals = {
  items: CASES.map(({ target, column, value }) => ({
    target,
    operation: "update",
    target_id: "day/1",
    proposed: { [column]: value },
  })),
} as unknown as Proposals;

// Every case targets `day/1` and the stub resolves it for any target, so nothing is refused for
// its handle and each item lands at its own position.
const { items, refused } = resolveProposals(proposals, index);

let failed = 0;

if (refused.length > 0) {
  failed += 1;
  console.log(`FAIL ${refused.length} item(s) refused: ${JSON.stringify(refused)}`);
}

CASES.forEach(({ what, column, stored, why }, position) => {
  const actual = items[position]?.proposed[column];
  const ok = actual === stored;

  if (!ok) {
    failed += 1;
  }

  console.log(
    `${ok ? "ok  " : "FAIL"} ${what.padEnd(36)} -> ${JSON.stringify(actual).padEnd(24)}` +
      (ok ? `  ${why}` : `  expected ${JSON.stringify(stored)} — ${why}`),
  );
});

console.log(`\n${CASES.length - failed} passed, ${failed} failed`);

if (failed > 0) {
  process.exitCode = 1;
}
