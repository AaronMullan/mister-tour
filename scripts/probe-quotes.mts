/**
 * The quote beside a must-look value (M2-65, slice 2 of #32): `groundQuotes` and `quoteIsIn` in
 * `extract.ts`, which check the model's quote against the Source before anybody is shown it.
 *
 * `npm run probe:quotes`, run by CI through `probe:pure`. Needs no database, no network and no
 * model call.
 *
 * The negative cases were each made to fail before they were believed (AGENTS.md, "make the case
 * fail"): the mutation and what it did are in the comment beside each one.
 */

import { groundQuotes, MAX_QUOTE, quoteIsIn } from "@/lib/tour/extract";

let ran = 0;
let failed = 0;

function check(label: string, actual: unknown, expected: unknown) {
  ran += 1;
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);

  if (a === b) {
    console.log(`ok   ${label.padEnd(62)} ${a.length > 80 ? `${a.slice(0, 77)}...` : a}`);
  } else {
    failed += 1;
    console.log(`FAIL ${label.padEnd(62)} ${a}   expected ${b}`);
  }
}

type Item = Parameters<typeof groundQuotes>[0][number];

function item(source_quote: string | null, unsure = false): Item {
  return {
    sort_order: 0,
    operation: "create",
    target: "event",
    target_id: null,
    proposed: { title: "Doors" },
    unsure,
    source_quote,
  };
}

const EMAIL = [
  "From: Nell <nell@example.test>",
  "Subject: Sonoma advance",
  "",
  "Hi all —",
  "Doors at 7:30, set at 9.   Curfew is 11 sharp.",
  "The \u201cgreen room\u201d is upstairs.",
].join("\n");

function one(quote: string | null, texts: string[] | null, unsure = false) {
  const { items } = groundQuotes([item(quote, unsure)], texts);
  return { quote: items[0].source_quote, unsure: items[0].unsure };
}

check("a quote copied exactly is kept", one("Doors at 7:30, set at 9.", [EMAIL]), {
  quote: "Doors at 7:30, set at 9.",
  unsure: false,
});

check(
  "spacing, case and typographic quotes do not count against it",
  one('set at 9. curfew is 11 SHARP. the "green room"', [EMAIL]),
  { quote: 'set at 9. curfew is 11 SHARP. the "green room"', unsure: false },
);

// Mutation: `const missing = false` answered `{"quote":"Doors at 8:30","unsure":false}`.
check(
  "a quote that is not in the Source is dropped and asks for a look",
  one("Doors at 8:30", [EMAIL]),
  {
    quote: null,
    unsure: true,
  },
);

// Mutation: `quote !== "" && !quoteIsIn(…)` in `missing` answered `{"quote":null,"unsure":false}`.
check("no quote on a text Source asks for a look", one("", [EMAIL]), { quote: null, unsure: true });

check("a quote found in a Correction is kept", one("make it 8", [EMAIL, "No — make it 8."]), {
  quote: "make it 8",
  unsure: false,
});

check("a picture's quote is shown unchecked", one("Doors 19:30", null), {
  quote: "Doors 19:30",
  unsure: false,
});

check("a picture's empty quote is no quote, and no look", one("  ", null), {
  quote: null,
  unsure: false,
});

// Never takes from the list (owner, #32). Mutation: `unsure: missing` answered `"unsure":false`.
check(
  "a found quote does not clear the model's own doubt",
  one("Curfew is 11 sharp.", [EMAIL], true),
  {
    quote: "Curfew is 11 sharp.",
    unsure: true,
  },
);

check(
  "pieces either side of an ellipsis are found in order",
  quoteIsIn("Doors at 7:30 … 11 sharp", [EMAIL]),
  true,
);

// Mutation: dropping `from = at + piece.length` (searching each piece from 0) answered true.
check("pieces out of order are not", quoteIsIn("11 sharp... Doors at 7:30", [EMAIL]), false);

// Mutation: returning true for no pieces answered true.
check("an ellipsis alone is not a quote", quoteIsIn("…", [EMAIL]), false);

const long = `${"Curfew is 11 sharp. ".repeat(40)}`.trim();
const cut = one(long, [long]).quote ?? "";
check(
  "a quote longer than the column is cut to fit and marked",
  [[...cut].length, cut.endsWith("…")],
  [MAX_QUOTE, true],
);

const tally = groundQuotes(
  [item("Doors at 7:30", true), item("not there"), item("Curfew is 11 sharp.")],
  [EMAIL],
);
check(
  "the tally counts the model's doubts and the quotes not found apart",
  [tally.unsure, tally.notFound],
  [1, ["not there"]],
);

console.log(`\n${ran - failed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
