/**
 * The sorter's half of `npm run probe:eval` (M2-81, #84): `npm run probe:eval -- --sort`, with
 * `--runs N` and case ids as for extraction.
 *
 * **It costs money.** The whole set at five runs is 55 calls on `SORT_MODEL`, a small model, and
 * took 31 seconds (measured 2026-12-17); the two cases the code decides without the model make no
 * call at all. UNVERIFIED: what a pass costs, which was not read off the Console's balance. Calls run as the signed-in
 * probe account against its seeded Tour, because `begin_model_call` needs a Tour the caller
 * administers; nothing is read from the Tour and nothing is written but the meter's rows.
 *
 * The verdict per case is the same two rules as extraction's: an outcome in `never` on any run fails
 * the case, and otherwise the expected outcome has to win the majority of answered runs. A run that
 * produced no answer (`no-answer`) is reported and not graded, for the reason `ATTEMPTS_PER_RUN`
 * gives in `probe-eval.mts`: it is not a measurement of the sorter.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { SORT_MODEL, matchAnswer, readingsFor, sortMessage } from "@/lib/tour/sort";

import { SORT_CASES, type Outcome, type SortCase } from "./sort-cases";
import { seededTourId, signedInClient } from "./probe-session";

const BETWEEN_CALLS_MS = 1_000;
const CONCURRENT_CASES = 4;
const CALL_TIMEOUT_MS = 30_000;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * On the local stack, take each sort back off the cap after it is made, as the extraction half does
 * (`releaseTheCap` in `probe-eval.mts`): the rows and their token counts stay, the Person goes.
 * Local only, by the URL.
 */
const capReleaser: SupabaseClient<Database> | null =
  /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/.test(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
  )
    ? createClient<Database>(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SECRET_KEY!,
        { auth: { autoRefreshToken: false, persistSession: false } },
      )
    : null;

async function releaseTheCap(tourId: string, since: string): Promise<void> {
  if (!capReleaser) return;
  const { error } = await capReleaser
    .from("model_call")
    .update({ person_id: null })
    .eq("tour_id", tourId)
    .eq("purpose", "sort")
    // Finished rows only. Cases run four at a time, so another case's call can be between
    // `beginModelCall` and `finishModelCall`, and `finish_model_call` finds a row only while it is
    // still the caller's. Releasing it early left 162 of 264 rows `started` with no tokens (PR #86's
    // review, counted on the local stack). Each case releases after its own call has finished.
    .neq("status", "started")
    .gte("created_at", since);
  if (error) console.error("[eval:sort] could not take a call back off the cap", error.message);
}

type Run = {
  outcome: Outcome | "no-answer";
  adds: boolean | null;
  called: boolean;
  ms: number | null;
  because: string | null;
  served: string | null;
};

async function runOnce(
  supabase: SupabaseClient<Database>,
  tourId: string,
  probe: SortCase,
): Promise<Run> {
  const signal = AbortSignal.timeout(CALL_TIMEOUT_MS);

  if (probe.kind === "sort") {
    const sorted = await sortMessage(supabase, {
      tourId,
      message: probe.message,
      card: probe.card,
      others: probe.others ?? [],
      signal,
    });

    return {
      outcome: "act" in sorted ? sorted.act : sorted.why === "no-answer" ? "no-answer" : "ask",
      adds: null,
      called: sorted.called,
      ms: sorted.call?.ms ?? null,
      because: "act" in sorted ? sorted.because : `${sorted.why}: ${sorted.because ?? ""}`,
      served: sorted.call?.served
        ? `${sorted.call.served.provider} on ${sorted.call.served.credentialType}`
        : null,
    };
  }

  const matched = await matchAnswer(supabase, {
    tourId,
    message: probe.message,
    card: probe.card,
    // What the app offers, from the same function (`matchReply` in `src/app/chat/actions.ts`).
    offered: readingsFor(probe.message, probe.card !== null),
    reply: probe.reply,
    signal,
  });

  return {
    outcome:
      matched.reading ??
      (matched.call === null || matched.because === null ? "no-answer" : "neither"),
    adds: matched.adds,
    called: matched.call !== null,
    ms: matched.call?.ms ?? null,
    because: matched.because,
    served: matched.call?.served
      ? `${matched.call.served.provider} on ${matched.call.served.credentialType}`
      : null,
  };
}

