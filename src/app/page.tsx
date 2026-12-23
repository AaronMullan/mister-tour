import type { PostgrestError } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { Fragment } from "react";

import { PanelButton } from "@/components/panel-button";
import { resolvePersonForAccount } from "@/lib/auth/person";
import { SectionRule } from "@/components/section-rule";
import { cn } from "@/lib/cn";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { dateRangeLabel, todayEverywhere } from "@/lib/tour/dates";
import type { TourDay } from "@/lib/tour/day-list";
import {
  TOUR_DAY_COLUMNS,
  groupByLeg,
  todayDayId,
  tourToOpen,
  tourCountsLabel,
} from "@/lib/tour/day-list";
import { chosenTourId } from "@/lib/tour/chosen-tour";
import { setTimeOf } from "@/lib/tour/day-sheet";
import type { ReadinessSlot } from "@/lib/tour/readiness";
import { bookingsForNight } from "@/lib/tour/nights";
import {
  DAY_READINESS_COLUMNS,
  READINESS_BOOKING_COLUMNS,
  dayReadiness,
} from "@/lib/tour/readiness";
import { canAdminTour } from "@/lib/tour/source";
import { type DayViewStamps, changedSince, lastViewedAt } from "@/lib/tour/day-view";

import { ReadinessLegend } from "./readiness-marks";
import { ReadinessSheetProvider } from "./readiness-sheet";
import { signOut } from "./auth/actions";
import { DayRow } from "./day-row";
import { chooseTour } from "./tour-actions";
import { TourNotes } from "./tour-notes";
import { TourHeader, TourNav } from "./tour-chrome";

/**
 * The Tour view (M1c-03) — the day list, and the app's front door.
 *
 * Read entirely through RLS. `createServerSupabaseClient` reaches Postgres as `authenticated`
 * carrying the session's JWT, the policies resolve it to a Person and answer with the Tours that
 * Person is on and the Days inside them (docs/adr/0002). There is no `tour_id` filter written here
 * beyond the one that says which of *your* tours to show, no visibility check, and no service-role
 * path — a reader who is on no Tour gets an empty array rather than a forbidden error, which is
 * why the empty case below is a screen and not a failure.
 *
 * Which is the other thing this task had to settle. `/auth/no-access` is gated on "does this
 * account resolve to a Person", and its copy read as though it were gated on "are you on a tour".
 * They are different questions: an invite links an account to a Person and writes no `tour_person`
 * row, so a claimed Person on no Tour resolves fine and is sent here. That was harmless while this
 * page was the M1b specimen and stops being harmless the moment it is a day list.
 *
 * The gap is closed here rather than by teaching the gate to ask about Tour membership, for three
 * reasons. The gate fires once, on the callback, and Tour membership changes afterwards — somebody
 * added to the tour on Tuesday would still be bounced on Wednesday, and somebody whose tour is
 * archived would not be. Checking it on every request instead means a query per navigation, in the
 * one place the Next.js docs say authorization does not belong. And RLS already answers it, for
 * free, on a query this page was making anyway: zero Tours *is* the answer. So `/auth/no-access`
 * keeps asking the question it was built to ask — and its copy now says so — and this screen
 * answers its own empty case, every time it is opened.
 *
 * One consequence, stated rather than left to be found. An account that resolves to no Person at
 * all also reads zero Tours, so if it comes back to `/` on a session it already has — rather than
 * through the callback, which is the only thing that routes to `/auth/no-access` — it gets this
 * screen's message instead of that page's. The message is true for both ("nobody has put you on a
 * tour, ask your tour manager") and only the more specific advice is lost, so this does not
 * redirect there to fix it: `/auth/no-access` already redirects back here the moment a Person
 * resolves, and adding the opposite edge would make a database that fails intermittently bounce
 * somebody between two pages rather than show them one.
 */

