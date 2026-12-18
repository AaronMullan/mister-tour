/**
 * The per-Person daily cap, as the app sees it (M2-66). Run with `npm run probe:cap` against the
 * local stack. It costs nothing, because no model is called.
 *
 * `supabase/tests/rls.sql` asserts the cap in the database. What it cannot reach is the contract
 * between the database and `src/lib/tour/model-call.ts`: that a `PT429` raised in PL/pgSQL comes
 * back through PostgREST and supabase-js with its `details` and `hint` intact, and that a token
 * count left `undefined` is dropped from the request and lands as null and not as zero. Both are
 * things `beginModelCall` and `finishModelCall` rely on, and both are other people's code. So this
 * runs the real module against the real stack.
 *
 * It fills the signed-in Person to one short of the cap with rows written by the secret key,
 * reserves twice, and deletes its own rows afterwards, whether or not a case failed. The account is
 * `signedInClient`'s, which has to be claimed. AGENTS.md, under "Running it locally", says how.
 */
import { createClient } from "@supabase/supabase-js";

import { capReachedMessage } from "@/app/chat/source-state";
import type { Database } from "@/lib/supabase/database.types";
import { ModelCallCapReached, beginModelCall, finishModelCall } from "@/lib/tour/model-call";

import { seededTourId, signedInClient } from "./probe-session";

const FIXTURE_MODEL = "probe-cap";

/**
 * `private.model_call_daily_cap()` for an invited Person, written out rather than read, because
 * `private` is not reachable over PostgREST and because a probe that read the number would agree
 * with any number. 60 since M2-64 (#31); a Sandbox visitor's is 30, which `rls.sql` asserts.
 */
const PERSON_CAP = 60;

const admin = createClient<Database>(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SECRET_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } },
);

let failed = 0;
let passed = 0;

