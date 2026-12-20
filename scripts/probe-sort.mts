/**
 * The sorter's decisions that are code and not the model's (M2-81, #84; docs/adr/0008).
 *
 * `npm run probe:sort`. Needs no database, no network and no model call. What the model says is
 * `npm run probe:eval -- --sort`, which costs money; this is the part that must hold whatever the
 * model says: no card means a new Source, a trailing question mark is asked about, an "other card"
 * or "unsure" reading is asked about, and a clarifying question takes two typed answers at most.
 *
 * The negative cases were each made to fail before they were believed (AGENTS.md, "make the case
 * fail"): the mutation and what it turned red are in the comment beside each.
 */

import { READINGS, afterUnmatched, decide, sortWithoutModel, type SortCard } from "@/lib/tour/sort";

let ran = 0;
let failed = 0;

function check(label: string, actual: unknown, expected: unknown) {
  ran += 1;
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);

  if (a === b) {
    console.log(`ok   ${label.padEnd(62)} ${a}`);
  } else {
    failed += 1;
    console.log(`FAIL ${label.padEnd(62)} ${a}   expected ${b}`);
  }
}

const card: SortCard = {
  label: null,
  preview: "Advance for the Larkin Room…",
  summary: "4 Events",
};
const asked = { ask: READINGS, why: "question-mark", called: false, because: null };

/* sortWithoutModel --------------------------------------------------------------------------- */

check("no card pending: a new Source, no call", sortWithoutModel("push the set to 9:15", null), {
  act: "source",
  called: false,
  because: null,
});
// Even a question: with nothing pending, until #35's second slice there is no other reading.
check(
  "no card pending, a question: still a new Source",
  sortWithoutModel("what time is soundcheck?", null),
  { act: "source", called: false, because: null },
);
check(
  "the done-when's question is asked about, no call",
  sortWithoutModel("what time is soundcheck on the 4th?", card),
  asked,
);
check("a question mark before a closing quote", sortWithoutModel('is it "the 4th?"', card), asked);
check("a question mark before a bracket and space", sortWithoutModel("(the 4th?) ", card), asked);
// Mutated to `/\?/` (any question mark): this went red, `{ask…}` where null was expected.
check(
  "a question mark mid-message is the model's to read",
  sortWithoutModel("the 4th? no, the 5th", card),
  null,
);
check("a plain instruction is the model's to read", sortWithoutModel("load-in at 3", card), null);

/* decide ------------------------------------------------------------------------------------- */

check("correction acts", decide({ because: "b", reading: "correction" }), {
  act: "correction",
  called: true,
  because: "b",
});
check("source acts", decide({ because: "b", reading: "source" }), {
  act: "source",
  called: true,
  because: "b",
});
// Mutated so `other_card` returned `{act: "correction"}` — redirecting to the named card, which
// ADR 0008 forbids: this went red.
check(
  "another card is asked about, never redirected",
  decide({ because: "b", reading: "other_card" }),
  {
    ask: READINGS,
    why: "other-card",
    called: true,
    because: "b",
  },
);
check("unsure is asked about", decide({ because: "b", reading: "unsure" }), {
  ask: READINGS,
  why: "unsure",
  called: true,
  because: "b",
});

/* afterUnmatched ----------------------------------------------------------------------------- */

check("one unmatched reply: ask again", afterUnmatched(1), "ask-again");
// Mutated to `typed <= TYPED_ANSWERS_PER_QUESTION`: this went red, a third paid match allowed.
check("two unmatched replies: buttons only", afterUnmatched(2), "buttons-only");

console.log(`\n${ran - failed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
