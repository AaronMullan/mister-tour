import type { LanguageModelUsage } from "ai";
import { NoObjectGeneratedError, NoOutputGeneratedError, Output, generateText } from "ai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { Database } from "@/lib/supabase/database.types";
import type { ModelCallStatus } from "@/lib/supabase/types";
import { EXTRACTION_ROUTING, type ServedBy, servedBy } from "@/lib/tour/extract";
import { ModelCallCapReached, beginModelCall, finishModelCall } from "@/lib/tour/model-call";

/**
 * Sorting what a tour admin types into the Thread (M2-81, #84; docs/adr/0008).
 *
 * A typed message is a new Source or a Correction to the pending card named above the input, and a
 * question once the second slice of M2-68 (#35) teaches the sorter one; the first slice built
 * questions for somebody who is not a tour admin, whose message is never sorted (`question.ts`). A model call sorts it, and when it is unsure the app
 * asks the reader before anything is extracted. This file is the sorting and nothing else: it
 * writes nothing to the Thread and starts no extraction. `/chat` starts using it with M2-64 (#31),
 * the first task in which a Correction does something (owner's decision, 2026-12-17), so a reading
 * of `correction` has somewhere to go.
 *
 * **Three decisions are code, not the model's**, because ADR 0008 cites the evidence that a model's
 * own sense of ambiguity is not enough (CLAMBER):
 *
 * - With no card pending there is nothing to correct, so the message is a new Source and no call is
 *   made. Until #35's second slice that is the only other reading.
 * - A message ending in a question mark while a card is pending is asked about, whatever the model
 *   would say, and no call is made for it either.
 * - Which card a Correction revises is the reader's, named above the input. The model only says
 *   whether the message corrects THAT card; one that reads as aimed at another pending card is
 *   asked about rather than redirected.
 *
 * A plain module, not `server-only`, for the reason `extract.ts` is one: `npm run probe:eval -- --sort`
 * imports it.
 */

/**
 * A small model, because this runs before every message typed with a card pending and the reader
 * waits for it before anything else happens. Its job is a choice among four labels, not a reading
 * of a whole advance. The labelled cases in `npm run probe:eval -- --sort` are what say it is good
 * enough, and they are run against this constant.
 */
export const SORT_MODEL = "anthropic/claude-haiku-5.5";

/** What an admin's typed message can be, until #35's second slice adds `question`. */
export type Reading = "source" | "correction";

/** Every reading, in the order a clarifying question offers them. */
export const READINGS: readonly Reading[] = ["source", "correction"];

/**
 * A pending card as the sorter is shown it. The same three things the reader sees on the card in
 * the Thread (`ThreadCard` in `src/lib/tour/thread.ts`), and nothing from the Tour: the question is
 * what the reader meant, and the card is what they are looking at.
 */
export type SortCard = {
  /** The filename or subject, for a file Source. */
  label: string | null;
  /** The opening of a text Source. */
  preview: string | null;
  /** "2 Events · 1 Day". */
  summary: string;
};

/** Why a message is asked about instead of acted on. */
export type AskWhy =
  /** It ends in a question mark while a card is pending (forced, ADR 0008). */
  | "question-mark"
  /** The model could not tell, or thought it asked for information. */
  | "unsure"
  /** The model read it as aimed at a pending card other than the one named. */
  | "other-card"
  /** The sorting call failed. Asking costs a tap; a guess could rewrite a proposal. */
  | "no-answer";

export type Sorting =
  | { act: Reading; called: boolean; because: string | null }
  | { ask: readonly Reading[]; why: AskWhy; called: boolean; because: string | null };

/**
 * How many typed answers to one clarifying question are matched, each a model call. After the
 * first that matches none of the readings the question is asked again; after the second the
 * buttons are the only way on, and nothing more is spent sorting that message. So one message
 * costs at most three sorting calls: the sort and two matches. Settled here, as #84 asked.
 */
export const TYPED_ANSWERS_PER_QUESTION = 2;

/** After `typed` answers that matched nothing: ask again in words, or offer only the buttons. */
export function afterUnmatched(typed: number): "ask-again" | "buttons-only" {
  return typed < TYPED_ANSWERS_PER_QUESTION ? "ask-again" : "buttons-only";
}

/**
 * The decisions made without a call, or null when the model has to be asked.
 *
 * The question mark is read after trailing whitespace and closing quotes or brackets, so `"…on the
 * 4th?"` and `(soundcheck on the 4th?)` are both questions. A question mark inside the message is
 * not: "the 4th? no, the 5th" is a Correction thinking aloud, and the model reads it.
 */
