import type { LanguageModelUsage } from "ai";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import type { ModelCallPurpose, ModelCallStatus } from "@/lib/supabase/types";

/**
 * Reserving and finishing a model call, which is how the per-Person daily cap is enforced (M2-66).
 *
 * The cap is in the database: `begin_model_call` counts the caller's last 24 hours and writes a
 * `started` row under one lock, and the gateway is not called without the id it returns. Everything
 * about why it is shaped that way is in `20261216120001_model_call_cap.sql`. This file holds the two
 * calls and the one error a screen has to tell apart from every other failure.
 *
 * A plain module, not `server-only`, for the reason `extract.ts` is one: `npm run probe:eval` imports
 * the extraction, and this comes with it.
 */

/**
 * Whose cap was reached: the caller's own (M2-66), or the one every Sandbox shares (M3-09,
 * ADR 0007). Both are `PT429` with the same detail and hint, and the database's message is what
 * tells them apart. These are its two messages word for word; `supabase/tests/rls.sql` asserts the
 * Sandboxes' one, and `npm run probe:cap` fails if the caller's own stops arriving as written.
 */
const CAP_MESSAGES = {
  "Model call cap reached": "person",
  "Sandbox model call cap reached": "sandboxes",
} as const;

export type ModelCallCap = (typeof CAP_MESSAGES)[keyof typeof CAP_MESSAGES];

/**
 * The caller has started as many calls in the last 24 hours as they may, or every Sandbox together
 * has. Not a failure of the call: no call was made and nothing was billed, so the screen says when
 * they can go again instead of "try again".
 */
export class ModelCallCapReached extends Error {
  /** How many calls in 24 hours, as the database counted it. */
  readonly cap: number;
  /** When one of them ages out of the window, so the next call would be admitted. */
  readonly freesAt: Date;
  /** The caller's own cap, or the Sandboxes' shared one. */
  readonly whose: ModelCallCap;

  // Fields declared and assigned rather than constructor parameter properties, which Node's type
  // stripping refuses (`ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`), and `npm run probe:cap` imports this.
  constructor(cap: number, freesAt: Date, whose: ModelCallCap) {
    super(`[model-call] ${whose} cap of ${cap} reached; frees at ${freesAt.toISOString()}`);
    this.name = "ModelCallCapReached";
    this.cap = cap;
    this.freesAt = freesAt;
    this.whose = whose;
  }
}

/**
 * Reserve one call against the signed-in Person's cap, and return the id that finishes it.
 *
 * Throws on anything other than a reservation, and it must. A call made without a row is a call the
 * cap never counted, which is what M2-66 exists to rule out. So a reservation that fails for any
 * reason, a dropped connection included, means no call. It does not mean a call with no record.
 *
 * `PT429` is the code the function raises at the cap: its detail is when a call frees up and its
 * hint is the cap. Measured against the local stack through supabase-js, which hands back `code`,
 * `details` and `hint` as the function set them.
 */
export async function beginModelCall(
  supabase: SupabaseClient<Database>,
  {
    tourId,
    purpose,
    model,
    sourceId,
  }: { tourId: string; purpose: ModelCallPurpose; model: string; sourceId: string | null },
): Promise<string> {
  const { data, error } = await supabase.rpc("begin_model_call", {
    p_tour_id: tourId,
    p_purpose: purpose,
    p_model: model,
    p_source_id: sourceId ?? undefined,
  });

  if (error) {
    if (error.code === "PT429" && Object.hasOwn(CAP_MESSAGES, error.message)) {
      const cap = Number(error.hint);
      const freesAt = new Date(error.details ?? "");
      const whose = CAP_MESSAGES[error.message as keyof typeof CAP_MESSAGES];

      if (Number.isInteger(cap) && !Number.isNaN(freesAt.getTime())) {
        throw new ModelCallCapReached(cap, freesAt, whose);
      }
    }

    throw new Error(`[model-call] could not reserve a call: ${error.code} ${error.message}`);
  }

  if (typeof data !== "string") {
    throw new Error("[model-call] reserving a call returned no id");
  }

  return data;
}

/**
 * Record how a reserved call ended and what it cost, and never fail because of it (M2-11).
 *
 * Best-effort, as the insert it replaces was: the meter is bookkeeping and the Changeset is the
 * work, so losing this write must not lose an extraction somebody is waiting on. What changed is that
 * a lost write no longer loses the row. The `started` row is already there and still counts against
 * the cap. It is only missing what the call cost.
 */
export async function finishModelCall(
  supabase: SupabaseClient<Database>,
  callId: string,
  {
    status,
    usage,
    latencyMs,
    changesetId,
  }: {
    status: Exclude<ModelCallStatus, "started">;
    usage: LanguageModelUsage | undefined;
    latencyMs: number;
    changesetId: string | null;
  },
): Promise<void> {
  try {
    // Left `undefined`, never `?? 0`. Each field of `LanguageModelUsage` is `number | undefined`
    // because what a provider reports is the provider's business. An undefined key is dropped from
    // the request body, so the function's `default null` applies. A zero written where the gateway
    // said nothing is a figure somebody would later have to explain.
    const { error } = await supabase.rpc("finish_model_call", {
      p_call: callId,
      p_status: status,
      p_latency_ms: latencyMs,
      p_changeset_id: changesetId ?? undefined,
      p_input_tokens: usage?.inputTokens,
      p_cache_read_tokens: usage?.inputTokenDetails?.cacheReadTokens,
      p_cache_write_tokens: usage?.inputTokenDetails?.cacheWriteTokens,
      p_output_tokens: usage?.outputTokens,
      p_reasoning_tokens: usage?.outputTokenDetails?.reasoningTokens,
      p_total_tokens: usage?.totalTokens,
    });

    if (error) {
      console.error("[model-call] could not finish the call", callId, error.code, error.message);
    }
  } catch (thrown) {
    // `rpc` resolves with an error rather than throwing for anything PostgREST answered, but a
    // socket that dies throws. This is awaited in a `finally` in `extractChangeset`, where a throw
    // would replace the error the caller was about to get.
    console.error("[model-call] could not finish the call", callId, thrown);
  }
}
