/**
 * What `repairDoubleEncodedProposals` will and will not accept — asserted rather than claimed.
 *
 * **The function it guards takes text a model wrote and turns it into rows a human approves**, so
 * the interesting half is the refusals. M2-15 measured one recoverable failure — the model answering
 * `{"items": "{\"items\": [ … ]}"}`, a JSON string where the array belongs, whose content is correct
 * and complete — and the fix unwraps that one shape and hands the result to the same
 * `ANSWER.safeParse` the SDK already ran. The danger is not that the unwrap is wrong today; it is
 * that somebody later replaces the parse with a cast, or widens the shape test to "try harder", and
 * an extraction starts proposing whatever the model happened to emit.
 *
 * **Five cases are what stands between that and a green run, and it is worth knowing which five**,
 * because the first version of this paragraph said "every negative case below" and PR #55's review
 * measured it: with the validation replaced by a cast, seven of the twelve refusals still pass, because
 * they return null on the shape test before any validation is reached. The load-bearing five are
 * the ones whose text is a well-formed double-encoded envelope and whose *contents* are wrong — the
 * bare inner array, the unknown `target`, the `proposed` naming `organization_id`, a column on the
 * wrong target (M2-78), and the extra inner key. Re-measured for M2-78 with the parse replaced by a
 * cast: exactly those five FAIL. **The wrong-target case is held twice over**, by the prefix check
 * in `toProposals` and by the `.pipe(PROPOSALS)` after it: removing either one alone leaves it
 * refused, 15 passed both times, so neither is proven load-bearing by this file —
 * `npm run probe:wire` aims a case at the prefix check alone. The other seven guard the shape test
 * instead, which is a different regression and also worth having.
 *
 * **The positive case is a capture, not a hand-written one** — verbatim but for M2-69's
 * `on_day` and M2-78's list form, below — in
 * `scripts/fixtures/m2-15-double-encoded-response.txt` — the raw response text off a
 * `NoObjectGeneratedError` from a real gateway call on 2026-08-25, `anthropic/claude-opus-4.8`,
 * against a 24-item advance for the 4 Sep Sonoma Day. A synthetic `JSON.stringify(JSON.stringify(…))`
 * would assert against the shape this file assumes rather than the shape the model produced —
 * `resolveProposals` and `renderValue` are both tested against real values for the same reason.
 * **One edit since: M2-69 added a required `on_day` to every item**, so the capture no longer
 * validated, and each of its 27 items had `"on_day"` inserted after `target` — the item's own
 * `day_id` handle where it has one (17), `null` otherwise. Nothing else in the text was touched, so
 * the double encoding it exists to exercise is still the model's.
 *
 * **A second since: M2-78 made `proposed` a list of `{column, value}` pairs**, so each item's
 * object was rewritten as that list, in the model's own key order and with each column qualified by
 * the item's own target, by a script that parsed each one-line item and re-serialised it. Key order within items and the line breaks between them are
 * unchanged.
 *
 * **A third: M2-65 (#32) added a required `source_quote` and `unsure` to every item**, so each item
 * gained `"source_quote":""` before `proposed` and `"unsure":false` after it, by text substitution
 * counted at 27 of 27 each and checked by parsing both layers back. The empty quote is the honest
 * value: the capture predates the field and carries no quote.
 *
 * **A fourth: M2-80 (#82) added a required `ref` to every item**, so each item gained
 * `"ref":"<n>"` after `target`, `<n>` being its own 1-based position — counted at 27 of 27 and
 * checked by parsing both layers back. A position as the name keeps the capture's own `item/3` and
 * `item/22` meaning what the model meant by them when it counted.
 *
 * `npm run probe:repair`, gating the App job in CI through `probe:pure`, which discovers it (M2-50)
 * rather than naming it. Needs no database, no
 * network and no model call.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { repairDoubleEncodedProposals, repairLooseEnvelope } from "@/lib/tour/extract";

/** The capture, read from disk rather than pasted in, so the fixture is the thing under test. */
const CAPTURED = readFileSync(
  fileURLToPath(new URL("./fixtures/m2-15-double-encoded-response.txt", import.meta.url)),
  "utf8",
);

/**
 * One valid proposal, used to build the negative cases so they fail for the reason they name rather
 * than because their contents were junk. `day/4` is a handle, which is what a model emits before
 * `resolveProposals` rewrites it to a uuid.
 *
 * **The case immediately below asserts that it validates, and it is not padding.** Raised by PR
 * #55's review: the two cases that carry this file's argument are single-field mutations of this
 * object, so if a change to `COLUMNS.event` or to `ITEM` ever made the baseline itself invalid,
 * both would go on returning null and printing `ok` while testing nothing at all.
 */
