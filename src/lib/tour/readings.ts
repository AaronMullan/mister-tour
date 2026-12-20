import { MAX_QUESTION_CHARACTERS } from "@/lib/tour/paste";

/**
 * What a tour admin's typed message can be (docs/adr/0008), apart from the sorter that reads it.
 *
 * Its own module because the box in `/chat` is a client component and needs these, and `sort.ts`
 * imports the AI SDK and supabase-js, which a client bundle has no business carrying. `sort.ts`
 * re-exports all of it, so everything server-side goes on importing from there.
 */

/** A question about the Tour (M2-68, #35), a new Source, or a Correction to the card named. */
export type Reading = "question" | "source" | "correction";

/** Every reading, in the order a clarifying question offers them. */
export const READINGS: readonly Reading[] = ["question", "source", "correction"];

export function isReading(value: string): value is Reading {
  return (READINGS as readonly string[]).includes(value);
}

/**
 * The readings a message can have at all, which is code's answer and not the model's (ADR 0008).
 *
 * - A Correction needs a card named above the input to correct.
 * - A question is at most `MAX_QUESTION_CHARACTERS`, which `thread_message_question_length` holds
 *   in the database, so a longer message, which is a pasted email or advance, cannot be one.
 *
 * Where this leaves one reading there is no choice to make, so no call is made for it; where it
 * leaves more, they are what the sorter chooses between and what a clarifying question offers.
 * Measured on the trimmed message, as `answerAbout` measures a question.
 */
export function readingsFor(message: string, hasCard: boolean): readonly Reading[] {
  const fits = message.trim().length <= MAX_QUESTION_CHARACTERS;
  return READINGS.filter(
    (reading) => (reading !== "correction" || hasCard) && (reading !== "question" || fits),
  );
}
