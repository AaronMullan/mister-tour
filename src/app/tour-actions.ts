"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";

import { requireSignedInPerson } from "@/lib/auth/person";
import { TOUR_COOKIE } from "@/lib/tour/chosen-tour";

import type { WriteState } from "./write-state";

/**
 * The Tour's own note (M2-23) — the only thing the Tour view writes.
 *
 * **A write RLS refuses does not come back as an error**, which is the measured fact both other
 * writing screens are built around and the one thing this must not get wrong. Postgres does not
 * raise on an `UPDATE` no policy admits — it matches zero rows and reports success, which over
 * PostgREST is a `204 No Content` and reaches supabase-js as `{ error: null }`. So `if (error)`
 * reports a save that never happened, for exactly the reader who was not allowed to make it. The
 * rows are asked for and counted instead. `src/app/day/[id]/edit/actions.ts` has the measurement
 * written out, including the two response shapes.
 *
 * **The third-screen trigger has fired and the extraction is not in this PR.** The OTHER copy of
 * that helper — `src/app/changeset/[id]/actions.ts`, not the day editor's — says "if a third
 * screen writes, that is the moment to extract it", and this is the third screen. (The pointer
 * named the day editor until PR #72's review followed it and found nothing there.) What is here is
 * one write rather than nine, so it is the shape and not a `write` helper; hoisting three callers
 * into one function — with a log prefix, a refusal sentence, a
 * `stampDay`, a revalidate path and the changeset screen's two extra sqlstates as parameters — is a
 * refactor of two working routes and belongs in its own PR. Recorded in `docs/BACKLOG.md` as
 * **M2-29** so the trigger is not lost by being noticed.
 *
 * **A Server Function is a public endpoint**, reachable by direct POST from any route in the app
 * (`src/lib/auth/person.ts` records how reachable, measured against a production build). So this
 * starts with `requireSignedInPerson` and validates its own input, and what the Person may write is
 * still RLS's answer: `tour_update_admin` gates on `private.is_tour_admin`. Nothing is re-derived
 * here — `canAdminTour` decides what the screen draws and is not consulted on the way in.
 */

/*
 * The refusal never names permission, which is the correction the day editor's copy records. An
 * empty result means the statement matched no row, and RLS is one of two ways that happens; the
 * other is ordinary — the Tour archived, the row changed underneath — and telling a tour admin they
 * lack permission on their own tour is both false and unactionable.
 */
const REFUSED =
  "That didn't save. The tour may have been changed, or it may not be yours to edit — reload to see where it stands.";
const FAILED = "That didn't save. Check your signal and try again.";

/**
 * Nothing in the schema bounds a `text` column, and the day editor's copy of this bound exists
 * because a direct POST wrote a 20,000-character Event title once and it rendered everywhere. The
 * same number as `notes` there, because it is the same kind of thing a human types.
 *
 * **Over-length is `refused` and not `failed`, and it took PR #72's review to say so.** It answered
 * `failed` — "check your signal and try again" — for the one condition retrying can never fix,
 * which is precisely the distinction `src/components/save-state.tsx` exists to draw and says so in
 * as many words. Measured before the fix: 4,500 characters through the real form printed the signal
 * sentence. The refusal names the limit and the length, because "too long" with no number is not
 * something anybody can act on, and the text is still on the screen to trim — the textarea is
 * controlled for that reason (`tour-notes.tsx`).
 *
 * **Past tense, and that is load-bearing rather than a style choice.** The receipt stays on screen
 * while the reader trims the box, so "that note IS 4,500 characters" stops being true the moment
 * they act on it. `was` describes the attempt, which is what a receipt is about, and it is what let
 * `tour-notes.tsx` delete two attempts at hiding the sentence instead — both of which swallowed the
 * outcome of a write. See the comment there.
 *
 * **No `maxLength` on the textarea to go with it**, deliberately: that truncates a paste silently,
 * which is the "putting words in a tour manager's mouth" the day editor's copy of this bound argues
 * against.
 *
 * **That is the argument and not the behaviour, and the difference is a live defect on `main`.** The
 * day editor's `text()` returns `null` over the limit and `setDayNotes` passes it straight into the
 * update, so an over-long Day note is written as NULL and reported as `● saved` — the existing note
 * destroyed, with a green receipt. The shape only holds for `title`, where NOT NULL catches it.
 * Established by PR #72's third review by reading the three functions end to end. Recorded against
 * **M2-30**; this action refuses instead, which is what that comment always claimed.
 */
