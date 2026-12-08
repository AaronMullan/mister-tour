"use server";

import type { PostgrestError } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";

import { requireSignedInPerson, type SignedInPerson } from "@/lib/auth/person";
import {
  DAY_TYPES,
  EVENT_KINDS,
  TRAVEL_MODES,
  type DayType,
  type EventKind,
  type TravelMode,
  VISIBILITIES,
} from "@/lib/supabase/types";
import type { Visibility } from "@/lib/supabase/types";
import { changedOnly } from "@/lib/tour/changed-fields";
import { resolveTimeZone } from "@/lib/tour/dates";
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
/** `23505` — a unique constraint, which on this screen only ever means one thing (M2-22). */
const ALREADY_THERE =
  "They are already on this one. Reload to see where it stands — nothing has been changed.";

/** An UPDATE from a whole-record form whose request does not say what changed (M2-53). */
const NO_CHANGED =
  "That didn't save — this page is out of date. Reload it and make the change again; nothing has been written.";
const NOTHING_CHANGED =
  "Nothing here has been changed since it was last saved, so nothing was written.";

/**
 * The answer for an UPDATE with nothing to write, or null when there is something (M2-53).
 *
 * Both are refusals and neither reaches `write`, which PR #107's review asked for: the first
 * version read the row instead and answered `saved`, so a press that wrote nothing stamped the Day
 * as viewed, and a member who could read the row was told `saved` where the UPDATE had matched
 * zero rows. A request with no `changed` at all is a page from before this field existed, and is
 * told to reload rather than told it saved.
 */
function nothingToWrite(formData: FormData, changed: object): WriteState | null {
  if (typeof formData.get("changed") !== "string") {
    return { status: "refused", message: NO_CHANGED };
  }

  return Object.keys(changed).length === 0 ? { status: "refused", message: NOTHING_CHANGED } : null;
}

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
    /*
     * A refused INSERT lands here rather than below, because that one does raise. Same message to
     * the reader either way — they cannot act on the difference — but the log keeps it.
     *
     * **`23505` is the third code and it needs its own sentence, which triage of PR #73 found.** It
     * is what `travel_person_unique_per_travel` and its booking twin raise when somebody is added to
     * a leg they are already on — reachable by two tabs, or by a stale page whose picker still
     * offers them. Retrying never fixes it, so it is `refused` rather than `failed`, and the
     * distinction is the whole reason `src/components/save-state.tsx` draws the two differently.
     */
    console.error("[day-editor] write failed", error.code, error.message);

    if (error.code === "23505") {
      return { status: "refused", message: ALREADY_THERE };
    }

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
 * place to argue with them: a title is a line on a sheet, a note is a paragraph.
 *
 * **This paragraph used to say a field over the limit comes back as `null`, and that was the defect
 * rather than the design** (M2-30, fixed by M2-22 — see `bounded` below). It does not any more: over
 * the limit is its own outcome, the caller has to handle it, and `overLength` names both numbers.
 * Nothing truncates, which is the half that was always true and always the point.
 */
const MAX_TEXT = { title: 200, location: 200, notes: 4000, default: 200 } as const;

/**
 * A field out of a caller-supplied form, trimmed and bounded — as a decision, not a value.
 *
 * **This used to return `null` over the limit and that is silent data loss, which M2-30 recorded and
 * M2-22 is the widening that had to fix.** `setDayNotes` passed the `null` straight into the update,
 * so a Day note one character over 4,000 was written as NULL — the existing note destroyed — and
 * reported as `● saved`. The shape only ever held for `title`, where NOT NULL turned the same bug
 * into an ordinary refusal. AGENTS.md's rule is that widening a helper's callers makes its unstated
 * preconditions live, and this task widens it by seven fields across two tables, every one of them
 * nullable; leaving it would be shipping seven more ways to erase a value and be told it saved.
 *
 * **So over-length is now its own outcome and the caller must handle it.** Three states rather than
 * two — a value, nothing (`null`, which really is "clear this column"), and too long, which is
 * `refused` and never `failed`: retrying is exactly what cannot fix it, which is the distinction
 * `src/components/save-state.tsx` exists to draw. `overLength` below turns one into the sentence,
 * which names the limit and the length because "too long" with no number is not actionable.
 *
 * Nothing truncates. `src/app/tour-actions.ts` argues that at length and it is the same argument
 * here: truncating a paste puts words in a tour manager's mouth, and the text is still on the screen
 * to trim.
 */
type Bounded = { ok: true; value: string | null } | { ok: false; length: number; limit: number };

