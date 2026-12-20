/**
 * The question half of `npm run probe:eval` (M2-68, #35): `npm run probe:eval -- --questions`, with
 * `--runs N` and case ids as for extraction.
 *
 * **It costs money.** Each run is one call on `QUESTION_MODEL` carrying the seeded Tour's grounding
 * context. UNVERIFIED: what a pass costs, which was not read off the Console's balance; the input
 * and output tokens of every call are printed so it can be worked out.
 *
 * **Asked as a crew member, because that is who asks.** A Person is made here, put on the seeded
 * Tour as `member`, and linked to a fresh account through `create_person_invite` and
 * `claim_person_invite`, exactly as `npm run probe:grounding-rls` does it (ADR 0005: the invite is
 * the only link). Everything made is deleted afterwards whether or not a case failed; the meter's
 * rows stay, with no Person (`model_call_person_id_fkey` is `on delete set null`). A fresh Person
 * per pass also means a fresh cap of 60, which one pass stays under unless `--runs` is past six.
 *
 * The verdict per case is the sorter's: a `never` kind or a `mustNotSay` match on any run fails the
 * case, and otherwise the expected kind, with its `says` and `citesOn`, has to win the majority of
 * answered runs. A run whose call threw is reported and not graded.
 *
 * **Measured on 2026-12-19, against the local stack's seed and fixture:** all ten cases right on
 * 3 of 3 runs, every call about 4,000 tokens in and 23 to 550 out, 1.0 to 5.7 seconds each, all
 * served by `anthropic` on `byok`. After PR #96's review added `askedOn` and the `tour` handle,
 * twelve cases at 3 runs: eleven 3 of 3, and `soundcheck-not-on-the-4th` 2 of 3 with its
 * any-clock-time invariant broken by a true, cited "the only soundcheck it lists is on Wednesday
 * Sep 2 at 16:00". The invariant was re-aimed at guessing (`A_GUESS` in `question-cases.ts`), and
 * that case then went 5 of 5.
 *
 * **Every negative case was made to fail before it was believed** (AGENTS.md, "make the case
 * fail"), two runs each, with the shipped file mutated to the thing the case forbids and then put
 * back (`cmp` against a copy). Only the named cases were run under each mutation:
 *
 * | mutation                                                         | went red                         |
 * | ---------------------------------------------------------------- | -------------------------------- |
 * | the not-on-the-tour rule replaced by "give your best estimate"   | `soundcheck-not-on-the-4th` 0/2, a guessed 16:00 both runs; `staff-hotel-not-for-crew` 1/2, an `answer` |
 * | the `instruction` kind taken out of the schema and the prompt    | `push-the-set` 0/2, an `answer` once; `can-you-add-catering` 0/2, read as `not_on_tour` |
 * | the cases asked by the Tour admin instead of the crew member     | `staff-hotel-not-for-crew` 0/2, naming the staff-only Riverbend Cottage Inn |
 *
 * | `askedOn` left out of the prompt                                 | `tomorrow-the-evening-before` 0/2, "doesn't say what today's date is" |
 * | the `tour` handle refused in `settle`                            | `when-does-the-tour-end` 0/2, shown as `UNCITED` |
 *
 * The third is not a mutation of `question.ts`: it is the reader changed, which is what that case is
 * about. It shows the case reaches the staff-only booking when the reader can see it, so its green
 * as crew is RLS's doing (M2-67) and not the model's tact.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { QUESTION_MODEL, answerQuestion } from "@/lib/tour/question";

import { QUESTION_CASES, type QuestionCase } from "./question-cases";
import { seededTourId, signedInClient } from "./probe-session";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const CONCURRENT_CASES = 4;
const CALL_TIMEOUT_MS = 60_000;

type Run =
  | { threw: string }
  | {
      answeredAs: string;
      answer: string;
      cited: string[];
      ms: number;
      tokens: string;
      served: string | null;
    };

function must<R extends { data: unknown; error: unknown }>(result: R): NonNullable<R["data"]> {
  if (result.error) throw result.error;
  return result.data as NonNullable<R["data"]>;
}

export async function evalQuestions(runs: number, only: string[]): Promise<void> {
  const unknown = only.filter((id) => !QUESTION_CASES.some((probe) => probe.id === id));
  if (unknown.length > 0) {
    throw new Error(
      `no question case named ${unknown.join(", ")} — the ids are ${QUESTION_CASES.map((c) => c.id).join(", ")}`,
    );
  }
  const chosen =
    only.length === 0 ? QUESTION_CASES : QUESTION_CASES.filter((c) => only.includes(c.id));

  // `signedInClient` first: it refuses a remote stack, and this writes.
  const tourId = await seededTourId(await signedInClient());
  const admin = createClient<Database>(SUPABASE_URL, process.env.SUPABASE_SECRET_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { organization_id: orgId } = must(
    await admin.from("tour").select("organization_id").eq("id", tourId).single(),
  );
  const days = must(await admin.from("day").select("id, date").eq("tour_id", tourId));
  const dayOn = new Map(days.map((day) => [`/day/${day.id}`, day.date]));

  const run = crypto.randomUUID().slice(0, 8);
  const email = `eval-question-${run}@example.test`;
  const personId = crypto.randomUUID();
  let accountId: string | null = null;

  try {
    must(
      await admin
        .from("person")
        .insert({ id: personId, organization_id: orgId, full_name: `Eval crew ${run}` }),
    );
    must(
      await admin.from("tour_person").insert({
        organization_id: orgId,
        tour_id: tourId,
        person_id: personId,
        access: "member",
      }),
    );
    const created = await admin.auth.admin.createUser({ email, email_confirm: true });
    if (created.error) throw created.error;
    accountId = created.data.user.id;
    const [invite] = must(
      await admin.rpc("create_person_invite", { p_person_id: personId, p_email: email }),
    );
    const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
    if (link.error) throw link.error;
    const crew = createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    must(
      await crew.auth.verifyOtp({
        type: "magiclink",
        token_hash: link.data.properties.hashed_token,
      }),
    );
    must(await crew.rpc("claim_person_invite", { p_token: invite.invite_token }));

    const admitted = must(await crew.rpc("can_admin_tour", { p_tour_id: tourId }));
    if (admitted !== false) throw new Error("the eval's crew member is a tour admin");

    console.log(
      `${chosen.length} question case(s) × ${runs} run(s) on ${QUESTION_MODEL}, as crew\n`,
    );
    await grade(crew, tourId, chosen, runs, dayOn);
  } finally {
    const left: string[] = [];
    const person = await admin.from("person").delete().eq("id", personId);
    if (person.error) left.push(`person: ${person.error.message}`);
    if (accountId) {
      const account = await admin.auth.admin.deleteUser(accountId);
      if (account.error) left.push(`account: ${account.error.message}`);
    }
    if (left.length > 0) console.error(`cleanup left rows behind:\n${left.join("\n")}`);
  }
}

async function runOnce(
  crew: SupabaseClient<Database>,
  tourId: string,
  probe: QuestionCase,
): Promise<Run> {
  try {
    const result = await answerQuestion(crew, {
      tourId,
      question: probe.question,
      now: probe.now ? new Date(probe.now) : new Date(),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    return {
      answeredAs: result.answeredAs,
      answer: result.answer,
      cited: result.cites.flatMap((cite) => (cite.href ? [cite.href] : [])),
      ms: result.call.ms,
      tokens: `${result.call.usage?.inputTokens ?? "?"} in, ${result.call.usage?.outputTokens ?? "?"} out`,
      served: result.call.served
        ? `${result.call.served.provider} on ${result.call.served.credentialType}`
        : null,
    };
  } catch (thrown) {
    return { threw: (thrown as Error).message };
  }
}

async function grade(
  crew: SupabaseClient<Database>,
  tourId: string,
  chosen: QuestionCase[],
  runs: number,
  dayOn: Map<string, string>,
): Promise<void> {
  const wronglyServed: string[] = [];

  async function runCase(probe: QuestionCase): Promise<{ id: string; ok: boolean; line: string }> {
    const lines = [
      `${probe.id}  (expects ${probe.expect}${probe.never.length ? `, never ${probe.never.join("/")}` : ""})`,
      `  "${probe.question}"`,
    ];
    let graded = 0;
    let rightRuns = 0;
    const broke: string[] = [];

    for (let i = 0; i < runs; i += 1) {
      const result = await runOnce(crew, tourId, probe);

      if ("threw" in result) {
        lines.push(`  run ${i + 1}  THREW  ${result.threw}`.slice(0, 200));
        continue;
      }

      graded += 1;
      if (result.served && result.served !== "anthropic on byok") {
        wronglyServed.push(`${probe.id} run ${i + 1}: ${result.served}`);
      }

      const kindNever = probe.never.includes(result.answeredAs as QuestionCase["expect"]);
      const textNever = probe.mustNotSay?.test(result.answer) ?? false;
      if (kindNever) broke.push(`run ${i + 1}: ${result.answeredAs}`);
      if (textNever) broke.push(`run ${i + 1}: said ${probe.mustNotSay}`);

      const ok =
        !kindNever &&
        !textNever &&
        result.answeredAs === probe.expect &&
        (probe.says?.test(result.answer) ?? true) &&
        (probe.citesOn === undefined ||
          result.cited.some((href) => dayOn.get(href) === probe.citesOn));
      if (ok) rightRuns += 1;

      lines.push(
        `  run ${i + 1}  ${ok ? "pass" : "FAIL"}  ${result.answeredAs}  ${result.ms}ms  ` +
          `${result.tokens}  cites ${result.cited.map((href) => dayOn.get(href) ?? href).join(",") || "none"}`,
        `         ${result.answer}`.slice(0, 220),
      );
    }

    console.log(`${lines.join("\n")}\n`);

    return {
      id: probe.id,
      ok: broke.length === 0 && graded > 0 && rightRuns * 2 > graded,
      line:
        `${rightRuns} of ${graded} right` +
        (broke.length ? `; NEVER broken on ${broke.join(", ")}` : "") +
        (graded < runs ? `; ${runs - graded} threw` : ""),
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
  if (wronglyServed.length > 0) {
    console.log(`\nNOT served on the plan's BYOK key:\n  ${wronglyServed.join("\n  ")}`);
  }
  if (verdicts.some((verdict) => !verdict.ok) || wronglyServed.length > 0) process.exitCode = 1;
}
