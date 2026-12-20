/**
 * What a pasted Source may be (M2-07) — the rule, apart from the writing of it.
 *
 * **No `server-only` here, and that is the whole reason this is not in `src/lib/tour/source.ts`.**
 * The box in the browser counts characters against the same ceiling the Server Function refuses on,
 * and a second copy of the number is exactly the drift this repo keeps paying for. `source.ts` is
 * `server-only` because it holds a database write; a ceiling and a trim are neither.
 *
 * The client half is a courtesy and nothing more: `readSource` calls `checkPaste` on what actually
 * arrives, because a control that is merely absent from the HTML is not a control that cannot be
 * invoked. `src/lib/tour/upload.ts` is the same split for a dropped file.
 *
 * **That sentence used to say the file half was different, and M2-09 narrowed it to a range.** The
 * claim was that a file past the ceiling never reaches `readSource`, because
 * `experimental.serverActions.bodySizeLimit` was derived from `MAX_IMAGE_BYTES` — true while an
 * image was the only thing that could be dropped. It is derived from the larger `MAX_PDF_BYTES` now,
 * so an oversized image under *that* arrives and is refused with a sentence about itself, and only
 * past it does the framework refuse the request outright. Measured both ways at 5 and 9 MB;
 * `next.config.ts` has the two answers.
 * The browser's copy of that check is still worth having, for the reason this one is: it answers
 * where the reader is standing.
 */

/**
 * How much text one paste may carry.
 *
 * A bound rather than a considered number, and worth saying which. Nothing measured says 40,000 is
 * right; what is measured is the cost of the alternative. A Source is sent to a model provider
 * whole, English runs about four characters to the token, and M2-04 measured a real extraction at
 * 7,955 input tokens against a ~1,700-token grounding context — so a paste at this ceiling roughly
 * doubles the input of the largest call this app makes and costs on the order of a dime. With no
 * ceiling, one pasted mailbox export is a bill bounded only by what pays for the call — written
 * when production's OIDC path had no cap at all (M2-04); since M3-08 it is the plan's monthly API
 * credits, plus the gateway's own credits if Vercel's documented fallback applies, so one press
 * can still spend a real share of it.
 *
 * It is a **character** count and not a token count on purpose: the reader can be told the number
 * before they press anything, and a tokenizer in the browser to say "this is 3% too long" is a
 * dependency for a sentence.
 *
 * Seven thousand words is a long forwarded thread and not a small one. If somebody hits it with a
 * real advance, that is evidence to raise it with, and this is the only line to change.
 */
export const MAX_SOURCE_CHARACTERS = 40_000;

/**
 * The longest question about the Tour (M2-68), here for the reason the ceiling above is: the box in
 * the browser counts against it, and `src/lib/tour/question.ts` is not a module a client component
 * may import (it brings the model call with it). `thread_message_question_length` holds the same
 * number in the database. A question is a sentence; a paste this long is a Source.
 */
export const MAX_QUESTION_CHARACTERS = 2_000;

export type PasteProblem = "empty" | "too-long";

/**
 * What a paste has to be before it is worth a database round trip, let alone a model call.
 *
 * The emptiness rule is `source_content_matches_kind`'s, restated where a human can be answered in
 * a sentence: the CHECK is `content is not null and btrim(content) <> ''`, so a paste of three
 * spaces is refused by Postgres as a constraint violation — which reaches a Server Function as a
 * `23514` indistinguishable from any other, and would reach the reader as "that didn't send".
 *
 * The returned text is the trimmed one, and it is what gets stored. Trimming is not cosmetic here:
 * a paste routinely arrives with a screenful of trailing blank lines, and the Source is rendered
 * verbatim on the review screen beside the proposals it produced.
 */
export function checkPaste(text: string): { text: string } | { problem: PasteProblem } {
  const trimmed = text.trim();

  if (trimmed.length === 0) {
    return { problem: "empty" };
  }

  if (trimmed.length > MAX_SOURCE_CHARACTERS) {
    return { problem: "too-long" };
  }

  return { text: trimmed };
}
