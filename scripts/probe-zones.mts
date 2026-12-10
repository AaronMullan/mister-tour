/**
 * What `resolveProposals` writes into a zone column — asserted rather than claimed (M2-59).
 *
 * `zoneLabel` in `day-sheet.ts` and `zoneUnless` in `grounding.ts` compare zones as exact strings,
 * so a proposal is rewritten to `Intl`'s spelling before `create_changeset` stores it. The
 * positive cases fail by themselves if that rewrite is removed. **The negative cases are the ones
 * that need aiming**: a value `resolveTimeZone` declines must reach the database exactly as the
 * model wrote it, because the review screen flags that string and an approver reads it.
 *
 * Measured by mutating `resolveProposals` and running this: dropping the rewrite fails the four
 * positive cases; `resolveTimeZone(value.trim())` fails the leading-space case alone; asking
 * `Intl` directly instead of `resolveTimeZone` fails the `EST` case alone, which it stores as
 * `America/Panama`. The misspelt-region case discriminates against none of those — `Intl` throws
 * on it too — and is here as a baseline, not as a guard.
 *
 * **The cases after those are a tripwire, not a preference (M2-60).** What `resolveTimeZone`
 * returns comes from the runtime's ICU, which still uses the old spelling of zones that were
 * renamed. On Node 24.22.1 (ICU 78.3, tzdata 2026e), measured: `Europe/Kyiv` becomes
 * `Europe/Kiev`, `Asia/Kolkata` becomes `Asia/Calcutta`, `America/Argentina/Buenos_Aires` becomes
 * `America/Buenos_Aires`, and the twelve in `RENAMED` below do the same. That list came from PR
 * #26's review and was re-run here; it is the renamed zones somebody thought to try, not every one.
 * The old spellings are harmless while every writer agrees. They stop being harmless the day the
 * runtime's answer changes: rows written after say `Europe/Kyiv`, rows written before say
 * `Europe/Kiev`, and `zoneLabel` and `zoneUnless` compare them as exact strings — the M2-59 bug
 * again, for those zones only. Measured by making `resolveTimeZone` map the first three back to
 * their new names: those three cases failed, and only those.
 *
 * **Where it fires, which is not production.** CI's `setup-node` takes whatever 24.x the runner has
 * cached, with no `check-latest` — 24.22.3 on PR #26's run, against 24.22.1 here — so this fires on
 * a PR once the runner's Node changes the answer, not when a release does. Vercel resolves
 * `"node": "24.x"` on its own schedule and runs no probe, so **production can move first and
 * nothing here would say so.** What this guards is the next PR after the change.
 *
 * **UNVERIFIED: how the answer would change.** The remedy below assumes a newer ICU re-spells the
 * canonical name, so `Europe/Kiev` and `Europe/Kyiv` both resolve to `Europe/Kyiv`. A runtime that
 * stops resolving links at all — returning the input case-normalized — would also change it, and
 * then `Europe/Kiev` stays `Europe/Kiev`. That one shows up as the legacy-link case failing too
 * (`US/Pacific` no longer becomes `America/Los_Angeles`), and comparing through `resolveTimeZone`
 * would not fix it; it needs a link table of its own. Every runtime PR #26's review tried — Node
 * 22.22.0 to 26.7.0, ICU 77.1 to 78.3 — resolved links.
 *
 * **If a tripwire case goes red, do not just update the expected value.** Find the stored rows in
 * the old spelling first — `day.timezone`, `event.timezone`, `venue.timezone`,
 * `accommodation.timezone`, `travel.depart_timezone`, `travel.arrive_timezone`, and
 * `changeset_item.proposed` for any pending item — and either rewrite them in a migration, or
 * compare zones through `resolveTimeZone` in those two readers (the other option on issue #24).
 * Then update this.
 *
 * `npm run probe:zones`, gating CI through `probe:pure`. Needs no database, no network and no model
 * call: the index is a stub, since resolution of handles is not what is under test.
 */
import type { GroundingIndex } from "@/lib/tour/grounding";
import { resolveProposals, type Proposals } from "@/lib/tour/extract";

const index: GroundingIndex = {
  resolve: (handle) => (handle === "day/1" ? "00000000-0000-4000-8000-000000000001" : null),
  handleOf: () => null,
  // Every item updates `day/1` with `on_day: "day/1"`, so each record is on that Day (M2-73).
  daysOf: () => new Set(["00000000-0000-4000-8000-000000000001"]),
  size: 1,
};

