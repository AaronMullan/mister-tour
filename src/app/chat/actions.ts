"use server";

import { revalidatePath } from "next/cache";

import { requireSignedInPerson } from "@/lib/auth/person";
import { extractChangeset, reviseChangeset } from "@/lib/tour/extract";
import { ModelCallCapReached } from "@/lib/tour/model-call";
import { MAX_QUESTION_CHARACTERS, MAX_SOURCE_CHARACTERS, checkPaste } from "@/lib/tour/paste";
import { CHANGE_NOT_QUESTION, answerQuestion as answerAboutTour } from "@/lib/tour/question";
import {
  type Reading,
  afterUnmatched,
  isReading,
  matchAnswer,
  readingsFor,
  sortMessage,
} from "@/lib/tour/sort";
import type { SourceCreation } from "@/lib/tour/source";
import { canAdminTour, createFileSource, createTextSource } from "@/lib/tour/source";
import {
  type ClarificationCard,
  type ThreadCard,
  openQuestion,
  pendingCards,
  readThread,
  sortCardOf,
} from "@/lib/tour/thread";
import { checkUpload } from "@/lib/tour/upload";

import type { CapOutcome, SourceState } from "./source-state";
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
 * **A typed message is sorted first, since M2-64** (#31, docs/adr/0008). A tour admin's message
 * goes to `sortMessage`, which says whether it is a question about the Tour, a new Source, or a
 * Correction to the card named above the input, or that it cannot tell. Sure, it comes back to the
 * box as `sorted`, which says how it was read and sends it back with `reading` set after a moment,
 * unless the reader switches or stops it; unsure, a clarifying question goes in the Thread and
 * nothing is extracted or answered until it is answered, by a button (`answer`) or in words
 * (`matchAnswer`). A dropped file, a message too long to be a question with no card named, and
 * anybody's message who is not a tour admin are never sorted. So pressing the button can be one,
 * two or three calls against the same daily cap, which is why the cap moved to 60
 * (`20261223120003_model_call_cap_60.sql`). Since the second slice of M2-68 (#35) a message with
 * no card named is sorted too, between a question and a new Source (ADR 0008, consequences).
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
  "There's nothing to read yet. Paste an email, type a change or a question, or choose an image " +
  "or a PDF of a schedule or an advance.";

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

/**
 * How long the sorter gets (M2-64). A small model choosing among four labels, measured at 31
 * seconds for 55 calls four at a time (`scripts/eval-sort.ts`), so thirty seconds is far past any
 * answer it gives; a sort that does not answer is asked about rather than guessed (`sortMessage`).
 */
const SORT_TIMEOUT_MS = 30_000;

const NOT_WAITING =
  "The proposal named above isn't waiting any more — it was approved, discarded or removed. " +
  "Your message is still here; send it again to make it a new proposal.";

const QUESTION_MOOT =
  "The proposal that question was about stopped waiting just now. Nothing was sent — press again " +
  "and this is read as a message of its own.";

const ASK_AGAIN =
  "Couldn't tell which of the two that means. Tap one above, or say it another way. What you " +
  "typed is still in the box.";

const BUTTONS_ONLY =
  "Still couldn't tell. Tap one of the two above — what you typed is still in the box, and is " +
  "read as a message of its own if you send it again.";

/** A Correction written and its revision not made. Its card says "Not applied" too. */
const NOT_APPLIED =
  "Your correction is in the thread, but revising didn't finish, so it changed nothing. Send it " +
  "again.";

export async function readSource(_previous: SourceState, formData: FormData): Promise<SourceState> {
  const raw = String(formData.get("text") ?? "");
  const tourId = String(formData.get("tour") ?? "");

  /*
   * A clarifying question's button posts through this form (`form="chat-box"` on the button), so
   * its answer and its notice land where every other answer does. It does not read the box: the
   * message it answers is the one the question holds (M2-64).
   */
  const answer = String(formData.get("answer") ?? "");
  if (answer !== "") return answerQuestion(answer, tourId, raw);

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

    // A dropped file is always a new Source, and is never sorted (ADR 0008).
    return readCreated(who, written, raw);
  }

  const text = paste && "text" in paste ? paste.text : raw.trim();
  const target = String(formData.get("target") ?? "") || null;
  const posted = String(formData.get("reading") ?? "");

  /*
   * The reading is set when the box sends a message back after saying how it was read, and when the
   * reader switched it (ADR 0008). Not trusted for anything: every reading is one the reader may
   * choose, and each is the policies' answer from here on — a question is anybody's on the Tour.
   */
  if (isReading(posted)) return act(who, tourId, posted, text, target, raw);

  return sortAndAct(who, tourId, text, target, raw);
}

type Who = NonNullable<Awaited<ReturnType<typeof requireSignedInPerson>>>;

/**
 * A typed message with no reading yet: sort it, or answer the open question with it, or, when there
 * is no choice to make, act on it at once (M2-64, ADR 0008).
 */
async function sortAndAct(
  who: Who,
  tourId: string,
  text: string,
  target: string | null,
  raw: string,
): Promise<SourceState> {
  /*
   * **Only a tour admin's message is sorted** (ADR 0008; PR #86's review). Anybody else's is a
   * question (M2-68), which is what their box posts to `askAboutTour` anyway; this is the same answer
   * for a POST that reached here instead. `unknown` is not "no": an admin whose check blipped gets
   * their message read as a Source, which `source_insert_admin` decides, as it always did.
   */
  const admin = await canAdminTour(who.supabase, tourId);
  if (admin === "no") return answerAbout(who, tourId, raw, raw);
  if (admin !== "yes") return readText(who, tourId, text, raw);

  const thread = await readThread(who.supabase, tourId, new Date());

  if (!thread) return { status: "failed", message: FAILED, text: raw };

  const open = openQuestion(thread.cards);
  if (open) return matchReply(who, tourId, open, thread.cards, text, raw);

  /*
   * Nothing named above the input means nothing to correct, and the message is sorted between a
   * question and a new Source (#35's second slice). A card named that is no longer pending is said,
   * rather than sorted as if none had been named: the reader meant that card.
   */
  const pending = pendingCards(thread.cards);
  const card = target === null ? null : (pending.find((each) => each.id === target) ?? null);

  if (target !== null && !card) return { status: "invalid", message: NOT_WAITING, text: raw };

  let sorted: Awaited<ReturnType<typeof sortMessage>>;

  try {
    sorted = await sortMessage(who.supabase, {
      tourId,
      message: text,
      card: card && sortCardOf(card),
      others: card
        ? pending
            .filter((each) => each.id !== card.id)
            .map(sortCardOf)
            .filter((each) => each !== null)
        : [],
      signal: AbortSignal.timeout(SORT_TIMEOUT_MS),
    });
  } catch (thrown) {
    if (thrown instanceof ModelCallCapReached) {
      return { status: "failed", message: capped(thrown, "not-sent"), text: raw };
    }
    throw thrown;
  }

  const named = card?.id ?? null;

  if ("act" in sorted) {
    // A reading the code decided without a call was the only one there was, so there is nothing to
    // switch to and it is acted on: a paste too long to be a question, with no card named.
    if (!sorted.called) return act(who, tourId, sorted.act, text, named, raw);
    return { status: "sorted", reading: sorted.act, target: named, text: raw };
  }

  return ask(who, tourId, named, text, raw);
}

/**
 * How long a question's answer gets (M2-68). The model reads the Tour, a few thousand tokens, and
 * writes a few sentences. UNVERIFIED: how long that takes in production; `npm run probe:eval --
 * --questions` prints each call's time, which is where this number should be checked against.
 */
const QUESTION_TIMEOUT_MS = 60_000;

const QUESTION_EMPTY = "There's nothing to ask yet. Type a question about the tour.";

const QUESTION_TOO_LONG =
  `That's longer than a question can be (${MAX_QUESTION_CHARACTERS.toLocaleString("en-GB")} ` +
  `characters). Ask about one thing at a time.`;

const NOT_ON_THIS_TOUR = "You're not on this tour, so there's nothing here to ask about.";

const NOT_ANSWERED =
  "That didn't get an answer — nothing was saved. Your question is still in the box; try again.";

const ANSWER_TOO_SLOW =
  "Answering took too long and was stopped, so nothing was saved. Your question is still in the " +
  "box; try again in a moment.";

/**
 * Ask a question about the Tour (M2-68, #35; docs/adr/0006): anybody on it may, and the answer goes
 * in their own Thread with the question.
 *
 * Public like every Server Function, so it starts with `requireSignedInPerson`. Who may ask is the
 * database's answer twice over: `begin_model_call` refuses a question from anybody not on the Tour
 * before any call is made, and `thread_message_insert_question` refuses the row. `tour` is posted by
 * the form and names the Tour and nothing more, as in `readSource`.
 *
 * The box that posts here is drawn only for somebody who is not a tour admin. An admin's message is
 * sorted (ADR 0008), and one read as a question reaches `answerAbout` through `act`; nothing here
 * would refuse an admin.
 */
export async function askAboutTour(
  _previous: SourceState,
  formData: FormData,
): Promise<SourceState> {
  const raw = String(formData.get("text") ?? "");
  const tourId = String(formData.get("tour") ?? "");

  if (raw.trim() === "") return { status: "invalid", message: QUESTION_EMPTY, text: raw };

  const who = await requireSignedInPerson();
  if (!who || !tourId) return { status: "refused", message: NOT_ON_THIS_TOUR, text: raw };

  return answerAbout(who, tourId, raw, raw);
}

/**
 * Answer `raw` as a question and put both in the reader's Thread. Nothing is written unless an answer
 * came back: a failed or capped call leaves the question in the box, and the Thread as it was. `raw`
 * is what goes back in the box, which for a clarifying question's button is not the question.
 *
 * **An instruction from a tour admin is not answered "only a tour admin can"** (#35's second slice).
 * It gets here when the sorter, or the admin, read a change as a question, and the answer call then
 * recognised it as a change; that sentence would tell an admin they cannot do what they can. The
 * admin check is made only then, since it is one read more and every other answer is the same for
 * everybody. `unknown` keeps the member's sentence, which is true of anybody it reaches wrongly
 * except that it says less.
 */
async function answerAbout(
  who: Who,
  tourId: string,
  asked: string,
  raw: string,
): Promise<SourceState> {
  const question = asked.trim();

  if (question === "") return { status: "invalid", message: QUESTION_EMPTY, text: raw };
  if (question.length > MAX_QUESTION_CHARACTERS) {
    return { status: "invalid", message: QUESTION_TOO_LONG, text: raw };
  }

  const deadline = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    deadline.abort();
  }, QUESTION_TIMEOUT_MS);

  let answered: Awaited<ReturnType<typeof answerAboutTour>>;

  try {
    answered = await answerAboutTour(who.supabase, {
      tourId,
      question,
      now: new Date(),
      signal: deadline.signal,
    });
  } catch (thrown) {
    if (thrown instanceof ModelCallCapReached) {
      return { status: "failed", message: capped(thrown, "not-sent"), text: raw };
    }

    // `begin_model_call`'s refusal for somebody not on the Tour, and the grounding read's for a Tour
    // they cannot see, are both "not yours" and say the same thing.
    const message = String((thrown as Error)?.message ?? "");
    if (/Not on this tour|no readable tour/.test(message)) {
      return { status: "refused", message: NOT_ON_THIS_TOUR, text: raw };
    }

    console.error("[chat] a question was not answered", thrown);
    return { status: "failed", message: timedOut ? ANSWER_TOO_SLOW : NOT_ANSWERED, text: raw };
  } finally {
    clearTimeout(timer);
  }

  if (
    answered.answeredAs === "instruction" &&
    (await canAdminTour(who.supabase, tourId)) === "yes"
  ) {
    answered = { ...answered, answer: CHANGE_NOT_QUESTION };
  }

  const organizationId = await organizationOf(who, tourId);
  if (!organizationId) return { status: "failed", message: FAILED, text: raw };

  const { error } = await who.supabase.from("thread_message").insert({
    organization_id: organizationId,
    tour_id: tourId,
    person_id: who.personId,
    kind: "question",
    content: question,
    answer: answered.answer,
    answered_as: answered.answeredAs,
    cites: answered.cites,
  });

  if (error) {
    console.error("[chat] could not keep a question", error.code, error.message);
    return {
      status: error.code === "42501" ? "refused" : "failed",
      message: error.code === "42501" ? NOT_ON_THIS_TOUR : FAILED,
      text: raw,
    };
  }

  revalidatePath("/chat");
  return { status: "sent" };
}

