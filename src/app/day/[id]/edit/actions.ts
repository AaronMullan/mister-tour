"use server";

import type { PostgrestError } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";

import { requireSignedInPerson, type SignedInPerson } from "@/lib/auth/person";
import {
  DAY_TYPES,
  EVENT_KINDS,
  type DayType,
  type EventKind,
  VISIBILITIES,
} from "@/lib/supabase/types";
import type { Visibility } from "@/lib/supabase/types";
import { markDayViewed } from "@/lib/tour/day-view";

import type { WriteState } from "./write-state";

/**
 * Everything the day editor writes (M1c-07). The first screen in this app that does.
 *
 * TWO THINGS ARE LOAD-BEARING HERE AND BOTH WERE MEASURED, NOT ASSUMED.
 *
 * **A write RLS refuses does not come back as an error.** This is the whole reason `write` below
 * exists, and it is the opposite of what the obvious code assumes. Postgres does not raise on an
 * `UPDATE` or `DELETE` that no policy admits — it matches zero rows and reports success. Over
 * PostgREST that is a bare `204 No Content`, which supabase-js hands back as `{ error: null }`.
 * Measured, as a real signed-in member against the running stack:
 *
 *     PATCH /rest/v1/day?id=eq.…   ->  204 No Content            (error: null)
 *     …with Prefer: return=representation
 *                                  ->  200 []                     (error: null, zero rows)
 *
 * So `if (error) …` — the shape every one of these functions would otherwise have been written in
 * — reports a save that never happened, for exactly the reader who was not allowed to make it.
 * docs/adr/0004 says writes must fail loudly, and this is the way they fail quietly. The answer is
 * to ask for the rows back and count them, and to do it in one place rather than in nine, so that
 * no action added later can forget: `write` is the only path to the database in this file.
 *
 * `INSERT` is the exception and does raise — `42501, new row violates row-level security policy`
 * — which is why the asymmetry is worth naming rather than trusting to memory.
 *
 * **A Server Function is a public endpoint.** It is reachable by direct POST, so every one of
 * these starts with `requireSignedInPerson` and every one validates its own input. The proxy is
 * not the gate — `src/lib/auth/person.ts` records what was measured about that. What a Person may
 * *write* is still RLS's answer and is not second-guessed here (docs/adr/0002): the check below is
 * "is anybody there", and Postgres answers "may they".
 */

/*
 * The refusal never names permission, and that is a correction. It used to read "you don't have
 * permission to change this day", which is a guess: an empty result means the statement matched no
 * row, and RLS is only one of the two ways that happens. The other is ordinary — two admins on one
 * Day, the first removes a row, the second saves it — and telling a tour admin they lack permission
 * on their own tour is both false and unactionable. Neither cause is separable from here, so the
 * sentence says what is certainly true and what to do about it.
 */
const REFUSED =
  "That didn't save. The row may have been changed or removed, or this day may not be yours to edit — reload to see where it stands.";
const FAILED = "That didn't save. Check your signal and try again.";

/**
 * The only way this file touches the database.
 *
 * Three outcomes and they are deliberately distinct on the screen, because the recovery differs: a
 * refusal never succeeds however many times it is pressed, and a transport failure usually does.
 * `rows` is the half that cannot be skipped — see the header.
 */
async function write(
  run: (
    who: SignedInPerson,
  ) => PromiseLike<{ data: { id: string }[] | null; error: PostgrestError | null }>,
  /**
   * `stampDay` is the Day this write changed, and passing it stops the editor marking its own work
   * as news (M1c-09). `private.touch_day_updated_at` moves `day.updated_at` on every Event write,
   * and the Day Sheet compares that against `day_view.viewed_at` — which the editor route never
   * touches, because it is a different route. So without this, a tour manager who retimes three
   * rows and navigates back reads "Changed since you last read this" over three rows they just
   * typed, and the Tour view grows a dot on the Day they were working on. The marker means "this
   * moved while you weren't looking"; writing a row is the strongest evidence there is that you
   * were.
   */
  { revalidate, stampDay }: { revalidate?: string; stampDay?: string } = {},
): Promise<WriteState> {
  const who = await requireSignedInPerson();

  if (!who) {
    return { status: "refused", message: REFUSED };
  }

  const { data, error } = await run(who);

  if (error) {
    // A refused INSERT lands here rather than below, because that one does raise. Same message to
    // the reader either way — they cannot act on the difference — but the log keeps it.
    console.error("[day-editor] write failed", error.code, error.message);
    return {
      status: error.code === "42501" ? "refused" : "failed",
      message: error.code === "42501" ? REFUSED : FAILED,
    };
  }

  if (!data || data.length === 0) {
    console.warn("[day-editor] write matched no rows — RLS refused it silently");
    return { status: "refused", message: REFUSED };
  }

  if (stampDay) {
    // After the write and never before it: the point is to record the state this Person has
    // just put the Day into. Failure is logged inside and swallowed, and costs one stale marker.
    await markDayViewed(who.supabase, stampDay);
  }

  if (revalidate) {
    revalidatePath(revalidate);
  }

  return { status: "saved", at: new Date().toISOString() };
}

