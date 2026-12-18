"use server";

import { revalidatePath } from "next/cache";

import { requireSignedInPerson } from "@/lib/auth/person";
import { extractChangeset } from "@/lib/tour/extract";
import { ModelCallCapReached } from "@/lib/tour/model-call";
import { MAX_SOURCE_CHARACTERS, checkPaste } from "@/lib/tour/paste";
import type { SourceCreation } from "@/lib/tour/source";
import { createFileSource, createTextSource } from "@/lib/tour/source";
import { checkUpload } from "@/lib/tour/upload";

import type { SourceState } from "./source-state";
import { ONE_AT_A_TIME, capReachedMessage, uploadMessage } from "./source-state";

/**
 * Drop a Source in, and get a proposal back — a pasted email (M2-07), an image (M2-08) or a PDF
 * (M2-09).
 *
 * **Three writes and one of them costs money**, which is what makes this different from every other
 * Server Function in the app: a `source` row, a model call through the AI Gateway, and the
 * Changeset the call produces. The middle one is the only thing in this repo that is billed per
 * invocation, and this is the only way to reach it from the product rather than from a probe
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
 *
 * **Two ways in and one of everything after**, which is the shape M2-08 was careful about. The
 * branch is one `if` deciding which of `createTextSource` and `createFileSource` writes the row;
 * the deadline, the extraction, the `not-read` sentence and the answer are shared, because the
 * failure a reader can hit is the same failure in both cases and two copies of it would drift.
 */

/**
 * How long the model gets before the reader is told it did not answer.
 *
 * Bounded because a Server Function holding a hung gateway request returns nothing to anybody:
 * `extractChangeset` takes an `abortSignal` for exactly this caller and M2-04 threaded it through
 * for exactly this reason. It was sixty seconds until M2-79, chosen as roughly seven times the 7.4s
 * and 8.4s that PR #43 and M2-11 measured on short extractions.
 *
 * **It is 120 seconds because a long advance was timed and sixty was too close** (M2-79, #56).
 * Latency is linear in output tokens — 1.27s plus 8.2ms a token, fitted on 324 eval calls and then
 * predicting three runs of a 4,660-character, 27-to-30-item venue advance to within a second each:
 * 35.3s, 40.4s and 43.9s, at 4,044 to 5,118 output tokens. The slowest used 73% of sixty, so an
 * advance about 40% longer would have timed out (extrapolated, not run). 120 seconds is reached at about 14,500 output tokens, just
 * inside `maxOutputTokens` (16,000 in `extract.ts`), so the two ceilings now bind at nearly the same
 * size of answer rather than the deadline cutting off one the model would have finished.
 *
 * **What holds this up on Vercel is the function limit, which is 300 seconds.** Read out of the
 * project's settings through the API on 2026-12-17: no override, `defaultResourceConfig.
 * functionDefaultTimeout: 300`, Fluid on. Raising this past that would be cut by the platform first,
 * and the reader would get `error.tsx` instead of `not-read`.
 *
 * **An image is a bigger request and this number did not move for it** (M2-08). The bytes are
 * uploaded before the clock starts — the deadline is around the gateway call and nothing else — and
 * what an image adds to that call is visual tokens rather than round trips.
 *
 * **A PDF is the case most likely to need more** (M2-09). Every page of one is read as text *and* as
 * an image, so a twenty-page advance is twenty times the visual work of a photograph in a single
 * call. UNVERIFIED: how long a long PDF takes. M2-09 measured short ones, below sixty seconds.
 *
 * The abort does not un-write the Source. See `not-read` below.
 */
const EXTRACTION_TIMEOUT_MS = 120_000;

const EMPTY =
  "There's nothing to read yet. Paste an email, type a change, or choose an image or a PDF of a " +
  "schedule or an advance.";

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
 * way turns up, which is the other half of why it is there. Since M2-63 that is the Source's own
 * card in the Thread, which the trigger on `source` wrote in the same statement as the Source.
 */