/**
 * Put a clarifying question about `text` in the reader's Thread (ADR 0008). Nothing is extracted or
 * answered. `aboutId` is the card named above the input, or null when none was, and the question
 * then chooses between a question and a new Source.
 */
async function ask(
  who: Who,
  tourId: string,
  aboutId: string | null,
  text: string,
  raw: string,
): Promise<SourceState> {
  const organizationId = await organizationOf(who, tourId);

  if (!organizationId) return { status: "failed", message: FAILED, text: raw };

  const { error } = await who.supabase.from("thread_message").insert({
    organization_id: organizationId,
    tour_id: tourId,
    person_id: who.personId,
    kind: "clarification",
    content: text,
    about_message_id: aboutId,
  });

  if (error) {
    console.error("[chat] could not ask about a message", error.code, error.message);
    return { status: "failed", message: FAILED, text: raw };
  }

  revalidatePath("/chat");
  return { status: "asked" };
}

/**
 * A typed reply to the open question, matched against the readings it offered and only those
 * (`matchAnswer`). A reply that matches none is counted, and after `TYPED_ANSWERS_PER_QUESTION` of
 * them the question takes only its buttons.
 */
async function matchReply(
  who: Who,
  tourId: string,
  open: ClarificationCard,
  cards: ThreadCard[],
  reply: string,
  raw: string,
): Promise<SourceState> {
  const about = pendingCards(cards).find((each) => each.id === open.aboutId);
  const card = about ? sortCardOf(about) : null;

  // `openQuestion` returns only a question about no card or about a pending one, so this is a card
  // that stopped waiting between the two reads. The reply is the reader's to keep, and the question
  // stays.
  if (open.aboutId !== null && !card) {
    return { status: "invalid", message: QUESTION_MOOT, text: raw };
  }

  let match: Awaited<ReturnType<typeof matchAnswer>>;

  try {
    match = await matchAnswer(who.supabase, {
      tourId,
      message: open.content,
      card,
      offered: readingsFor(open.content, card !== null),
      reply,
      signal: AbortSignal.timeout(SORT_TIMEOUT_MS),
    });
  } catch (thrown) {
    if (thrown instanceof ModelCallCapReached) {
      return { status: "failed", message: capped(thrown, "not-sent"), text: raw };
    }
    throw thrown;
  }

  if (match.reading === null) {
    const typed = open.typedAnswers + 1;
    const { error } = await who.supabase
      .from("thread_message")
      .update({ typed_answers: typed })
      .eq("id", open.id);

    if (error) console.error("[chat] could not count a reply", error.code, error.message);

    revalidatePath("/chat");
    // The reply goes back in the box: it may not have been an answer at all, but a new message
    // typed past the question, and a reply the model could not place is still the reader's
    // (PR #88's review).
    return {
      status: "unmatched",
      message: afterUnmatched(typed) === "ask-again" ? ASK_AGAIN : BUTTONS_ONLY,
      text: raw,
    };
  }

  await deleteQuestion(who, open.id);
  revalidatePath("/chat");

  return {
    status: "sorted",
    reading: match.reading,
    target: open.aboutId,
    // "No, make it the Marlowe" picks the Correction and is part of it, so both go (ADR 0008).
    text: match.adds ? `${open.content}\n\n${reply}` : open.content,
  };
}

