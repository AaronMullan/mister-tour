/**
 * Run the extraction eval set (M2-10) and report what the model does — repeatedly, because once is
 * not a measurement.
 *
 *   npm run probe:eval              # every case, three runs each
 *   npm run probe:eval -- --runs 1  # one run each; reports, and refuses to call it a result
 *   npm run probe:eval -- set-time-moves hotel-word-leak
 *
 * **This costs money, which is why it is a probe and not part of `npm run db:test` or of CI.** Eight
 * cases at three runs is twenty-four calls. Measured at 185,697 input and 3,386 output tokens —
 * **$1.01 before M2-12 and about $0.53 after it**, because a pass keeps one cache entry warm from
 * end to end and reads it on every call. A cold single call is nearer four cents than two. CI has no gateway credential by design
 * (production authenticates by OIDC and the API key is the laptop's — AGENTS.md), and a check that
 * spends on every pull request is a check somebody turns off.
 *
 * It is **not** the only thing here that costs money, which an earlier version of this sentence
 * claimed: `scripts/probe-extract.mts` says "Costs a model call." in its second line and has since
 * M2-04. It is the only one that costs two dozen.
 *
 * **What it exists to make possible is comparing two prompts**, which is the thing M2-04 could not
 * do and said so: its two observations disagreed with each other across a single pair of runs, and
 * "a single call is not evidence about prompt behaviour at all" is the sentence this file is the
 * answer to. So the report is shaped for a before-and-after — pass counts per case out of N, and
 * the token totals beside them, because M2-11 exists precisely so "that prompt change made
 * extraction worse" can be told from "that prompt change made extraction more expensive".
 *
 * **It reads `model_call` back rather than trusting the return value.** `extractChangeset` hands
 * back `usage`, and the row is what M2-11 built to be the record; reading the row is also the only
 * way to see `cache_read_tokens`, which is not on the returned shape and is the number the very
 * next task turns on.
 */
import { NoObjectGeneratedError, NoOutputGeneratedError } from "ai";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { extractChangeset } from "@/lib/tour/extract";
import { groundingRows } from "@/lib/tour/grounding";

import { CASES, FIXTURE, type EvalCase, type EvalResult } from "./eval-cases";
import { seededTourId, signedInClient } from "./probe-session";

/**
 * Every Source this writes wears it, and every earlier run's Sources are swept by it first.
 *
 * Deleting a Source cascades its Changesets and clears `source_id` on anything already written
 * (M2-01) — which is what a repeatable probe wants, and is the delete policy being exercised on the
 * way past. Nothing here approves anything, so nothing is ever written to the tour: an eval that
 * mutated the state it grounds against would give a different answer every run, which is the whole
 * failure it exists to detect.
 */
const LABEL = "eval:";

const DEFAULT_RUNS = 3;

/**
 * A gap between calls, because a full pass is two dozen of them back to back.
 *
 * Measured rather than guessed at, and it is not a guess about the limit either: two consecutive
 * calls during this file's own falsification run both came back
 * `GatewayRateLimitError: No access to this model at this time` after the SDK's two retries, on a
 * gateway that had answered a single call fine a minute earlier. M2-07 hit the same thing from the
 * paste box. So the failure mode is real and this is insurance rather than a cure — the SDK already
 * backs off inside a call, and nothing here retries a case, because a harness that retries until it
 * likes the answer is not measuring anything.
 */
const BETWEEN_CALLS_MS = 2_000;

