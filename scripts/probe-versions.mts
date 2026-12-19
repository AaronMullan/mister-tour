/**
 * What a Correction changed, item by item (M2-64): `compareVersions` in `changeset-review.ts`.
 *
 * `npm run probe:versions`, run by CI through `probe:pure`. Needs no database, no network and no
 * model call.
 *
 * The negative cases were each made to fail before they were believed (AGENTS.md, "make the case
 * fail"): the mutation and what it did are in the comment beside each one.
 */

import { compareVersions, type ReviewItem } from "@/lib/tour/changeset-review";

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

let next = 0;

function item(
  sort_order: number,
  target: ReviewItem["target"],
  proposed: Record<string, unknown>,
  extra: Partial<ReviewItem> = {},
): ReviewItem {
  next += 1;
  return {
    id: `i${next}`,
    sort_order,
    operation: "create",
    target,
    target_id: null,
    proposed,
    status: "proposed",
    applied_at: null,
    applied_id: null,
    unsure: false,
    source_quote: null,
    ...extra,
  };
}

/** Marks in the revision's apply order, as `kind` or `kind:columns`, plus the dropped ids. */
function summary(previous: ReviewItem[], current: ReviewItem[]) {
  const { marks, removed } = compareVersions(previous, current);
  return {
    marks: [...current]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((it) => {
        const mark = marks.get(it.id);
        return mark?.kind === "changed" ? `changed:${mark.columns.join(",")}` : mark?.kind;
      }),
    removed: removed.map((it) => it.id),
  };
}

/* Exact matches -------------------------------------------------------------------------------- */

{
  const show = { day_id: "d1", kind: "show", starts_at_local: "2026-09-04T20:00" };
  check(
    "the same proposals read unchanged",
    summary([item(0, "event", show)], [item(0, "event", { ...show })]),
    { marks: ["unchanged"], removed: [] },
  );
}

{
  // Mutation: `canonicalJson` replaced by plain `JSON.stringify` -> FAIL ("changed:" with no
  // columns, since every column compares equal on its own). jsonb hands keys back in its order.
  check(
    "key order does not make a change",
    summary(
      [item(0, "event", { kind: "show", day_id: "d1", meta: { b: 1, a: 2 } })],
      [item(0, "event", { day_id: "d1", meta: { a: 2, b: 1 }, kind: "show" })],
    ),
    { marks: ["unchanged"], removed: [] },
  );
}

{
  // Mutation: dropping `!used.has(old.id)` from the exact match -> FAIL (both read unchanged and
  // the second copy is never called new). Exact matches are one-to-one.
  const note = { day_id: "d1", body: "load in at 3" };
  check(
    "one old item is matched once",
    summary([item(0, "event", note)], [item(0, "event", note), item(1, "event", { ...note })]),
    { marks: ["unchanged", "new"], removed: [] },
  );
}

/* Changed, new and dropped --------------------------------------------------------------------- */

{
  const before = item(0, "event", { day_id: "d1", kind: "show", starts_at_local: "20:00" });
  check(
    "one show moved reads as changed, naming the column",
    summary([before], [item(0, "event", { day_id: "d1", kind: "show", starts_at_local: "21:00" })]),
    { marks: ["changed:starts_at_local"], removed: [] },
  );
}

{
  check(
    "a column only the old item proposed is a change",
    summary(
      [item(0, "venue", { name: "The Fillmore", city: "SF" })],
      [item(0, "venue", { name: "The Fillmore" })],
    ),
    { marks: ["changed:city"], removed: [] },
  );
}

{
  // Mutation: pairing greedily (`theirs.length >= 1` and taking the first) -> FAIL (both read as
  // changed, each hotel under the other's old values). Two against two is not guessed at.
  const a = item(0, "accommodation", { name: "Hotel A" });
  const b = item(1, "accommodation", { name: "Hotel B" });
  check(
    "two against two is not paired",
    summary(
      [a, b],
      [
        item(0, "accommodation", { name: "Hotel C" }),
        item(1, "accommodation", { name: "Hotel D" }),
      ],
    ),
    { marks: ["new", "new"], removed: [a.id, b.id] },
  );
}

{
  // Mutation: dropping `item.target_id` from `pairKey` -> FAIL ("changed:name" — an edit of one
  // record read as a revision of an edit to another).
  const old = item(0, "venue", { name: "Old Name" }, { operation: "update", target_id: "v1" });
  check(
    "edits of two different records are not paired",
    summary(
      [old],
      [item(0, "venue", { name: "New Name" }, { operation: "update", target_id: "v2" })],
    ),
    { marks: ["new"], removed: [old.id] },
  );
}

{
  // Mutation: dropping `!namesAnItem(item)` from the exact match -> FAIL ("unchanged" — the
  // booking now books Hotel B, which `revise_changeset` knows and does not carry a decision onto).
  // Found by PR #89's review. The column is listed although its text is equal.
  const booking = { accommodation_id: "item/0", check_in_local: "2026-09-04T15:00" };
  check(
    "an item naming another item is never unchanged",
    summary(
      [item(0, "accommodation", { name: "Hotel A" }), item(1, "accommodation_booking", booking)],
      [
        item(0, "accommodation", { name: "Hotel B" }),
        item(1, "accommodation_booking", { ...booking }),
      ],
    ),
    { marks: ["changed:name", "changed:accommodation_id"], removed: [] },
  );
}

{
  const kept = item(0, "event", { day_id: "d1", kind: "show" });
  const gone = item(1, "travel", { mode: "van" });
  check(
    "an item the revision lacks is dropped; one it adds is new",
    summary(
      [kept, gone],
      [item(0, "event", { day_id: "d1", kind: "show" }), item(1, "venue", { name: "X" })],
    ),
    { marks: ["unchanged", "new"], removed: [gone.id] },
  );
}

{
  check("an empty revision drops everything", summary([item(0, "venue", { name: "X" })], []), {
    marks: [],
    removed: ["i" + String(next)],
  });
}

console.log(`\n${ran - failed} passed, ${failed} failed`);

if (failed > 0) {
  process.exit(1);
}