/** Whether one answered run is the outcome the case expects. */
function right(probe: SortCase, run: Run): boolean {
  if (run.outcome !== probe.expect) return false;
  if (probe.kind === "sort" && probe.free) return !run.called;
  if (probe.kind === "answer" && probe.adds !== undefined) return run.adds === probe.adds;
  return true;
}

export async function evalSort(runs: number, only: string[]): Promise<void> {
  const unknown = only.filter((id) => !SORT_CASES.some((probe) => probe.id === id));
  if (unknown.length > 0) {
    throw new Error(
      `no sort case named ${unknown.join(", ")} — the ids are ${SORT_CASES.map((c) => c.id).join(", ")}`,
    );
  }

  const chosen = only.length === 0 ? SORT_CASES : SORT_CASES.filter((c) => only.includes(c.id));
  const supabase = await signedInClient();
  const tourId = await seededTourId(supabase);
  const since = new Date().toISOString();

  console.log(`${chosen.length} sort case(s) × ${runs} run(s) on ${SORT_MODEL}\n`);

  let calls = 0;
  const wronglyServed: string[] = [];

  /*
   * Cases run four at a time and each case's runs one after another, so a five-run pass takes about
   * a minute rather than five. A case's lines are printed together when it finishes. Four is far
   * below anything the gateway has refused here; the 429s in AGENTS.md were a model the gateway
   * would not serve at all, not a rate.
   */
  async function runCase(probe: SortCase): Promise<{ id: string; ok: boolean; line: string }> {
    const lines = [
      `${probe.id}  (expects ${probe.expect}${probe.never.length ? `, never ${probe.never.join("/")}` : ""})`,
    ];
    let graded = 0;
    let rightRuns = 0;
    const broke: string[] = [];

    for (let run = 0; run < runs; run += 1) {
      if (run > 0) await pause(BETWEEN_CALLS_MS);
      const result = await runOnce(supabase, tourId, probe);
      if (result.called) calls += 1;
      await releaseTheCap(tourId, since);

      if (result.served && result.served !== "anthropic on byok") {
        wronglyServed.push(`${probe.id} run ${run + 1}: ${result.served}`);
      }

      if (result.outcome === "no-answer") {
        lines.push(`  run ${run + 1}  NO ANSWER`);
        continue;
      }

      graded += 1;
      const ok = right(probe, result);
      if (ok) rightRuns += 1;
      if (probe.never.includes(result.outcome)) broke.push(`run ${run + 1}: ${result.outcome}`);

      lines.push(
        `  run ${run + 1}  ${ok ? "pass" : "FAIL"}  ${result.outcome}` +
          `${result.adds === null ? "" : ` adds=${result.adds}`}` +
          `${result.called ? `  ${result.ms}ms` : "  (no call)"}  ${result.because ?? ""}`.slice(
            0,
            160,
          ),
      );
    }

    console.log(`${lines.join("\n")}\n`);

    return {
      id: probe.id,
      ok: broke.length === 0 && graded > 0 && rightRuns * 2 > graded,
      line:
        `${rightRuns} of ${graded} right` +
        (broke.length ? `; NEVER broken on ${broke.join(", ")}` : "") +
        (graded < runs ? `; ${runs - graded} unanswered` : ""),
    };
  }

  const verdicts: { id: string; ok: boolean; line: string }[] = new Array(chosen.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENT_CASES, chosen.length) }, async () => {
      while (next < chosen.length) {
        const index = next++;
        verdicts[index] = await runCase(chosen[index]);
      }
    }),
  );

  console.log("summary");
  for (const verdict of verdicts) {
    console.log(`${verdict.ok ? "  ok  " : "  --  "}${verdict.id.padEnd(34)} ${verdict.line}`);
  }
  console.log(`\n${calls} model call(s)`);

  if (wronglyServed.length > 0) {
    console.log(`\nNOT served on the plan's BYOK key:\n  ${wronglyServed.join("\n  ")}`);
  }

  if (verdicts.some((verdict) => !verdict.ok) || wronglyServed.length > 0) process.exitCode = 1;
}