export function sortWithoutModel(message: string, card: SortCard | null): Sorting | null {
  if (card === null) return { act: "source", called: false, because: null };

  if (/\?["'”’)\]\s]*$/.test(message)) {
    return { ask: READINGS, why: "question-mark", called: false, because: null };
  }

  return null;
}

const SORTED = z.object({
  // First, so the label is chosen after the sentence that justifies it.
  because: z.string().describe("One sentence: what the message does, and to what"),
  reading: z.enum(["correction", "source", "other_card", "unsure"]),
});

const MATCHED = z.object({
  because: z.string().describe("One sentence: which reading the reply picks, and how you can tell"),
  reading: z.enum(["source", "correction", "neither"]),
  adds: z
    .boolean()
    .describe("True when the reply carries a change of its own beyond picking a reading"),
});

/** The model's answer, mapped onto what the app does. Exported for `npm run probe:sort`. */
export function decide(answer: z.infer<typeof SORTED>): Sorting {
  switch (answer.reading) {
    case "correction":
    case "source":
      return { act: answer.reading, called: true, because: answer.because };
    case "other_card":
      return { ask: READINGS, why: "other-card", called: true, because: answer.because };
    case "unsure":
      return { ask: READINGS, why: "unsure", called: true, because: answer.because };
  }
}

const SORT_INSTRUCTIONS = `You sort one message a tour admin typed into the chat of a tour-management app.

Above the chat input sits the PENDING PROPOSAL named below: a set of changes to the tour that the app drafted from something the admin sent earlier, which nobody has approved yet. Answer with one reading:

- correction: the message changes, fixes or removes something THAT pending proposal says. "no, the 5th", "make it three rooms" when the proposal books rooms, "set is 9:30 not 9" when the proposal has a set time.
- source: the message is clearly new: a pasted email or schedule, or an instruction about a different day, place or subject from the pending proposal.
- other_card: the message reads as changing one of the OTHER pending proposals listed, and not the named one. Check the value a message says is wrong ("not 1", "not the Hilton") against every pending proposal: if it is what an OTHER proposal says and not what the named one says, the message is aimed at the other one.
- unsure: you cannot tell whether it is a correction or new. That includes a message that adds something the pending proposal does not mention but that could belong to the same day or show (it names the same day or place, or no day or place at all), since it may be meant for the proposal or as something separate, and a message that asks for information instead of stating a change. A message naming a different day or place from the proposal is new, not unsure.

Answer unsure whenever two readings are both plausible. Reading a message as a correction when it was not rewrites a proposal the admin was about to approve; asking costs them one tap.`;

const MATCH_INSTRUCTIONS = `A tour admin typed a message into the chat of a tour-management app, and the app could not tell what they meant, so it asked them, offering the readings listed. Decide which offered reading their reply picks.

- Answer neither when the reply picks none of them clearly: a different subject, a question back, "not sure", or a reading that was not offered.
- adds is true when the reply carries a change of its own beyond the pick, which the app should apply along with the original message: "no, make it the Marlowe instead" picks correction and adds. "that one", "separate" and "change it" add nothing.`;

/** How a reading is offered to the reader and named to the model. */
export function readingLabel(reading: Reading, card: SortCard): string {
  return reading === "source"
    ? "A new proposal, separate from anything pending"
    : `A change to the pending proposal (${card.summary})`;
}

function describeCard(card: SortCard): string {
  return [
    `Summary: ${card.summary}`,
    card.label ? `File: ${card.label}` : null,
    card.preview ? `It was drafted from: ${card.preview}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

type Call = { served: ServedBy | null; ms: number; usage: LanguageModelUsage | undefined };

/**
 * One reserved, metered, bounded call that answers `schema`, or `null` when it did not answer
 * usably. The cap is the one failure that is thrown: the screen tells the reader when they can go
 * again, as it does for an extraction (M2-66).
 */
async function call<T>(
  supabase: SupabaseClient<Database>,
  tourId: string,
  {
    instructions,
    prompt,
    schema,
    name,
    signal,
  }: {
    instructions: string;
    prompt: string;
    schema: z.ZodType<T>;
    name: string;
    signal?: AbortSignal;
  },
): Promise<{ answer: T | null } & Call> {
  // Throws `ModelCallCapReached` at the cap, and on any other failure to reserve: no row, no call.
  const callId = await beginModelCall(supabase, {
    tourId,
    purpose: "sort",
    model: SORT_MODEL,
    sourceId: null,
  });

  const startedAt = Date.now();
  let status: Exclude<ModelCallStatus, "started"> = "ok";
  let usage: LanguageModelUsage | undefined;
  let served: ServedBy | null = null;
  let answer: T | null = null;

  try {
    const result = await generateText({
      model: SORT_MODEL,
      // Pinned to the provider whose key the plan's credits pay for, as extraction is (M3-10).
      providerOptions: { ...EXTRACTION_ROUTING },
      instructions,
      prompt,
      maxOutputTokens: 400,
      abortSignal: signal,
      output: Output.object({ name, schema }),
    });

    // `usage` before `output`, which is a getter that throws (`extract.ts` has the measurement).
    usage = result.usage;
    served = servedBy(result.providerMetadata);
    answer = result.output;
  } catch (thrown) {
    if (NoObjectGeneratedError.isInstance(thrown)) {
      status = "schema_violation";
      usage = thrown.usage ?? usage;
    } else if (NoOutputGeneratedError.isInstance(thrown)) {
      status = "truncated";
    } else {
      status = "error";
    }
    console.error(`[sort] ${name} did not answer`, status, thrown);
  } finally {
    await finishModelCall(supabase, callId, {
      status,
      usage,
      latencyMs: Date.now() - startedAt,
      changesetId: null,
    });
  }

  return { answer, served, usage, ms: Date.now() - startedAt };
}

/**
 * Sort one typed message against the card named above the input.
 *
 * `others` are the other pending cards in the reader's Thread, so the model can say a message is
 * aimed at one of them. It never picks one: that reading is asked about (ADR 0008).
 */
export async function sortMessage(
  supabase: SupabaseClient<Database>,
  {
    tourId,
    message,
    card,
    others,
    signal,
  }: {
    tourId: string;
    message: string;
    card: SortCard | null;
    others: SortCard[];
    signal?: AbortSignal;
  },
): Promise<Sorting & { call: Call | null }> {
  const decided = sortWithoutModel(message, card);
  if (decided) return { ...decided, call: null };

  const prompt = [
    `PENDING PROPOSAL (named above the input)\n${describeCard(card!)}`,
    others.length > 0
      ? `OTHER PENDING PROPOSALS\n${others.map((each, i) => `${i + 1}. ${describeCard(each)}`).join("\n\n")}`
      : "OTHER PENDING PROPOSALS\nNone.",
    `MESSAGE\n${message}`,
  ].join("\n\n");

  try {
    const { answer, ...made } = await call(supabase, tourId, {
      instructions: SORT_INSTRUCTIONS,
      prompt,
      schema: SORTED,
      name: "sorting",
      signal,
    });

    return answer
      ? { ...decide(answer), call: made }
      : { ask: READINGS, why: "no-answer", called: true, because: null, call: made };
  } catch (thrown) {
    if (thrown instanceof ModelCallCapReached) throw thrown;
    // A reservation that failed for any other reason: no call was made, so asking is still right.
    console.error("[sort] could not sort", thrown);
    return { ask: READINGS, why: "no-answer", called: false, because: null, call: null };
  }
}

export type Match = {
  /** The reading the reply picks, or null when it picks none of those offered. */
  reading: Reading | null;
  /** Whether the reply carries a change of its own, to apply along with the message. */
  adds: boolean;
  because: string | null;
  call: Call | null;
};

/**
 * Match a typed reply to a clarifying question against the readings it offered, and only those.
 * A reading the model names that was not offered is no match, so the bound in `afterUnmatched`
 * decides what happens next rather than a guess.
 */
export async function matchAnswer(
  supabase: SupabaseClient<Database>,
  {
    tourId,
    message,
    card,
    offered,
    reply,
    signal,
  }: {
    tourId: string;
    message: string;
    card: SortCard;
    offered: readonly Reading[];
    reply: string;
    signal?: AbortSignal;
  },
): Promise<Match> {
  const prompt = [
    `THEIR MESSAGE\n${message}`,
    `READINGS OFFERED\n${offered.map((reading) => `- ${reading}: ${readingLabel(reading, card)}`).join("\n")}`,
    `THEIR REPLY\n${reply}`,
  ].join("\n\n");

  try {
    const { answer, ...made } = await call(supabase, tourId, {
      instructions: MATCH_INSTRUCTIONS,
      prompt,
      schema: MATCHED,
      name: "match",
      signal,
    });

    if (!answer) return { reading: null, adds: false, because: null, call: made };

    const reading =
      answer.reading !== "neither" && offered.includes(answer.reading) ? answer.reading : null;

    return { reading, adds: reading !== null && answer.adds, because: answer.because, call: made };
  } catch (thrown) {
    if (thrown instanceof ModelCallCapReached) throw thrown;
    console.error("[sort] could not match a reply", thrown);
    return { reading: null, adds: false, because: null, call: null };
  }
}
