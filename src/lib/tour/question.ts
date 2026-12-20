import type { LanguageModelUsage } from "ai";
import { NoObjectGeneratedError, NoOutputGeneratedError, Output, generateText } from "ai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { Database } from "@/lib/supabase/database.types";
import type { ChangesetTarget, ModelCallStatus } from "@/lib/supabase/types";
import { CHANGESET_TARGETS } from "@/lib/supabase/types";
import {
  calendarDateIn,
  dayAndMonthLabel,
  parseCalendarDate,
  weekdayLabel,
} from "@/lib/tour/dates";
import {
  EXTRACTION_ROUTING,
  type ServedBy,
  requireSessionClient,
  servedBy,
} from "@/lib/tour/extract";
import {
  type GroundingIndex,
  type GroundingRows,
  groundingContext,
  groundingRows,
} from "@/lib/tour/grounding";
import { beginModelCall, finishModelCall } from "@/lib/tour/model-call";

/**
 * Answering a question about the Tour in the Thread (M2-68, #35; docs/adr/0006).
 *
 * Anybody on the Tour may ask ("what time is soundcheck on the 2nd?"). The answer is read off the
 * same grounding context extraction reads (`src/lib/tour/grounding.ts`), built with the asker's own
 * session, so it holds what the asker can already see and nothing more. `npm run
 * probe:grounding-rls` measured that for a crew member of the seeded Tour (M2-67), which is the
 * proof this task waited on. The answer names the record each fact came from, and says "not on the
 * tour" rather than guessing.
 *
 * **Read-only by the code path, not by the prompt** (ADR 0006). Nothing this file calls can write to
 * the Tour. It reads the grounding through RLS, makes one `generateText` call with no `tools`, and
 * writes only the meter's row (`begin_model_call` and `finish_model_call`). What comes back is a
 * kind, a sentence and a list of handles, and nothing here or in `src/app/chat/actions.ts` turns any
 * of those into a write: the one write after it is the question's own row in the asker's Thread. A
 * model told "push the set to 9:15" can only answer with text. Checked by reading every call in
 * this file and in `askQuestion`, not by a test; the grep is `supabase\.\(from\|rpc\)` over both.
 *
 * **An instruction from somebody who is not a tour admin is recognised here** (ADR 0008, last
 * consequence). Their message is never sorted, so this call is the only place that can tell "push
 * the set to 9:15" from a question, and it answers "only a tour admin can change the tour".
 *
 * **Who asks.** Anybody on the Tour. Somebody who is not a tour admin asks in a box of their own;
 * a tour admin's message is sorted (ADR 0008), and reaches here when it is read as a question
 * (#35's second slice). Nothing in this file depends on who asks; it answers from whatever the
 * policies hand the asker's session. The one difference is the sentence an instruction gets, which
 * `src/app/chat/actions.ts` swaps for `CHANGE_NOT_QUESTION` when the asker is an admin.
 *
 * A plain module, not `server-only`, for the reason `extract.ts` is one: `npm run probe:eval --
 * --questions` imports it.
 */

/**
 * A mid-sized model. The job is reading a context of a few thousand tokens and repeating a value out
 * of it exactly, which is more than the sorter's choice among labels and much less than extraction's
 * proposals. The labelled cases in `npm run probe:eval -- --questions` are run against this constant
 * and are what say it is good enough.
 */
export const QUESTION_MODEL = "anthropic/claude-sonnet-5.5";

/** Which of the three replies an answer is. The values are `thread_message.answered_as`'s. */
export type AnsweredAs = "answer" | "not_on_tour" | "instruction";

/** A record an answer came from, as the Thread shows it: a label, and a link where there is one. */
export type Cite = { label: string; href: string | null };

/** What `askQuestion` writes to the Thread. */
export type Answer = { answeredAs: AnsweredAs; answer: string; cites: Cite[] };

/** The reply to an instruction. Fixed, so it says the same thing however the model put it. */
export const ONLY_AN_ADMIN =
  "Only a tour admin can change the tour. Ask whoever set it up — this can only answer questions " +
  "about it.";

/**
 * The reply to an instruction from a tour admin, which they read as a question or the sorter did.
 * Telling an admin that only an admin can change the tour would be false, so this says what happened
 * and how to make it a proposal: the box says how it read a message before it acts, with the other
 * readings beside it (`src/app/chat/source-box.tsx`), or asks which it is.
 */