function check(what: string, ok: boolean, answer: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what.padEnd(52)} -> ${answer}`);
  if (ok) passed++;
  else failed++;
}

const session = await signedInClient();
const tourId = await seededTourId(session);

// `private.current_person_id` is not reachable over PostgREST, so the Person is read the way the
// app reads it: the one row this account resolves to. Ordered as `current_person_id` orders.
const { data: user } = await session.auth.getUser();
const { data: me, error: meError } = await admin
  .from("person")
  .select("id, organization_id")
  .eq("auth_user_id", user.user!.id)
  .order("created_at")
  .order("id")
  .limit(1)
  .single();
if (meError) throw meError;

try {
  const { count, error: countError } = await admin
    .from("model_call")
    .select("id", { count: "exact", head: true })
    .eq("person_id", me.id)
    .gt("created_at", new Date(Date.now() - 24 * 3600_000).toISOString());
  if (countError) throw countError;

  const fill = PERSON_CAP - 1 - (count ?? 0);
  if (fill < 0) throw new Error(`this Person already has ${count} calls in the window`);

  // The oldest call already counted, if there is one, is what frees first: the fill below is newer.
  // The check further down assumed an empty window until M2-81, and failed at 22.6 hours on an
  // account holding extractions from an hour and a half before.
  const { data: oldest, error: oldestError } = await admin
    .from("model_call")
    .select("created_at")
    .eq("person_id", me.id)
    .gt("created_at", new Date(Date.now() - 24 * 3600_000).toISOString())
    .order("created_at")
    .limit(1)
    .maybeSingle();
  if (oldestError) throw oldestError;
  const firstCounted = oldest ? new Date(oldest.created_at) : new Date();

  const { error: fillError } = await admin.from("model_call").insert(
    Array.from({ length: fill }, () => ({
      organization_id: me.organization_id,
      tour_id: tourId,
      person_id: me.id,
      purpose: "question" as const,
      status: "ok" as const,
      model: FIXTURE_MODEL,
    })),
  );
  if (fillError) throw fillError;

  // The last call under the cap is reserved, and finished with no usage at all, as a gateway that
  // said nothing would leave it.
  const callId = await beginModelCall(session, {
    tourId,
    purpose: "question",
    model: FIXTURE_MODEL,
    sourceId: null,
  });
  check("the last call under the cap is reserved", typeof callId === "string", callId);

  await finishModelCall(session, callId, {
    status: "error",
    usage: undefined,
    latencyMs: 12,
    changesetId: null,
  });

  const { data: row } = await admin
    .from("model_call")
    .select("status, input_tokens, output_tokens, total_tokens, latency_ms")
    .eq("id", callId)
    .single();
  check(
    "an omitted token count lands as null, not zero",
    row?.status === "error" &&
      row.input_tokens === null &&
      row.output_tokens === null &&
      row.total_tokens === null &&
      row.latency_ms === 12,
    JSON.stringify(row),
  );

  // One past it.
  try {
    const id = await beginModelCall(session, {
      tourId,
      purpose: "question",
      model: FIXTURE_MODEL,
      sourceId: null,
    });
    check("one past the cap is refused as ModelCallCapReached", false, `reserved ${id}`);
  } catch (thrown) {
    const capped = thrown instanceof ModelCallCapReached;
    check(
      "one past the cap is refused as ModelCallCapReached",
      capped,
      capped ? `cap ${thrown.cap}, frees ${thrown.freesAt.toISOString()}` : String(thrown),
    );

    // The message arrives as the function raised it, which is how the two caps are told apart
    // (M3-09). The Sandboxes' cap cannot be reached from here, since the probe's account is not
    // anonymous; `rls.sql` asserts its message in the database.
    check(
      "it is the caller's own cap, not the Sandboxes'",
      capped && thrown.whose === "person",
      capped ? thrown.whose : String(thrown),
    );

    if (capped) {
      // Minutes off the oldest counted call plus a day, so a pre-existing call in the window is the
      // answer rather than a failure. Where the window was empty, that call is the fill, written
      // moments ago.
      const off = Math.abs(thrown.freesAt.getTime() - (firstCounted.getTime() + 24 * 3600_000));
      check(
        "it frees up 24 hours after the oldest counted call",
        thrown.cap === PERSON_CAP && off < 5 * 60_000,
        `${thrown.freesAt.toISOString()}, ${(off / 1000).toFixed(1)}s off`,
      );
    }
  }
} finally {
  const { error } = await admin
    .from("model_call")
    .delete()
    .eq("person_id", me.id)
    .eq("model", FIXTURE_MODEL);
  if (error) console.error("could not clean up the probe's rows", error);
}

// The sentence the reader is shown. Rounded up, so it never promises earlier than the truth.
const now = new Date("2026-12-16T12:00:00Z");
const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
for (const [minutes, wait] of [
  [0.2, "in 1 minute."],
  [59, "in 59 minutes."],
  [60, "in about 1 hour."],
  [61, "in about 2 hours."],
  [23 * 60 + 59, "in about 24 hours."],
] as const) {
  const message = capReachedMessage(PERSON_CAP, at(minutes), now, "person");
  check(`${minutes} minutes reads "${wait}"`, message.endsWith(wait), message);
}

// Whose cap it was is in the sentence, since only one of the two is the reader's own doing.
{
  const own = capReachedMessage(PERSON_CAP, at(90), now, "person");
  const demo = capReachedMessage(60, at(90), now, "sandboxes");
  check(
    "the reader's own cap says it is theirs",
    own.includes(`you've used all ${PERSON_CAP}`),
    own,
  );
  check(
    "the Sandboxes' cap says it is the demo's",
    demo.includes("the demo has used all 60") && demo.endsWith("in about 2 hours."),
    demo,
  );
}

// What became of the message is in the sentence too (M2-64): the sorter can hit the cap before
// anything is written, and a Correction can hit it after its card is. None of them says "reads",
// because a sort reads nothing and counts all the same.
{
  const notSent = capReachedMessage(PERSON_CAP, at(90), now, "person", "not-sent");
  const correction = capReachedMessage(PERSON_CAP, at(90), now, "person", "correction");
  check(
    "a capped sort says the message was not sent",
    notSent.startsWith("Not sent") && notSent.includes("still in the box"),
    notSent,
  );
  check(
    "a capped Correction says it changed nothing",
    correction.includes("in the thread") && correction.includes("changed nothing"),
    correction,
  );
  check(
    "no cap sentence counts reads",
    [notSent, correction, capReachedMessage(60, at(90), now, "sandboxes")].every(
      (each) => !/\breads\b/.test(each),
    ),
    "",
  );
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