export default async function TourPage() {
  const supabase = await createServerSupabaseClient();

  const { data: tours, error: toursError } = await supabase
    .from("tour")
    .select("id, name, starts_on, ends_on, notes, act(name)")
    .is("archived_at", null)
    // `chooseCurrentTour` reads this order — the first future Tour is the next one to start.
    .order("starts_on", { ascending: true, nullsFirst: false })
    .order("id");

  if (toursError) {
    return <Message title="Could not load the tour">{loadFailure("tour", toursError)}</Message>;
  }

  /*
   * Today for choosing between Tours, as the window it is across the planet rather than one date.
   * `tour` carries dates and no zone, and the Tour a reader is standing in the middle of must not
   * stop being current because UTC has ticked over — see `chooseCurrentTour`. The today *marker* is
   * a different question and is answered per Day, against the zone that Day carries.
   */
  const now = new Date();
  // The Tour this browser chose from the switcher, when it is still one of `tours` (M2-55).
  const tour = tourToOpen(tours, await chosenTourId(), todayEverywhere(now));

  if (!tour) {
    // A demo visitor with no Person is one whose Sandbox was never made (M3-09), and the start
    // screen makes it. Only with no Person: the start screen sends anybody who has one back here,
    // and a visitor CAN have a Person and no Tour (take themselves off it on the People screen once
    // somebody else is its admin), which made these two pages redirect into each other forever
    // (PR #78's review; reproduced with the visitor's `tour_person` row removed). That visitor gets
    // this screen and its sign-out. Asked only on this branch, so a reader with a Tour pays nothing.
    const { data: auth } = await supabase.auth.getClaims();
    if (
      auth?.claims?.is_anonymous === true &&
      !(await resolvePersonForAccount(supabase, auth.claims.sub))
    ) {
      redirect("/auth/demo");
    }

    return (
      <Message title="Not on a tour yet" action={<SignOutButton />}>
        <p className="text-dim text-15 text-pretty">
          You&rsquo;re signed in, and nobody has put you on a tour yet — so there is nothing here to
          read.
        </p>
        <p className="text-dim text-14 text-pretty">
          Ask your tour manager to add you. Once they have, reload this page and the tour will be
          here.
        </p>
      </Message>
    );
  }

  /*
   * The Days, and whether this reader may administer the Tour, together: both are questions about
   * `tour.id` and neither needs the other's answer.
   *
   * `canAdminTour` used to be awaited a wave later, beside `lastViewedAt`, which needs the Day ids
   * and so cannot move. It comes up here because M2-44's readiness query is gated on it — asked
   * where it was, the readiness read would have been a fourth wave on its own. Moved, the page is
   * three round trips deep rather than four, on the reader who is not an admin as well.
   *
   * `canAdminTour` decides whether the note panel draws an edit button and whether the day rows
   * carry readiness marks, and nothing else; both writes ask Postgres again (`tour-actions.ts`,
   * and RLS on every readiness query below). Its third answer is folded to false, which is the
   * fail-closed direction and costs an admin one press to reload: `unknown` means the RPC did not
   * come back, and this screen — unlike `/chat`, which has to print a sentence about access either
   * way (M2-07) — never has to say anything about who the reader is. What it draws instead depends
   * on whether there is a note: the note without the button, or, when there is not one either, no
   * panel at all. Both assert nothing, which is the property that matters; PR #72's review found
   * this sentence describing only the first of them. The readiness cluster folds the same way and
   * for the same reason — the row without it is the row as it has been since M1c-03, which says
   * nothing about whether the Day is ready rather than saying it is.
   */
  const [daysResult, mayEditTour] = await Promise.all([
    supabase.from("day").select(TOUR_DAY_COLUMNS).eq("tour_id", tour.id).order("date"),
    canAdminTour(supabase, tour.id),
  ]);

  const { data: days, error: daysError } = daysResult;

  if (daysError) {
    return <Message title="Could not load the tour">{loadFailure("days", daysError)}</Message>;
  }

  const today = days.find((day) => day.id === todayDayId(days, now)) ?? null;

  /*
   * Everything else the screen needs, in one wave. All three are about Days that have just come
   * back and none of them depends on another's answer, so they go together rather than one after
   * the other — the same shape `/chat` uses for its pair.
   */
  const [viewed, setsResult, readinessResult, bookingsResult] = await Promise.all([
    lastViewedAt(
      supabase,
      days.map((day) => day.id),
    ),
    today
      ? supabase
          .from("event")
          // `timezone` because "the first set" is resolved against zone rather than by comparing
          // the stored strings — see `setTimeOf`, and docs/adr/0001 behind it.
          .select("starts_at_local, day_offset, timezone, kind")
          .eq("day_id", today.id)
          .eq("kind", "set")
      : null,
    mayEditTour === "yes"
      ? supabase.from("day").select(DAY_READINESS_COLUMNS).eq("tour_id", tour.id)
      : null,
    /*
     * THE TOUR'S BOOKINGS, FOR THE NIGHT QUESTION THE EMBED ABOVE CANNOT ANSWER (M2-45).
     *
     * A stay spanning nights is filed on one Day and covers several, so "is a booking filed here" and
     * "is there a bed here" are different questions and the accommodation slot asks the second one.
     * Fetched once for the whole routing rather than per Day — it is one small table for one Tour, and
     * the alternative is a query per row.
     */
    mayEditTour === "yes"
      ? supabase
          .from("accommodation_booking")
          .select(READINESS_BOOKING_COLUMNS)
          .eq("day.tour_id", tour.id)
          // Heap order moves when a row is updated (M1c-07), and a Day can now hold several of these.
          .order("created_at")
      : null,
  ]);

  /*
   * The set time on today's row, which is the one thing `design/TourView.dc.html` draws that
   * M1c-03 could not build: `event` has a free-text title and no type column, so "the set" was a
   * rule nobody had written down. M1c-04 wrote it down as `event.kind`, and this reads it.
   *
   * A query of its own rather than an embed on the Days, and it needs to be: `setTimeOf` resolves
   * "the first set" against zone, so it wants `day_offset` and `timezone`, which the readiness
   * select does not carry. It is skipped entirely when the tour is not running, which is most days
   * of most years.
   *
   * **It used to say it was also saving a tour's worth of Events off the wire, and M2-44 made that
   * false on the path that matters.** The readiness query below selects `event(kind,
   * starts_at_local)` for every Day of the routing on every admin load, so for an admin those rows
   * are already crossing the wire and this is a second, narrower read rather than a saving. It
   * still holds for a crew reader, who makes no readiness query at all. PR #78's review found the
   * sentence outliving its own condition.
   */
  let setTime: string | null = null;

  if (today && setsResult) {
    // Not a reason to fail the screen. The day list is the screen; the set time is one line on one
    // row of it, and a tour list that refuses to render because an Event query blipped is worse
    // than a tour list with a city where a time would have been.
    if (setsResult.error) {
      console.error(
        "[tour] could not read today's set time",
        setsResult.error.code,
        setsResult.error.message,
      );
    } else {
      setTime = setTimeOf(setsResult.data, today);
    }
  }

  /*
   * Whether each Day is ready (M2-44), for an admin and for nobody else.
   *
   * The whole routing in one query with nested embeds rather than six round trips, which is what
   * `DAY_READINESS_COLUMNS` is for. It is a second `day` select rather than embeds on the one
   * above so that a crew reader, who will not be shown any of it, does not pay for it — and so
   * that `TOUR_DAY_COLUMNS`, which the day editor's rail also selects, does not grow four embeds
   * that only this screen reads.
   *
   * A failure here draws the rows without marks, on the same argument as the set time: readiness
   * is five glyphs on the end of a list that is itself the screen. A missing cluster asserts
   * nothing; a screen that refuses to render asserts that the tour is unreadable.
   */
  const readiness = new Map<string, ReadinessSlot[]>();

  if (readinessResult) {
    if (readinessResult.error) {
      console.error(
        "[tour] could not read day readiness",
        readinessResult.error.code,
        readinessResult.error.message,
      );
    } else {
      const rows = new Map(readinessResult.data.map((row) => [row.id, row]));

      /*
       * Null when the query was skipped or refused. A refusal silently reverts this whole column to
       * its pre-M2-45 answer, which is exactly the case worth a line in the log — the two siblings
       * above log theirs and this one said nothing until PR #81's review.
       */
      if (bookingsResult?.error) {
        console.error(
          "[tour] could not read the tour's bookings",
          bookingsResult.error.code,
          bookingsResult.error.message,
        );
      }

      const tourBookings = bookingsResult?.error ? null : (bookingsResult?.data ?? null);
      // The last Day of the tour, which is the one Day accommodation is not asked about: the party
      // goes home. `days` is ordered by date, so this is the end of it.
      const lastDayId = days.at(-1)?.id ?? null;

      for (const day of days) {
        const row = rows.get(day.id);

        if (row) {
          /*
           * The bookings covering this night replace the ones filed on it. `coversNight` falls back
           * to the anchor for a booking with no dates, so a Day whose booking nobody has dated is
           * marked exactly as it was before M2-45. That was every Day on the local fixtures until
           * M2-48 gave the Ventura stay a real interval; it now spans, and 1 Sep draws a bed it
           * did not draw before M2-45.
           *
           * A failed bookings query leaves the row as it came back — the pre-M2-45 answer, and a
           * column that draws the old marks rather than none. **A different answer and not a
           * narrower one**: a booking anchored here whose interval covers other nights is in the
           * embed and not in the covering set, so the fallback can mark a bed the covering answer
           * does not. Measured by PR #81's review.
           */
          const covered = tourBookings
            ? { ...row, accommodation_booking: bookingsForNight(tourBookings, day) }
            : row;

          readiness.set(day.id, dayReadiness(covered, day, day.id === lastDayId));
        }
      }
    }
  }

  /*
   * Changed-since-last-viewed (M1c-09), and this screen is where it has to be findable.
   *
   * The Day Sheet is where a change is described — which rows moved, under a band that says so —
   * but nobody opens a Day Sheet to find out whether it was worth opening. So the list carries the
   * marker and the sheet carries the detail. That is a widening of the backlog entry's wording,
   * which names the Day Sheet only; it is recorded there as a widening rather than left to look
   * like the task as written.
   *
   * One query for the whole tour rather than one per row, and no `person_id` filter: RLS scopes
   * `day_view` to the reader (docs/adr/0002), so what comes back is already theirs. It is read in
   * the wave above, beside the set time and the readiness marks.
   */

  /*
   * Both ends of a Tour are nullable, and a run whose last date is not booked yet is an ordinary
   * thing rather than bad data. Each end falls back to the Days there actually are, separately —
   * a Tour with a start and no end still knows when its last Day is.
   */
  const range = dateRangeLabel(
    tour.starts_on ?? days.at(0)?.date ?? null,
    tour.ends_on ?? days.at(-1)?.date ?? null,
  );

  return (
    <Screen>
      <TourHeader />

      <div className="bg-panel border-blue px-gutter border-b-2 pt-4.5 pb-4">
        <h1 className="font-label text-30 leading-none font-bold uppercase">{tour.name}</h1>
        {/* No count on an empty Tour: "0 days" directly above "No days on this tour yet" is the
            same sentence twice, once as data and once as prose. */}
        <TourFacts
          act={tour.act?.name ?? null}
          range={range}
          counts={days.length === 0 ? null : tourCountsLabel(days)}
        />
        {tours.length > 1 && (
          <TourSwitcher key={tour.id} others={tours.filter((other) => other.id !== tour.id)} />
        )}
      </div>

      {days.length === 0 ? (
        <p className="text-dim px-gutter text-15 py-8 text-pretty">
          No days on this tour yet. They turn up here as soon as the routing is in.
        </p>
      ) : (
        <DayList
          days={days}
          todayId={today?.id ?? null}
          setTime={setTime}
          viewed={viewed}
          readiness={readiness}
        />
      )}

      {/* Only for a reader whose rows carry marks: a crew reader's list has none to explain. */}
      {readiness.size > 0 && <ReadinessLegend />}

      {/*
        Below the days and not above them, asked for directly: "notes on the main page should be
        below the dates". The rows are what the screen is for; the note is what is true of all of
        them, which is looked up rather than read on the way past.
      */}
      <TourNotes tourId={tour.id} notes={tour.notes} mayEdit={mayEditTour === "yes"} />

      <TourNav current="days" />
    </Screen>
  );
}