/** A clarifying question answered with its button: the reader chose, so nothing is held. */
async function answerQuestion(answer: string, tourId: string, raw: string): Promise<SourceState> {
  const [questionId, reading] = answer.split(":");
  const who = await requireSignedInPerson();

  if (!who || !tourId || !isReading(reading ?? "")) {
    return { status: "refused", message: REFUSED, text: raw };
  }

  const thread = await readThread(who.supabase, tourId, new Date());
  const open = thread?.cards.find(
    (card): card is ClarificationCard => card.kind === "clarification" && card.id === questionId,
  );

  // Answered already, in another tab or by a double tap. Nothing to do, and nothing to say.
  if (!open) {
    revalidatePath("/chat");
    return { status: "answered", text: raw };
  }

  /*
   * Deleted before acting, so a second tap finds nothing to answer. From here the message lives in
   * the Source or the Correction this writes. When the answer fails before either is written, the
   * question goes back in the Thread instead, and the box keeps what the reader had typed there,
   * which the question's message is not (PR #88's review).
   */
  await deleteQuestion(who, open.id);

  const done = await act(who, tourId, reading as Reading, open.content, open.aboutId, raw);

  if (done.status === "sent") return { status: "answered", text: raw };

  if (done.status === "invalid" || done.status === "refused" || done.status === "failed") {
    await ask(who, tourId, open.aboutId, open.content, raw);
  }

  return done;
}

