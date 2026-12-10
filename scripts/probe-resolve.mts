/**
 * `resolveProposals` against a real grounding index, with no model call and no cost.
 *
 *   node --env-file=.env.local --import ./scripts/at-register.mjs scripts/probe-resolve.mts
 *
 * Every case here is one a model will eventually produce: a handle that resolves, a handle of the
 * wrong target, a forward reference to an item that has not been proposed yet, a create missing a
 * column the table requires. The point is that each is refused by name rather than written and
 * discovered at apply time.
 */
import { resolveProposals, type Proposals } from "@/lib/tour/extract";
import { groundingContext, groundingRows } from "@/lib/tour/grounding";
import { seededTourId, signedInClient } from "./probe-session";

const supabase = await signedInClient();
const { index } = groundingContext(
  await groundingRows(supabase, await seededTourId(supabase)),
  new Date(),
);

const proposals = {
  items: [
    // 1 — an ordinary update against a handle that exists, on the Day it is on (the fixture's set
    // on the 2nd is `event/8` on `day/3`; this said `day/4` until M2-73 began checking it).
    {
      target: "event",
      on_day: "day/3",
      operation: "update",
      target_id: "event/8",
      proposed: { starts_at_local: "20:45" },
    },
    // 2 — a create whose reference column names an existing record.
    {
      target: "person",
      on_day: null,
      operation: "create",
      target_id: null,
      proposed: { full_name: "Priya Raghunathan", email: "priya@juniperridge.example" },
    },
    // 3 — a forward reference to item 2, which is legal because 2 came first.
    {
      target: "venue_person",
      on_day: null,
      operation: "create",
      target_id: null,
      proposed: { venue_id: "venue/3", person_id: "item/2", role: "Box office" },
    },
    // 4 — a forward reference to an item that has not been proposed yet.
    {
      target: "venue_person",
      on_day: null,
      operation: "create",
      target_id: null,
      proposed: { venue_id: "venue/3", person_id: "item/9", role: "Runner" },
    },
    // 5 — a handle of the wrong target: day/2 is a Day, not a Venue.
    {
      target: "venue",
      on_day: null,
      operation: "update",
      target_id: "day/2",
      proposed: { capacity: 900 },
    },
    // 6 — a reference column pointing at the wrong target.
    {
      target: "accommodation_booking",
      on_day: "venue/1",
      operation: "create",
      target_id: null,
      proposed: { day_id: "venue/1", accommodation_id: "accommodation/1" },
    },
    // 7 — a create missing a column the table will not take the row without.
    {
      target: "event",
      on_day: "day/4",
      operation: "create",
      target_id: null,
      proposed: { day_id: "day/4", starts_at_local: "11:00" },
    },
    // 8 — a create that names a record, which is nonsense the CHECK would refuse anyway.
    {
      target: "day",
      on_day: null,
      operation: "create",
      target_id: "day/4",
      proposed: { date: "2026-09-03" },
    },
    // 9 — an update proposing nothing at all.
    { target: "day", on_day: null, operation: "update", target_id: "day/4", proposed: {} },
    // 10 — a handle that was never in the index.
    {
      target: "day",
      on_day: null,
      operation: "update",
      target_id: "day/44",
      proposed: { day_type: "press" },
    },
    // 11 — a forward reference to an item that creates the wrong kind of record. The existing-record
    // path has always checked the target; this path did not until PR #43's review.
    {
      target: "venue",
      on_day: null,
      operation: "create",
      target_id: null,
      proposed: { name: "Somewhere New" },
    },
    {
      target: "accommodation_booking",
      on_day: "item/11",
      operation: "create",
      target_id: null,
      proposed: { day_id: "item/11", accommodation_id: "accommodation/1" },
    },
    // 13 — rewriting the address on a Person who already exists, which is where their next invite goes.
    {
      target: "person",
      on_day: null,
      operation: "update",
      target_id: "person/3",
      proposed: { email: "elsewhere@example.test" },
    },
    // 14 — the same column on a create, which is allowed: a new Person is on no Tour.
    {
      target: "person",
      on_day: null,
      operation: "create",
      target_id: null,
      proposed: { full_name: "Sam Bell", email: "sam@juniperridge.example" },
    },
    // 15 — a new Day with no zone. Until M2-58 `day.timezone` defaulted to 'UTC', so this wrote a
    // Day that read as the wrong date in California. With the default gone it fails the whole
    // apply at M2-06 instead (measured: 23502), so refusing it at proposal time still matters.
    {
      target: "day",
      on_day: null,
      operation: "create",
      target_id: null,
      proposed: { date: "2026-09-08", day_type: "off" },
    },
    // 16 — an Event that does not say which Day it is on, which M2-69 refuses rather than guesses.
    {
      target: "event",
      on_day: null,
      target_id: null,
      operation: "create",
      proposed: { day_id: "day/5", title: "Soundcheck", starts_at_local: "16:30" },
    },
    // 17 — an Event whose `on_day` and `day_id` disagree, so one of them is wrong.
    {
      target: "event",
      on_day: "day/4",
      target_id: null,
      operation: "create",
      proposed: { day_id: "day/5", title: "Soundcheck", starts_at_local: "16:30" },
    },
    // 18 — an update naming a record on another Day from its `on_day`: #37's wrong-Day edit, which
    // `index.daysOf` refuses (M2-73).
    {
      target: "event",
      on_day: "day/4",
      target_id: "event/8",
      operation: "update",
      proposed: { starts_at_local: "16:30" },
    },
    // 19 — a booking update on a night it covers that is not its anchor: `day/1`'s stay in
    // `supabase/fixtures/day-sheet.sql` covers `day/1 day/2`. Written, and only because the real
    // index builds `daysOf` from `nightsOfBooking` — the case `probe:on-day`'s stub cannot reach.
    {
      target: "accommodation_booking",
      on_day: "day/2",
      target_id: "accommodation_booking/1",
      operation: "update",
      proposed: { room_count: 5 },
    },
    // 20 — the same booking on a night it does not cover: refused.
    {
      target: "accommodation_booking",
      on_day: "day/3",
      target_id: "accommodation_booking/1",
      operation: "update",
      proposed: { room_count: 5 },
    },
    // 21 — the fixture's 00:30 van call, `event/10`, is filed on `day/3` with `day_offset=1`, so it
    // happens on the morning of `day/4`, and a Source saying so names `day/4`. Written (PR #44's
    // review, refused before the fix).
    {
      target: "event",
      on_day: "day/4",
      target_id: "event/10",
      operation: "update",
      proposed: { starts_at_local: "00:45" },
    },
    // 22 — the same van call against the Day before it is filed: refused, so the overnight rule
    // adds the Day after and not every neighbour.
    {
      target: "event",
      on_day: "day/2",
      target_id: "event/10",
      operation: "update",
      proposed: { starts_at_local: "00:45" },
    },
    // 23 — extending `day/1`'s two-night stay a night names the night it will cover once applied.
    // Written, because a change to check-in or check-out is a move (PR #44's review).
    {
      target: "accommodation_booking",
      on_day: "day/3",
      target_id: "accommodation_booking/1",
      operation: "update",
      proposed: { check_out_local: "2026-09-03 11:00" },
    },
  ],
} as Proposals;

const { items, refused } = resolveProposals(proposals, index);

console.log(`${items.length} written, ${refused.length} refused\n`);
for (const item of items) {
  console.log(
    `  ${item.sort_order}  ${item.operation} ${item.target}${item.target_id ? ` ${item.target_id}` : ""}  ${JSON.stringify(item.proposed)}`,
  );
}
console.log();
for (const bad of refused) {
  console.log(`  item/${bad.index}  ${bad.operation} ${bad.target}: ${bad.reason}`);
}
