/**
 * What a card says and which card a reply would revise (M2-63).
 *
 * `npm run probe:thread`. Needs no database, no network and no model call: both are pure functions
 * of the cards `readThread` returns. `--conditions=react-server` because `thread.ts` is
 * `server-only` (AGENTS.md).
 *
 * The negative cases were each made to fail before they were believed (AGENTS.md, "make the case
 * fail"): the results are in the comments beside them.
 */

import { revisionTarget, summaryOf, type ThreadCard } from "@/lib/tour/thread";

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

/* summaryOf ------------------------------------------------------------------------------------ */

check(
  "counts per target, in first-seen order",
  summaryOf(["event", "event", "day"]),
  "2 Events · 1 Day",
);
check("one of a kind takes no s", summaryOf(["accommodation_booking"]), "1 Booking");
check("Travel does not take an s", summaryOf(["travel", "travel"]), "2 Travel");
check("an empty Changeset has no summary", summaryOf([]), "");
check("the plural of Person is People", summaryOf(["person", "person"]), "2 People");

/* revisionTarget ------------------------------------------------------------------------------- */

function card(id: string, status: ThreadCard["changeset"]["status"]): ThreadCard {
  return {
    id,
    createdAt: "2026-12-17T20:00:00Z",
    source: { id: `s-${id}`, kind: "text", label: null, preview: id },
    changeset:
      status === "not-read"
        ? { status }
        : { status, id: `c-${id}`, items: 1, undecided: 1, summary: "1 Event" },
  };
}

// Oldest first, as `readThread` returns them. The newest card is applied, so "the last card" and
// "the last pending card" are different answers.
const cards = [card("a", "proposed"), card("b", "proposed"), card("c", "applied")];

// Mutated to `cards[cards.length - 1]`: answered "c". The applied card last is what makes it fail.
check("no pick: the most recent pending card", revisionTarget(cards, null)?.id, "b");
check("a pending pick is kept", revisionTarget(cards, "a")?.id, "a");
// Mutated to `cards.find(id) ?? …` without the pending filter: answered "c".
check("an applied pick falls back to the latest pending", revisionTarget(cards, "c")?.id, "b");
check("a pick that is gone falls back too", revisionTarget(cards, "zzz")?.id, "b");
check(
  "nothing pending: no card",
  revisionTarget([card("a", "applied"), card("b", "not-read"), card("c", "discarded")], null),
  null,
);

console.log(`\n${ran - failed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