/**
 * How many times one run may be *attempted* when the call never answered.
 *
 * **This is not retrying until the answer is liked, and the difference is the whole point.** A run
 * that answered is kept whatever it says — a failing assertion is a result and re-rolling it would
 * make this harness a machine for manufacturing green. What is retried is a call that produced no
 * answer at all, which is not a measurement of anything and is the distinction `runOnce` already
 * draws between `broke` and `passed`.
 *
 * It is here because the gateway made it necessary rather than because it seemed prudent. Measured
 * while building this file, against `anthropic/claude-opus-5`, which `EXTRACTION_MODEL` named at the
 * time: **4 answers in 57 probes over 19 minutes**, never two in a row, so a poll before starting
 * said nothing about the call after next. (AGENTS.md quotes 3 in 42 over 14 minutes — the same run,
 * read at the moment it was written up rather than when it was stopped. Nested windows, not two
 * measurements.) **M2-10 changed the model to `opus-4.8` for
 * exactly that reason and this stayed**, because the retry is not a workaround for one bad model —
 * a run that produced no answer is not a measurement whatever refused it, and a harness that
 * reported it as a failing case would blame a prompt for an afternoon on somebody's network. The
 * SDK's own retries sit inside each attempt — **two of them, so three requests**, per `maxRetries`
 * defaulting to 2 in `node_modules/ai/dist/index.d.ts`. This said "three retries", and a reader
 * sizing `ATTEMPTS_PER_RUN` against it would compute twelve gateway requests per run where there
 * are nine.
 */
const ATTEMPTS_PER_RUN = 3;

/** Backoff between attempts at the same run. Longer than `BETWEEN_CALLS_MS`, which is only pacing. */
const RETRY_MS = 15_000;

/**
 * A deadline on one call, for the reason `src/app/chat/actions.ts` has one: a gateway that accepts a
 * request and never answers hangs the caller, and nothing rejects, so no retry ever fires. On a
 * screen that costs somebody eight seconds of staring; here it strands an unattended two-dozen-call
 * pass with most of a dollar already spent. Longer than the Server Function's sixty seconds because
 * nobody is watching this one, and `extractChangeset` takes the signal for exactly these two callers.
 * Raised by review.
 */
const CALL_TIMEOUT_MS = 120_000;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Args = { runs: number; only: string[] };

function readArgs(argv: string[]): Args {
  const only: string[] = [];
  let runs = DEFAULT_RUNS;

  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--runs") {
      const given = Number(argv[i + 1]);
      if (!Number.isInteger(given) || given < 1) {
        throw new Error(`--runs takes a whole number of runs, got ${argv[i + 1]}`);
      }
      runs = given;
      i += 1;
      continue;
    }
    only.push(argv[i]);
  }

  return { runs, only };
}

/**
 * Refuse to run against a database the cases do not describe.
 *
 * ADR 0003: "testing it against an empty database flatters it badly". Every expectation in
 * `eval-cases.ts` names a record `supabase/fixtures/day-sheet.sql` pins, so against a bare seed the
 * set Event does not exist, `set-time-moves` cannot pass however well the model behaves, and the
 * report is confident nonsense that costs about a dollar to produce. This asks the grounding index the same
 * question the cases will and stops before spending anything.
 *
 * It checks the index the model is actually shown rather than querying the tables directly, so a
 * record present in the database but missing from the context — which is the failure M2-03 is about
 * — is caught here too.
 */
async function requireFixture(
  supabase: SupabaseClient<Database>,
  tourId: string,
): Promise<{ days: number; events: number }> {
  const rows = await groundingRows(supabase, tourId);

  // Days hang off the Tour, and every Event, Travel leg and booking hangs off a Day — the shape
  // four queries return, not four top-level lists.
  const days = rows.tour.day ?? [];
  const events = days.flatMap((day) => day.event ?? []);

  const wanted: [string, boolean][] = [
    ["the 2 Sep show Day", days.some((day) => day.id === FIXTURE.showDay)],
    ["the 4 Sep Sonoma Day", days.some((day) => day.id === FIXTURE.sonomaDay)],
    ["the set Event on the 2nd", events.some((event) => event.id === FIXTURE.setEvent)],
    ["catering on the 2nd", events.some((event) => event.id === FIXTURE.cateringEvent)],
    [
      "the Riverbend Cottage Inn",
      rows.accommodations.some((where) => where.id === FIXTURE.riverbendCottageInn),
    ],
    [
      "Dana Whitfield at the Big Sur venue",
      rows.venues.some(
        (venue) =>
          venue.id === FIXTURE.venue &&
          (venue.venue_person ?? []).some((c) => c.person?.id === FIXTURE.danaPerson),
      ),
    ],
  ];

  const missing = wanted.filter(([, there]) => !there).map(([what]) => what);

  if (missing.length > 0) {
    throw new Error(
      `[eval] the grounding context is missing ${missing.join(", ")} — these cases are written ` +
        `against supabase/fixtures/day-sheet.sql, and against a bare seed they measure nothing. ` +
        `Load it:\n\n` +
        `  supabase db reset\n` +
        `  docker exec -i supabase_db_mister-tour psql -U postgres -d postgres ` +
        `-v ON_ERROR_STOP=1 -f - < supabase/fixtures/day-sheet.sql\n\n` +
        `then re-run the invite, because a reset takes the account with it (AGENTS.md).`,
    );
  }

  return { days: days.length, events: events.length };
}

