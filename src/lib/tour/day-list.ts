import type { DayType } from "@/lib/supabase/types";
import { calendarDateIn } from "@/lib/tour/dates";

/**
 * What the Tour view makes of a list of Days (M1c-03).
 *
 * Everything here is a pure function of rows that have already come back through RLS. There is no
 * filtering in this file and there must never be — which Day a reader may see is settled by the
 * policies, per query (docs/adr/0002). This only decides how the rows they were given read.
 */

/**
 * The columns the Tour view asks for, kept beside the type they produce so the two cannot drift
 * apart without the typecheck saying so.
 *
 * Not the only set it asks for since M2-44: `DAY_READINESS_COLUMNS` in `readiness.ts` is a second
 * `day` select, made only for a tour admin. It is kept apart rather than folded in here because
 * this one is also what the day editor's rail selects, and that screen would otherwise carry four
 * embeds it never reads.
 *
 * `venue` embeds by table name rather than by column: `day_venue_id_fkey` is composite as of
 * M1a-09 — `(venue_id, organization_id)` — and PostgREST names that relationship after the table.
 */
export const TOUR_DAY_COLUMNS =
  "id, date, day_type, leg, city, timezone, updated_at, venue(name, city)";

export type TourDay = {
  id: string;
  date: string;
  day_type: DayType;
  leg: string | null;
  city: string | null;
  timezone: string;
  /**
   * When anything drawn on this Day's sheet last moved — the Day, its schedule, its Travel or its
   * bookings, because `20260824120000_day_view.sql` made the stamp cover all four (M1c-09). Read
   * here rather than only on the Day Sheet so the Tour view can mark a Day that changed since this
   * reader last opened it, which is the only place they would find out.
   */
  updated_at: string;
  venue: { name: string; city: string | null } | null;
};

/**
 * A leg is a free label used only for grouping, so it groups *runs* rather than values.
 *
 * A tour that goes west coast, then Canada, then west coast again has two west-coast legs and
 * should say so twice, in date order, rather than collecting six days under one heading and
 * putting them out of sequence. Grouping consecutive runs is what makes that fall out for free.
 *
 * Days with no leg are their own group with a null label, and the caller renders no heading for
 * one. That is not a placeholder: the seeded tour has no legs at all — the real routing has none,
 * and M1a-08 refused to invent any because a fabricated record poisons the grounding context M2 is
 * graded against (docs/adr/0003). So the ordinary case today is one unlabelled group, which is
 * exactly the flat list `design/TourView.dc.html` draws.
 */
export type LegGroup = { leg: string | null; days: TourDay[] };

export function groupByLeg(days: TourDay[]): LegGroup[] {
  const groups: LegGroup[] = [];

  for (const day of days) {
    // Trimmed, and the trimmed value is what the group is keyed on as well as what the heading
    // says. `leg` is free text somebody types twice; " Bay Area" and "Bay Area " are one leg.
    const leg = present(day.leg);
    const current = groups.at(-1);

    if (current && current.leg === leg) {
      current.days.push(day);
    } else {
      groups.push({ leg, days: [day] });
    }
  }

  return groups;
}

/**
 * Free text, trimmed, and empty is the same as absent.
 *
 * `city`, `leg` and a Venue's `name` are all `text` with nothing constraining their length, so an
 * empty string is a value the database will happily hold — and `??` does not catch one. Left
 * un-normalised, a Day whose city somebody cleared to `''` renders a row with no title at all and
 * an amber chip beside the blank, which is the worst of both answers.
 */
function present(value: string | null | undefined): string | null {
  return value?.trim() || null;
}

/**
 * What it takes to *name* a Day — the fields the four helpers below actually read.
 *
 * `TourDay`, the Day Sheet's `SheetDay` and the day editor's `EditorDay` all satisfy this
 * structurally, which is the point: one implementation of "what is this Day called" for every
 * screen that has to say it, and no screen obliged to select a column it never draws.
 *
 * M1c-09 is what forced it out of `TourDay`. The changed marker needs `updated_at` on the Tour
 * view, so `TourDay` grew the column — and `EditorDay`, the shape the day editor selects for the
 * Day it is *editing*, would have had to grow it too, purely to keep satisfying a type it only
 * ever used to put a name on the screen. `DAY_EDITOR_COLUMNS` still carries no `updated_at`
 * because of this.
 *
 * The editor's rail is not the case this saves and it is worth saying so, because it looks like
 * it: the rail calls `tourDays`, which selects `TOUR_DAY_COLUMNS`, so it does read `updated_at`
 * and does nothing with it. That is one column on a tour's worth of rows on a screen that is
 * already loading the whole tour, and sharing one definition of a Day between the rail and the
 * list it mirrors is worth more than saving it.
 */
export type NamedDay = {
  day_type: DayType;
  city: string | null;
  venue: { name: string; city: string | null } | null;
};

/** The Venue this Day names, if it names one. */
export function venueOf(day: NamedDay): string | null {
  return present(day.venue?.name);
}

