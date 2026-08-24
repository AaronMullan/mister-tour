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

/** `WEDNESDAY` — the Day Sheet header writes the weekday out where the Tour view abbreviates it. */
export function weekdayFullLabel(date: Date) {
  return FULL_WEEKDAY.format(date);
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

/** `2026`, for the plain-text export, which is read outside the app and outside its context. */
export function yearLabel(date: Date) {
  return YEAR.format(date);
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

/**
 * `PDT` — which zone the times on this Day are in.
 *
 * The Day Sheet has to say this. Every Event's time is local wall time at the place it happens
 * (docs/adr/0001), so a sheet that prints "21:00" and nothing else is printing a number whose
 * meaning depends on where the reader is standing — which is exactly the confusion the storage
 * decision was made to avoid, reintroduced at the last step.
 *
 * The abbreviation is a property of an *instant*, not of a zone: the same Los Angeles Day is PDT
 * in September and PST in December. So it is resolved at midday local on the Day in question, and
 * midday is found rather than assumed. Local noon on date D is `D 12:00 UTC` shifted by the zone's
 * offset, and offsets run from -12 to +14 — so `D 12:00 UTC` reads as somewhere between 00:00 and
 * 26:00 local, which is date D unless the zone is east of UTC+12. `D 00:00 UTC` covers those, at
 * 12:00–14:00 local. Two candidates, and one of them is always inside the day.
 *
 * A zone name `Intl` will not take falls back the same way `calendarDateIn` does — see
 * `zoneFormatter` — and `en-US` prints an offset like `GMT+2` where a zone has no common
 * abbreviation, which is honest rather than a failure.
 */
const zoneNameFormatters = new Map<string, Intl.DateTimeFormat | null>();

/**
 * Null rather than a fallback, and that is the difference between this and `zoneFormatter` above.
 *
 * `day.timezone` is free text with `not null default 'UTC'` and nothing validating it, so a zone
 * `Intl` will not take is one typo away in both functions. `calendarDateIn` falls back to UTC
 * because its answer is a comparison nobody reads — the documented cost is a today marker up to a
 * day out. This answer is *printed*, in the header, next to every time on the sheet. Falling back
 * would render `Big Sur · UTC` over a page of Pacific times: confidently wrong, and impossible to
 * tell from a tour that really is on UTC. Saying nothing is the honest failure, and the caller
 * already drops a null part rather than leaving a gap.
 */
function zoneNameFormatter(timeZone: string) {
  const cached = zoneNameFormatters.get(timeZone);

  if (cached !== undefined) {
    return cached;
  }

  let formatter: Intl.DateTimeFormat | null;
  try {
    formatter = new Intl.DateTimeFormat(LOCALE, { timeZone, timeZoneName: "short" });
  } catch {
    formatter = null;
  }

  zoneNameFormatters.set(timeZone, formatter);
  return formatter;
}

export function zoneAbbreviation(timeZone: string, date: Date): string | null {
  const formatter = zoneNameFormatter(timeZone);

  if (!formatter) {
    return null;
  }

  const target = calendarDateIn("UTC", date);

  const middaySomewhere =
    [12, 0]
      .map((hour) => new Date(date.getTime() + hour * 3_600_000))
      .find((candidate) => calendarDateIn(timeZone, candidate) === target) ?? date;

  const part = formatter
    .formatToParts(middaySomewhere)
    .find((candidate) => candidate.type === "timeZoneName");

  return part?.value ?? null;
}

/**
 * `21:00` from the `HH:MM:SS` a Postgres `time` column arrives as.
 *
 * Truncated rather than formatted, deliberately. `Intl` would need an instant to format, which
 * means resolving a wall time against a zone to print the same digits back — and the digits are
 * the point: this is the number somebody typed into the advance, and it is rendered unconverted
 * (docs/adr/0001). Anything that is not `HH:MM…` comes back as-is rather than being mangled.
 */
const WALL_TIME = /^(\d{2}):(\d{2})/;

export function wallTimeLabel(value: string): string {
  const match = WALL_TIME.exec(value);
  return match ? `${match[1]}:${match[2]}` : value;
}

const clockFormatters = new Map<string, Intl.DateTimeFormat>();

function clockFormatter(timeZone: string) {
  const cached = clockFormatters.get(timeZone);

  if (cached) {
    return cached;
  }

  const options: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hour12: false };

  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat(LOCALE, { ...options, timeZone });
  } catch {
    formatter = new Intl.DateTimeFormat(LOCALE, { ...options, timeZone: "UTC" });
  }

  clockFormatters.set(timeZone, formatter);
  return formatter;
}