/**
 * The Days, in legs.
 *
 * A leg is a free grouping label and most tours have none — the seeded one does not, because the
 * real routing does not and M1a-08 would not invent any (docs/adr/0003). So the heading renders
 * only where there is a leg to render, which leaves the flat list of eight rows the artboard
 * draws, and grows headings the day a leg is typed in rather than the day the seed is faked.
 *
 * Each leg is a `<section>` named by its heading and holding its own list, because that is what a
 * heading over a group of rows means — and because the heading is a `SectionRule`, which is a
 * `div`. Marked up as one it is loose text in reading order and invisible to heading navigation,
 * so it carries `role="heading"` and names the section: a screen reader gets "West Coast, heading
 * level 2" and then a list that belongs to it, rather than two unnamed lists in a row.
 *
 * A tour that is only half legged up gets a bare rule where the heading would be. Without it the
 * unlabelled days sit flush under the last leg's heading and read as part of it, which is worse
 * than saying nothing — and there is nothing true to call them. A rule is a picture, though, so the
 * list is labelled as well; otherwise the reader who cannot see it gets exactly the silent
 * inheritance the rule exists to prevent. Only after a leg, and only on a tour that has one: a rule
 * above the first row would just repeat the blue border the tour panel already draws.
 */
function DayList({
  days,
  todayId,
  setTime,
  viewed,
  readiness,
}: {
  days: TourDay[];
  todayId: string | null;
  setTime: string | null;
  /** When this reader last opened each Day they have opened at all (M1c-09). */
  viewed: DayViewStamps;
  /**
   * The five readiness slots per Day (M2-44), keyed by Day id — empty for every reader who is not
   * a tour admin, and for an admin whose readiness query failed.
   */
  readiness: Map<string, ReadinessSlot[]>;
}) {
  const groups = groupByLeg(days);
  const hasLegs = groups.some((group) => group.leg !== null);

  /*
   * One sheet for the whole list rather than one per row (M2-51). Eight dialogs in the document to
   * show at most one of them is eight sets of glyphs and eight `showModal` effects; the provider
   * holds the open Day and the rows hand it what to draw, so nothing here has to look anything up.
   *
   * It wraps the list even for a reader with no readiness at all — the provider renders a closed
   * dialog and no trigger ever calls it, which costs an empty element and keeps this function from
   * growing a branch that exists only to save one.
   */
  return (
    <ReadinessSheetProvider>
      <div className="flex flex-col">
        {groups.map((group, index) => {
          const headingId = `leg-${group.days[0].id}`;
          const breaksFromALeg = group.leg === null && hasLegs && index > 0;

          return (
            <section key={group.days[0].id} aria-labelledby={group.leg ? headingId : undefined}>
              {group.leg ? (
                <div id={headingId} role="heading" aria-level={2} className="px-gutter pt-5 pb-2">
                  <SectionRule label={group.leg} />
                </div>
              ) : (
                breaksFromALeg && (
                  <div className="px-gutter pt-5 pb-2">
                    <span aria-hidden className="bg-rule block h-px" />
                  </div>
                )
              )}
              <ol aria-label={breaksFromALeg ? "Days not in a leg" : undefined}>
                {group.days.map((day) => (
                  <DayRow
                    key={day.id}
                    day={day}
                    isToday={day.id === todayId}
                    setTime={day.id === todayId ? setTime : null}
                    changed={changedSince(day.updated_at, viewed.get(day.id))}
                    readiness={readiness.get(day.id) ?? null}
                  />
                ))}
              </ol>
            </section>
          );
        })}
      </div>
    </ReadinessSheetProvider>
  );
}

