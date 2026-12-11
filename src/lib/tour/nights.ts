/**
 * Which nights an Accommodation booking covers (M2-45).
 *
 * **A booking belongs to one Day and a stay covers several nights, and until this those were the
 * same thing.** `accommodation_booking.day_id` is `not null` and singular, and every read in the app
 * embedded the table under `day`, so a two-night stay drew on its anchor Day and nowhere else. On
 * the real tour that was two of three bookings: the Hotel Saltgrass over 31 Aug and 1 Sep drew only on
 * the 31st, and the Vineyard Court Inn over 3 and 4 Sep drew only on the 3rd — a show Day whose party is
 * asleep in a booked room reading "nothing booked for this night".
 *
 * **`day_id` stays, and stays meaning the anchor.** It is where the booking was filed, it is what
 * RLS reads (`can_admin_day(day_id)`), and it is the Day whose editor owns the record. What changes
 * is that a Day asking "is there a bed here" no longer asks "is a booking filed here".
 *
 * **The predicate is a half-open interval on calendar dates, and the two ends are not symmetric.**
 * A stay checking in on the 3rd and out on the 5th covers the nights of the 3rd and the 4th, not the
 * 5th: you sleep on the night you arrive and you do not sleep on the night you leave. So it is
 * `check_in::date <= date` and `date < check_out::date`. Verified against production's three
 * bookings, which returned the Saltgrass on 31 Aug and 1 Sep, the Vineyard Court Inn on 3 and 4 Sep, the
 * The Kelp Line Hotel on 6 Sep alone, and nothing on the nights nobody has booked.
 *
 * **A booking with no dates falls back to its anchor Day, and that is the common shape rather than
 * an edge case.** Measured on both databases while this was written: all three bookings on
 * production carry both timestamps, and so does the Ventura booking in `supabase/fixtures/` since
 * M2-48 gave it a spanning interval. The Riverbend Cottage Inn booking beside it carries neither, and
 * without the fallback that one would draw nothing at all — a screen going blank because a column
 * nobody filled in is null, which is the worse failure of the two and the one nothing would have
 * reported.
 */

/** The columns the night question needs, and nothing else — a booking's own shape is its caller's. */
export type NightBooking = {
  day_id: string;
  check_in_local: string | null;
  check_out_local: string | null;
};

/** A Day, as much of one as this question needs. */
export type NightDay = {
  id: string;
  date: string;
};

/**
 * The calendar date out of a Postgres `timestamp without time zone`.
 *
 * **Sliced rather than parsed, deliberately.** PostgREST serialises the column as
 * `2026-09-03T15:00:00`, so the first ten characters are already `YYYY-MM-DD` — and
 * `new Date("2026-09-03T15:00:00")` would read it as local time on the server, which is UTC in a
 * deployment and not the zone the hotel is in. `src/lib/tour/dates.ts` opens with that failure. A
 * check-in time is a wall time at the place the party sleeps (docs/adr/0001); the date written on it
 * is the answer, and reconstructing an instant to get it back is how the 30th becomes the 29th.
 *
 * `YYYY-MM-DD` also compares correctly as a string, which is why the comparisons below are `<=` on
 * text and not on anything that has been through a `Date`.
 */