/**
 * `11:04` — the clock time an instant reads at, in a named zone.
 *
 * For the Share Link sheet's `updated 11:04` (M1c-08), and it is in the **Day's** zone rather than
 * the reader's on purpose. Every other time on that sheet is local wall time at the place it
 * happens (docs/adr/0001), so a stamp resolved against the reader's own clock would be the one
 * number on the page measured from somewhere else — and the reader is a promoter who may be
 * anywhere. Two times on one sheet meaning two different things is the exact confusion the storage
 * decision was made to avoid.
 *
 * Server-rendered, so there is no reader's zone available here anyway; making that a virtue rather
 * than a constraint is why this takes the zone as an argument.
 *
 * A zone `Intl` will not take falls back to UTC the way `calendarDateIn` does rather than answering
 * null the way `zoneAbbreviation` does, and the difference is what the number is for. This is a
 * freshness stamp printed beside a zone abbreviation that has already either rendered or been
 * dropped — an hour out on a "last updated" is a smaller lie than no stamp at all, which reads as
 * a sheet nobody has touched.
 */
export function clockTimeIn(timeZone: string, instant: Date): string {
  const parts = clockFormatter(timeZone).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value ?? "";

  /*
   * `hour12: false` yields `24` for midnight in some engines — the same inheritance `zoneOffsetMs`
   * below documents, where it happens to be the wanted answer. Here it is not: `updated 24:04` is
   * not a time. Normalised to `00`.
   */
  const hour = part("hour") === "24" ? "00" : part("hour");

  return `${hour}:${part("minute")}`;
}

/**
 * A wall time on a Day, resolved against its zone into the instant it actually happens.
 *
 * This exists for one line in docs/adr/0001: "chronological sorting must resolve wall time against
 * zone rather than comparing stored strings". A Day that crosses zones is an ordinary travel day,
 * and on one of them the strings lie — leave Tokyo at 10:00 JST, land in Los Angeles at 04:00 PDT
 * the same Day, and sorting the text puts the landing before the departure.
 *
 * `offsetDays` is the Event's `day_offset`: an Event after midnight belongs to the Day it followed
 * and its wall time is on the next calendar date, which has to be part of the instant or a 00:30
 * van call sorts to the top of the sheet.
 *
 * Two passes, which is the standard shape and not a hedge. The first guesses the offset by asking
 * what the zone read at the wall time treated as UTC; the second re-asks at the resulting instant,
 * which is what fixes the hour on either side of a daylight-saving change. A wall time that does
 * not exist at all — 02:30 on a spring-forward morning — resolves to a neighbouring instant rather
 * than throwing, which for a sort is exactly enough.
 *
 * Returns null when the date or the time is unparseable, and the caller sorts those to the end
 * rather than dropping them: an Event with no time is malformed under CONTEXT.md, and losing it
 * silently off a day sheet is worse than showing it last with an empty time column.
 */
const zoneOffsetFormatters = new Map<string, Intl.DateTimeFormat>();

function zoneOffsetFormatter(timeZone: string) {
  const cached = zoneOffsetFormatters.get(timeZone);

  if (cached) {
    return cached;
  }

  const options: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  };

  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat(LOCALE, { ...options, timeZone });
  } catch {
    formatter = new Intl.DateTimeFormat(LOCALE, { ...options, timeZone: "UTC" });
  }

  zoneOffsetFormatters.set(timeZone, formatter);
  return formatter;
}

/** How far ahead of UTC a zone reads at a given instant, in milliseconds. */
function zoneOffsetMs(timeZone: string, instant: number): number {
  const parts = zoneOffsetFormatter(timeZone).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((candidate) => candidate.type === type)?.value);

  /*
   * `hour12: false` yields hour 24 for midnight in some engines rather than 0, and `Date.UTC`
   * rolls that into the next day — which is the answer we want, so it is left alone rather than
   * normalised into a special case.
   */
  const asUTC = Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute"),
    part("second"),
  );

  return asUTC - instant;
}

export function instantOfWallTime(
  date: string,
  time: string | null,
  timeZone: string,
  offsetDays = 0,
): number | null {
  const day = parseCalendarDate(date);
  const match = time ? WALL_TIME.exec(time) : null;

  if (!day || !match) {
    return null;
  }

  const naive =
    day.getTime() +
    offsetDays * 86_400_000 +
    Number(match[1]) * 3_600_000 +
    Number(match[2]) * 60_000;

  const firstPass = naive - zoneOffsetMs(timeZone, naive);
  return naive - zoneOffsetMs(timeZone, firstPass);
}
