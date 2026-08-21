/**
 * Calendar dates, held away from the reader's clock (M1c-03).
 *
 * `day.date` is a Postgres `date` and arrives as `YYYY-MM-DD`. It is a calendar date and not an
 * instant: the 2nd of September is the 2nd of September to everyone on the tour, whichever airport
 * they are standing in. That distinction is the whole of this file, and getting it wrong is the
 * classic version of this bug — `new Date("2026-08-31")` is midnight UTC, which formatted in
 * America/Los_Angeles is the 30th, so a tour manager in California would open the app and find the
 * run starting a day early.
 *
 * So every calendar date is parsed into UTC midnight and formatted back in UTC. The zone never
 * enters into it, and the only place one does is `calendarDateIn`, which is asking a different
 * question — what today's date is somewhere — and has to.
 *
 * Formatting is one fixed locale throughout, deliberately rather than the reader's own. A screen
 * that reads "Aug 31" for one person and "31 Aug" for the next is a screen two people cannot talk
 * about over a phone at a load-in. If the app is ever translated this is the line to move, not a
 * hundred call sites.
 *
 * The locale is `en-US` and the day-then-month order is composed here rather than left to it,
 * which looks backwards and is not. Order is a design decision — the artboards write "31 Aug" —
 * and stating it is better than picking a locale whose order happens to agree. `en-GB` does agree,
 * and abbreviates September as "Sept", which is correct British English and is not what the
 * artboard says. So the order comes from here and the month name from the shorter of the two.
 */

const LOCALE = "en-US";

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `MON` in the day column. Rendered uppercase in CSS, so it is still a word when read aloud. */
const WEEKDAY = new Intl.DateTimeFormat(LOCALE, { timeZone: "UTC", weekday: "short" });

/** `31` — the big number beside it. */
const DAY_OF_MONTH = new Intl.DateTimeFormat(LOCALE, { timeZone: "UTC", day: "numeric" });

/** `Aug` — the month half of the two ends of the tour's date range. */
const MONTH = new Intl.DateTimeFormat(LOCALE, { timeZone: "UTC", month: "short" });

/** The three unabbreviated parts, for the date a screen reader is read. */
const FULL_WEEKDAY = new Intl.DateTimeFormat(LOCALE, { timeZone: "UTC", weekday: "long" });
const FULL_MONTH = new Intl.DateTimeFormat(LOCALE, { timeZone: "UTC", month: "long" });
const YEAR = new Intl.DateTimeFormat(LOCALE, { timeZone: "UTC", year: "numeric" });

/**
 * A `YYYY-MM-DD` from the database as UTC midnight, or null if it is not one.
 *
 * Everything after `Date.UTC` is there because `Date.UTC` silently rolls a bad date over rather
 * than refusing it, and it does so in three ways, not one. `2026-02-31` becomes the 3rd of March;
 * `2026-13-01` becomes January 2027; and — the one that is easiest to miss — a year under 100 is
 * mapped into the 1900s, so `0001-01-01` comes back as 1901. All three would render as a day of
 * the tour that does not exist, so all three are checked back rather than the day alone.
 *
 * `setUTCFullYear` undoes the century mapping before the check, because otherwise a legitimate
 * year 0099 could never round-trip.
 */
export function parseCalendarDate(value: string): Date | null {
  const match = CALENDAR_DATE.exec(value);

  if (!match) {
    return null;
  }

  const [, year, month, day] = match;
  const [y, m, d] = [Number(year), Number(month), Number(day)];

  const parsed = new Date(Date.UTC(y, m - 1, d));
  parsed.setUTCFullYear(y);

  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() !== m - 1 ||
    parsed.getUTCDate() !== d
  ) {
    return null;
  }

  return parsed;
}

export function weekdayLabel(date: Date) {
  return WEEKDAY.format(date);
}

export function dayOfMonthLabel(date: Date) {
  return DAY_OF_MONTH.format(date);
}

/**
 * `Monday, 31 August 2026` — the whole date, for a screen reader.
 *
 * The day column shows two lines, "MON" and "31", which is all anyone needs beside seven other
 * rows and is useless read out on its own. `<time datetime>` looks like the fix and is not: no
 * screen reader announces that attribute, so the accessible name stays "Mon 31". This is what
 * actually gets announced, and the visual halves are hidden from the accessibility tree so it is
 * not said twice.
 */