function calendarDateOf(timestamp: string): string | null {
  const date = timestamp.slice(0, 10);

  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

/**
 * Does this booking cover the night of this Day?
 *
 * Both timestamps present, well-formed, and in order: the half-open interval. Anything else: the
 * anchor. A booking holding one end and not the other is not half-answered here — an interval with
 * one end is not an interval, and guessing the other end is the fabrication ADR 0003 exists to
 * refuse.
 *
 * **`checkOut <= checkIn` falls back too, and leaving that out was a regression this shipped with.**
 * A degenerate interval satisfies the half-open test on no date at all, so a booking checking out
 * before it checks in — or in and out on the same day — covered **no night, including its own
 * anchor**. It vanished from the Day Sheet and drew `missing` on the readiness column: the exact
 * failure this task exists to remove, arriving on a different input. Measured on the checked-in
 * function before the fix: in 5 Sep / out 3 Sep and in 3 Sep 15:00 / out 3 Sep 18:00 both returned
 * false on all eight nights of the tour.
 *
 * **Nothing stops that record existing**, which is why this is a fallback and not an assertion:
 * `accommodation_booking` carries no CHECK constraint on the pair, the day editor never writes these
 * columns, and the only writer is `apply_changeset` from a model proposal where both are free
 * strings. So the record would have been invisible on both read screens and unfixable from the app.
 * Raised by PR #81's review.
 */
export function coversNight(booking: NightBooking, day: NightDay): boolean {
  const checkIn = booking.check_in_local && calendarDateOf(booking.check_in_local);
  const checkOut = booking.check_out_local && calendarDateOf(booking.check_out_local);

  if (!checkIn || !checkOut || checkOut <= checkIn) {
    return booking.day_id === day.id;
  }

  return checkIn <= day.date && day.date < checkOut;
}

/**
 * The bookings covering this Day, in the order they were given.
 *
 * Order is the caller's to decide and is not sorted here: the Day Sheet draws bookings in the order
 * its query returned them, and the editor picks one through `editorBookingForNight` below, whose
 * order is its own. A sort in this function would reorder the sheet behind its back.
 */
export function bookingsForNight<T extends NightBooking>(bookings: T[], day: NightDay): T[] {
  return bookings.filter((booking) => coversNight(booking, day));
}

/**
 * The one booking the day editor's HOTEL card draws for this Day's night (M2-75).
 *
 * **The same question the Day Sheet asks, through the same function.** Until M2-75 the editor read
 * only the bookings filed on its Day, so on the fixture Tue 1 Sep said "Nothing booked for this
 * night" while the sheet for the same Day showed the Seaward Beach Hotel, filed on 31 Aug and
 * running to the 2nd. The sheet had shipped that exact bug and fixed it in M2-45; the editor was
 * left behind. So "is this night booked?" is `coversNight` here as on the sheet, and this function
 * decides which booking the one card draws — with the one exception below.
 *
 * **Filed on this Day first**, because that is the one this editor may change: a booking filed on
 * another Day is shown read-only, since a visibility flip or a guest added from here would change
 * every other night of the stay too. Then oldest first, then id, so two loads of the same URL hang
 * the card's controls on the same record — the reason the editor sorted before this existed.
 *
 * **A booking filed here is a candidate even when its dates do not cover this night**, and that is
 * the one place the editor and the sheet answer differently, on purpose. A booking filed on the 3rd
 * and dated 5–7 Sep is hidden on the 3rd's sheet and covers the 5th and 6th, whose editors draw it
 * read-only and point back to the 3rd — so the 3rd's editor is the only screen that can change it,
 * and dropping it there left a record no screen could reach. PR #52's review caught that this
 * function did exactly that before this sentence was written; the card says the dates are
 * elsewhere, and #51 owns whether anything else should flag the record.
 *
 * `npm run probe:nights` holds the check that fails when this and the sheet disagree on the
 * fixture — measured by swapping the body for a `day_id` filter, the pre-M2-75 editor, which
 * reddens it — and the case that fails when a booking dated away from its Day is dropped.
 */
export function editorBookingForNight<T extends NightBooking & { id: string; created_at: string }>(
  bookings: T[],
  day: NightDay,
): T | null {
  const filedHere = (booking: T) => (booking.day_id === day.id ? 0 : 1);

  return (
    bookings
      .filter((booking) => booking.day_id === day.id || coversNight(booking, day))
      .sort(
        (a, b) =>
          filedHere(a) - filedHere(b) ||
          a.created_at.localeCompare(b.created_at) ||
          a.id.localeCompare(b.id),
      )[0] ?? null
  );
}

/**
 * The other direction: which of these Days one booking covers, in the order they were given.
 *
 * The inverse of `bookingsForNight` over the same predicate, and it exists because the grounding
 * context asks the question that way round (M2-48) — a booking row has to say which nights it
 * covers, where a Day Sheet asks which bookings cover its night.
 *
 * **Empty is a real answer and not a failure**: a booking whose interval falls outside the Tour
 * covers none of its Days, including its own anchor. That is a data error rather than a shape the
 * app produces, and a caller that renders nothing for it leaves the reader to guess which — so the
 * grounding context prints `covers=none` rather than falling silent.
 */
export function nightsOfBooking<D extends NightDay>(booking: NightBooking, days: D[]): D[] {
  return days.filter((day) => coversNight(booking, day));
}