/**
 * Do what the reading says: answer it as a question, draft a new proposal, or revise the named card.
 * A question is checked against its own ceiling by `answerAbout`, not a Source's.
 */
async function act(
  who: Who,
  tourId: string,
  reading: Reading,
  text: string,
  target: string | null,
  raw: string,
): Promise<SourceState> {
  if (reading === "question") return answerAbout(who, tourId, text, raw);

  const checked = checkPaste(text);
  if ("problem" in checked) {
    return {
      status: "invalid",
      message: checked.problem === "empty" ? EMPTY : TOO_LONG,
      text: raw,
    };
  }

  if (reading === "source") return readText(who, tourId, checked.text, raw);

  return correct(who, tourId, checked.text, target, raw);
}

/**
 * A Correction to the named card: written, then the card's pending version revised from it
 * (`reviseChangeset`, slice 1). Only a card in the reader's own Thread and still pending, which is
 * what `pendingCards` over their Thread is; `correction_insert_own_thread` and `revise_changeset`
 * hold the same rules in the database (owner, #31).
 *
 * **A Correction whose revision fails stays in the Thread as not applied, and is left out of later
 * revisions** (PR #87's review, deferred here). Its card says so and its text comes back to the box,
 * so sending it again is one tap and makes a second Correction. Retrying the first in place, or
 * folding it into the next one, would apply a change the screen had already said was not applied.
 */