/**
 * `Marisol Vance · 31 Aug – 7 Sep · 8 days · 5 shows`, separated by the artboard's 3px square.
 *
 * The separator is drawn between the parts that are actually there rather than after each one,
 * because the Act and the dates are both nullable on `tour` and a run of leading dots is what
 * "hide it with CSS" degrades into. It carries a comma for anything reading the line aloud: the
 * square is a piece of punctuation, not a word.
 *
 * The counts drop to a line of their own below `sm`, and that is the one place this screen departs
 * from `design/TourView.dc.html`. The artboard fits all three on one line at 390px and measured
 * here they need 367px inside a 354px gutter — thirteen over, which is to say the artboard is
 * right at the edge and every phone narrower than a Pro Max falls off it. Left to wrap on its own
 * the line strands a separator, as a bullet at the start of the second line or as a dangling one
 * at the end of the first, depending on which side of the gap it is put. Breaking it deliberately,
 * where the separator can be dropped rather than orphaned, gives two clean lines on a phone and
 * the artboard's single line on anything wider. `src/app/auth/layout.tsx` made the same kind of
 * call for the same reason: the artboards are one width, and the phone below it is ours to decide.
 *
 * The threshold is `sm`, which is 640px and not the 403px the measurement above implies — so
 * between about 410px and 640px the line stacks where it would have fitted. That is deliberate.
 * 367px is the width of *this* act name and *these* dates; a longer act name moves the number and
 * a pixel breakpoint fitted to one string is a guess dressed as a measurement. `sm` is a breakpoint
 * the project already uses and errs the harmless way — an extra line of 14px type on a tablet,
 * rather than a stranded separator on a phone.
 */