type RunOutcome = {
  /** Which assertions held, in the order the case declares them. */
  held: boolean[];
  passed: boolean;
  usage: { input: number | null; output: number | null; cacheRead: number | null };
  ms: number;
  /**
   * The call never answered — a gateway 429, a dropped connection. Not a result about a prompt, and
   * the only thing worth attempting again.
   */
  broke: string | null;
  /**
   * The model answered and the answer was unusable — it did not match the schema, or it ran past
   * `maxOutputTokens` and stopped mid-sentence.
   *
   * **This used to be counted as `broke` and retried, which was wrong**, and the baseline run is
   * what showed it: `person-already-on-file` produced two `AI_TypeValidationError`s in a row and the
   * harness quietly tried again until one worked, so a model that returns garbage one time in ten
   * would have reported a clean sweep. A schema violation is the model failing at the job — it is a
   * measurement, it counts as a run, and it fails the case, because a proposal nobody can parse is
   * one an approver never sees. Only unreachability is retried.
   *
   * **One class of schema violation stopped arriving here in M2-15**, and the sentence above is why
   * it is worth saying rather than leaving to be noticed. A model that double-encodes its envelope —
   * `{"items": "{\"items\": [ … ]}"}`, whose content is correct — is unwrapped inside
   * `extractChangeset`, so the run succeeds, the case is graded on the proposals and this bucket
   * never sees it. That is not this file going soft: the proposals reaching the approver is exactly
   * what "a proposal nobody can parse" was measuring the absence of. The rate itself is still
   * countable, on `model_call.status = 'repaired'`, which is where it moved to.
   */
  unusable: string | null;
};