const MAX_NOTES = 4000;

/**
 * Cleared to null rather than to an empty string. `placeOf` in `day-list.ts` was bitten by exactly
 * that distinction — free text with `??` on one side and truthiness on the other — and the reads
 * below check `.trim()`, so an empty string would be a value that renders as nothing.
 */
export async function setTourNotes(_previous: WriteState, formData: FormData): Promise<WriteState> {
  const tourId = formData.get("tour_id");
  const notes = formData.get("notes");

  if (typeof tourId !== "string" || tourId.length === 0 || typeof notes !== "string") {
    return { status: "failed", message: FAILED };
  }

  const who = await requireSignedInPerson();

  if (!who) {
    return { status: "refused", message: REFUSED };
  }

  /*
   * AFTER the identity check and not before it, which is where PR #72's second review found it: the
   * docstring above says "this starts with `requireSignedInPerson` and validates its own input", and
   * it did those two in the other order, so a signed-out direct POST got the full "that note is
   * 4,500 characters" refusal. Nothing sensitive leaks either way; the sentence was wrong and the
   * swap is free, which is the whole argument for making it.
   */
  const trimmed = notes.trim();

  if (trimmed.length > MAX_NOTES) {
    return {
      status: "refused",
      message:
        `That note was ${trimmed.length.toLocaleString("en-GB")} characters and the limit is ` +
        `${MAX_NOTES.toLocaleString("en-GB")}. Trim it and save again — nothing has been written.`,
    };
  }

  const { data, error } = await who.supabase
    .from("tour")
    .update({ notes: trimmed.length > 0 ? trimmed : null })
    .eq("id", tourId)
    .select("id");

  if (error) {
    console.error("[tour] write failed", error.code, error.message);
    return {
      status: error.code === "42501" ? "refused" : "failed",
      message: error.code === "42501" ? REFUSED : FAILED,
    };
  }

  if (!data || data.length === 0) {
    console.warn("[tour] write matched no rows — already gone, or RLS refused it silently");
    return { status: "refused", message: REFUSED };
  }

  revalidatePath("/");

  return { status: "saved", at: new Date().toISOString() };
}

/**
 * Open a different Tour (M2-55): remember the choice in a cookie and draw the Tour view again.
 *
 * Nothing is written to the database and nothing here decides what the reader may see. The cookie
 * is only ever looked up among the Tours RLS returns (`tourToOpen`), so the id is checked for shape
 * and not for access — a uuid for a Tour this reader is not on is stored and then matches nothing.
 *
 * **Twelve hours and not a year, which is what this was until PR #108's review.** The cookie beats
 * `chooseCurrentTour` for as long as it lives, and `/chat` files a pasted Source against whichever
 * Tour these screens open on — so somebody who looked up a finished run once would still be on it,
 * and pasting into it, when the next one started. A working day is long enough to look something
 * up and short enough that the app opens on the run that is happening. `signOut` clears it too.
 */
export async function chooseTour(formData: FormData): Promise<void> {
  const who = await requireSignedInPerson();
  const tourId = formData.get("tour_id");

  if (
    !who ||
    typeof tourId !== "string" ||
    // Lower case only: ids are compared with `===` against Postgres's spelling in `tourToOpen`.
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(tourId)
  ) {
    return;
  }

  (await cookies()).set(TOUR_COOKIE, tourId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 12,
  });

  // Every screen that opens on a Tour, not only this one: `/chat`, `/people` and `/sources` read
  // the same cookie.
  revalidatePath("/", "layout");
}
