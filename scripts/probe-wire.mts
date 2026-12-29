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

import {
  ANSWER,
  MAX_UNPLACED,
  MAX_UNPLACED_LENGTH,
  resolveProposals,
  unplacedOf,
} from "@/lib/tour/extract";
import type { GroundingIndex } from "@/lib/tour/grounding";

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
  "the item writes on_day before target_id and operation (M2-69), the quote before its values (M2-65), and its ref last (M2-80)",
  JSON.stringify(Object.keys(item.properties as Node)) ===
    JSON.stringify([
      "target",
      "on_day",
      "target_id",
      "operation",
      "source_quote",
      "proposed",
      "unsure",
      "ref",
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
        ref: "only",
        on_day: onDay,
        target_id: operation === "update" ? "event/1" : null,
        operation,
        source_quote: "",
        proposed,
        unsure: false,
      },
    ],
    unplaced: [],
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

/* `ref` and `item/<ref>` (M2-80, #82) --------------------------------------------------------------
 *
 * The model names each item and refers to it by that name; `toProposals` turns the name into the
 * position `resolveProposals` has always read. Each case below was aimed by breaking the conversion
 * the way the case forbids and watching it go red — see the PR for the four mutations.
 */
type WireItem = { target: string; ref: string; on_day: string | null; proposed: Pair[] };
function list(...items: WireItem[]) {
  return {
    items: items.map((item) => ({
      target: item.target,
      ref: item.ref,
      on_day: item.on_day,
      target_id: null,
      operation: "create",
      source_quote: "",
      proposed: item.proposed,
      unsure: false,
    })),
    unplaced: [],
  };
}
const HOTEL: WireItem = {
  target: "accommodation",
  ref: "hotel",
  on_day: null,
  proposed: [{ column: "accommodation.name", value: "The Vintner's Rest" }],
};
const SET: WireItem = {
  target: "event",
  ref: "set",
  on_day: "day/5",
  proposed: [{ column: "event.title", value: "Set" }],
};
function booking(accommodation: string, notes?: string): WireItem {
  return {
    target: "accommodation_booking",
    ref: "booking",
    on_day: "day/5",
    proposed: [
      { column: "accommodation_booking.accommodation_id", value: accommodation },
      ...(notes ? [{ column: "accommodation_booking.notes", value: notes }] : []),
    ],
  };
}
/** Every item's `proposed`, or null when `ANSWER` refused the answer. */
function allProposed(answer: unknown): Record<string, unknown>[] | null {
  const parsed = ANSWER.safeParse(answer);
  return parsed.success
    ? parsed.data.items.map((item) => item.proposed as Record<string, unknown>)
    : null;
}
{
  // The set sits between, so the booking's reference is not to the item just before it, and a
  // conversion that counted backwards or used the referring item's own position would miss.
  const got = allProposed(list(HOTEL, SET, booking("item/hotel")));
  check(
    "item/<ref> becomes the position of the item that gave itself that ref",
    got?.[2]?.accommodation_id === "item/1",
    JSON.stringify(got?.[2]),
  );
}
{
  const got = allProposed(list(HOTEL, { ...SET, ref: "hotel" }, booking("item/hotel")));
  check(
    "a ref two items share is left as written, naming neither",
    got?.[2]?.accommodation_id === "item/hotel",
    JSON.stringify(got?.[2]),
  );
}
{
  // `item/2` is the set here and the model meant the hotel at 1; were a counted reference dropped
  // or re-counted, this would change. It is read as written, so `resolveProposals` refuses it for
  // naming an Event, exactly as before M2-80.
  const got = allProposed(list(HOTEL, SET, booking("item/2")));
  check(
    "a counted item/<n> that matches no ref is left as written",
    got?.[2]?.accommodation_id === "item/2",
    JSON.stringify(got?.[2]),
  );
}
{
  // The set calls itself "1" from position 2, so the counted reading (the hotel) and the name
  // reading (the set) disagree; a fixture where they agreed could not fail. A count wins.
  const got = allProposed(list(HOTEL, { ...SET, ref: "1" }, booking("item/1")));
  check(
    "a ref of digits alone is not a name, so item/<n> stays a count",
    got?.[2]?.accommodation_id === "item/1",
    JSON.stringify(got?.[2]),
  );
}
{
  const got = allProposed(list(HOTEL, booking("item/hotel", "item/hotel")));
  check(
    "a free-text column holding item/<ref> is text, and is not rewritten",
    got?.[1]?.notes === "item/hotel" && got?.[1]?.accommodation_id === "item/1",
    JSON.stringify(got?.[1]),
  );
}
{
  const got = ANSWER.safeParse(list(HOTEL));
  check(
    "ref does not survive the wire — PROPOSALS has no such key",
    got.success && !("ref" in got.data.items[0]),
    got.success ? JSON.stringify(got.data.items[0]) : "refused",
  );
}
{
  /*
   * A ref nothing could turn into a position reaches `resolveProposals` as `item/hotel`. Before
   * M2-80 its forward pattern took digits only, so that fell through to the index and was refused
   * as "not a accommodation in the context", which blames the wrong thing. The stub index knows
   * the one Day and nothing else, so the booking's `day_id` passes and the forward path decides.
   */
  const index = {
    resolve: (handle: string) => (handle === "day/5" ? "d5" : null),
    handleOf: () => null,
    daysOf: () => new Set(),
  };
  const parsed = ANSWER.safeParse(list(HOTEL, { ...SET, ref: "hotel" }, booking("item/hotel")));
  const refused = parsed.success
    ? resolveProposals(parsed.data, index as unknown as GroundingIndex).refused
    : [];
  const reason = refused.find((r) => r.target === "accommodation_booking")?.reason ?? "";
  check(
    "an item/<ref> left unresolved is refused as naming no earlier item",
    reason.includes("which is not an item proposed before this one"),
    reason || JSON.stringify(refused),
  );
}

/* What was left out for want of a Day (M2-84) ------------------------------------------------- */

{
  /*
   * Required on the wire, as `source_quote` and `unsure` are, so it costs no optional parameter
   * (`WIRE_ITEM`'s comment). That makes an answer without it a refused answer rather than an empty
   * list, which is the half worth pinning: a model that leaves the key off fails the call.
   */
  const said = ANSWER.safeParse({ ...list(), unplaced: ["soundcheck tomorrow at 4:30"] });
  check(
    "unplaced survives the wire",
    said.success && said.data.unplaced[0] === "soundcheck tomorrow at 4:30",
    JSON.stringify(said.success ? said.data.unplaced : said.error.issues[0]),
  );
  const { unplaced: _dropped, ...without } = list();
  void _dropped;
  check("an answer without unplaced is refused", !ANSWER.safeParse(without).success);

  const cut = unplacedOf([" set ", "set", "", "  ", "x".repeat(MAX_UNPLACED_LENGTH + 5)]);
  check(
    "unplacedOf trims, drops blanks and repeats, and cuts a long entry",
    cut.length === 2 && cut[0] === "set" && [...cut[1]].length === MAX_UNPLACED_LENGTH,
    JSON.stringify(cut.map((each) => [...each].length)),
  );
  const many = unplacedOf(Array.from({ length: MAX_UNPLACED + 3 }, (_, at) => `thing ${at}`));
  check(
    "unplacedOf keeps no more than changeset_unplaced_size admits",
    many.length === MAX_UNPLACED,
    String(many.length),
  );
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