async function correct(
  who: Who,
  tourId: string,
  text: string,
  target: string | null,
  raw: string,
): Promise<SourceState> {
  const thread = await readThread(who.supabase, tourId, new Date());
  const card = thread && pendingCards(thread.cards).find((each) => each.id === target);

  if (!card || card.source === null || card.changeset.status !== "proposed") {
    return { status: "invalid", message: NOT_WAITING, text: raw };
  }

  const organizationId = await organizationOf(who, tourId);
  if (!organizationId) return { status: "failed", message: FAILED, text: raw };

  // The id is made here so the insert needs no `RETURNING`, which would be a read of the new row
  // under `correction_select_admin` for nothing this function uses.
  const correctionId = crypto.randomUUID();
  const { error } = await who.supabase.from("correction").insert({
    id: correctionId,
    organization_id: organizationId,
    tour_id: tourId,
    source_id: card.source.id,
    content: text,
    created_by: who.personId,
  });

  if (error) {
    console.error("[chat] could not write a correction", error.code, error.message);
    return {
      status: error.code === "42501" ? "refused" : "failed",
      message: error.code === "42501" ? REFUSED : FAILED,
      text: raw,
    };
  }

  const changesetId = card.changeset.id;
  const outcome = await bounded((signal) =>
    reviseChangeset(who.supabase, { changesetId, correctionId, now: new Date(), signal }),
  );

  // The Correction's card is in the Thread whatever happened below.
  revalidatePath("/chat");

  if (outcome.ok) return { status: "sent" };

  if (outcome.thrown instanceof ModelCallCapReached) {
    return { status: "not-read", message: capped(outcome.thrown, "correction"), text: raw };
  }

  console.error("[chat] revision failed", outcome.thrown);

  return {
    status: "not-read",
    message: outcome.timedOut
      ? "Your correction is in the thread, but revising took too long and was stopped. It changed " +
        "nothing — send it again in a moment."
      : NOT_APPLIED,
    text: raw,
  };
}

