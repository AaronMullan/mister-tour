"use server";

import { redirect } from "next/navigation";

import { requireSignedInPerson } from "@/lib/auth/person";
import { extractChangeset } from "@/lib/tour/extract";
import { MAX_SOURCE_CHARACTERS, checkPaste } from "@/lib/tour/paste";
import { createTextSource } from "@/lib/tour/source";

import type { PasteState } from "./paste-state";

/**
 * Paste an email, and get a proposal back (M2-07).
 *
 * **Three writes and one of them costs money**, which is what makes this different from every other
 * Server Function in the app: a `source` row, a model call through the AI Gateway, and the
 * Changeset the call produces. The middle one is the only thing in this repo that is billed per
 * invocation, and this is the first way to reach it from the product rather than from a probe
 * script.
 *
 * **A Server Function is a public endpoint**, reachable by direct POST from any route in the app,
 * including the signed-out ones — `src/lib/auth/person.ts` has the measurement against a production
 * build. So this starts with `requireSignedInPerson`, and what that Person may then do is RLS's
 * answer: `source_insert_admin` is `private.is_tour_admin(tour_id)` and is the only thing deciding
 * whether the row lands. `canAdminTour` decides what the screen *draws* and is deliberately not
 * repeated here.
 *
 * **`tour` is posted by the form and is not trusted for anything except which Tour to name.** A
 * caller can post any uuid; the insert refuses every Tour they do not administer, and for the ones
 * they do this is the same act as switching tours in the UI. There is nothing to gain by looking
 * the Tour up again here — the second read would be the same RLS answering the same question, one
 * request later.
 */

/**
 * How long the model gets before the reader is told it did not answer.
 *
 * Bounded because a Server Function holding a hung gateway request returns nothing to anybody:
 * `extractChangeset` takes an `abortSignal` for exactly this caller and M2-04 threaded it through
 * for exactly this reason. Sixty seconds is roughly seven times the 7.4s and 8.4s that PR #43 and
 * M2-11 measured on real extractions, which leaves room for a slow one without leaving somebody
 * watching a spinner for the length of a phone call.
 *
 * The abort does not un-write the Source. See `not-read` below.
 */
const EXTRACTION_TIMEOUT_MS = 60_000;

const EMPTY = "There's nothing in the box yet. Paste an email or a message and this will read it.";

const TOO_LONG =
  `That's longer than one source can be (${MAX_SOURCE_CHARACTERS.toLocaleString("en-GB")} ` +
  `characters). Paste the part of the thread that says what changed.`;

const REFUSED =
  "This tour isn't yours to add to — only a tour admin can. Ask whoever set the tour up.";

const FAILED = "That didn't send. Check your signal and try again.";

/**
 * The Source is written and the reading failed, which is a different sentence from either of the
 * two above and has to be.
 *
 * Nothing here deletes the Source to tidy up, and that is a decision rather than an omission. The
 * failure can land after `create_changeset` has committed and before its answer arrives — a dropped
 * connection on the way back looks identical to one on the way out — and deleting a Source cascades
 * its Changesets (M2-01), so the tidy-up would sometimes destroy the very proposal the reader was
 * about to be shown. The list of open proposals on this screen is where a Changeset written that
 * way turns up, which is the other half of why it is there.
 */
const NOT_READ =
  "Your text is saved, but reading it didn't finish. Anything it proposed will be in the list " +
  "below — otherwise paste it again.";

export async function pasteSource(_previous: PasteState, formData: FormData): Promise<PasteState> {
  const raw = String(formData.get("text") ?? "");
  const tourId = String(formData.get("tour") ?? "");

  const paste = checkPaste(raw);

  if ("problem" in paste) {
    return {
      status: "invalid",
      message: paste.problem === "empty" ? EMPTY : TOO_LONG,
      // The untrimmed text, because this is the reader's own box being handed back to them and a
      // rejected paste is not the moment to silently reformat what they wrote.
      text: raw,
    };
  }

  const who = await requireSignedInPerson();

  if (!who || !tourId) {
    return { status: "refused", message: REFUSED, text: raw };
  }

  const created = await createTextSource(who.supabase, {
    tourId,
    text: paste.text,
    // Who dropped this — the Person the session resolved to, not anything the form posted.
    createdBy: who.personId,
  });

  if (created.status !== "created") {
    return {
      status: created.status,
      message: created.status === "refused" ? REFUSED : FAILED,
      text: raw,
    };
  }

  /*
   * Own controller rather than `AbortSignal.timeout`, so that whether the deadline fired is a
   * boolean this function set and not a claim about which error class the SDK raises through the
   * gateway. Cleared on every path, including the throwing one: a Server Function that returns with
   * a 60-second timer still armed keeps the invocation alive for no reason.
   */
  const deadline = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    deadline.abort();
  }, EXTRACTION_TIMEOUT_MS);

  let changesetId: string;

  try {
    const extraction = await extractChangeset(who.supabase, {
      sourceId: created.sourceId,
      // The instant the grounding context is built, passed in as every date decision in this app is
      // (`src/lib/tour/dates.ts`). It is not the date on the email, which is the model's problem.
      now: new Date(),
      signal: deadline.signal,
    });

    changesetId = extraction.changesetId;
  } catch (thrown) {
    console.error("[chat] extraction failed", thrown);

    return {
      status: "not-read",
      message: timedOut
        ? "Your text is saved, but reading it took too long and was stopped. Try again in a moment."
        : NOT_READ,
      text: raw,
    };
  } finally {
    clearTimeout(timer);
  }

  // Outside the try, because `redirect` works by throwing and a `catch` around it would report the
  // one path that succeeded as the one that failed.
  redirect(`/changeset/${changesetId}`);
}