function bounded(formData: FormData, name: string): Bounded {
  const value = formData.get(name);

  if (typeof value !== "string") {
    return { ok: true, value: null };
  }

  const trimmed = value.trim();
  const limit = name in MAX_TEXT ? MAX_TEXT[name as keyof typeof MAX_TEXT] : MAX_TEXT.default;

  if (trimmed.length > limit) {
    return { ok: false, length: trimmed.length, limit };
  }

  return { ok: true, value: trimmed.length > 0 ? trimmed : null };
}

/** The refusal for a field that is over its bound. Past tense — see `src/app/tour-actions.ts`. */
function overLength(
  field: string,
  { length, limit }: { length: number; limit: number },
): WriteState {
  return {
    status: "refused",
    message:
      `That ${field} was ${length.toLocaleString("en-GB")} characters and the limit is ` +
      `${limit.toLocaleString("en-GB")}. Trim it and save again — nothing has been written.`,
  };
}

/**
 * Read several bounded fields at once, answering with the first refusal or with all of the values.
 *
 * The alternative is a guard clause per field, which is six of them on `saveTravel` alone and is how
 * one gets forgotten. The name in the refusal is the form field's, humanised, so the sentence says
 * which box to trim.
 */
function boundedFields<K extends string>(
  formData: FormData,
  names: readonly K[],
): { ok: true; values: Record<K, string | null> } | { ok: false; refusal: WriteState } {
  const values = {} as Record<K, string | null>;

  for (const name of names) {
    const read = bounded(formData, name);

    if (!read.ok) {
      return { ok: false, refusal: overLength(name.replace(/_/g, " "), read) };
    }

    values[name] = read.value;
  }

  return { ok: true, values };
}

/**
 * The same read where the caller has nothing to say about the bound — a `day_id` or a `travel_id`,
 * which is a uuid this app wrote and is never near 200 characters.
 *
 * A uuid over the limit is a malformed request rather than a human's mistake, and `null` sends it
 * down the ordinary "give it an id" branch every one of these functions already has.
 */