const ONE_ITEM = {
  target: "event",
  ref: "set",
  on_day: "day/4",
  target_id: null,
  operation: "create",
  source_quote: "Set at 8.",
  proposed: [
    { column: "event.day_id", value: "day/4" },
    { column: "event.kind", value: "set" },
    { column: "event.starts_at_local", value: "20:00" },
  ],
  unsure: false,
};

/** `items` is `n` when the repair should return null, or the number of proposals it should yield. */
const CASES: { what: string; text: string | undefined; items: number | "n"; why: string }[] = [
  {
    what: "the captured double-encoded response",
    text: CAPTURED,
    items: 27,
    why: "the one shape this exists for, off a real NoObjectGeneratedError (plus M2-69's on_day and M2-65's quote and doubt)",
  },
  {
    what: "an empty envelope, double-encoded",
    text: JSON.stringify({ items: JSON.stringify({ items: [] }) }),
    items: 0,
    why: "a model that proposes nothing and still wraps it is repaired to nothing, not to null",
  },
  {
    what: "a double-encoded envelope that is simply valid",
    text: JSON.stringify({ items: JSON.stringify({ items: [ONE_ITEM] }) }),
    items: 1,
    why: "the baseline the two load-bearing refusals mutate — without this they can go vacuous",
  },
  {
    what: "undefined text",
    text: undefined,
    items: "n",
    why: "NoObjectGeneratedError.text is optional and this is called with it directly",
  },
  {
    what: "text that is not JSON at all",
    text: "I could not do that, sorry.",
    items: "n",
    why: "prose is a failure the caller must keep reporting",
  },
  {
    what: "a bare array at the top level",
    text: JSON.stringify([ONE_ITEM]),
    items: "n",
    why: "no envelope to unwrap; refusing beats guessing that the array is what items meant",
  },
  {
    what: "an envelope whose items is already an array",
    text: JSON.stringify({ items: [ONE_ITEM] }),
    items: "n",
    why: "this one never reaches here — if it parses and validates the SDK returned it",
  },
  {
    what: "an envelope whose items is a number",
    text: JSON.stringify({ items: 3 }),
    items: "n",
    why: "a violation that is not this violation",
  },
  {
    what: "a string that is not itself JSON",
    text: JSON.stringify({ items: "[ {target: event} " }),
    items: "n",
    why: "one layer down and still unparseable — the model got the job wrong",
  },
  {
    what: "a double-encoded string carrying a bare array",
    text: JSON.stringify({ items: JSON.stringify([ONE_ITEM]) }),
    items: "n",
    why: "never observed, so it is reported rather than guessed at — see the function's note",
  },
  {
    what: "a double-encoded envelope with an unknown target",
    text: JSON.stringify({
      items: JSON.stringify({ items: [{ ...ONE_ITEM, target: "setlist" }] }),
    }),
    items: "n",
    why: "THE LOAD-BEARING ONE: unwrapping must not skip the target enum",
  },
  {
    what: "a double-encoded envelope proposing a column no target has",
    text: JSON.stringify({
      items: JSON.stringify({
        items: [
          {
            ...ONE_ITEM,
            proposed: [...ONE_ITEM.proposed, { column: "event.organization_id", value: "org/1" }],
          },
        ],
      }),
    }),
    items: "n",
    why: "THE OTHER ONE: the column enum is what keeps a Source off the columns it may not write",
  },
  {
    what: "a double-encoded envelope putting a column on the wrong target",
    text: JSON.stringify({ items: JSON.stringify({ items: [{ ...ONE_ITEM, target: "travel" }] }) }),
    items: "n",
    why: "the list form's column enum spans every table, so the conversion has to hold the tie",
  },
  {
    what: "a double-encoded envelope carrying a second key",
    text: JSON.stringify({ items: JSON.stringify({ items: [ONE_ITEM], note: "hello" }) }),
    items: "n",
    why: "the inner value is checked against a strictObject whole, not just its items",
  },
  {
    what: "an outer envelope carrying a second key",
    text: JSON.stringify({ items: JSON.stringify({ items: [ONE_ITEM] }), junk: 1 }),
    items: "n",
    why: "this one repaired until PR #55's review measured it — the response is judged too",
  },
];

let failed = 0;

for (const { what, text, items, why } of CASES) {
  /*
   * A throw is a failing case rather than the end of the run, and that is not defensive coding for
   * its own sake — it is what the falsification run needs. Replacing `ANSWER.safeParse` with a
   * cast, which is exactly the regression this file exists to catch, makes the function hand back a
   * bare array; reading `.items.length` off it threw, the process died on case five, and the three
   * cases that carry the argument never ran. Now the same edit prints FAIL against each of them by
   * name.
   */
  let actual: number | "n" | "threw";
  try {
    const repaired = repairDoubleEncodedProposals(text);
    actual = repaired === null ? "n" : (repaired.items?.length ?? "threw");
  } catch {
    actual = "threw";
  }

  const ok = actual === items;

  if (!ok) {
    failed += 1;
  }

  const said = actual === "n" ? "null" : actual === "threw" ? "threw" : `${actual} item(s)`;
  const wanted = items === "n" ? "null" : `${items} item(s)`;

  console.log(
    `${ok ? "ok  " : "FAIL"} ${what.padEnd(52)} -> ${said.padEnd(11)}` +
      (ok ? `  ${why}` : `  expected ${wanted} — ${why}`),
  );
}

