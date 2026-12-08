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
 *
 * **Year 0000 is refused, and that hole was latent until M2-13 made it live.** JavaScript has a
 * year zero and Postgres does not — measured, `select '0000-01-01'::date` is `ERROR: date/time
 * field value out of range` — so `0000-01-01` round-tripped through every check above and named a
 * date the database cannot hold. Harmless for as long as every caller passed a `date` column read
 * back out of Postgres, which could not contain one; live the moment M2-13 pointed model-written
 * text at this function, where it rendered as a clean `Sat 1 Jan 1` on the approval screen for a
 * value that aborts the whole apply. Exactly the unstated precondition AGENTS.md's widening rule is
 * about, and it is a check here rather than a sentence because that is what that rule asks for.
 * `npm run probe:dates` has the case.
 */
export function parseCalendarDate(value: string): Date | null {
  const match = CALENDAR_DATE.exec(value);

  if (!match) {
    return null;
  }

  const [, year, month, day] = match;
  const [y, m, d] = [Number(year), Number(month), Number(day)];

  if (y < 1) {
    return null;
  }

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
 * `Fri 4 Sep 2026` — a whole calendar date on one line, for a value somebody is approving.
 *
 * The weekday and the year are both there for the same reason, and it is the reason this is not
 * `dayAndMonthLabel`: the caller is M2-13's `day.date` branch in `renderValue`, where the value
 * being checked came out of a model rather than out of the database. A well-formed date that is
 * the *wrong* date passes every validator there is — `2026-04-09` for a show on 4 September is the
 * ordinary shape of that (see `CALENDAR_DATE_COLUMNS` in `changeset-review.ts`) — and a weekday is
 * what a reader can check against the email open beside them, where a bare `2026-04-09` is not.
 * The year is there because a proposal is not necessarily in the tour's year and nothing else on
 * that card would say so.
 *
 * The screens that draw dates off the database say `31 Aug` and `Wed 2 Sep` instead, because there
 * the date is a fact rather than a claim and the tour's year is the page's context.
 */
export function calendarDateLabel(date: Date) {
  return `${WEEKDAY.format(date)} ${dayAndMonthLabel(date)} ${YEAR.format(date)}`;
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
 * `Area/Location`, and not one of the two tzdata areas that name an offset rather than a place:
 * `Etc/` and `SystemV/`. See `resolveTimeZone` below.
 */
const REGION_NAME = /^(?!(?:etc|systemv)\/)[a-z]+(?:\/[a-z0-9_+-]+)+$/i;

/**
 * Is this the name of a place's time zone that `Intl` can resolve? The check the Day editor makes
 * before writing a Travel leg's zone or a Venue's (M2-28 item 4; narrowed by M2-54).
 *
 * **This file already knows what a bad zone costs and had no way to refuse one.** `zoneFormatter`
 * above falls back to UTC on a `RangeError` "because the alternative is a screen that does not
 * render at all", and `zoneNameFormatter` returns null for the same reason. Both are rendering, and
 * both are right to swallow it. A form is the other case: `travel.depart_timezone` is free text with
 * nothing in the schema validating it, so `Amercia/Los_Angeles` is one keystroke away, and it is
 * accepted by Postgres and then silently read as UTC on the Day Sheet: a departure printed seven
 * hours out, with no error anywhere. The place to say no is where somebody can still fix it.
 *
 * **A region name only, `Area/Location`, and that is decided on what was TYPED (M2-54).** `Intl`
 * alone accepts abbreviations and canonicalizes them into a region that is not the one meant.
 * Measured on Node 24.22.1: `EST` resolves to `America/Panama`, which has no daylight saving, so a
 * New York leg typed `EST` is an hour out from March to November. `CET` resolves to
 * `Europe/Brussels` and `GMT` to `UTC`. Asking about the resolved name would catch none of that,
 * because `America/Panama` is a perfectly good region. So the input has to be at least one `/`
 * with letters before it, and not `Etc/…` or `SystemV/…`. `Etc/GMT+5` is a fixed offset with its
 * sign inverted, and `SystemV/EST5` is `EST` again under another name: `Intl` returns it unchanged
 * and prints 11:00 GMT-5 for a July instant New York reads as 12:00 (measured, PR #16's review).
 * Neither is a place. Offsets (`+05:00`), bare `UTC`, and every abbreviation are refused, and so
 * are the single-word legacy links `Japan` and `Israel`, which name a country rather than a zone. A
 * Venue or a leg's end is somewhere, and somewhere has a region name. Production held only
 * `America/Los_Angeles` and `America/New_York` across all six zone columns when this was written
 * (read-only count, 2026-12-08), so nothing stored is refused by it.
 *
 * **What still passes is a region name `Intl` canonicalizes.** The lower-case
 * `america/los_angeles` resolves to `America/Los_Angeles`, the legacy link `US/Pacific` resolves to
 * the same, and `Europe/Kyiv` resolves to `Europe/Kiev` on this runtime. All are the zone the reader
 * meant, with the same rules. The resolved spelling is what comes back rather than the input, so two
 * Days typed differently are one string, and `""` declining is what makes the caller's "cleared"
 * branch a separate decision from this one.
 */
export function resolveTimeZone(value: string): string | null {
  if (!REGION_NAME.test(value)) {
    return null;
  }

  try {
    return new Intl.DateTimeFormat(LOCALE, { timeZone: value }).resolvedOptions().timeZone ?? null;
  } catch {
    return null;
  }
}

/**
 * `21:00` from the `HH:MM:SS` a Postgres `time` column arrives as.
 *
 * Truncated rather than formatted, deliberately. `Intl` would need an instant to format, which
 * means resolving a wall time against a zone to print the same digits back — and the digits are
 * the point: this is the number somebody typed into the advance, and it is rendered unconverted
 * (docs/adr/0001).
 *
 * **THE RANGES ARE PART OF THE PATTERN, and were not until they were measured.** `\d{2}` accepts
 * `25:00` and `20:60`, which Postgres refuses outright — so the approver was shown a clean, readable
 * time for a value M2-06 cannot write. Worse, `\d{2}` on the seconds accepted `20:45:60`, which
 * Postgres *rounds up to* `20:46:00`, while this rendered the truncated `20:45`: the approver reads
 * one time and a different one is stored. A shape check that is not a range check is a check that
 * says a wrong value is fine, and that is the whole failure this screen exists to prevent.
 *
 * `24:00:00` is refused too, and that one is a judgement rather than a range. Postgres accepts it as
 * an end-of-day marker, but this app models after-midnight with `event.day_offset` (docs/adr/0001),
 * so an hour of 24 is not a thing anything here means — flagging it is more use than rendering it.
 *
 * **Two functions below, and the split is the point.** `matchWallTime` answers null when the value
 * is not a wall time; `wallTimeLabel` echoes it back. A caller deciding *whether* this is a time
 * needs the first — the second cannot answer it, because `"20:45"` converts to itself, so a
 * successful match and a refusal are the same string. The four display callers — one in `grounding.ts`, three in `day-sheet.ts` — want the second.
 *
 * **That last sentence was here and was false, and this is the fourth time the same defect has
 * been found in this pair of functions.** The pattern was anchored only at the start while the
 * function returns its two captured groups, so anything merely *beginning* with `HH:MM` was
 * silently cut down to it — `"20:45 doors 19:00"` became `"20:45"`, and `"12:30-XYZ"`, an
 * unremarkable `travel.reference`, became `"12:30"`. Invisible for as long as every caller passed a
 * `time` column, which was true until M2-05 put model-proposed text through it: nothing validates
 * those values, `WALL_TIME` in `src/lib/tour/extract.ts` is a bare `z.string()` with a description,
 * so the approver could be shown `20:45` and approve `"20:45 doors 19:00"`. Found by PR #47's
 * second review round, reproduced through `describeItem` rather than against the regex, and it is
 * the same bug this file's other renderer had — which is why the anchor now goes on both and
 * `npm run probe:dates` asserts it.
 */
const WALL_TIME = /^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/;

/**
 * `21:00`, or **null when this is not a wall time at all** — the question a caller choosing between
 * renderers actually has.
 *
 * `wallTimeLabel` below cannot answer it: it echoes its input on a decline, so "did this convert?"
 * becomes a string comparison, and that comparison is wrong for exactly the values that matter.
 * `"20:45"` converts to itself, so a *successful* match is indistinguishable from a refusal. M2-05's
 * review screen used that comparison to decide whether a time was readable and flagged every
 * already-tidy `20:45` as unreadable — caught by `npm run probe:dates` within a minute of the probe
 * being made to call the real code instead of a copy of it.
 */
export function matchWallTime(value: string): string | null {
  const match = WALL_TIME.exec(value);
  // Zero-padded on the way out. The hour is `[01]?\d|2[0-3]` — optional leading zero, still ranged
  // — because `'9:30'::time` is `09:30:00` to Postgres and an unpadded hour is an ordinary thing
  // for a model to return; refusing it would flag a value the database accepts as one this screen
  // cannot read, which is a different and false complaint. This comment said `\d{1,2}` until the
  // audit caught it, which would have accepted `25` and `99` and undone the ranges above.
  return match ? `${match[1].padStart(2, "0")}:${match[2]}` : null;
}

/** The same, echoing its input when it declines — for the callers that are rendering, not deciding. */
export function wallTimeLabel(value: string): string {
  return matchWallTime(value) ?? value;
}

/**
 * `2026-09-02 15:00` — the other kind of local time, and the reason it needs its own function is
 * the sentence directly above this one.
 *
 * `accommodation_booking.check_in_local` and `check_out_local` are `timestamp` rather than `time`
 * (`core_schema.sql`), so PostgREST sends `"2026-09-02T15:00:00"`. `wallTimeLabel` matched
 * `^HH:MM` as a *prefix* and returned anything else unchanged — so putting one of these through it
 * emits the ISO string verbatim, and an ISO string with a `T` in it reads as a UTC instant. These
 * are local wall times that are never converted (docs/adr/0001), so that is exactly the wrong
 * thing to look like.
 *
 * **Rendered with a space rather than the `T`**, and with the date kept: a check-out is routinely
 * on a different date from the Day the booking hangs off.
 *
 * **It lives here rather than in `src/lib/tour/grounding.ts`, which is where it was written and is
 * the wrong place — and being in the wrong place cost this exactly what it was written to
 * prevent.** M2-03 found the raw ISO in the grounding context and fixed it there, privately; M2-05
 * then rendered the same two columns on the review screen and reproduced the same bug, because the
 * fix was not somewhere a second caller would find it. AGENTS.md says date handling lives in this
 * file, and this is the case that says why: the pair belongs together, since the first one's "comes
 * back as-is" is precisely what makes the second one necessary.
 *
 * **Neither fixture booking sets either column** (`select count(*) … where check_in_local is not
 * null` answers 0), which is why building the seeded tour never showed it either time.
 *
 * **ANCHORED AT BOTH ENDS, and the first version was not.** This returns its two captured groups
 * and drops everything after them, so an unanchored pattern silently truncates any string that
 * merely *starts* with a date — `"2026-09-02 16:00 lobby call, keys at the desk"` came back as
 * `"2026-09-02 16:00"`. That was harmless while the only caller passed two `timestamp` columns and
 * became a real bug the moment M2-05 dispatched on the value instead: every extractable target has
 * a free-text `notes`, so an approver could be shown a truncated note and approve the whole one.
 * Reproduced before fixing, and it is the reason to be suspicious of a helper that was safe only
 * because of who happened to call it.
 *
 * **The `$` also declines a `timestamptz`**, which is deliberate rather than incidental.
 * `"2026-09-02T16:00:00+00:00"` used to match and render as `2026-09-02 16:00` — a UTC instant
 * printed as though it were an unconverted wall time, which is the exact confusion docs/adr/0001
 * exists to prevent. **A model can propose one**, which is narrower than "no column is one": the two
 * booking columns are unvalidated `z.string()` in `extract.ts`, so `"2026-09-02T15:00:00Z"` is an
 * ordinary thing for a field described as `YYYY-MM-DDTHH:MM` to come back as. Declining is right —
 * this cannot honestly convert it — and `describeItem` marks such a value unresolved rather than
 * letting it sit on the approval screen looking like an ordinary string.
 *
 * **Null means declined, and this returned the input unchanged until PR #47's second round.** That
 * made "did it convert?" a string comparison at every call site — and a value already in
 * `YYYY-MM-DD HH:MM` form converts to itself, so a successful match read as a decline. Nothing
 * rendered wrongly, because the fallback produced the same characters; but a caller could not ask
 * this function the question it actually has, and the comment over `renderValue` described a
 * mechanism the code did not implement. A caller wanting the old shape writes `?? value`, which is what
 * `wallTimeLabel` does for its own four display callers.
 */
const LOCAL_DATE_TIME = /^(\d{4}-\d{2}-\d{2})[T ](([01]\d|2[0-3]):[0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/;

/**
 * **The date half is validated by `parseCalendarDate`, not by the pattern**, and the two catch
 * different things. A regex can bound a month to 01–12 and a day to 01–31 and still wave through
 * `2026-02-31`, which Postgres rolls into the 3rd of March — the same silent-rollover trap
 * `parseCalendarDate` was written for at the top of this file, and the same "shown is not stored"
 * failure the time ranges above close. So the shape and the time ranges come from the pattern, and
 * whether the date exists comes from the function that already knows.
 */
export function matchLocalDateTime(value: string): string | null {
  const match = LOCAL_DATE_TIME.exec(value);
  return match && parseCalendarDate(match[1]) ? `${match[1]} ${match[2]}` : null;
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