/** A text Source, written and read. */
async function readText(who: Who, tourId: string, text: string, raw: string): Promise<SourceState> {
  const created = await createTextSource(who.supabase, {
    tourId,
    text,
    // Who dropped this — the Person the session resolved to, not anything the form posted.
    createdBy: who.personId,
  });

  return readCreated(who, created, raw);
}

/**
 * The shared tail of both ways in (M2-08): a Source written, then read. `SourceCreation` and not
 * `FileSourceCreation`, which is the type saying the file branch has answered its own fourth state.
 */
async function readCreated(who: Who, created: SourceCreation, raw: string): Promise<SourceState> {
  if (created.status !== "created") {
    return {
      status: created.status,
      message: created.status === "refused" ? REFUSED : FAILED,
      text: raw,
    };
  }

  const sourceId = created.sourceId;
  const outcome = await bounded((signal) =>
    extractChangeset(who.supabase, {
      sourceId,
      // The instant the grounding context is built, passed in as every date decision in this app is
      // (`src/lib/tour/dates.ts`). It is not the date on the email, which is the model's problem.
      now: new Date(),
      signal,
    }),
  );

  if (!outcome.ok) {
    // The cap is not a failure: no call was made and nothing went wrong, so it is not logged as one
    // and the reader is told when, not "try again" (M2-66).
    // The Source is written either way, so its card is in the Thread whatever happens below.
    revalidatePath("/chat");

    if (outcome.thrown instanceof ModelCallCapReached) {
      return { status: "not-read", message: capped(outcome.thrown, "saved"), text: raw };
    }

    console.error("[chat] extraction failed", outcome.thrown);

    return {
      status: "not-read",
      message: outcome.timedOut
        ? "It's saved, but reading it took too long and was stopped. Try again in a moment."
        : NOT_READ,
      text: raw,
    };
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

/**
 * Take back a Correction's revision and put the version before it back, decisions and all
 * (`undo_revision`, slice 1; ADR 0008). Who may is the function's answer: a revision whose
 * Correction is in the caller's own Thread, still pending. Nothing to report back: the Thread
 * re-renders, and a card still offering Undo is the answer.
 */
export async function undoCorrection(formData: FormData): Promise<void> {
  const changesetId = String(formData.get("changeset") ?? "");
  const who = await requireSignedInPerson();

  if (!who || changesetId === "") return;

  const { error } = await who.supabase.rpc("undo_revision", { p_changeset_id: changesetId });

  if (error) console.error("[chat] could not undo a revision", error.code, error.message);

  revalidatePath("/chat");
}

/**
 * Run one paid call under the deadline, and say whether the deadline is what stopped it.
 *
 * Own controller rather than `AbortSignal.timeout`, so that whether the deadline fired is a boolean
 * this function set and not a claim about which error class the SDK raises through the gateway.
 * Cleared on every path, including the throwing one: a Server Function that returns with a timer
 * still armed keeps the invocation alive for no reason.
 */
async function bounded(
  run: (signal: AbortSignal) => Promise<unknown>,
): Promise<{ ok: true } | { ok: false; thrown: unknown; timedOut: boolean }> {
  const deadline = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    deadline.abort();
  }, EXTRACTION_TIMEOUT_MS);

  try {
    await run(deadline.signal);
    return { ok: true };
  } catch (thrown) {
    return { ok: false, thrown, timedOut };
  } finally {
    clearTimeout(timer);
  }
}

function capped(thrown: ModelCallCapReached, outcome: CapOutcome): string {
  return capReachedMessage(thrown.cap, thrown.freesAt, new Date(), thrown.whose, outcome);
}

/** The Tour's organization, read under RLS, for a row the app writes about it. */
async function organizationOf(who: Who, tourId: string): Promise<string | null> {
  const { data, error } = await who.supabase
    .from("tour")
    .select("organization_id")
    .eq("id", tourId)
    .maybeSingle();

  if (error) console.error("[chat] could not read the tour", error.code, error.message);

  return data?.organization_id ?? null;
}

async function deleteQuestion(who: Who, id: string): Promise<void> {
  const { error } = await who.supabase.from("thread_message").delete().eq("id", id);

  if (error) console.error("[chat] could not take a question down", error.code, error.message);
}