/** More renamed zones this runtime spells the old way, each `[proposed, stored]` (M2-60). */
const RENAMED: [string, string][] = [
  ["Asia/Ho_Chi_Minh", "Asia/Saigon"],
  ["Asia/Kathmandu", "Asia/Katmandu"],
  ["Asia/Yangon", "Asia/Rangoon"],
  ["Pacific/Kanton", "Pacific/Enderbury"],
  ["America/Nuuk", "America/Godthab"],
  ["Atlantic/Faroe", "Atlantic/Faeroe"],
  ["America/Indiana/Indianapolis", "America/Indianapolis"],
  ["Pacific/Chuuk", "Pacific/Truk"],
  ["Pacific/Pohnpei", "Pacific/Ponape"],
  ["America/Kentucky/Louisville", "America/Louisville"],
  ["America/Argentina/Cordoba", "America/Cordoba"],
  ["America/Atikokan", "America/Coral_Harbour"],
];

/** One proposal per case, each a single zone column, so a failure names its own value. */
const CASES: {
  what: string;
  target: "day" | "event" | "venue" | "travel";
  column: string;
  value: string;
  stored: string;
  why: string;
}[] = [
  {
    what: "a lower-case region name",
    target: "day",
    column: "timezone",
    value: "america/los_angeles",
    stored: "America/Los_Angeles",
    why: "the spelling zoneLabel compares against",
  },
  {
    what: "a legacy link",
    target: "event",
    column: "timezone",
    value: "US/Pacific",
    stored: "America/Los_Angeles",
    why: "the case the issue names",
  },
  {
    what: "a travel leg's departure",
    target: "travel",
    column: "depart_timezone",
    value: "US/Eastern",
    stored: "America/New_York",
    why: "the prefixed columns are zones too",
  },
  {
    what: "a travel leg's arrival",
    target: "travel",
    column: "arrive_timezone",
    value: "america/new_york",
    stored: "America/New_York",
    why: "the prefixed columns are zones too",
  },
  {
    what: "a venue's zone, already standard",
    target: "venue",
    column: "timezone",
    value: "Europe/Paris",
    stored: "Europe/Paris",
    why: "a value already in Intl's spelling is unchanged",
  },
  {
    what: "an abbreviation",
    target: "event",
    column: "timezone",
    value: "EST",
    stored: "EST",
    why: "Intl alone would store America/Panama; the screen flags EST and the CHECK refuses it",
  },
  {
    what: "a misspelt region",
    target: "event",
    column: "timezone",
    value: "Amercia/Los_Angeles",
    stored: "Amercia/Los_Angeles",
    why: "flagged on the screen as written; nothing to rewrite it to",
  },
  {
    what: "a region name with a leading space",
    target: "event",
    column: "timezone",
    value: " America/New_York",
    stored: " America/New_York",
    why: "trimming here would store a value other than the one the screen flagged",
  },
  {
    what: "Kyiv, a renamed zone",
    target: "venue",
    column: "timezone",
    value: "Europe/Kyiv",
    stored: "Europe/Kiev",
    why: "TRIPWIRE (M2-60): this runtime's ICU spelling; see the header before changing it",
  },
  {
    what: "Kolkata, a renamed zone",
    target: "venue",
    column: "timezone",
    value: "Asia/Kolkata",
    stored: "Asia/Calcutta",
    why: "TRIPWIRE (M2-60): this runtime's ICU spelling; see the header before changing it",
  },
  {
    what: "Buenos Aires, a moved zone",
    target: "event",
    column: "timezone",
    value: "America/Argentina/Buenos_Aires",
    stored: "America/Buenos_Aires",
    why: "TRIPWIRE (M2-60): this runtime's ICU spelling; see the header before changing it",
  },
  ...RENAMED.map(([value, stored]) => ({
    what: value,
    target: "venue" as const,
    column: "timezone",
    value,
    stored,
    why: "TRIPWIRE (M2-60): this runtime's ICU spelling; see the header before changing it",
  })),
];

const proposals = {
  items: CASES.map(({ target, column, value }) => ({
    target,
    on_day: "day/1",
    operation: "update",
    target_id: "day/1",
    proposed: { [column]: value },
  })),
} as unknown as Proposals;

// Every case targets `day/1` and the stub resolves it for any target, so nothing is refused for
// its handle and each item lands at its own position.
const { items, refused } = resolveProposals(proposals, index);

let failed = 0;

if (refused.length > 0) {
  failed += 1;
  console.log(`FAIL ${refused.length} item(s) refused: ${JSON.stringify(refused)}`);
}

CASES.forEach(({ what, column, stored, why }, position) => {
  const actual = items[position]?.proposed[column];
  const ok = actual === stored;

  if (!ok) {
    failed += 1;
  }

  console.log(
    `${ok ? "ok  " : "FAIL"} ${what.padEnd(36)} -> ${JSON.stringify(actual).padEnd(24)}` +
      (ok ? `  ${why}` : `  expected ${JSON.stringify(stored)} — ${why}`),
  );
});

console.log(`\n${CASES.length - failed} passed, ${failed} failed`);

if (failed > 0) {
  process.exitCode = 1;
}