/** The place a Day names: its Venue if it has one, otherwise its city. */
export function placeOf(day: NamedDay): string | null {
  return venueOf(day) ?? present(day.city) ?? present(day.venue?.city);
}

/**
 * The city under a venue name, or nothing when the title already is the city.
 *
 * `day.city` first and the Venue's city as the fallback, because a Day's own city is what a human
 * typed for that date and the Venue's is what the room's record says. They agree today and the
 * Day is the more specific of the two.
 */
export function placeDetailOf(day: NamedDay): string | null {
  const venue = venueOf(day);

  if (!venue) {
    return null;
  }

  const detail = present(day.city) ?? present(day.venue?.city);
  return detail && detail !== venue ? detail : null;
}

/**
 * What a Day is called when it names no place.
 *
 * The artboard writes "Day off" here, and the same shape covers the other four. `Record<DayType, …>`
 * rather than a lookup with a fallback, so adding a sixth day type in a migration fails the
 * typecheck here until somebody has decided what it says.
 */
const PLACELESS_TITLE: Record<DayType, string> = {
  show: "Show",
  travel: "Travel",
  off: "Day off",
  press: "Press",
  rehearsal: "Rehearsal",
};

export function titleOf(day: NamedDay): string {
  return placeOf(day) ?? PLACELESS_TITLE[day.day_type];
}

/**
 * The Day before and the Day after this one on its Tour, for the Day Sheet's previous/next links
 * (M3-13). Either is `null` at an end of the Tour, and both are when `id` is not in the list.
 *
 * **Sorted here and not trusted to arrive sorted.** Today's only caller passes `tourDays`, which
 * asks for `.order("date")`, and a function correct only because of who calls it is the widening
 * hazard AGENTS.md describes. A `date` is `YYYY-MM-DD`, so comparing the strings is comparing the
 * dates, and `day_unique_per_tour` means no two Days of a Tour share one, so the order is total.
 */
export function adjacentDays<T extends { id: string; date: string }>(
  days: readonly T[],
  id: string,
): { previous: T | null; next: T | null } {
  const ordered = [...days].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const at = ordered.findIndex((day) => day.id === id);

  if (at === -1) {
    return { previous: null, next: null };
  }

  return { previous: ordered[at - 1] ?? null, next: ordered[at + 1] ?? null };
}

/**
 * The amber chip: this Day is missing something its own type says it needs.
 *
 * The chip is derived from the record rather than read out of `day.notes`, and that is a decision
 * worth stating. The artboard's chips say "LAX OR BURBANK?" and "SJC OR SFO?", which are the tour
 * manager's own words — and in the seed those words are inside prose: "Travel in. Airport not
 * decided — LAX or Burbank. Rental vehicle to arrange." Turning that sentence into that chip means
 * a heuristic over free text, which fails the first time somebody writes a note differently, and
 * fails silently, and there is no field in the schema for a short label to live in instead. So the
 * chip asks a structural question the row can actually answer, and the sentence stays a note, which
 * is where `design/Main.dc.html` renders it, on the Day Sheet (M1c-04).
 *
 * Which question depends on the day type, and it has to. A show needs a *Venue* — a show Day
 * carrying `city = 'Portland'` and no `venue_id` is a routing hold, the most ordinary unresolved
 * thing on a tour, and asking only "does this Day name anywhere" would let it render identically
 * to a confirmed booking. A travel Day needs a *destination*, and a city is one; it has no Venue to
 * be missing. So the predicate is whatever makes the label true, per type, rather than one test
 * with five labels hung off it.
 *
 * On the seeded tour that produces a chip on exactly the two Days the artboard draws one on, which
 * is the point: both travel Days have no city because both ends of the routing are still open, and
 * all five show Days have their Venue.
 *
 * An off Day is the one type that needs nowhere. Where the party sleeps on a day off is an
 * Accommodation booking, and an unbooked one is not a hole in the Day.
 */
const UNRESOLVED: Record<DayType, { label: string; needs: "venue" | "place" } | null> = {
  show: { label: "Venue?", needs: "venue" },
  travel: { label: "Destination?", needs: "place" },
  off: null,
  press: { label: "Venue?", needs: "venue" },
  rehearsal: { label: "Venue?", needs: "venue" },
};

export function unresolvedLabel(day: NamedDay): string | null {
  const question = UNRESOLVED[day.day_type];

  if (!question) {
    return null;
  }

  const answered = question.needs === "venue" ? venueOf(day) : placeOf(day);
  return answered ? null : question.label;
}