function text(formData: FormData, name: string): string | null {
  const read = bounded(formData, name);
  return read.ok ? read.value : null;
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
 * The Day's city — the field that answers the unresolved chip.
 *
 * **Nothing under `src/` wrote `day.city`, and the chip that asks for it is on two screens.**
 * `unresolvedLabel` in `src/lib/tour/day-list.ts` derives it rather than storing it: `placeOf` reads
 * the linked Venue's name and then this column, so a travel Day with neither draws `DESTINATION?` on
 * the Tour view and on the Day Sheet. The two `day` columns this file already wrote were `day_type`
 * and `notes` — grepped before this one was added, when those were the only `from("day").update`
 * calls under `src/` — the Venue card
 * on this screen is read-only by choice, and `day` is a Changeset target with `city` among its
 * extractable columns — so the only way to answer that question was to paste something into `/chat`
 * and approve the proposal. A fine way to enter an advance and no way to type in a city somebody has
 * just decided on. Aaron reported exactly that, against 31 Aug on the deployed tour.
 *
 * **It answers the travel chip and it does not always clear one**, which is the limit the field's
 * own hint states rather than hides: a show, press or rehearsal Day asks for a *Venue*, and choosing
 * one means a picker this app does not have (`page.tsx` records that call). A city on one of those
 * is still worth writing — with no Venue to name it, `titleOf` falls through to `placeOf` and the
 * city becomes what both screens call the Day — and the chip stays up regardless. This sentence
 * said the city prints "under the venue name" until M2-37's review, which is what happens on a Day
 * that has a Venue and therefore has no chip to talk about.
 *
 * Cleared to null rather than to an empty string, which is `setDayNotes`'s reason and the column's
 * own meaning: no city decided, not a city that is blank.
 */
export async function setDayCity(_previous: WriteState, formData: FormData): Promise<WriteState> {
  const dayId = text(formData, "day_id");
  const city = bounded(formData, "city");

  if (!dayId) {
    return { status: "failed", message: FAILED };
  }

  // Over the limit is its own outcome and never a silent `null` — see `bounded`, and M2-30, which
  // is the bug that shape exists to stop: an over-long value erasing the column and reporting saved.
  if (!city.ok) {
    return overLength("city", city);
  }

  return write(
    ({ supabase }) =>
      supabase.from("day").update({ city: city.value }).eq("id", dayId).select("id"),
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
  const notes = bounded(formData, "notes");

  if (!dayId) {
    return { status: "failed", message: FAILED };
  }

  // M2-30, and this is the line it was about: `text()` answered null over the limit and this passed
  // it into the update, so an over-long note erased the note and reported `● saved`.
  if (!notes.ok) {
    return overLength("note", notes);
  }

  return write(
    ({ supabase }) =>
      supabase.from("day").update({ notes: notes.value }).eq("id", dayId).select("id"),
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
  const fieldsRead = boundedFields(formData, ["title", "location", "starts_at_local"] as const);

  if (!fieldsRead.ok) {
    return fieldsRead.refusal;
  }

  const { title, location } = fieldsRead.values;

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
  const startsAt = fieldsRead.values.starts_at_local;

  if (startsAt !== null && !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(startsAt)) {
    return { status: "failed", message: "Times are 24-hour, like 21:00 or 00:30." };
  }

  const fields = {
    title,
    starts_at_local: startsAt,
    location,
    day_offset: formData.get("day_offset") === "1" ? 1 : 0,
    kind,
  };

  // Only what the form says was touched (M2-53). An INSERT writes every field.
  const changed = changedOnly(formData, fields);
  const nothing = eventId ? nothingToWrite(formData, changed) : null;

  if (nothing) {
    return nothing;
  }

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
          .update(changed)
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

/* Travel ------------------------------------------------------------------------------------------ */

/**
 * A Travel leg, created or edited (M2-28 item 4).
 *
 * **Nothing under `src/` wrote this table until now**, which M2-22 measured and which is why "I
 * tried adding a flight" had only one answer — paste the email into `/chat` and approve the
 * Changeset. That is a fine way to enter an advance and a poor way to fix a departure time.
 *
 * **The two zone columns are here and every other editor on this screen leaves zones alone**, which
 * is a departure worth its line. The day editor does not offer `day.timezone` because the zone
 * belongs to the Day and no artboard asks; Travel is the record that *crosses* zones, and
 * `travelLines` in `day-sheet.ts` says what happens when both ends are printed against one — "a
 * JFK→LAX leg reads `08:00 – 11:00` under a header naming one zone, which turns a six-hour flight
 * into a three-hour one". `depart_timezone` and `arrive_timezone` exist for that, the sheet already
 * renders them, and without a control here the only way to set one stays `/chat`.
 *
 * A zone must be a region name `Intl` resolves, and is written back in `Intl`'s spelling — see
 * `resolveTimeZone`, which records what that does and does not promise (M2-54 refused abbreviations). Empty clears the column, which is a real value:
 * it means "this end is in the Day's zone", and the sheet reads null exactly that way.
 *
 * `visibility` is deliberately not on this form. It is one press with a consequence a sentence has
 * to explain, so it is the toggle beside the heading — the same shape and the same component as the
 * booking's, rather than a select among nine other fields.
 */
export async function saveTravel(_previous: WriteState, formData: FormData): Promise<WriteState> {
  const dayId = text(formData, "day_id");
  const travelId = text(formData, "travel_id");
  const mode = oneOf<TravelMode>(formData, "mode", TRAVEL_MODES);

  const read = boundedFields(formData, [
    "carrier",
    "reference",
    "origin",
    "destination",
    "notes",
    "depart_at_local",
    "arrive_at_local",
    "depart_timezone",
    "arrive_timezone",
  ] as const);

  if (!read.ok) {
    return read.refusal;
  }

  if (!dayId) {
    return { status: "failed", message: FAILED };
  }

  if (!mode) {
    return { status: "failed", message: "That isn't a way of travelling. Pick one from the list." };
  }

  /*
   * Both ends validated here and not only by the field's `pattern`, for the reason `saveEvent`
   * gives: a Server Function is reachable by direct POST and a pattern is a browser convenience.
   * Null is a real value and different from invalid — a leg whose landing time nobody has yet is
   * kept, which is what the column being nullable already says.
   */
  const times: Record<string, string | null> = {};

  for (const field of ["depart_at_local", "arrive_at_local"] as const) {
    const value = read.values[field];

    if (value !== null && !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value)) {
      return { status: "failed", message: "Times are 24-hour, like 21:00 or 00:30." };
    }

    times[field] = value;
  }

  const zones: Record<string, string | null> = {};

  for (const field of ["depart_timezone", "arrive_timezone"] as const) {
    const value = read.values[field];
    const resolved = value === null ? null : resolveTimeZone(value);

    if (value !== null && resolved === null) {
      return {
        status: "refused",
        message: `“${value}” isn't a time zone this can use. Use the place's name, like America/New_York, not an abbreviation like EST — or leave it blank for the day's own zone.`,
      };
    }

    zones[field] = resolved;
  }

  const fields = {
    mode,
    carrier: read.values.carrier,
    reference: read.values.reference,
    origin: read.values.origin,
    destination: read.values.destination,
    notes: read.values.notes,
    depart_at_local: times.depart_at_local,
    arrive_at_local: times.arrive_at_local,
    depart_timezone: zones.depart_timezone,
    arrive_timezone: zones.arrive_timezone,
    arrive_day_offset: formData.get("arrive_day_offset") === "1" ? 1 : 0,
  };

  // Only what the form says was touched (M2-53) — see `saveEvent`.
  const changed = changedOnly(formData, fields);
  const nothing = travelId ? nothingToWrite(formData, changed) : null;

  if (nothing) {
    return nothing;
  }

  return write(
    async ({ supabase }) => {
      if (travelId) {
        // Scoped to the Day as well, for `saveEvent`'s reason: RLS already stops the write and
        // `fields` carries no `day_id`, so this only closes a caller pairing a real `travel_id`
        // with somebody else's `day_id` and having the other Day's sheet revalidated below.
        return supabase
          .from("travel")
          .update(changed)
          .eq("id", travelId)
          .eq("day_id", dayId)
          .select("id");
      }

      // `organization_id` off the Day and never off the form or the caller's own Person — M1a-09
      // made `travel_day_id_fkey` composite, so the Day's own value is the only one that satisfies
      // it, and the read is RLS's answer so a Day this caller cannot see comes back as nothing.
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
        .from("travel")
        .insert({ ...fields, day_id: dayId, organization_id: day.organization_id })
        .select("id");
    },
    { revalidate: `/day/${dayId}`, stampDay: dayId },
  );
}

/** Remove a Travel leg. Its assignments go with it — `on delete cascade` in the migration. */
export async function deleteTravel(_previous: WriteState, formData: FormData): Promise<WriteState> {
  const dayId = text(formData, "day_id");
  const travelId = text(formData, "travel_id");

  if (!dayId || !travelId) {
    return { status: "failed", message: FAILED };
  }

  return write(
    ({ supabase }) =>
      supabase.from("travel").delete().eq("id", travelId).eq("day_id", dayId).select("id"),
    { revalidate: `/day/${dayId}`, stampDay: dayId },
  );
}

/**
 * The STAFF ONLY toggle on a Travel leg — the same control and the same sentence as the booking's.
 *
 * M2-17's write-up leans on the fact that a Travel leg's visibility could not be changed from any
 * screen in either direction; M2-28 item 4 records it. This is that.
 */
export async function setTravelVisibility(
  _previous: WriteState,
  formData: FormData,
): Promise<WriteState> {
  const dayId = text(formData, "day_id");
  const travelId = text(formData, "travel_id");
  const visibility = oneOf<Visibility>(formData, "visibility", VISIBILITIES);

  if (!dayId || !travelId || !visibility) {
    return { status: "failed", message: FAILED };
  }

  return write(
    ({ supabase }) =>
      supabase
        .from("travel")
        .update({ visibility })
        .eq("id", travelId)
        .eq("day_id", dayId)
        .select("id"),
    { revalidate: `/day/${dayId}`, stampDay: dayId },
  );
}

/* Who is on it (M2-22) ----------------------------------------------------------------------------- */

/**
 * Put a Person on a Travel leg, or take them off it.
 *
 * **`organization_id` comes off the parent record and not off the Person**, which looks like the
 * arbitrary half of a choice and is not. `travel_person` carries two composite foreign keys —
 * `(travel_id, organization_id)` and `(person_id, organization_id)` — so whichever one this reads,
 * Postgres checks the other against it and a cross-tenant pairing is refused rather than written.
 * Reading the Travel is the half that is also an authorization read: it comes back under RLS, so a
 * leg this caller cannot see answers nothing and the insert never happens.
 *
 * **The visibility of the leg is not consulted and must not be.** An assignment says who is on a
 * flight; it does not decide who may read it. That stays on the Travel record, which is the line the
 * migration draws and the reason "may I see my own flight" is a separate backlog entry rather than
 * something this function quietly answers.
 */
export async function assignToTravel(
  _previous: WriteState,
  formData: FormData,
): Promise<WriteState> {
  const dayId = text(formData, "day_id");
  const travelId = text(formData, "travel_id");
  const personId = text(formData, "person_id");
  const seat = bounded(formData, "seat");

  if (!seat.ok) {
    return overLength("seat", seat);
  }

  if (!dayId || !travelId || !personId) {
    return { status: "failed", message: "Pick who is on this leg." };
  }

  return write(
    async ({ supabase }) => {
      const { data: travel, error: travelError } = await supabase
        .from("travel")
        .select("organization_id")
        .eq("id", travelId)
        .eq("day_id", dayId)
        .maybeSingle();

      if (travelError) {
        return { data: null, error: travelError };
      }

      if (!travel) {
        return { data: [], error: null };
      }

      return supabase
        .from("travel_person")
        .insert({
          travel_id: travelId,
          person_id: personId,
          seat: seat.value,
          organization_id: travel.organization_id,
        })
        .select("id");
    },
    { revalidate: `/day/${dayId}`, stampDay: dayId },
  );
}

/**
 * Take a Person off a Travel leg.
 *
 * **The Day is verified rather than taken on trust, which every other action in this file does by
 * pairing two ids in one predicate and this one cannot** — `travel_person` carries no `day_id`, and
 * PostgREST has no way to filter a delete through an embed. Found by triage of PR #73. RLS refuses
 * the delete either way, so what the check closes is smaller and is not nothing: a POST pairing a
 * real `assignment_id` with a *different* Day this caller also administers would have stamped that
 * Day as read and revalidated its sheet — suppressing the "changed since you last read this" marker
 * on a Day nobody opened, which is the exact thing `stampDay` exists to protect.
 */
export async function unassignFromTravel(
  _previous: WriteState,
  formData: FormData,
): Promise<WriteState> {
  const dayId = text(formData, "day_id");
  const assignmentId = text(formData, "assignment_id");

  if (!dayId || !assignmentId) {
    return { status: "failed", message: FAILED };
  }

  return write(
    async ({ supabase }) => {
      const { data: row, error: readError } = await supabase
        .from("travel_person")
        .select("id, travel(day_id)")
        .eq("id", assignmentId)
        .maybeSingle();

      if (readError) {
        return { data: null, error: readError };
      }

      // Unreadable, gone, or on another Day: all three are "no row to remove", which is the answer
      // the reader gets for any of them and the same collapse the rest of this file makes.
      if (!row || row.travel?.day_id !== dayId) {
        return { data: [], error: null };
      }

      return supabase.from("travel_person").delete().eq("id", assignmentId).select("id");
    },
    { revalidate: `/day/${dayId}`, stampDay: dayId },
  );
}

/** Put a Person in a room on a booking. The twin of `assignToTravel` in every respect. */
export async function assignToBooking(
  _previous: WriteState,
  formData: FormData,
): Promise<WriteState> {
  const dayId = text(formData, "day_id");
  const bookingId = text(formData, "booking_id");
  const personId = text(formData, "person_id");
  const room = bounded(formData, "room");

  if (!room.ok) {
    return overLength("room", room);
  }

  if (!dayId || !bookingId || !personId) {
    return { status: "failed", message: "Pick whose room this is." };
  }

  return write(
    async ({ supabase }) => {
      const { data: booking, error: bookingError } = await supabase
        .from("accommodation_booking")
        .select("organization_id")
        .eq("id", bookingId)
        .eq("day_id", dayId)
        .maybeSingle();

      if (bookingError) {
        return { data: null, error: bookingError };
      }

      if (!booking) {
        return { data: [], error: null };
      }

      return supabase
        .from("accommodation_booking_person")
        .insert({
          accommodation_booking_id: bookingId,
          person_id: personId,
          room: room.value,
          organization_id: booking.organization_id,
        })
        .select("id");
    },
    { revalidate: `/day/${dayId}`, stampDay: dayId },
  );
}

/** Take a Person out of a room. The twin of `unassignFromTravel`, including the Day check. */
export async function unassignFromBooking(
  _previous: WriteState,
  formData: FormData,
): Promise<WriteState> {
  const dayId = text(formData, "day_id");
  const assignmentId = text(formData, "assignment_id");

  if (!dayId || !assignmentId) {
    return { status: "failed", message: FAILED };
  }

  return write(
    async ({ supabase }) => {
      const { data: row, error: readError } = await supabase
        .from("accommodation_booking_person")
        .select("id, accommodation_booking(day_id)")
        .eq("id", assignmentId)
        .maybeSingle();

      if (readError) {
        return { data: null, error: readError };
      }

      if (!row || row.accommodation_booking?.day_id !== dayId) {
        return { data: [], error: null };
      }

      return supabase
        .from("accommodation_booking_person")
        .delete()
        .eq("id", assignmentId)
        .select("id");
    },
    { revalidate: `/day/${dayId}`, stampDay: dayId },
  );
}

/* The Venue (M2-49) --------------------------------------------------------------------------- */

/**
 * The Venue this Day is at, and who to ring there.
 *
 * **Nothing under `src/` wrote `venue` or `venue_person` before this.** Grepped rather than
 * recalled: `from("venue")` was one `select` in `grounding.ts`, and the only write path was
 * `public.apply_changeset` approving an extracted proposal. So an address somebody simply knows had
 * to travel through `/chat` or through a hand-written `UPDATE`, and on this tour it went through
 * the second — production's `venue` rows and `supabase/seed.sql` have disagreed ever since.
 *
 * **The write rule is `venue`'s own and it is organization-wide**, where every other action in this
 * file is Day-scoped: `venue_update_org_admin` tests `private.is_org_admin`, meaning admin of at
 * least one Tour in the organization, and a Venue outlives any one of them.
 *
 * **That is a wider rule than this route's gate, and the gate is still the right guard — which is a
 * correction to M2-49's entry rather than a concession to it.** The entry expected this task to
 * need a `public.is_org_admin` wrapper, the way M1c-07 needed `public.can_admin_day`, or else to
 * accept a narrower question and hide a control the policy would admit. Neither is so, because the
 * narrower question *implies* the wider one here. `can_admin_day` resolves to
 * `is_tour_admin(day.tour_id)`; `is_org_admin(O)` is "admin of at least one Tour in O"; and
 * `day_venue_id_fkey` has been the composite `(venue_id, organization_id)` since M1a-09, so the
 * linked Venue is necessarily in the same organization as the Day. Administering this Day's Tour is
 * therefore sufficient for the venue policies, and the editor page already refuses anybody else at
 * the door. Nothing is drawn that RLS would refuse, and no new function was written to establish it.
 *
 * **That gate is the page's and not these actions'.** None of the three calls `can_admin_day`; what
 * guards a POST is the venue policy alone, as for every Server Function here (AGENTS.md). So an
 * admin of one Tour who is a plain member of another can POST one of these with the second Tour's
 * Day and it writes — which is the policy's own answer, since that Venue is in their organization,
 * and not something the page gate was ever stopping. Read off the code by PR #103's review, not run.
 *
 * **`rls.sql` asserts the `venue` write pair for the first time here.** Its venue-side write
 * assertions were all on `venue_person`, so "the rule is already in the database" leaned on a rule
 * the suite never ran. A crew member's UPDATE matching zero rows and an admin's matching one are
 * both asserted now, which is what makes the paragraph above checkable rather than argued.
 */

/**
 * The Venue on this Day, read under RLS — never the id the form sent.
 *
 * Every other action here pairs two ids in one predicate (`.eq("id", …).eq("day_id", …)`) and
 * `venue` cannot: it carries no `day_id`, because a Venue belongs to the organization and is linked
 * from as many Days as play there. So the Day is the authority and the Venue is derived from it,
 * which is stronger than a pairing check — there is no venue id on these forms at all.
 *
 * What that closes is the same thing `unassignFromTravel` closes and it is not nothing. An org
 * admin may write every Venue in the organization, so a POST naming another Venue would not be
 * refused by RLS; it would be written, and then this Day's sheet revalidated for an edit made
 * somewhere else entirely.
 */
async function venueOfDay(
  supabase: SignedInPerson["supabase"],
  dayId: string,
): Promise<
  | { ok: true; venueId: string; organizationId: string }
  | { ok: false; error: PostgrestError | null }
> {
  const { data, error } = await supabase
    .from("day")
    .select("venue_id, organization_id")
    .eq("id", dayId)
    .maybeSingle();

  if (error) {
    return { ok: false, error };
  }

  // Unreadable, gone, or a Day with no Venue linked: all three are "there is no Venue to write",
  // which is the same collapse the rest of this file makes and the same answer the reader gets.
  if (!data?.venue_id) {
    return { ok: false, error: null };
  }

  return { ok: true, venueId: data.venue_id, organizationId: data.organization_id };
}

/**
 * A whole number out of a caller-supplied form — the first this file has read.
 *
 * **Bounded by what the column can hold and not by what a room can hold.** `venue.capacity` is
 * `integer`, so 2,147,483,648 is `22003 value out of range` from Postgres — an error naming a type
 * rather than a mistake — and a fraction is `22P02`. Both are refusals a reader can act on, so they
 * are made here where the number is known. Plausibility is deliberately not policed: a venue on
 * this app runs from a forty-seat back room to a festival field, and a guess at where a typed
 * figure stops being a room would refuse a real one.
 *
 * **The floor of 1 is the database's as well since M2-52** — `venue_capacity_check` in
 * `20261208120000_numeric_lower_bounds.sql` — so this guard is the one that words the refusal
 * rather than the one that enforces it. A 0 reaching Postgres from here would be `23514`, which
 * names a constraint and not the box. Extraction is the other writer; its proposals meet the same
 * CHECK in `apply_changeset`, and the review screen flags a value under it before anybody approves.
 */
type Counted = { ok: true; value: number | null } | { ok: false; message: string };

const INT4_MAX = 2_147_483_647;

function counted(formData: FormData, name: string, label: string): Counted {
  const raw = formData.get(name);

  if (typeof raw !== "string" || raw.trim().length === 0) {
    return { ok: true, value: null };
  }

  const trimmed = raw.trim();
  // Digits only before `Number` sees it, because `Number` reads far more than a count of people.
  // Run against this predicate by PR #103's review: `1e3`, `0x10`, `0b101`, `.5e1` and `+5` were
  // all accepted and stored as 1000, 16, 5, 5 and 5 under a box still showing what was typed.
  const value = /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;

  if (!Number.isInteger(value) || value < 1 || value > INT4_MAX) {
    return {
      ok: false,
      message: `“${trimmed}” isn't a ${label}. Give a whole number of people, or leave it blank.`,
    };
  }

  return { ok: true, value };
}

/**
 * The Venue's own fields — address, capacity, time zone and notes.
 *
 * **One form and one Save, where M2-49's entry argued for one field at a time.** The entry's
 * reasoning is sound and lands somewhere else: a Venue outlives the Tour, so a fat-fingered address
 * is a driver's problem next year, and that argues for care rather than for four Save buttons. Four
 * columns describing one record is what `saveTravel` above already is — eleven of them — and M2-39
 * exists precisely because this screen has too many identical Save buttons already. Care is bought
 * instead by the thing that makes a partial write impossible: every field is validated before
 * anything is written, and a refusal writes none of them.
 *
 * **Four columns and not the seven, and the three left out are the Venue's identity.** `name`,
 * `city` and `country` are what a Venue *is*, and the place to type them is where a Venue is named
 * — the picker's NEW VENUE, on the Venue picker artboard of M2-51's canvas, and is not this task.
 * Renaming an organization-wide record from one Day's editor is a heavier act than the card it
 * sits on implies. The four that are here are every column extraction can propose that is not
 * identity, which is the test M2-49's entry set: `timezone` and `capacity` are in
 * `GROUNDING_VENUE_COLUMNS`, so a model may write both, and until now no human could correct
 * either.
 *
 * **No `stampDay`, and this is the one write on this screen without one.** `stampDay` stops the
 * editor marking its own work as news, and there is no news to suppress: `private.touch_day_updated_at`
 * hangs on `event` alone, so nothing here moves `day.updated_at` and no "changed since you last
 * read this" marker appears for the crew. Passing it anyway would suppress a marker somebody
 * else's edit had earned. That the crew see nothing at all is M2-32's defect — the promoter's
 * Share Link footer *does* move, because `updatedStampOf` reads `venue.updated_at` and `anon` is
 * granted `address` — and it is recorded there rather than answered here, because the answer is a
 * second stamp `anon` cannot read.
 */
export async function saveVenue(_previous: WriteState, formData: FormData): Promise<WriteState> {
  const dayId = text(formData, "day_id");
  const read = boundedFields(formData, ["address", "timezone", "notes"] as const);

  if (!read.ok) {
    return read.refusal;
  }

  if (!dayId) {
    return { status: "failed", message: FAILED };
  }

  const capacity = counted(formData, "capacity", "capacity");

  if (!capacity.ok) {
    return { status: "refused", message: capacity.message };
  }

  // Checked against `Intl` and written back in `Intl`'s spelling, exactly as `saveTravel` does with
  // a leg's two ends. Blank clears it, which is a real value: nobody has recorded the Venue's zone.
  const timezone = read.values.timezone === null ? null : resolveTimeZone(read.values.timezone);

  if (read.values.timezone !== null && timezone === null) {
    return {
      status: "refused",
      message: `“${read.values.timezone}” isn't a time zone this can use. Use the place's name, like America/Los_Angeles, not an abbreviation like PST — or leave it blank.`,
    };
  }

  // Only what the form says was touched (M2-53) — see `saveEvent`. This form only ever updates.
  const changed = changedOnly(formData, {
    address: read.values.address,
    capacity: capacity.value,
    timezone,
    notes: read.values.notes,
  });
  const nothing = nothingToWrite(formData, changed);

  if (nothing) {
    return nothing;
  }

  return write(
    async ({ supabase }) => {
      const venue = await venueOfDay(supabase, dayId);

      if (!venue.ok) {
        return { data: venue.error ? null : [], error: venue.error };
      }

      return supabase.from("venue").update(changed).eq("id", venue.venueId).select("id");
    },
    { revalidate: `/day/${dayId}` },
  );
}

/**
 * Attach a Person to this Venue as a contact.
 *
 * **The pool is every Person this reader can read, which is wider than the assignment picker's on
 * purpose.** That one offers the Tour's own People and `page.tsx` argues why; a venue contact is
 * deliberately *not* on the Tour — that is what distinguishes them (M1c-07) — so offering only the
 * crew would offer exactly the wrong list. `visibleDirectory` is `person` under RLS, which is
 * `person_select_colleague` plus `person_select_venue_contact`: the reader's colleagues, and the
 * contacts at every Venue they can see. The second half is the useful one and is not hypothetical —
 * on the deployed tour one promoter's rep is already the contact at two different Venues.
 *
 * **Creating a new Person is not here and cannot be**, which is M2-33's limit rather than this
 * task's omission. The only creation path is `createPerson`, which writes a `tour_person` row
 * unconditionally, so it would put the promoter's box office on the tour. The card says so under
 * the picker rather than leaving somebody hunting for a name.
 *
 * **`organization_id` off the Day and never off the Person**, for `assignToTravel`'s reason:
 * `venue_person` carries composite keys to both `venue` and `person`, so Postgres checks the other
 * against whichever this reads and a cross-tenant pairing is refused rather than written.
 *
 * `venue_person_unique_per_venue` is `(venue_id, person_id)`, so the same human twice is a `23505`
 * and comes back as `ALREADY_THERE`. The card drops anybody already attached from the picker, which
 * is about the control rather than about correctness — the constraint is what makes it safe.
 */
export async function addVenueContact(
  _previous: WriteState,
  formData: FormData,
): Promise<WriteState> {
  const dayId = text(formData, "day_id");
  const personId = text(formData, "person_id");
  const role = bounded(formData, "role");

  if (!role.ok) {
    return overLength("role", role);
  }

  if (!dayId || !personId) {
    return { status: "failed", message: "Pick who to add." };
  }

  return write(
    async ({ supabase }) => {
      const venue = await venueOfDay(supabase, dayId);

      if (!venue.ok) {
        return { data: venue.error ? null : [], error: venue.error };
      }

      return supabase
        .from("venue_person")
        .insert({
          venue_id: venue.venueId,
          person_id: personId,
          role: role.value,
          organization_id: venue.organizationId,
        })
        .select("id");
    },
    { revalidate: `/day/${dayId}` },
  );
}

/**
 * Take a contact off this Venue.
 *
 * **The Venue is verified rather than the Day**, which is the difference from `unassignFromTravel`
 * and follows from the paragraph on `venueOfDay`: a `venue_person` row has no Day, so the check
 * that means something is that the row belongs to the Venue this Day is at.
 *
 * **Removing the link does not remove the Person**, and that is the whole of the correction path
 * for a wrong role: take the contact off and add them again with the right one. There is no role
 * editor here for `assignment-list.tsx`'s reason — it has no seat editor either — and the row a
 * mistake leaves behind is a link rather than a human.
 */
export async function removeVenueContact(
  _previous: WriteState,
  formData: FormData,
): Promise<WriteState> {
  const dayId = text(formData, "day_id");
  const contactId = text(formData, "contact_id");

  if (!dayId || !contactId) {
    return { status: "failed", message: FAILED };
  }

  return write(
    async ({ supabase }) => {
      const venue = await venueOfDay(supabase, dayId);

      if (!venue.ok) {
        return { data: venue.error ? null : [], error: venue.error };
      }

      const { data: row, error: readError } = await supabase
        .from("venue_person")
        .select("id, venue_id")
        .eq("id", contactId)
        .maybeSingle();

      if (readError) {
        return { data: null, error: readError };
      }

      // Unreadable, gone, or attached to another Venue: all three are "no row to remove".
      if (!row || row.venue_id !== venue.venueId) {
        return { data: [], error: null };
      }

      return supabase
        .from("venue_person")
        .delete()
        .eq("id", contactId)
        .eq("venue_id", venue.venueId)
        .select("id");
    },
    { revalidate: `/day/${dayId}` },
  );
}