const NOT_READ =
  "It's saved, but reading it didn't finish. If it proposed anything, its card above opens it — " +
  "otherwise send it again.";

export async function readSource(_previous: SourceState, formData: FormData): Promise<SourceState> {
  const raw = String(formData.get("text") ?? "");
  const tourId = String(formData.get("tour") ?? "");

  /*
   * An empty file input still posts a part, and **the one thing every empty shape has in common is
   * zero bytes rather than an empty name** — which is what this comment claimed from M2-08 until it
   * was measured. The guard read the name, so every submission looked like it carried a file, and
   * pasting an email — the thing this screen is for — answered "One at a time: this reads either the
   * text or the image" with no image anywhere on the form. It shipped, and it broke the primary path
   * in production for the whole of M2-08.
   *
   * **The name differs by how the form was submitted, which is why it cannot be the question.** This
   * form is a `<form action>` on purpose, so it has two submission paths and they do not agree.
   * Measured twice. On a production build (`next build && next start`), logging the part inside this
   * function and submitting text through React with nothing chosen:
   * `{"isFile":true,"name":"blob","size":0,"type":"application/octet-stream"}` — `"blob"` being the
   * placeholder `FormData` gives a `Blob` appended without a filename. And parsing each wire shape a
   * part can arrive in through the same `Response.formData()` a Server Function receives:
   *
   * | on the wire            | arrives as                | who sends it                   |
   * | ---------------------- | ------------------------- | ------------------------------ |
   * | `filename="blob"`      | `File` `"blob"`, 0 bytes  | React's Server Function encoding |
   * | `filename=""`          | `File` `""`, 0 bytes      | a native multipart submit, no JS |
   * | no `filename` at all   | the string `""`           | a plain text field               |
   * | `filename="a.png"`     | `File` `"a.png"`, 3 bytes | somebody who chose a file        |
   *
   * So the old guard was wrong for exactly one row — and it is the row the product uses. **The size
   * is what this asks now**, which is right for all four and is the reader's own question ("did you
   * choose anything?") rather than a fact about how a form was serialized.
   *
   * **Two answers become browser-only as a result, and neither is a silent drop of anything.** A
   * zero-byte file is *no file* to this function, so `checkUpload`'s `empty` cannot fire here, and
   * nor can the one-at-a-time refusal for a zero-byte file submitted alongside text — that
   * submission now writes the text and ignores the file. Reachable without JavaScript only, since
   * the box clears a zero-byte file at the moment of choosing. Deliberate rather than overlooked: an
   * empty file carries no Source, so there was never a second thing to read and nothing of anybody's
   * is being discarded. Both are said on `checkUpload` and on `ONE_AT_A_TIME` as well.
   */
  const picked = formData.get("file");
  const file = picked instanceof File && picked.size > 0 ? picked : null;
  const pasted = raw.trim() !== "";

  if (file && pasted) {
    return { status: "invalid", message: ONE_AT_A_TIME, text: raw };
  }

  if (!file && !pasted) {
    return { status: "invalid", message: EMPTY, text: raw };
  }

  /*
   * Checked here as well as in the browser, because a control that is merely absent from the HTML
   * is not a control that cannot be invoked — and neither of these is the enforcement. The paste
   * ceiling is enforced nowhere else and is this function's own; the file's type and size are
   * enforced by the bucket, and this is what stops an upload being spent on something it will
   * refuse.
   */
  if (file) {
    const checked = checkUpload(file);

    if ("problem" in checked) {
      return {
        status: "invalid",
        message: uploadMessage(checked.problem, file.size),
        text: raw,
      };
    }
  }

  const paste = pasted ? checkPaste(raw) : null;

  if (paste && "problem" in paste) {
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

  /*
   * `SourceCreation` and not `FileSourceCreation`, which is the type saying what the shape of this
   * function is: the file branch answers its own fourth state and returns, so everything past the
   * `if` is the three answers both ways in share (M2-09).
   */
  let created: SourceCreation;

  if (file) {
    const written = await createFileSource(who.supabase, {
      tourId,
      file,
      mimeType: file.type,
      // The filename it arrived as, which is what `source.label` is for (M2-01) and what the file
      // route puts on the response. Capped and trimmed: it is a string a browser handed us, and a
      // review screen is not the place to discover somebody's four-hundred-character filename.
      label: fileLabel(file.name),
      createdBy: who.personId,
    });

    /*
     * **The one answer that is only reachable from this half, so it is answered inside it**
     * (M2-09). `createFileSource` compares the declared content type against the file's first bytes
     * and re-checks its size against what actually arrived; `unreadable` is what it says when
     * either disagrees, and it is not `refused` — the sentence is about the file rather than about
     * the Tour. Handled here rather than below because the message needs `file.size`, which nothing
     * after this branch still knows is there.
     */
    if (written.status === "unreadable") {
      return { status: "invalid", message: uploadMessage(written.problem, file.size), text: raw };
    }

    created = written;
  } else {
    created = await createTextSource(who.supabase, {
      tourId,
      text: paste && "text" in paste ? paste.text : raw.trim(),
      // Who dropped this — the Person the session resolved to, not anything the form posted.
      createdBy: who.personId,
    });
  }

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

  try {
    await extractChangeset(who.supabase, {
      sourceId: created.sourceId,
      // The instant the grounding context is built, passed in as every date decision in this app is
      // (`src/lib/tour/dates.ts`). It is not the date on the email, which is the model's problem.
      now: new Date(),
      signal: deadline.signal,
    });
  } catch (thrown) {
    // The cap is not a failure: no call was made and nothing went wrong, so it is not logged as one
    // and the reader is told when, not "try again" (M2-66).
    // The Source is written either way, so its card is in the Thread whatever happens below.
    revalidatePath("/chat");

    if (thrown instanceof ModelCallCapReached) {
      return {
        status: "not-read",
        message: capReachedMessage(thrown.cap, thrown.freesAt, new Date(), thrown.whose),
        text: raw,
      };
    }

    console.error("[chat] extraction failed", thrown);

    return {
      status: "not-read",
      message: timedOut
        ? "It's saved, but reading it took too long and was stopped. Try again in a moment."
        : NOT_READ,
      text: raw,
    };
  } finally {
    clearTimeout(timer);
  }

  /*
   * The reader stays in the Thread (M2-63, owner's decision 2026-12-17): the Source's card is
   * already there, written by the trigger on `source`, and now has a Changeset behind it, so
   * re-rendering `/chat` is what shows it. Until M2-63 this redirected to the review screen; the card
   * is the way there now, as ADR 0006 draws it.
   */
  revalidatePath("/chat");

  return { status: "sent" };
}

/**
 * Take a card out of the reader's Thread (M2-63). The message goes and nothing else does: the
 * Source and its Changesets stay, and `/sources` is where a Source is deleted (owner's decision,
 * 2026-12-17).
 *
 * Public like every Server Function, so it starts with `requireSignedInPerson`, and whose card it
 * may delete is RLS's answer: `thread_message_delete_own` matches the reader's own rows only, so
 * another Person's id deletes nothing. Nothing to report back either way — the Thread re-renders,
 * and a card that is still there is the answer.
 */
export async function deleteCard(formData: FormData): Promise<void> {
  const id = String(formData.get("card") ?? "");
  const who = await requireSignedInPerson();

  if (!who || id === "") return;

  const { error } = await who.supabase.from("thread_message").delete().eq("id", id);

  if (error) {
    console.error("[chat] could not delete a card", error.code, error.message);
  }

  revalidatePath("/chat");
}

/** As much of a filename as is worth keeping, or null when there is nothing left of it. */
function fileLabel(name: string): string | null {
  const trimmed = name.trim().slice(0, 200);
  return trimmed === "" ? null : trimmed;
}
