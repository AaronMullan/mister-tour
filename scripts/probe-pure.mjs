/**
 * Run every probe CI can run — discovered rather than listed, and gated on what each one needs.
 *
 * `npm run probe:pure`, and it is what CI runs (M2-50).
 *
 * **This exists because the same miss happened three times.** `probe:dates` went onto CI's list
 * because nothing ran it; PR #78's review found `probe:readiness` written and not wired up; and
 * M2-45 added `probe:nights` and never added the line, which PR #87's review found. A probe is
 * green on the author's laptop at the moment it is written, which is exactly when nobody notices
 * that nothing else will ever run it. A fourth line in `ci.yml` would have paid that down again.
 *
 * **What is detected is a CREDENTIAL, which is not the same claim as purity**, and the first draft
 * of this file said "needs neither a database nor a network" over a test for `--env-file`. A probe
 * that reaches a stack or the model gateway loads `.env.local`; a pure one has nothing to load. So
 * the flag is strong evidence and not a proof, and PR #92's review named both directions:
 *
 * - _A credentialed probe written without the flag_ gets classified pure — and fails LOUD rather
 *   than quietly, because `probe-session.ts` calls `.replace()` on an undefined
 *   `NEXT_PUBLIC_SUPABASE_URL` and CI goes red on the TypeError. Verified by that review.
 * - _A probe that loses its flag_ is the expensive one: delete `--env-file-if-exists` from
 *   `probe:eval` and a $0.50-a-pass model call joins the discovered set. So the import of
 *   `probe-session` is read as a SECOND, independent signal — measured when this was written, the
 *   five scripts importing it are exactly the five carrying the flag — and either one is enough to
 *   keep a probe out.
 *
 * **It prints what it skipped and why**, so the remaining quiet failure — a pure probe carrying the
 * env flag out of habit, therefore never run — is visible in the CI log rather than silent. Silence
 * is the whole bug this file is about, so it refuses to be silent about what it did not do.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const scripts = JSON.parse(readFileSync(new URL("package.json", root))).scripts ?? {};

/**
 * A probe's own source, or "" if the command does not name one this can find.
 *
 * **Matched on `scripts/probe-`, not on any script path**, because every probe command also names
 * `./scripts/at-register.mjs` as its `--import` loader and that comes FIRST. The loose pattern read
 * the loader instead, found no `probe-session` import in it, and classified `probe:eval` as pure —
 * caught by running this file's own mutation test rather than by reading it.
 */
function sourceOf(command) {
  const named = command.match(/scripts\/probe-[\w.-]+\.m?[jt]s/)?.[0];

  try {
    return named ? readFileSync(new URL(named, root), "utf8") : "";
  } catch {
    return "";
  }
}

const probes = Object.entries(scripts).filter(
  ([name]) => name.startsWith("probe:") && !name.startsWith("probe:pure"),
);

const classified = probes.map(([name, command]) => {
  const reason = command.includes("--env-file")
    ? "loads credentials"
    : /from "\.\/probe-session"/.test(sourceOf(command))
      ? "imports probe-session"
      : null;

  return { name, reason };
});

const pure = classified.filter(({ reason }) => reason === null);
const skipped = classified.filter(({ reason }) => reason !== null);

console.log(`running ${pure.length}: ${pure.map(({ name }) => name).join(", ")}`);
for (const { name, reason } of skipped) console.log(`skipping ${name} — ${reason}`);
console.log();

/*
 * **Discovery reads `package.json`, so a probe is gated by being REGISTERED and not by being
 * written**, and PR #92's review was right that the PR body claimed the second. A `probe-venue.mts`
 * added with no npm entry runs in no gate — the same miss moved one file over. This is the
 * assertion that closes it, and it costs nothing today: ten files, ten scripts.
 */
const scriptsDir = fileURLToPath(new URL("scripts/", root));
const everySource = readdirSync(scriptsDir)
  .filter((file) => /\.m?[jt]s$/.test(file))
  .map((file) => readFileSync(new URL(`scripts/${file}`, root), "utf8"));

const onDisk = readdirSync(scriptsDir)
  .filter((file) => /^probe-.*\.m?[jt]s$/.test(file) && file !== "probe-pure.mjs")
  // `probe-session.ts` is a helper the credentialed probes IMPORT and nothing runs, so an entry for
  // it would be wrong. Asked as "does anything import this" rather than by extension, which is a
  // fact about the file where `.mts` versus `.ts` is an accident of how it was created.
  .filter((file) => {
    const withoutExtension = file.replace(/\.m?[jt]s$/, "");
    return !everySource.some((source) => source.includes(`./${withoutExtension}"`));
  })
  .filter((file) => !Object.values(scripts).some((command) => command.includes(`scripts/${file}`)));

if (onDisk.length > 0) {
  console.error(
    `::error::probe script(s) with no package.json entry, so nothing runs them: ${onDisk.join(", ")}`,
  );
  process.exitCode = 1;
}

if (pure.length === 0) {
  console.error("::error::no runnable probes found — a bug in this script, not an empty repo");
  process.exit(1);
}

/*
 * Every probe runs even after one fails, because the whole set is under a second and a round that
 * reports one failure of three costs two more rounds. `::group::` and `::error::` are GitHub's own
 * annotations and `ci.yml` already uses the second in the Database job — they put the failing
 * probe's NAME on the PR summary, which is what the four separate steps this replaced gave for free.
 */
const failed = [];

for (const { name } of pure) {
  console.log(`::group::${name}`);
  try {
    execFileSync("npm", ["run", name], { stdio: "inherit" });
  } catch {
    failed.push(name);
  }
  console.log("::endgroup::");
}

if (failed.length > 0) {
  console.error(`::error::${failed.length} probe(s) failed: ${failed.join(", ")}`);
  process.exitCode = 1;
} else if (process.exitCode !== 1) {
  console.log(`${pure.length} probe(s) passed`);
}
