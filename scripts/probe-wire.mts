/**
 * What the model is asked for, and what its answer becomes: `ANSWER` in `extract.ts`, asserted
 * rather than claimed (M2-78).
 *
 *   npm run probe:wire
 *
 * **Two halves.** The first measures the JSON Schema the AI SDK sends (`io: "input"`, as
 * `zod4Schema` in `@ai-sdk/provider-utils` converts it) against the limits the API holds a
 * structured-output schema to. Those were measured one `outputFormat` call per candidate shape on
 * 2026-12-11 (#53): 24 optional parameters, 16 union-typed parameters, and a compiled-grammar size
 * that took 20 typed `{column, value}` branches and refused 34. Extraction is on the forced JSON
 * tool today, where none of these bind. They are asserted anyway, because they are what a move to
 * native structured outputs would need, and an optional parameter brought back is M2-71's trigger
 * the moment anybody drops the explicit `structuredOutputMode`. The union count here counts every
 * `anyOf`, `oneOf` and type array, which is a superset of what the API counted (it reported 22
 * where this counts 23, leaving out the item union), so a pass here is conservative.
 *
 * **The second is the list-to-object conversion**, run through `ANSWER.safeParse` exactly as the
 * SDK runs it, with `day_id` taken from `on_day` on a create that left it out.
 *
 * **Every negative case was made to fail.** Each mutation below was applied to `toProposals` in
 * `extract.ts`, this file run, and the change reverted. These are measured results, not
 * predictions:
 * - fill `day_id` on any operation, not only a create: the update case fails;
 * - fill without checking `on_day !== null`: the null-`on_day` case fails;
 * - fill without checking `DAY_BOUND`: the venue case fails;
 * - fill even when `day_id` is present: the disagreeing-`day_id` case fails;
 * - drop the duplicate-column issue: the duplicate case fails;
 * - drop the check that a column's table prefix is the item's target: the cross-table case fails;
 * - stop carrying a description written after `.optional()` across: the description case fails,
 *   naming `event.location` and `accommodation_booking.check_in_local` / `check_out_local`.
 *
 * Pure: no database, no network and no model call.
 */
import { z } from "zod";

import { ANSWER } from "@/lib/tour/extract";

let failed = 0;
let passed = 0;

function check(what: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail ? ` — ${detail}` : ""}`);
}

/* The schema the model is shown ------------------------------------------------------------------ */

type Node = Record<string, unknown>;
const schema = z.toJSONSchema(ANSWER, { target: "draft-7", io: "input" }) as Node;

let optional = 0;
let unions = 0;
function walk(node: unknown): void {
  if (node === null || typeof node !== "object") return;
  if (Array.isArray(node)) return node.forEach(walk);
  const n = node as Node;
  if (Array.isArray(n.anyOf) || Array.isArray(n.oneOf) || Array.isArray(n.type)) unions += 1;
  if (n.properties && typeof n.properties === "object") {
    const required = new Set((n.required as string[] | undefined) ?? []);
    for (const key of Object.keys(n.properties)) if (!required.has(key)) optional += 1;
  }
  Object.values(n).forEach(walk);
}
walk(schema);

const item = ((schema.properties as Node).items as Node).items as Node;
const branches = (((item.properties as Node).proposed as Node).items as Node).anyOf as Node[];

check(
  "no optional parameter anywhere",
  optional === 0,
  `${optional} found (the API's limit is 24)`,
);
check("16 or fewer union-typed parameters", unions <= 16, `${unions} counted`);
check(
  "20 or fewer column branches, the most the API was seen to compile",
  branches.length <= 20,
  `${branches.length} branches`,
);
check(
  "the item writes on_day before target_id and operation (M2-69), the quote before its values (M2-65)",
  JSON.stringify(Object.keys(item.properties as Node)) ===
    JSON.stringify([
      "target",
      "on_day",
      "target_id",
      "operation",
      "source_quote",
      "proposed",
      "unsure",
    ]),
  Object.keys(item.properties as Node).join(", "),
);

/*
 * **Every column's own description reaches the wire.** The output side of `ANSWER` is `PROPOSALS`,
 * so its JSON Schema is the per-target declaration with each column's `.describe()`. The first
 * version of the list form dropped three of them (`location`, `check_in_local`, `check_out_local`,
 * described after `.optional()`), and nothing failed: they had merged into the bare-string branch.
 */
