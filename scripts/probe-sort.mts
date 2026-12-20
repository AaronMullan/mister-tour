/**
 * The sorter's decisions that are code and not the model's (M2-81, #84; docs/adr/0008).
 *
 * `npm run probe:sort`. Needs no database, no network and no model call. What the model says is
 * `npm run probe:eval -- --sort`, which costs money; this is the part that must hold whatever the
 * model says: which readings a message can have at all (a Correction only with a card, a question only
 * at a question's length), a trailing question mark with a card pending is asked about, an "other
 * card" or "unsure" reading is asked about, a reading the message cannot have is asked about rather
 * than acted on, and a clarifying question takes two typed answers at most.
 *
 * The negative cases were each made to fail before they were believed (AGENTS.md, "make the case
 * fail"): the mutation and what it turned red are in the comment beside each.
 */

import { MAX_QUESTION_CHARACTERS } from "@/lib/tour/paste";
import {
  READINGS,
  afterUnmatched,
  decide,
  readingsFor,
  sortWithoutModel,
  type SortCard,
} from "@/lib/tour/sort";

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
/** A paste one character longer than a question can be. */
// Ends on a letter, not a space: trimmed, the first version of this was exactly the ceiling.
const longPaste = `${"Advance for the Larkin Room. ".repeat(80).slice(0, MAX_QUESTION_CHARACTERS)}x`;
/** Exactly as long as a question can be, with whitespace around it that does not count. */
const longestQuestion = `  ${"a".repeat(MAX_QUESTION_CHARACTERS - 1)}?  `;

/* readingsFor -------------------------------------------------------------------------------- */

check("a card named: all three", readingsFor("load-in at 3", true), READINGS);
// Mutated so `correction` was kept with no card: this went red, a Correction offered with nothing
// to correct.
check("no card: a question or a new Source", readingsFor("load-in at 3", false), [
  "question",
  "source",
]);
// Mutated so `question` was kept at any length: this went red on both.
check("a paste too long to be a question, no card", readingsFor(longPaste, false), ["source"]);
check("a paste too long to be a question, a card", readingsFor(longPaste, true), [
  "source",
  "correction",
]);
// Mutated to measure the untrimmed message: this went red, the question was dropped.
check("a question at its ceiling is still one", readingsFor(longestQuestion, false), [
  "question",
  "source",
]);

/* sortWithoutModel --------------------------------------------------------------------------- */

// The second slice of #35: with no card there are still two readings, so the model reads it.
// Mutated back to M2-64's `card === null` → source: this went red.
check(
  "no card pending, a question: the model's to read",
  sortWithoutModel("what time is soundcheck?", null),
  null,
);
check(
  "no card pending, an instruction: the model's to read",
  sortWithoutModel("push the set to 9:15", null),
  null,
);
// With no card the trailing question mark is not forced: "can you move load-in to 3?" is a change.
// Mutated to force it whatever the card: this went red.
check(
  "no card pending, a question mark is not forced",
  sortWithoutModel("can you move load-in to 3?", null),
  null,
);
check("no card pending, a long paste: a new Source, no call", sortWithoutModel(longPaste, null), {
  act: "source",
  called: false,
  because: null,
});
check(
  "a card named, a long paste ending '?': asked between the two",
  sortWithoutModel(`${longPaste}?`, card),
  {
    ask: ["source", "correction"],
    why: "question-mark",
    called: false,
    because: null,
  },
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

const noCard = readingsFor("x", false);

check("correction acts", decide({ because: "b", reading: "correction" }, READINGS), {
  act: "correction",
  called: true,
  because: "b",
});
check("source acts", decide({ because: "b", reading: "source" }, READINGS), {
  act: "source",
  called: true,
  because: "b",
});
check("question acts", decide({ because: "b", reading: "question" }, noCard), {
  act: "question",
  called: true,
  because: "b",
});
// Mutated so `decide` acted on any reading it was given: this went red, a Correction with no card.
check(
  "a correction with no card is asked about",
  decide({ because: "b", reading: "correction" }, noCard),
  {
    ask: noCard,
    why: "unsure",
    called: true,
    because: "b",
  },
);
// Mutated so `other_card` returned `{act: "correction"}` — redirecting to the named card, which
// ADR 0008 forbids: this went red.
check(
  "another card is asked about, never redirected",
  decide({ because: "b", reading: "other_card" }, READINGS),
  {
    ask: READINGS,
    why: "other-card",
    called: true,
    because: "b",
  },
);
check("unsure is asked about", decide({ because: "b", reading: "unsure" }, READINGS), {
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