function TourFacts({
  act,
  range,
  counts,
}: {
  act: string | null;
  range: string | null;
  counts: string | null;
}) {
  const written = [act, range].filter((fact): fact is string => fact !== null);

  return (
    <p className="mt-1.5 flex flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-2">
      {written.length > 0 && (
        <span className="flex items-center gap-2">
          {written.map((text, index) => (
            <Fragment key={text}>
              {index > 0 && <FactSeparator />}
              <span className="text-dim text-14">{text}</span>
            </Fragment>
          ))}
        </span>
      )}
      {counts !== null && (
        <span className="flex items-center gap-2">
          {written.length > 0 && <FactSeparator className="hidden sm:block" />}
          <span className="text-dim text-13 font-mono">{counts}</span>
        </span>
      )}
    </p>
  );
}

type SwitchableTour = {
  id: string;
  name: string;
  starts_on: string | null;
  ends_on: string | null;
  act: { name: string } | null;
};

/**
 * The way to a different Tour, for a reader who is on more than one (M2-55).
 *
 * **There is no artboard for this**, which M1c-03 gave as the reason not to build it while one Tour
 * existed. A second one does now, and without this the Tour that is not running or next to start
 * could not be opened from any screen. So it is stated as a deviation from
 * `design/TourView.dc.html`: one control under the Tour's name, and a reader on one Tour gets
 * exactly the panel that artboard draws.
 *
 * `<details>` and a form per Tour rather than a client component: choosing a Tour has to reach the
 * server, which is what a form already is. Beside the `<h1>` and not around it — PR #108's review
 * pointed out that a heading inside `<summary>` is a heading inside a button.
 *
 * **Keyed on the Tour by the caller, so it closes when one is chosen.** Driven on `next dev`: with
 * no key the list stayed open after the press, offering the Tour just left.
 * UNVERIFIED: what the press does offline. `public/sw.js` sends every write to the network, so it
 * should fail like the others (docs/adr/0004); nothing ran it.
 */