const declared = z.toJSONSchema(ANSWER, { target: "draft-7", io: "output" }) as Node;
const targets = (((declared.properties as Node).items as Node).items as Node).oneOf as Node[];
const branchOf = new Map<string, Node[]>();
for (const branch of branches) {
  const { column, value } = branch.properties as { column: Node; value: Node };
  for (const name of column.enum as string[])
    branchOf.set(name, [...(branchOf.get(name) ?? []), value]);
}
const lost: string[] = [];
for (const target of targets) {
  const props = target.properties as Node;
  const name = (props.target as Node).const as string;
  for (const [column, spec] of Object.entries((props.proposed as Node).properties as Node)) {
    const want = (spec as Node).description;
    const on = branchOf.get(`${name}.${column}`) ?? [];
    if (on.length !== 1 || on[0].description !== want) lost.push(`${name}.${column}`);
  }
}
check(
  "every column is in exactly one branch, carrying its own description",
  lost.length === 0,
  lost.length === 0 ? `${branchOf.size} column names` : lost.join(", "),
);

/* The conversion -------------------------------------------------------------------------------- */

type Pair = { column: string; value: unknown };
function wire(target: string, operation: string, onDay: string | null, proposed: Pair[]) {
  return {
    items: [
      {
        target,
        on_day: onDay,
        target_id: operation === "update" ? "event/1" : null,
        operation,
        source_quote: "",
        proposed,
        unsure: false,
      },
    ],
  };
}
const SOUNDCHECK: Pair[] = [
  { column: "event.title", value: "Soundcheck" },
  { column: "event.starts_at_local", value: "16:30" },
];

/** The parsed `proposed` of the one item, or null when `ANSWER` refused the answer. */
function proposedOf(answer: unknown): Record<string, unknown> | null {
  const parsed = ANSWER.safeParse(answer);
  return parsed.success ? (parsed.data.items[0].proposed as Record<string, unknown>) : null;
}

{
  const got = proposedOf(
    wire("event", "create", "day/5", [{ column: "event.day_id", value: "day/5" }, ...SOUNDCHECK]),
  );
  check(
    "a list becomes the object, in the order written",
    JSON.stringify(got) ===
      JSON.stringify({ day_id: "day/5", title: "Soundcheck", starts_at_local: "16:30" }),
    JSON.stringify(got),
  );
}
{
  const got = proposedOf(wire("event", "create", "day/5", SOUNDCHECK));
  check(
    "a create with no day_id takes it from on_day",
    got?.day_id === "day/5",
    JSON.stringify(got),
  );
}
{
  const got = proposedOf(
    wire("event", "update", "day/5", [{ column: "event.starts_at_local", value: "16:30" }]),
  );
  check(
    "an update with no day_id is not given one — it is not moving",
    got !== null && !("day_id" in got),
    JSON.stringify(got),
  );
}
{
  const got = proposedOf(wire("event", "create", null, SOUNDCHECK));
  check(
    "a create whose on_day is null gets no day_id, and resolveProposals refuses it later",
    got !== null && !("day_id" in got),
    JSON.stringify(got),
  );
}
{
  const got = proposedOf(
    wire("venue", "create", "day/3", [{ column: "venue.name", value: "The Barn" }]),
  );
  check(
    "a target with no day_id column is not given one",
    got !== null && !("day_id" in got),
    JSON.stringify(got),
  );
}
{
  const got = proposedOf(
    wire("event", "create", "day/5", [{ column: "event.day_id", value: "day/4" }, ...SOUNDCHECK]),
  );
  check(
    "a day_id the model wrote is kept even where on_day disagrees — M2-73 refuses that pair",
    got?.day_id === "day/4",
    JSON.stringify(got),
  );
}
{
  const got = proposedOf(
    wire("event", "create", "day/5", [
      ...SOUNDCHECK,
      { column: "event.title", value: "Line check" },
    ]),
  );
  check(
    "a column proposed twice is refused rather than one of them kept",
    got === null,
    JSON.stringify(got),
  );
}
{
  const got = proposedOf(
    wire("travel", "create", "day/5", [{ column: "event.kind", value: "set" }]),
  );
  check("a column its target does not have is refused", got === null, JSON.stringify(got));
}

{
  const got = proposedOf(
    wire("accommodation", "create", null, [{ column: "venue.name", value: "The Barn" }]),
  );
  check(
    "a column named for another table is refused even where this table has one by that name",
    got === null,
    JSON.stringify(got),
  );
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