async function runOnce(
  supabase: SupabaseClient<Database>,
  tourId: string,
  organizationId: string,
  probe: EvalCase,
): Promise<RunOutcome> {
  const blank = { input: null, output: null, cacheRead: null };

  const source = await supabase
    .from("source")
    .insert({
      organization_id: organizationId,
      tour_id: tourId,
      kind: "text",
      label: `${LABEL} ${probe.id}`,
      content: probe.source,
    })
    .select("id")
    .single();

  if (source.error) {
    return {
      held: [],
      passed: false,
      usage: blank,
      ms: 0,
      broke: source.error.message,
      unusable: null,
    };
  }

  const started = Date.now();
  let result: EvalResult;

  try {
    const extraction = await extractChangeset(supabase, {
      sourceId: source.data.id,
      now: new Date(),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    result = { items: extraction.items, refused: extraction.refused };
  } catch (thrown) {
    /*
     * Three outcomes wearing one exception, and telling them apart is most of what this block is
     * for. A call that did not answer says nothing about a prompt and is retried; a model that
     * answered unusably says a great deal and is not.
     *
     * `extractChangeset` wraps both model-quality failures with `{ cause }`, so the SDK's own
     * classes decide this rather than a match on message text — `NoObjectGeneratedError` for output
     * that missed the schema, `NoOutputGeneratedError` for a call that stopped on `length` before
     * it finished. Both are read off `cause`, and `extract.ts` is the only thing that sets it.
     */
    const cause = thrown instanceof Error ? thrown.cause : undefined;
    const badOutput =
      NoObjectGeneratedError.isInstance(cause) || NoOutputGeneratedError.isInstance(cause);
    const said = thrown instanceof Error ? thrown.message : String(thrown);

    /*
     * **A failure after the model answered must not be retried, and this bucket was retrying it.**
     * `extractChangeset` writes the Changeset once the call has returned, and re-throws a database
     * failure there raw — so a transient PostgREST blip landed in `broke`, cost two more billed
     * calls, and then reported `NO ANSWER` about a model that had answered three times. That is the
     * refused/failed collapse this file congratulates itself on fixing, running the other way, and
     * this one spends money.
     *
     * Matched on the message `writeChangeset` throws rather than on a class, which is the weaker
     * mechanism and is chosen deliberately: the alternative is a typed error in `extract.ts`, and
     * widening that module's contract to suit a probe is a bigger change than the defect. If a
     * second caller ever needs to tell these apart, that is the moment to do it properly.
     */
    const afterTheAnswer = said.startsWith("[extract] could not write changeset");

    return {
      held: [],
      passed: false,
      usage: blank,
      ms: Date.now() - started,
      broke: badOutput || afterTheAnswer ? null : said,
      unusable: badOutput || afterTheAnswer ? said : null,
    };
  }

  const ms = Date.now() - started;

  // The row rather than the return value: `cache_read_tokens` is only here, and it is the number
  // the prompt-cache change is argued from (M2-11 handed that to this task).
  /*
   * `model_call_select_org_admin` gates reading this on ORGANIZATION admin while
   * `model_call_insert_tour_admin` gates writing it on TOUR admin (M2-11, and the two sit apart on
   * purpose). So a `PROBE_EMAIL` who administers the Tour and not the organization writes the meter
   * and cannot read it back — `maybeSingle()` answers `{data: null, error: null}` and every token
   * figure below silently becomes zero. The seeded Person is both, so this is latent; it is said out
   * loud because the symptom is a report full of zeroes rather than an error. Raised by review.
   */
  const call = await supabase
    .from("model_call")
    .select("input_tokens, output_tokens, cache_read_tokens")
    .eq("source_id", source.data.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (call.error) {
    console.error("[eval] could not read the model_call row", call.error.code, call.error.message);
  }

  const held = probe.assertions.map((assertion) => assertion.holds(result));

  return {
    held,
    passed: held.every(Boolean),
    usage: {
      input: call.data?.input_tokens ?? null,
      output: call.data?.output_tokens ?? null,
      cacheRead: call.data?.cache_read_tokens ?? null,
    },
    ms,
    broke: null,
    unusable: null,
  };
}

const TICK = "  ok  ";
const CROSS = "  --  ";

async function main(): Promise<void> {
  const { runs, only } = readArgs(process.argv.slice(2));

  // Every named id has to exist, not merely one of them. `filter` alone only complains when
  // *nothing* matched, so `-- set-time-moves hotel-word-leek` ran one case and reported green about
  // a case that never ran. Raised by review.
  const unknown = only.filter((id) => !CASES.some((probe) => probe.id === id));

  if (unknown.length > 0) {
    throw new Error(
      `no case named ${unknown.join(", ")} — the ids are ${CASES.map((c) => c.id).join(", ")}`,
    );
  }

  const chosen = only.length === 0 ? CASES : CASES.filter((probe) => only.includes(probe.id));

  const supabase = await signedInClient();
  const tourId = await seededTourId(supabase);

  const tour = await supabase.from("tour").select("organization_id").eq("id", tourId).single();
  if (tour.error) throw tour.error;

  const ground = await requireFixture(supabase, tourId);

  const swept = await supabase.from("source").delete().like("label", `${LABEL}%`).select("id");
  if (swept.error) throw swept.error;

  console.log(
    `${chosen.length} case(s) × ${runs} run(s) = ${chosen.length * runs} model calls, ` +
      `against ${ground.days} days and ${ground.events} events` +
      (swept.data.length > 0 ? `, after sweeping ${swept.data.length} earlier eval source(s)` : ""),
  );
  console.log("");

  let calls = 0;
  let unusable = 0;
  let inputTotal = 0;
  let outputTotal = 0;
  let cacheReadTotal = 0;
  /*
   * Counted, because `?? 0` cannot tell a measured zero from a row that was not read — and
   * `recordModelCall`'s own comment is explicit that it writes `?? null` rather than `?? 0` for
   * exactly this reason: "a zero written where the gateway said nothing is a figure somebody would
   * later have to explain". The cache figure is the headline the prompt-cache change will be argued
   * against, so "0 across 48 calls" has to mean 48 calls each said zero. Raised by review.
   */
  let cacheReadKnown = 0;
  let runsAnswered = 0;
  let broken = 0;

  const summary: { probe: EvalCase; passes: number; runsMade: number }[] = [];

  for (const probe of chosen) {
    console.log(`${probe.id}${probe.known ? "   [known gap]" : ""}`);

    let passes = 0;
    let runsMade = 0;

    for (let run = 0; run < runs; run += 1) {
      let outcome: RunOutcome | null = null;

      for (let attempt = 0; attempt < ATTEMPTS_PER_RUN; attempt += 1) {
        if (calls > 0) await pause(attempt === 0 ? BETWEEN_CALLS_MS : RETRY_MS);
        calls += 1;

        outcome = await runOnce(supabase, tourId, tour.data.organization_id, probe);

        // Answered — kept, whatever it says. Only a call that produced nothing is attempted again.
        if (!outcome.broke) break;

        console.log(
          `  run ${run + 1}  attempt ${attempt + 1} never answered — ${outcome.broke.slice(0, 80)}`,
        );
      }

      if (!outcome) throw new Error("unreachable: ATTEMPTS_PER_RUN must be at least 1");

      if (outcome.broke) {
        broken += 1;
        console.log(`  run ${run + 1}  NO ANSWER after ${ATTEMPTS_PER_RUN} attempts`);
        continue;
      }

      runsMade += 1;

      if (outcome.unusable) {
        unusable += 1;
        console.log(
          `  run ${run + 1}  UNUSABLE  ${outcome.ms}ms  ${outcome.unusable.slice(0, 90)}`,
        );
        continue;
      }
      if (outcome.passed) passes += 1;

      inputTotal += outcome.usage.input ?? 0;
      outputTotal += outcome.usage.output ?? 0;
      runsAnswered += 1;
      if (outcome.usage.cacheRead !== null) {
        cacheReadTotal += outcome.usage.cacheRead;
        cacheReadKnown += 1;
      }

      const failed = probe.assertions
        .map((assertion, index) => (outcome.held[index] ? null : assertion.says))
        .filter((says): says is string => says !== null);

      console.log(
        `  run ${run + 1}  ${outcome.passed ? "pass" : "FAIL"}  ${outcome.ms}ms  ` +
          `${outcome.usage.input ?? "?"} in / ${outcome.usage.output ?? "?"} out`,
      );
      for (const says of failed) {
        console.log(`          did not: ${says}`);
      }
    }

    summary.push({ probe, passes, runsMade });
    console.log("");
  }

  /*
   * The verdict, and the two ways it can be wrong on purpose.
   *
   * A case is judged on the majority of the runs that answered, not on any single one — that is the
   * whole reason for running more than once, and without it a 1-in-3 flake reads as a regression.
   * `--runs 1` therefore reports and refuses to conclude: it prints the same lines and exits 0
   * whatever they say, because one call cannot distinguish the two.
   */
  console.log("─".repeat(72));

  let regressions = 0;
  let surprises = 0;
  let unanswered = 0;

  for (const { probe, passes, runsMade } of summary) {
    /*
     * **A case no run answered is not a case that failed**, and the first version of this loop said
     * it was — `passes * 2 > runsMade` is false for 0/0, so a case whose every call was refused by
     * the gateway was reported as "1 case(s) failing" beside the line saying two calls never
     * answered. Found by running it: the falsification run for this file hit a 429 on both calls.
     *
     * The per-run handling already drew this distinction and the verdict threw it away, which is
     * the same collapse `applyChangeset` made between refused and failed (M2-06's triage). A model
     * that could not be reached says nothing about a prompt, and reporting it as a regression is
     * how somebody reverts a good change on a bad afternoon.
     */
    if (runsMade === 0) {
      unanswered += 1;
      console.log(`  ??  ${probe.id.padEnd(26)} no result — every call failed`);
      continue;
    }

    const majority = passes * 2 > runsMade;
    const stable = passes === 0 || passes === runsMade;
    const shape = probe.known ? (majority ? "FIXED?" : "known") : majority ? "pass" : "FAIL";

    console.log(
      `${shape === "pass" || shape === "known" ? TICK : CROSS}${probe.id.padEnd(26)} ` +
        `${passes}/${runsMade}${stable ? "" : "  (unstable — the runs disagree)"}`,
    );

    if (probe.known && majority) {
      surprises += 1;
      console.log(`        this was a known gap and it just passed. Why? ${probe.known}`);
    }
    if (!probe.known && !majority) {
      regressions += 1;
    }
  }

  console.log("");
  console.log(
    `${inputTotal.toLocaleString("en-GB")} input + ${outputTotal.toLocaleString("en-GB")} output ` +
      `tokens, ${cacheReadTotal.toLocaleString("en-GB")} of the input read from cache ` +
      `(reported by ${cacheReadKnown} of ${runsAnswered} answered run(s))`,
  );
  if (broken > 0) {
    console.log(
      `${broken} run(s) gave up after ${ATTEMPTS_PER_RUN} attempts each and are counted in nothing ` +
        `above — up to ${broken * ATTEMPTS_PER_RUN} refused calls, not ${broken}`,
    );
  }
  if (unusable > 0) {
    console.log(
      `${unusable} run(s) answered with output that did not match the schema — counted as runs, ` +
        `and as failures of the case, because a proposal nobody can parse is one nobody sees`,
    );
  }

  /*
   * **The cache is asserted here rather than printed, because a printed number is a claim.**
   *
   * `providerOptions` is typed `Record<string, JSONObject>` all the way down — there is no
   * `@ai-sdk/anthropic` installed to narrow against, deliberately, because the gateway is the
   * provider. So misspelling `anthropic` or `cacheControl` in `extract.ts` compiles, lints, builds,
   * and silently reverts every call to uncached, doubling the bill with nothing red anywhere. So can
   * a prompt edit that moves content across the breakpoint, or a model that is not an Anthropic one.
   *
   * This file already had every number needed to catch that and only printed them, which is the
   * "prefer an assertion to a claim" case in AGENTS.md with the evidence already in hand. Raised by
   * review.
   *
   * **More than one answered run**, because the first call of a cold pass writes the entry and reads
   * nothing — zero reads across a single run is correct rather than broken. It is deliberately not a
   * threshold on how *much* was read: that number moves with the schema and the tour, and a check
   * that guesses at a figure fails on a good day. Any read at all proves the breakpoint survived.
   */
  if (runsAnswered > 1 && cacheReadTotal === 0) {
    console.log("");
    console.log(
      `THE PROMPT CACHE IS NOT WORKING. ${runsAnswered} runs answered and not one token was read ` +
        `from cache — M2-12 put a breakpoint on the system message and this is what says it is ` +
        `still there. Check providerOptions in extract.ts, whether EXTRACTION_MODEL is still an ` +
        `Anthropic model, and whether a prompt edit moved something across the breakpoint.`,
    );
    process.exitCode = 1;
  }

  if (runs === 1) {
    console.log("");
    console.log(
      "--runs 1: reported, not concluded. A model is not deterministic and this repo has the " +
        "measurement to prove it (M2-04) — exiting 0 whatever the lines above say.",
    );
    return;
  }

  if (regressions > 0 || surprises > 0 || unanswered > 0) {
    console.log("");
    console.log(
      `${regressions} case(s) failing, ${surprises} known gap(s) unexpectedly passing, ` +
        `${unanswered} case(s) with no result.`,
    );
    // Non-zero for all three, and they are three different things. A case with no result did not
    // fail — but a run that could not measure what it was asked to measure has not succeeded
    // either, and exiting 0 on it would let an afternoon of 429s read as a clean pass.
    process.exitCode = 1;
  }
}

await main();