/*
 * `unplaced` (M2-84) on a repaired answer: inside the string, beside it, or neither. Read off the
 * value rather than counted, since the item count is the same in all three. Each was aimed by
 * swapping which one the function prefers and watching the case for the other go red.
 */
const UNPLACED_CASES: { what: string; text: string; unplaced: string[] | null }[] = [
  {
    what: "unplaced inside the encoded string is kept",
    text: JSON.stringify({ items: JSON.stringify({ items: [ONE_ITEM], unplaced: ["inside"] }) }),
    unplaced: ["inside"],
  },
  {
    what: "unplaced beside the encoded string is carried in",
    text: JSON.stringify({ items: JSON.stringify({ items: [ONE_ITEM] }), unplaced: ["beside"] }),
    unplaced: ["beside"],
  },
  {
    what: "inside wins over beside",
    text: JSON.stringify({
      items: JSON.stringify({ items: [ONE_ITEM], unplaced: ["inside"] }),
      unplaced: ["beside"],
    }),
    unplaced: ["inside"],
  },
  {
    what: "unplaced beside that is not a list is refused",
    text: JSON.stringify({ items: JSON.stringify({ items: [ONE_ITEM] }), unplaced: "beside" }),
    unplaced: null,
  },
];

let unplacedFailed = 0;

for (const { what, text, unplaced } of UNPLACED_CASES) {
  const repaired = repairDoubleEncodedProposals(text);
  const actual = repaired === null ? null : repaired.unplaced;
  const ok = JSON.stringify(actual) === JSON.stringify(unplaced);
  if (!ok) unplacedFailed += 1;
  console.log(
    `${ok ? "ok  " : "FAIL"} ${what.padEnd(52)} -> ${JSON.stringify(actual)}` +
      (ok ? "" : `  expected ${JSON.stringify(unplaced)}`),
  );
}

failed += unplacedFailed;

/*
 * `repairLooseEnvelope` (M2-84): the two measured answers, and what it must not take. Aimed by
 * mutation, each run once: filling `unplaced` over one that is present turned "present and wrong"
 * red; dropping the `$UPPER_CASE` test turned "lowercase single key" red; peeling in a loop turned
 * "only one layer" red. "A second unknown key", "bare array" and "empty wrapper" are `ANSWER`
 * refusing rather than this function, and are here so a looser parse in its place would show.
 */
const MISSING_CASES: { what: string; text: string; items: number | null }[] = [
  { what: "the measured {items: []} is read as nothing left out", text: '{"items":[]}', items: 0 },
  {
    what: "an answer with items and no unplaced is read",
    text: JSON.stringify({ items: [ONE_ITEM] }),
    items: 1,
  },
  {
    what: "an unplaced that is present and wrong is not replaced",
    text: JSON.stringify({ items: [], unplaced: "soundcheck" }),
    items: null,
  },
  {
    what: "a second unknown key is still refused",
    text: JSON.stringify({ items: [], junk: 1 }),
    items: null,
  },
  { what: "a bare array is not an answer", text: "[]", items: null },
  {
    what: "the measured $PARAMETER_VALUE wrapper is peeled",
    text: JSON.stringify({ $PARAMETER_VALUE: { items: [ONE_ITEM], unplaced: [] } }),
    items: 1,
  },
  {
    what: "the measured empty wrapper is refused",
    text: JSON.stringify({ $PARAMETER_VALUE: "" }),
    items: null,
  },
  {
    what: "a lowercase single key is not a placeholder",
    text: JSON.stringify({ answer: { items: [ONE_ITEM], unplaced: [] } }),
    items: null,
  },
  {
    what: "only one layer is peeled",
    text: JSON.stringify({ $A: { $B: { items: [ONE_ITEM], unplaced: [] } } }),
    items: null,
  },
];

for (const { what, text, items } of MISSING_CASES) {
  const repaired = repairLooseEnvelope(text);
  const actual = repaired === null ? null : repaired.items.length;
  const ok = actual === items && (repaired === null || repaired.unplaced.length === 0);
  if (!ok) failed += 1;
  console.log(
    `${ok ? "ok  " : "FAIL"} ${what.padEnd(52)} -> ${actual === null ? "null" : `${actual} item(s)`}` +
      (ok ? "" : `  expected ${items === null ? "null" : `${items} item(s)`}`),
  );
}

const total = CASES.length + UNPLACED_CASES.length + MISSING_CASES.length;
console.log(`\n${total - failed} passed, ${failed} failed`);

if (failed > 0) {
  process.exitCode = 1;
}