export function fullDateLabel(date: Date) {
  return `${FULL_WEEKDAY.format(date)}, ${DAY_OF_MONTH.format(date)} ${FULL_MONTH.format(date)} ${YEAR.format(date)}`;
}

/** `31 Aug`. Assembled rather than formatted — see the note on `LOCALE` above. */
export function dayAndMonthLabel(date: Date) {
  return `${DAY_OF_MONTH.format(date)} ${MONTH.format(date)}`;
}

/**
 * `31 Aug – 7 Sep`, the range under the tour's name.
 *
 * Both ends are nullable on `tour`, and a tour with one end missing is a real thing — a run whose
 * last date is not booked yet. Rather than invent the missing end, the caller passes the first and
 * last Day it actually has and this falls back to them.
 */
export function dateRangeLabel(start: string | null, end: string | null): string | null {
  const from = start ? parseCalendarDate(start) : null;
  const to = end ? parseCalendarDate(end) : null;

  if (!from && !to) {
    return null;
  }

  if (!from || !to) {
    return dayAndMonthLabel((from ?? to)!);
  }

  if (from.getTime() === to.getTime()) {
    return dayAndMonthLabel(from);
  }

  return `${dayAndMonthLabel(from)} – ${dayAndMonthLabel(to)}`;
}

/**
 * One `Intl.DateTimeFormat` per zone, because `calendarDateIn` is called once per Day and building
 * a formatter is the expensive part of it.
 */
const zoneFormatters = new Map<string, Intl.DateTimeFormat>();

function zoneFormatter(timeZone: string) {
  const cached = zoneFormatters.get(timeZone);

  if (cached) {
    return cached;
  }

  /*
   * `day.timezone` is free text with a `not null default 'UTC'` and nothing validating it, so an
   * IANA name that Postgres accepted and `Intl` does not is one typo away. That throws a
   * RangeError at construction — which would take the tour list down over a spelling — so an
   * unusable zone falls back to UTC. The cost is a today marker up to a day out on that Day; the
   * alternative is a screen that does not render at all.
   */
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat(LOCALE, {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    formatter = new Intl.DateTimeFormat(LOCALE, {
      timeZone: "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  }

  zoneFormatters.set(timeZone, formatter);
  return formatter;
}

/**
 * What today's calendar date is in a given zone, as `YYYY-MM-DD`.
 *
 * This is the one question in the file that a zone belongs in. "Today" on a tour is not the
 * server's today and not the reader's browser's today — it is the date where the day is happening,
 * which is why every Day carries a zone. A show in Big Sur is still tonight's show to someone
 * checking their phone at 01:00 in a hotel in Sonoma.
 *
 * Assembled from `formatToParts` rather than by picking a locale whose `format` happens to emit
 * ISO order, so the shape of the string is stated here rather than inherited from CLDR data that
 * can change under it.
 */
export function calendarDateIn(timeZone: string, instant: Date): string {
  const parts = zoneFormatter(timeZone).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value ?? "";

  return `${part("year")}-${part("month")}-${part("day")}`;
}

/**
 * The two ends of today across the whole planet: its date at UTC-12 and at UTC+14.
 *
 * For anything that has to reason about "today" without knowing where it is — `tour` carries dates
 * and no zone — this is the honest answer. Somewhere on Earth it is one of these two dates and
 * nowhere is it any other, so a range that overlaps the window is happening today *somewhere*, and
 * a Tour is still today's Tour as long as it is today's Tour anywhere.
 *
 * UTC-12 and UTC+14 are the real extremes of the tz database — Baker Island at one end, Kiritimati
 * at the other. `Etc/GMT±n` inverts the sign it is written with, which is a POSIX inheritance and
 * reads backwards on purpose: `Etc/GMT+12` is UTC-12.
 */
export function todayEverywhere(instant: Date): { earliest: string; latest: string } {
  return {
    earliest: calendarDateIn("Etc/GMT+12", instant),
    latest: calendarDateIn("Etc/GMT-14", instant),
  };
}
