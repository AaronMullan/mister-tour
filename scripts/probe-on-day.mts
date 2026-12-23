/**
 * What `resolveProposals` does with `on_day` — asserted rather than claimed (M2-69).
 *
 *   npm run probe:on-day
 *
 * `on_day` is declared before `target_id` and `operation` so the model names a Day before it picks
 * a record, and `resolveProposals` holds it to that: a create that cannot say which Day it is on is
 * refused, an `on_day` that disagrees with the item's own `day_id` is refused, and an update with
 * no `day_id` whose `on_day` is not a Day its record is on is refused (M2-73). These cases are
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
 * **M2-73's four cases were made to fail too.** Replacing its `index.daysOf` check with `false`:
 * the two wrong-Day updates were written, 11 passed and 2 failed. Shrinking the stub booking to
 * its anchor night: the covered-night update was refused, 12 passed and 1 failed. That second one
 * mutates the stub, not `grounding.ts`; `probe:resolve` cases 19 and 20 run the real index, and
 * building a booking's Days from its anchor alone there refused case 19. PR #44's review added a
 * booking update that moves its nights: with that exemption removed it was refused (13 and 1), and
 * widened to every booking update the uncovered-night case was written instead (13 and 1).
 *
 * Pure: no database, no network and no model call. The index is a stub, because which uuid a handle
 * names is not what is under test — `probe:resolve` runs the real one.
 */
import type { ChangesetTarget } from "@/lib/supabase/types";
import { resolveProposals, type Proposals } from "@/lib/tour/extract";
import type { GroundingIndex } from "@/lib/tour/grounding";

const dayId = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const EVENT = "00000000-0000-4000-8000-000000000101";
const BOOKING = "00000000-0000-4000-8000-000000000201";

/**
 * `day/1`…`day/5`, `event/1` and `accommodation_booking/1`, trimmed the way the real index trims
 * (`grounding.ts`).
 */
const HANDLES = new Map<string, { target: ChangesetTarget; id: string }>([
  ...[1, 2, 3, 4, 5].map((n) => [`day/${n}`, { target: "day" as const, id: dayId(n) }] as const),
  ["event/1", { target: "event", id: EVENT }],
  ["accommodation_booking/1", { target: "accommodation_booking", id: BOOKING }],
]);

/**
 * `event/1` is on the 2nd — #37's soundcheck, which "Soundcheck tomorrow at 4:30." read on the 3rd
 * must not edit. The booking is anchored on the 2nd and covers the 2nd and 3rd, the set the real
 * index builds from `nightsOfBooking`.
 */
const DAYS = new Map<string, ReadonlySet<string>>([
  [EVENT, new Set([dayId(2)])],
  [BOOKING, new Set([dayId(2), dayId(3)])],
]);

const index: GroundingIndex = {
  resolve(handle, target) {
    const found = HANDLES.get(handle.trim());
    return !found || (target !== undefined && found.target !== target) ? null : found.id;
  },
  handleOf: () => null,
  daysOf: (_target, id) => DAYS.get(id) ?? new Set(),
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
    why:
      "the resolver writes it (PR #42's review); whether the prompt should propose it is " +
      "`undated-email-moves-a-named-record`'s question, and since M2-85 the answer is no",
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
    what: "an update whose on_day is not its record's Day",
    item: {
      target: "event",
      on_day: "day/4",
      target_id: "event/1",
      operation: "update",
      proposed: { starts_at_local: "16:30" },
    },
    written: false,
    why: "#37's wrong-Day edit: tomorrow is the 4th and the soundcheck named is on the 2nd (M2-73)",
  },
  {
    what: "an update whose on_day is its record's Day",
    item: {
      target: "event",
      on_day: " day/2",
      target_id: "event/1",
      operation: "update",
      proposed: { starts_at_local: "16:30" },
    },
    written: true,
    why: "compared by what on_day resolves to, so the trimmed handle names the 2nd (M2-73)",
  },
  {
    what: "a booking update on a night it covers",
    item: {
      target: "accommodation_booking",
      on_day: "day/3",
      target_id: "accommodation_booking/1",
      operation: "update",
      proposed: { room_count: 3 },
    },
    written: true,
    why: "a stay anchored on the 2nd is on the 3rd too; covers is what the context prints (M2-73)",
  },
  {
    what: "a booking update on a night it does not cover",
    item: {
      target: "accommodation_booking",
      on_day: "day/4",
      target_id: "accommodation_booking/1",
      operation: "update",
      proposed: { room_count: 3 },
    },
    written: false,
    why: "the stay ends on the morning of the 4th, so that is another night's booking (M2-73)",
  },
  {
    what: "a booking update that moves its nights",
    item: {
      target: "accommodation_booking",
      on_day: "day/4",
      target_id: "accommodation_booking/1",
      operation: "update",
      proposed: { check_out_local: "2026-09-05 11:00" },
    },
    written: true,
    why: "extending the stay names the night it will cover, so it is a move (PR #44's review)",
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