function TourSwitcher({ others }: { others: SwitchableTour[] }) {
  return (
    <details className="mt-3">
      <summary className="font-label border-rule text-blue text-12 tracking-16 inline-block cursor-pointer list-none border px-2 py-1 font-medium uppercase [&::-webkit-details-marker]:hidden">
        Switch tour
      </summary>

      <ul className="border-rule-soft mt-3 flex flex-col border-t">
        {others.map((other) => (
          <li key={other.id} className="border-rule-soft border-b">
            <form action={chooseTour}>
              <input type="hidden" name="tour_id" value={other.id} />
              <button
                type="submit"
                className="min-h-touch flex w-full cursor-pointer flex-col justify-center py-1.5 text-left"
              >
                <span className="text-15 font-semibold">{other.name}</span>
                <span className="text-dim text-13">
                  {[other.act?.name, dateRangeLabel(other.starts_on, other.ends_on)]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </button>
            </form>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** The 3px square between two facts, plus the comma it stands for when the line is read aloud. */
function FactSeparator({ className }: { className?: string }) {
  return (
    <>
      <span className="sr-only">, </span>
      <span aria-hidden className={cn("bg-rule h-0.75 w-0.75 shrink-0", className)} />
    </>
  );
}

function Screen({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col">{children}</main>;
}

/**
 * A screen with nothing on it and a reason why, under the same header as the day list.
 *
 * No tab bar: the tabs are navigation, and there is nowhere to navigate.
 */
function Message({
  title,
  children,
  action,
}: {
  title: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <Screen>
      <TourHeader />
      <div className="px-gutter flex flex-1 flex-col justify-center gap-5 py-12">
        <h1 className="font-label text-34 tracking-4 font-bold uppercase">{title}</h1>
        {children}
        {action}
      </div>
    </Screen>
  );
}

function SignOutButton() {
  return (
    <form action={signOut} className="pt-2">
      <PanelButton type="submit" tone="dim">
        Sign out
      </PanelButton>
    </form>
  );
}

/**
 * A query that came back an error, said plainly to the reader and loudly to the log.
 *
 * There is no `error.tsx` under `src/app` and this does not add one — handling it here keeps the
 * message specific and the page a Server Component. What it must not do is guess: a Postgrest
 * error at this point is a transport or a schema problem, not "you are not on a tour", and telling
 * the whole touring party they have been taken off the tour because a connection blipped would be
 * the same lie `resolvePersonForAccount` is careful not to tell.
 *
 * The logging half is not decoration. Swallowed silently, a stale generated type or a schema-cache
 * miss shows this sentence to everybody on the tour and leaves nothing behind to work out why —
 * the same shape of finding M1c-01's review landed on `findClaimedPersonId`.
 */
function loadFailure(what: string, error: PostgrestError) {
  console.error(`[tour] could not read ${what}`, error.code, error.message);

  return (
    <p className="text-dim text-15 text-pretty">
      Something went wrong reading the tour. This is not about your access — reload the page and it
      will most likely be here.
    </p>
  );
}