export const CHANGE_NOT_QUESTION =
  "That reads as a change to the tour, not a question, so nothing was answered and nothing " +
  "changed. To make it a proposal, send it again and say it\u2019s new when it asks or says how it " +
  "read it.";

/**
 * An answer the model gave without naming a record this context holds. Said as not on the tour,
 * because an answer that names no record is one nobody can check, which is the guess this is for
 * refusing.
 */
export const UNCITED =
  "Couldn't find that on the tour — nothing on it answers the question, so this won't guess.";

const ANSWERED = z.object({
  // First, so the records are found before the kind is chosen and the sentence is written.
  facts: z
    .array(
      z.object({
        handle: z.string().describe("The record's handle exactly as written, such as `event/4`"),
        says: z.string().describe("What that record says that answers the question"),
      }),
    )
    .describe(
      "Each record the answer uses. Empty for not_on_tour with nothing close, and for instruction",
    ),
  kind: z.enum(["answer", "not_on_tour", "instruction"]),
  answer: z.string().describe("One to three plain sentences. Empty for instruction"),
});

export type Answered = z.infer<typeof ANSWERED>;

const INSTRUCTIONS = `You answer one question that somebody on a music tour typed into the tour's app. Below is TOUR: everything the app holds about the tour that this person may see. Answer from it and from nothing else.

Reply with one kind:

- answer: records in TOUR answer the question. In facts, list each record you used by its handle exactly as written, with what it says. Then write answer: one to three plain sentences saying only what those records say. Give a time exactly as the record has it, as the local time at that place, with the day it is on.
- not_on_tour: TOUR does not say. Never guess, estimate, or fill in what is usual for a show. In answer, say plainly that the tour doesn't have it. If a record has something close (the day is there but has no soundcheck time on it), you may say what it does have, listing that record in facts.
- instruction: the message asks for a change to the tour rather than for information: "push the set to 9:15", "add a hotel on the 3rd", "cancel the phoner". Leave facts empty and answer empty. A question about whether something could change, or who to ask, is still a question.

The facts at the top of TOUR (the act, the tour's name, its start and end dates, how many days) have no handle of their own: cite them with the handle \`tour\`.

Read "today", "tomorrow" and a weekday from ASKED ON below, not from the heading in TOUR, whose sentence about a Source is for another kind of request and does not apply here. A date with no month is in the tour's dates.`;

/**
 * The model's reply, settled into what the Thread shows. Pure, so `npm run probe:question` can run
 * it with no model and no database.
 *
 * **A handle is checked, not trusted.** Each one is resolved against the index the context was built
 * with, exactly as extraction resolves a proposal's (`resolveProposals`), and one that names nothing
 * there is dropped. **An answer left naming no record is not shown as an answer**: it becomes
 * not-on-the-tour, with `UNCITED` as its sentence, so every answer on screen names at least one
 * record that exists. A not-on-the-tour reply keeps the model's sentence, which may say what the
 * tour does have, and the records it cited for that.
 */
export function settle(answered: Answered, rows: GroundingRows, index: GroundingIndex): Answer {
  if (answered.kind === "instruction") {
    return { answeredAs: "instruction", answer: ONLY_AN_ADMIN, cites: [] };
  }

  const cites: Cite[] = [];
  const seen = new Set<string>();

  for (const fact of answered.facts) {
    if (cites.length >= MAX_CITES) break;

    /*
     * The heading's facts — act, tour name, dates, Day count — have no row handle, so they are
     * cited as `tour` (PR #96's review). Without it a correct "when does the tour end?" could cite
     * nothing and was shown as not on the tour.
     */
    if (fact.handle.trim() === "tour") {
      if (seen.has("tour")) continue;
      seen.add("tour");
      cites.push({ label: rows.tour.name, href: null });
      continue;
    }

    const found = resolveAny(fact.handle, index);
    if (!found || seen.has(`${found.target}/${found.id}`)) continue;
    seen.add(`${found.target}/${found.id}`);
    cites.push(citeOf(rows, index, found.target, found.id));
  }

  // Clamped to `thread_message_answer_length`, so a long answer is cut rather than refused after
  // it was paid for (PR #96's review).
  const sentence = clamp(answered.answer.trim(), MAX_ANSWER_CHARACTERS);

  if (answered.kind === "answer" && (cites.length === 0 || sentence === "")) {
    return { answeredAs: "not_on_tour", answer: UNCITED, cites: [] };
  }

  return {
    answeredAs: answered.kind,
    answer: sentence === "" ? UNCITED : sentence,
    cites,
  };
}

