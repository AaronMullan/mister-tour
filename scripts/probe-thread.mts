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

import {
  openQuestion,
  pendingCards,
  revisionTarget,
  summaryOf,
  type ClarificationCard,
  type SourceCard,
  type ThreadCard,
} from "@/lib/tour/thread";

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

function card(id: string, status: SourceCard["changeset"]["status"]): SourceCard {
  return {
    kind: "source",
    id,
    createdAt: "2026-12-17T20:00:00Z",
    source: { id: `s-${id}`, kind: "text", label: null, preview: id },
    changeset:
      status === "not-read"
        ? { status }
        : {
            status,
            id: `c-${id}`,
            items: 1,
            undecided: 1,
            toLook: 1,
            summary: "1 Event",
            unplaced: 0,
          },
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

/* pendingCards and openQuestion (M2-64) --------------------------------------------------------- */

function question(
  id: string,
  typedAnswers: number,
  aboutId: string | null = "a",
): ClarificationCard {
  return {
    kind: "clarification",
    id,
    createdAt: "2026-12-17T20:00:00Z",
    content: "make it 6pm",
    aboutId,
    typedAnswers,
  };
}

const correction: ThreadCard = {
  kind: "correction",
  id: "r",
  createdAt: "2026-12-17T20:00:00Z",
  content: "no, the 4th",
  state: { status: "live", changesetId: "c-r" },
};

// A live Correction's card is not a card a Correction revises, even though its revision is pending.
// Mutated to drop the `kind === "source"` test, the probe died on the Correction card, which has no
// `changeset` to read: red, though by a TypeError rather than by a wrong answer.
check(
  "only Source cards are pending cards",
  pendingCards([card("a", "proposed"), correction, question("q", 0)]).map((each) => each.id),
  ["a"],
);
check(
  "a card whose Source is unreadable is not pending",
  pendingCards([{ ...card("a", "proposed"), source: null }]).map((each) => each.id),
  [],
);

// Mutated to return the first clarification rather than the newest: answered "q1".
check(
  "the newest open question takes a typed reply",
  openQuestion([question("q1", 0), card("a", "proposed"), question("q2", 1)])?.id,
  "q2",
);
// Mutated to ignore `afterUnmatched`: answered "q2". Two unmatched replies and it takes only taps.
check(
  "a question past its typed replies takes none",
  openQuestion([card("a", "proposed"), question("q1", 0), question("q2", 2)])?.id,
  "q1",
);
// Mutated to drop the pending check: answered "q2". A question about a card that stopped waiting
// must not capture the next message, which the reader typed past it (PR #88's review).
check(
  "a question about a card no longer pending takes no reply",
  openQuestion([card("a", "applied"), card("b", "proposed"), question("q2", 0)]),
  null,
);
check("no question: nothing to answer", openQuestion([card("a", "proposed")]), null);
// #35's second slice: a question asked with no card named.
check(
  "a question about no card takes a reply while none is pending",
  openQuestion([card("a", "applied"), question("q", 0, null)])?.id,
  "q",
);
// Mutated to `aboutId === null || …`, which is what shipped first: answered "q". A message typed
// at a card pending since must be sorted against that card (PR #97's review).
check(
  "a question about no card takes none once a card is pending",
  openQuestion([question("q", 0, null), card("b", "proposed")]),
  null,
);

console.log(`\n${ran - failed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
