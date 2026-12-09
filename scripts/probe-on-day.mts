/**
 * What `resolveProposals` does with `on_day` — asserted rather than claimed (M2-69).
 *
 *   npm run probe:on-day
 *
 * `on_day` is declared before `target_id` and `operation` so the model names a Day before it picks
 * a record, and `resolveProposals` holds it to that: a create that cannot say which Day it is on is
 * refused, and an `on_day` that disagrees with the item's own `day_id` is refused. These cases are
 * the ones PR #42's review found the first version getting wrong — a move refused for naming its
 * destination, an undated update refused though its record was named, and `" day/4"` refused
 * against `day/4` because the index trims and the comparison did not.
 *
 * **Every case here was made to fail.** Measured by deleting the whole `DAY_BOUND` block in
 * `resolveProposals` and running this: the four refusal cases went red, 5 passed and 4 failed.
 * Restoring the first version's checks instead — refuse any null `on_day`, compare `day_id` as a
 * string — failed the undated update and the trimmed `day_id`, 7 passed and 2 failed. **The move
 * case is not one of those**: the first version passed it too, because what it got wrong was the
 * field's description, which said "the Day this item is about" and let a model write the Day a
 * record moves from. No probe can hold a model to a description; this one holds the code to it.
 *
 * Pure: no database, no network and no model call. The index is a stub, because which uuid a handle
 * names is not what is under test — `probe:resolve` runs the real one.
 */
import type { ChangesetTarget } from "@/lib/supabase/types";
import { resolveProposals, type Proposals } from "@/lib/tour/extract";
import type { GroundingIndex } from "@/lib/tour/grounding";

/** `day/1`…`day/5` and `event/1`, trimmed the way the real index trims (`grounding.ts`). */
const HANDLES = new Map<string, { target: ChangesetTarget; id: string }>([
  ...[1, 2, 3, 4, 5].map(
    (n) =>
      [
        `day/${n}`,
        { target: "day" as const, id: `00000000-0000-4000-8000-00000000000${n}` },
      ] as const,
  ),
  ["event/1", { target: "event", id: "00000000-0000-4000-8000-000000000101" }],
]);

const index: GroundingIndex = {
  resolve(handle, target) {
    const found = HANDLES.get(handle.trim());
    return !found || (target !== undefined && found.target !== target) ? null : found.id;
  },
  handleOf: () => null,
  size: HANDLES.size,
};

type Item = Record<string, unknown>;
type Case = { what: string; lead?: Item; item: Item; written: boolean; why: string };

/** A Day created earlier in the same list, so `item/1` is a Day for the forward-reference cases. */
const NEW_DAY: Item = {
  target: "day",
  on_day: null,
  target_id: null,
  operation: "create",
  proposed: { date: "2026-09-08", day_type: "off", timezone: "America/Los_Angeles" },
};

const SOUNDCHECK = { title: "Soundcheck", starts_at_local: "16:30" };

const CASES: Case[] = [
  {
    what: "a create whose Day is not settled",
    item: {
      target: "event",
      on_day: null,
      target_id: null,
      operation: "create",
      proposed: { day_id: "day/5", ...SOUNDCHECK },
    },
    written: false,
    why: "an undated email's tomorrow: a create has to land on some Day and cannot say which",
  },
  {
    what: "an update whose Day is not settled",
    item: {
      target: "event",
      on_day: null,
      target_id: "event/1",
      operation: "update",
      proposed: { starts_at_local: "20:45" },
    },
    written: true,
    why: "the record is named, so an undated email can still move its time (PR #42's review)",
  },
  {
    what: "a create whose on_day and day_id disagree",
    item: {
      target: "event",
      on_day: "day/4",
      target_id: null,
      operation: "create",
      proposed: { day_id: "day/5", ...SOUNDCHECK },
    },
    written: false,
    why: "one of the two is the wrong night, and nothing here can say which",
  },
  {
    what: "a move, with on_day the Day it moves to",
    item: {
      target: "event",
      on_day: "day/4",
      target_id: "event/1",
      operation: "update",
      proposed: { day_id: "day/4" },
    },
    written: true,
    why: "on_day is the Day the item is on once applied (PR #42's review)",
  },
  {
    what: "a day_id the index trims",
    item: {
      target: "event",
      on_day: "day/4",
      target_id: null,
      operation: "create",
      proposed: { day_id: " day/4", ...SOUNDCHECK },
    },
    written: true,
    why: "compared by what each resolves to, since the reference loop accepted it (PR #42's review)",
  },
  {
    what: "an update whose on_day is not a Day",
    item: {
      target: "event",
      on_day: "event/1",
      target_id: "event/1",
      operation: "update",
      proposed: { starts_at_local: "20:45" },
    },
    written: false,
    why: "with no day_id to compare, on_day must at least name a Day in the context",
  },
  {
    what: "a forward day_id against an existing on_day",
    lead: NEW_DAY,
    item: {
      target: "event",
      on_day: "day/4",
      target_id: null,
      operation: "create",
      proposed: { day_id: "item/1", ...SOUNDCHECK },
    },
    written: false,
    why: "item/1 is a new Day and day/4 is not it",
  },
  {
    what: "a forward day_id matching a forward on_day",
    lead: NEW_DAY,
    item: {
      target: "event",
      on_day: "item/1",
      target_id: null,
      operation: "create",
      proposed: { day_id: "item/1", ...SOUNDCHECK },
    },
    written: true,
    why: "a forward reference resolves to nothing, so the two are compared as written",
  },
  {
    what: "a Venue with no Day",
    item: {
      target: "venue",
      on_day: null,
      target_id: null,
      operation: "create",
      proposed: { name: "Somewhere New" },
    },
    written: true,
    why: "on_day is read only on the targets with a day_id",
  },
];

let failed = 0;

for (const { what, lead, item, written, why } of CASES) {
  // Each case alone, so a refusal is about that item and not about an earlier one.
  const before = lead ? [lead] : [];
  const { items, refused } = resolveProposals(
    { items: [...before, item] } as unknown as Proposals,
    index,
  );
  const was = items.length === before.length + 1;
  const ok = was === written;

  if (!ok) failed += 1;

  const answer = was ? "written" : `refused: ${refused.at(-1)?.reason ?? "?"}`;
  console.log(`${ok ? "ok  " : "FAIL"} ${what.padEnd(44)} -> ${answer}  — ${why}`);
}

console.log(`\n${CASES.length - failed} passed, ${failed} failed`);

if (failed > 0) {
  process.exitCode = 1;
}