/*
 * Nothing in the schema bounds the length of a `text` column, so a direct POST wrote a
 * 20,000-character Event title once and it rendered on the Day Sheet, the copy-as-text export and
 * the print view. Admin-only and therefore self-inflicted, but this file's whole framing is that
 * every action validates its own input, and length was the one dimension neither helper bounded.
 *
 * Generous rather than tight, because these are free text a human types and the schema is not the
 * place to argue with them: a title is a line on a sheet, a note is a paragraph. `null` for a field
 * that is over — the caller gets the ordinary "give the row a name" refusal rather than silent
 * truncation, which would put words in a tour manager's mouth.
 */
const MAX_TEXT = { title: 200, location: 200, notes: 4000, default: 200 } as const;

/** A field out of a caller-supplied form, trimmed and bounded, or null. */
function text(formData: FormData, name: string): string | null {
  const value = formData.get(name);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const limit = name in MAX_TEXT ? MAX_TEXT[name as keyof typeof MAX_TEXT] : MAX_TEXT.default;

  return trimmed.length > 0 && trimmed.length <= limit ? trimmed : null;
}

/** A member of a closed set, or null. Never a cast — the caller writes this form. */
function oneOf<T extends string>(
  formData: FormData,
  name: string,
  allowed: readonly T[],
): T | null {
  const value = formData.get(name);
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

/**
 * The day type — the five chips at the top of `design/DayEditor.dc.html`.
 *
 * `DAY_TYPES` comes from the generated enum (M1a-10), so adding a sixth day type is a migration
 * and a regenerate rather than a list to remember to update here.
 */
export async function setDayType(_previous: WriteState, formData: FormData): Promise<WriteState> {
  const dayId = text(formData, "day_id");
  const dayType = oneOf<DayType>(formData, "day_type", DAY_TYPES);

  if (!dayId || !dayType) {
    return { status: "failed", message: FAILED };
  }

  return write(
    ({ supabase }) =>
      supabase.from("day").update({ day_type: dayType }).eq("id", dayId).select("id"),
    { revalidate: `/day/${dayId}`, stampDay: dayId },
  );
}

/**
 * The Day's own note — the paragraph `design/Main.dc.html` prints under the header, and on the
 * real tour the only content three of the eight Days have.
 *
 * Cleared to null rather than to an empty string, because `placeOf` in `day-list.ts` was bitten by
 * exactly that distinction: free text with nothing constraining it, `??` on one side and
 * truthiness on the other, and a row that rendered blank.
 */
export async function setDayNotes(_previous: WriteState, formData: FormData): Promise<WriteState> {
  const dayId = text(formData, "day_id");

  if (!dayId) {
    return { status: "failed", message: FAILED };
  }

  return write(
    ({ supabase }) =>
      supabase
        .from("day")
        .update({ notes: text(formData, "notes") })
        .eq("id", dayId)
        .select("id"),
    { revalidate: `/day/${dayId}`, stampDay: dayId },
  );
}

/**
 * A schedule row, created or edited.
 *
 * **`kind` is the field this task owns**, and it is the only one on the row whose value is not free
 * text. The column decides which row the Day Sheet draws in orange, and it exists because matching
 * on the title fails silently the first time somebody types "Showtime" (M1c-04). Until now the only
 * thing that could write it was SQL.
 *
 * The empty string is a real value here and means "no kind" — an ordinary row. It has to be
 * expressible or a row promoted to the set by mistake could never be demoted again, which is the
 * bug a `kind` control without a null option always has.
 *
 * A title with no time is kept rather than refused. CONTEXT.md says a thing without a time is not
 * an Event, and it is right — but the sheet already renders one with an empty time column, and
 * refusing it here would mean a tour manager who knows there is a soundcheck but not when cannot
 * write it down at all. `starts_at_local` is nullable in the schema for the same reason.
 */
export async function saveEvent(_previous: WriteState, formData: FormData): Promise<WriteState> {
  const dayId = text(formData, "day_id");
  const eventId = text(formData, "event_id");
  const title = text(formData, "title");

  if (!dayId || !title) {
    return {
      status: "failed",
      message: title ? FAILED : "Give the row a name — that is what the sheet prints.",
    };
  }

  /*
   * Absent, empty and invalid are three different things, and the first version made them two.
   * `kindValue !== "" && kind === null` is true when the field is simply not in the form at all,
   * so a hand-built POST that omitted `kind` was answered "check your signal and try again" —
   * retry advice for something retrying cannot fix, and it swallowed the real complaint about
   * every other field on the row. Reproduced by the review.
   *
   * Absent and empty both mean an ordinary row: the form always sends `kind`, so absence is a
   * caller who did not, and "no kind" is the honest reading of that. Only a value that is present
   * and not in the enum is somebody making one up, and only that is refused.
   */
  const kindValue = formData.get("kind");
  const kind: EventKind | null =
    typeof kindValue === "string" && kindValue !== ""
      ? oneOf<EventKind>(formData, "kind", EVENT_KINDS)
      : null;

  if (typeof kindValue === "string" && kindValue !== "" && kind === null) {
    return { status: "failed", message: "That isn't a kind of row. Pick one from the list." };
  }

  /*
   * The time is validated here and not only by the field's `pattern`, because a Server Function is
   * reachable by direct POST and a pattern is a browser convenience (see `src/lib/auth/person.ts`
   * for exactly how reachable). Postgres would refuse a malformed `time` anyway — with a 22007 the
   * reader could do nothing with — so this turns it into a sentence instead.
   *
   * `null` is a real value and different from invalid: an Event whose time nobody knows yet is
   * kept, which is the same call the column being nullable made (see below).
   */
  const startsAt = text(formData, "starts_at_local");

  if (startsAt !== null && !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(startsAt)) {
    return { status: "failed", message: "Times are 24-hour, like 21:00 or 00:30." };
  }

  const fields = {
    title,
    starts_at_local: startsAt,
    location: text(formData, "location"),
    day_offset: formData.get("day_offset") === "1" ? 1 : 0,
    kind,
  };

  return write(
    async ({ supabase }) => {
      if (eventId) {
        /*
         * Scoped to the Day as well as the Event. RLS already stops the write itself — the policy
         * gates USING *and* WITH CHECK on `can_admin_day(day_id)`, and `fields` carries no
         * `day_id`, so nothing here can move an Event between Days. What the second predicate
         * closes is smaller and free: a caller pairing a real `event_id` with somebody else's
         * `day_id` had the *other* Day's sheet revalidated below.
         */
        return supabase
          .from("event")
          .update(fields)
          .eq("id", eventId)
          .eq("day_id", dayId)
          .select("id");
      }

      /*
       * `organization_id` is read off the Day rather than taken from the form or from the caller's
       * own Person, and the difference is M1a-09. That migration made `event_day_id_fkey`
       * composite — `(day_id, organization_id)` references `day(id, organization_id)` — so the only
       * value that can satisfy it is the Day's own. Letting the caller name it would let a direct
       * POST name the tenant, and taking it from the session's Person would be right only for as
       * long as a Person and the Days they administer are never in different organizations, which
       * is a promise nothing in the schema makes.
       *
       * The read is RLS's answer too, so a Day the caller cannot see comes back as nothing and is
       * refused here rather than becoming an insert against an id they guessed.
       */
      const { data: day, error: dayError } = await supabase
        .from("day")
        .select("organization_id")
        .eq("id", dayId)
        .maybeSingle();

      if (dayError) {
        return { data: null, error: dayError };
      }

      if (!day) {
        return { data: [], error: null };
      }

      return supabase
        .from("event")
        .insert({ ...fields, day_id: dayId, organization_id: day.organization_id })
        .select("id");
    },
    { revalidate: `/day/${dayId}`, stampDay: dayId },
  );
}

/** Remove a schedule row. */
export async function deleteEvent(_previous: WriteState, formData: FormData): Promise<WriteState> {
  const dayId = text(formData, "day_id");
  const eventId = text(formData, "event_id");

  if (!dayId || !eventId) {
    return { status: "failed", message: FAILED };
  }

  // Scoped to the Day for the same reason the update is — see `saveEvent`.
  return write(
    ({ supabase }) =>
      supabase.from("event").delete().eq("id", eventId).eq("day_id", dayId).select("id"),
    { revalidate: `/day/${dayId}`, stampDay: dayId },
  );
}

/**
 * The STAFF ONLY toggle on the HOTEL card — whole-record visibility (docs/adr/0002, CONTEXT.md).
 *
 * It applies to the record, never to a field, and there is no middle state: a member does not
 * receive a staff-only booking at all. Flipping this to `staff` therefore does not grey a section
 * out for them, it removes it — which is what the toggle has to mean for the person pressing it,
 * and is why the label beside it says so.
 */
export async function setBookingVisibility(
  _previous: WriteState,
  formData: FormData,
): Promise<WriteState> {
  const dayId = text(formData, "day_id");
  const bookingId = text(formData, "booking_id");
  const visibility = oneOf<Visibility>(formData, "visibility", VISIBILITIES);

  if (!dayId || !bookingId || !visibility) {
    return { status: "failed", message: FAILED };
  }

  return write(
    ({ supabase }) =>
      supabase
        .from("accommodation_booking")
        .update({ visibility })
        .eq("id", bookingId)
        .select("id"),
    { revalidate: `/day/${dayId}`, stampDay: dayId },
  );
}