/** `thread_message_answer_length`'s ceiling. */
const MAX_ANSWER_CHARACTERS = 4_000;

/** `thread_message_cites_bounded`'s ceiling. An answer naming more records than this is not one. */
const MAX_CITES = 20;

function clamp(text: string, most: number): string {
  return text.length <= most ? text : `${text.slice(0, most - 1).trimEnd()}…`;
}

/**
 * The date the question is asked on, for "today" and "tomorrow" (PR #96's review).
 *
 * The grounding heading names today only when a Day on the Tour is today; otherwise it gives a UTC
 * instant and a sentence written for extraction, telling the model to resolve a Source's relative
 * dates against the tour's dates. Neither is right for "what's on tomorrow?" asked the evening
 * before the run starts: the UTC date is already the next day in California. So this names the
 * date where the tour is — in the zone of the next Day if the run has not reached today, otherwise
 * the last — which is where the person asking is, being on it. During the run the heading's own
 * `today` already answers, and this agrees with it.
 */
export function askedOn(rows: GroundingRows, now: Date): string {
  const days = [...rows.tour.day].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const next = days.find((day) => day.date >= calendarDateIn(day.timezone, now));
  const zone = (next ?? days.at(-1))?.timezone;

  if (!zone) return "# asked on\n\nUnknown: this tour has no Days.";

  const date = calendarDateIn(zone, now);
  const parsed = parseCalendarDate(date);

  return `# asked on\n\n${parsed ? `${weekdayLabel(parsed)} ` : ""}${date}, in ${zone}.`;
}

/** The target a handle names, read off its prefix and confirmed by the index. */
function resolveAny(
  handle: string,
  index: GroundingIndex,
): { target: ChangesetTarget; id: string } | null {
  const prefix = handle.trim().split("/")[0];
  const target = CHANGESET_TARGETS.find((each) => each === prefix);
  if (!target) return null;
  const id = index.resolve(handle, target);
  return id === null ? null : { target, id };
}

/**
 * How a cited record is named in the Thread, and where it links. Labelled now, from the rows the
 * answer was read from, so the card says what the record said when it answered; a record changed
 * later is a different answer, which asking again gives.
 *
 * Anything on a Day links to that Day's sheet, which is where a crew member reads it. The library
 * records — a Venue, an Accommodation, a Person — have no screen of their own a crew member can open,
 * so they are named and not linked.
 */
function citeOf(
  rows: GroundingRows,
  index: GroundingIndex,
  target: ChangesetTarget,
  id: string,
): Cite {
  const days = rows.tour.day;
  const onDay = target === "day" ? id : [...index.daysOf(target, id)][0];
  const day = days.find((each) => each.id === onDay);
  const href = day ? `/day/${day.id}` : null;
  const when = day ? dateLabel(day.date) : null;
  const at = (what: string) => ({ label: when ? `${what}, ${when}` : what, href });

  switch (target) {
    case "day":
      return at("Day Sheet");
    case "event": {
      const event = days.flatMap((each) => each.event).find((each) => each.id === id);
      return at(event?.title ?? "Event");
    }
    case "travel": {
      const travel = days.flatMap((each) => each.travel).find((each) => each.id === id);
      return at(travel ? travelLabel(travel) : "Travel");
    }
    case "travel_person": {
      const travel = days
        .flatMap((each) => each.travel)
        .find((each) => each.travel_person.some((seat) => seat.id === id));
      const name = travel?.travel_person.find((seat) => seat.id === id)?.person?.full_name;
      return at(`${name ?? "Somebody"} on the ${travel ? travelLabel(travel) : "Travel"}`);
    }
    case "accommodation_booking": {
      const booking = days
        .flatMap((each) => each.accommodation_booking)
        .find((each) => each.id === id);
      return at(`${accommodationName(rows, booking?.accommodation_id)} booking`);
    }
    case "accommodation_booking_person": {
      const booking = days
        .flatMap((each) => each.accommodation_booking)
        .find((each) => each.accommodation_booking_person.some((room) => room.id === id));
      const name = booking?.accommodation_booking_person.find((room) => room.id === id)?.person
        ?.full_name;
      return at(`${name ?? "Somebody"} at ${accommodationName(rows, booking?.accommodation_id)}`);
    }
    case "venue":
      return { label: rows.venues.find((each) => each.id === id)?.name ?? "Venue", href: null };
    case "venue_person": {
      const venue = rows.venues.find((each) => each.venue_person.some((c) => c.id === id));
      const contact = venue?.venue_person.find((each) => each.id === id);
      const who = contact?.person?.full_name ?? "Contact";
      return { label: venue ? `${who}, ${venue.name}` : who, href: null };
    }
    case "accommodation":
      return { label: accommodationName(rows, id), href: null };
    case "person":
      return {
        label: rows.people.find((each) => each.id === id)?.full_name ?? "Person",
        href: null,
      };
  }
}

