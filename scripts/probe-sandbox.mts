/**
 * The demo strip's "how long is left" (M3-09), asserted rather than claimed.
 *
 * `sandboxTimeLeft` promises how long a visitor's Sandbox will still be there, so it rounds DOWN:
 * "about 3 hours" must never be later than the truth. The 3h59m case is the one aimed at that. A
 * rounding-up build answers "about 4 hours" there and fails it; a nearest-hour build does too.
 * Measured by swapping `Math.floor` for `Math.ceil` on the hours line: 6 passed, 2 failed, the
 * failures being that case and "a minute in". `npm run probe:sandbox`, gated in CI through `probe:pure`; no database.
 */
import { sandboxTimeLeft } from "@/lib/sandbox/visitor";

const now = new Date("2026-12-17T12:00:00Z");
const after = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

const CASES: [string, Date, string][] = [
  ["just made", after(24 * 60), "about 24 hours left"],
  ["a minute in", after(24 * 60 - 1), "about 23 hours left"],
  ["3h59m left reads as 3, never 4", after(3 * 60 + 59), "about 3 hours left"],
  ["an hour exactly", after(60), "about 1 hour left"],
  ["under an hour", after(59), "59 minutes left"],
  ["one minute", after(1), "1 minute left"],
  ["seconds left", new Date(now.getTime() + 30_000), "ending now"],
  ["past expiry, before the cleanup runs", after(-5), "ending now"],
];

let failed = 0;

for (const [name, expiresAt, expected] of CASES) {
  const got = sandboxTimeLeft(expiresAt, now);
  const ok = got === expected;
  if (!ok) failed += 1;
  console.log(
    `${ok ? "ok  " : "FAIL"} ${name}: ${JSON.stringify(got)}${ok ? "" : ` (expected ${JSON.stringify(expected)})`}`,
  );
}

console.log(`\n${CASES.length - failed} passed, ${failed} failed`);

if (failed > 0) {
  process.exitCode = 1;
}