/**
 * The Tour to open on, out of the ones this reader can see.
 *
 * RLS has already cut the list to the Tours they are on, so this is a handful of rows and the
 * choice is about which one they meant rather than about scale.
 *
 * **`tour` carries dates and no zone, so "today" is a window rather than a date.** This started out
 * comparing against UTC's date on the grounds that a Tour boundary a few hours out picks the same
 * Tour either way. It does not. Take a Pacific tour ending 7 Sep and another starting 1 Oct: at
 * 18:00 PDT on the 7th — doors on the final show — UTC is already the 8th, so the first Tour is not
 * running by that test, the second is the next to start, and the tour manager opens the app during
 * load-out and gets the October routing with tonight nowhere on the screen. Seventeen hours of it.
 *
 * So the caller passes the two ends of today across the whole planet — its date at UTC-12 and at
 * UTC+14 — and a Tour is running if it overlaps that window at all. Which is the honest answer for
 * a record that does not say where it is: it is still today's Tour as long as it is today's Tour
 * anywhere. The Days inside it each carry a real zone and decide the today marker properly.
 *
 * The order after that: the next Tour to start, because a tour manager looking at the app in the
 * week before a run wants the run. Then a Tour with no dates at all, which is what a Tour looks
 * like before its routing lands — behind an upcoming run rather than in front of one, because a
 * dated Tour ten days out is a firmer thing than a draft. Then the last one to *end*, so somebody
 * whose touring is behind them lands on the tour they just came off. That last one is computed
 * rather than taken from the end of the list: the list is ordered by `starts_on`, so a short tour
 * that started later can end nine months before a long one that started earlier.
 */
type Dated = { starts_on: string | null; ends_on: string | null };

/**
 * The Tour a screen opens on: the one this browser chose, if it is still among the Tours the
 * reader can see, and `chooseCurrentTour`'s answer otherwise (M2-55).
 *
 * `chosenId` comes out of a cookie (`chosen-tour.ts`), so it is checked against `tours` and never
 * trusted: the list is RLS's answer, and an id that is not in it opens nothing.
 */
export function tourToOpen<T extends Dated & { id: string }>(
  tours: T[],
  chosenId: string | null,
  today: { earliest: string; latest: string },
): T | null {
  return tours.find((tour) => tour.id === chosenId) ?? chooseCurrentTour(tours, today);
}

export function chooseCurrentTour<T extends Dated>(
  tours: T[],
  today: { earliest: string; latest: string },
): T | null {
  const dated = (tour: Dated) => tour.starts_on !== null || tour.ends_on !== null;

  const running = tours.find(
    (tour) =>
      dated(tour) &&
      (tour.starts_on === null || tour.starts_on <= today.latest) &&
      (tour.ends_on === null || tour.ends_on >= today.earliest),
  );

  if (running) {
    return running;
  }

  // Callers pass the list ordered by `starts_on` ascending, so the first future Tour is the next.
  const upcoming = tours.find((tour) => tour.starts_on !== null && tour.starts_on > today.latest);

  if (upcoming) {
    return upcoming;
  }

  const undated = tours.find((tour) => !dated(tour));

  if (undated) {
    return undated;
  }

  // Everything left is finished. The most recent is the one that ended last, and a Tour with a
  // start and no end is dated by the only end it has.
  return (
    tours.reduce<T | null>((latest, tour) => {
      const ended = tour.ends_on ?? tour.starts_on;
      const bestSoFar = latest === null ? null : (latest.ends_on ?? latest.starts_on);
      return ended !== null && (bestSoFar === null || ended > bestSoFar) ? tour : latest;
    }, null) ?? null
  );
}

/**
 * The minimum it takes to ask which Day is today: a calendar date and the zone to read it against.
 *
 * Structural rather than `TourDay`, the same contract `NamedDay` signs and for the same reason —
 * the grounding context builder (M2-03) answers this question about Days it selected for a prompt
 * rather than for a screen, and would otherwise carry `updated_at` and a Venue embed it never
 * reads just to ask it.
 */
export type DatedDay = { id: string; date: string; timezone: string };

/**
 * Which Day is today, out of the ones on this Tour — or null when the tour is not running.
 *
 * Lifted out of the Tour view as of M1c-04, because the page needs the answer before it renders:
 * today's row is the one that carries the set time, and fetching that is a query about one Day.
 *
 * Answered per Day against the zone that Day carries, which is docs/adr/0001's argument about
 * Events applied to the Day itself — a show in Big Sur is still tonight's show to somebody checking
 * their phone at 01:00 in a hotel two zones away.
 *
 * That is right and does not guarantee uniqueness. On a routing that crosses the date line — an
 * Auckland Day dated the 2nd beside a Los Angeles Day dated the 1st — both are today at 05:00 UTC
 * on the 2nd, which would render two tinted bands and two `aria-current="date"`, an attribute
 * specified to mark *the* current item. The later Day wins, because a tour moves forward and that
 * is the one being lived. A tie-break on a rare routing, not a claim about which is more truly
 * today.
 */
export function todayDayId(days: DatedDay[], now: Date): string | null {
  return days.findLast((day) => calendarDateIn(day.timezone, now) === day.date)?.id ?? null;
}

/** `8 days · 5 shows` — the mono line beside the dates. Silent about shows when there are none. */
export function tourCountsLabel(days: TourDay[]): string {
  const shows = days.filter((day) => day.day_type === "show").length;
  const dayCount = `${days.length} ${days.length === 1 ? "day" : "days"}`;

  return shows === 0 ? dayCount : `${dayCount} · ${shows} ${shows === 1 ? "show" : "shows"}`;
}