function dateLabel(date: string): string | null {
  const parsed = parseCalendarDate(date);
  return parsed ? `${weekdayLabel(parsed)} ${dayAndMonthLabel(parsed)}` : null;
}

function travelLabel(travel: GroundingRows["tour"]["day"][number]["travel"][number]): string {
  const mode = travel.mode.charAt(0).toUpperCase() + travel.mode.slice(1);
  return travel.origin && travel.destination
    ? `${mode}, ${travel.origin} to ${travel.destination}`
    : mode;
}

function accommodationName(rows: GroundingRows, id: string | undefined): string {
  return rows.accommodations.find((each) => each.id === id)?.name ?? "Accommodation";
}

type Call = { served: ServedBy | null; ms: number; usage: LanguageModelUsage | undefined };

/**
 * Answer one question about one Tour, as the signed-in reader `supabase` belongs to.
 *
 * Throws `ModelCallCapReached` at the cap, as every model call does (M2-66), and throws when the
 * grounding cannot be read or the call did not answer usably: there is no partial answer to show,
 * and the caller writes nothing to the Thread on a throw.
 */
export async function answerQuestion(
  supabase: SupabaseClient<Database>,
  {
    tourId,
    question,
    now,
    signal,
  }: { tourId: string; question: string; now: Date; signal?: AbortSignal },
): Promise<Answer & { call: Call; answered: Answered }> {
  // The secret-key client would ground this in every row on the stack (`grounding.ts` says why).
  await requireSessionClient(supabase);

  const rows = await groundingRows(supabase, tourId);
  const context = groundingContext(rows, now);

  // After the reads, as extraction does: a Tour that cannot be grounded costs nothing against the
  // cap. `begin_model_call` admits a question from anybody on the Tour, and only from them.
  const callId = await beginModelCall(supabase, {
    tourId,
    purpose: "question",
    model: QUESTION_MODEL,
    sourceId: null,
  });

  const startedAt = Date.now();
  let status: Exclude<ModelCallStatus, "started"> = "ok";
  let usage: LanguageModelUsage | undefined;
  let served: ServedBy | null = null;
  let answered: Answered | null = null;
  let failure: unknown = null;

  try {
    const result = await generateText({
      model: QUESTION_MODEL,
      // Pinned to the provider whose key the plan's credits pay for, as extraction is (M3-10).
      providerOptions: { ...EXTRACTION_ROUTING },
      instructions: INSTRUCTIONS,
      prompt: `${context.text}\n\n${askedOn(rows, now)}\n\n# question\n\n${question}`,
      maxOutputTokens: 1_000,
      abortSignal: signal,
      output: Output.object({ name: "answer", schema: ANSWERED }),
    });

    // `usage` before `output`, which is a getter that throws (`extract.ts` has the measurement).
    usage = result.usage;
    served = servedBy(result.providerMetadata);
    answered = result.output;
  } catch (thrown) {
    failure = thrown;
    if (NoObjectGeneratedError.isInstance(thrown)) {
      status = "schema_violation";
      usage = thrown.usage ?? usage;
    } else if (NoOutputGeneratedError.isInstance(thrown)) {
      status = "truncated";
    } else {
      status = "error";
    }
  } finally {
    await finishModelCall(supabase, callId, {
      status,
      usage,
      latencyMs: Date.now() - startedAt,
      changesetId: null,
    });
  }

  if (answered === null) {
    throw new Error(`[question] the model did not answer (${status})`, { cause: failure });
  }

  return {
    ...settle(answered, rows, context.index),
    answered,
    call: { served, usage, ms: Date.now() - startedAt },
  };
}
