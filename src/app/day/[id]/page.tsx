import type { PostgrestError } from "@supabase/supabase-js";
import Link from "next/link";
import { notFound } from "next/navigation";
import { after } from "next/server";

import { DayTypeChip } from "@/components/day-type-chip";
import { StaffOnlyBadge } from "@/components/staff-only-badge";
import { UnresolvedChip } from "@/components/unresolved-chip";
import { cn } from "@/lib/cn";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { canAdminDay, tourDays } from "@/lib/tour/day-editor";
import { bookingsForNight } from "@/lib/tour/nights";
import type { TourKind, Visibility } from "@/lib/supabase/types";
import { kindOf } from "@/lib/tour/kind";
import {
  dayAndMonthLabel,
  fullDateLabel,
  parseCalendarDate,
  weekdayFullLabel,
  zoneAbbreviation,
} from "@/lib/tour/dates";
import { adjacentDays, placeDetailOf, titleOf, unresolvedLabel } from "@/lib/tour/day-list";
import { changedSince, isWarmCrawl, lastViewedAt, markDayViewed } from "@/lib/tour/day-view";
import { daySheetText } from "@/lib/tour/day-sheet-text";
import {
  DAY_SHEET_COLUMNS,
  type SheetDay,
  NIGHT_BOOKING_COLUMNS,
  bookingLines,
  contactsOf,
  venueContactsOf,
  isAllStaff,
  joinParts,
  scheduleRows,
  travelGroups,
  travelLegs,
} from "@/lib/tour/day-sheet";

import { ChevronLeftIcon, ChevronRightIcon, NoteIcon } from "../../icons";
import { TourNav } from "../../tour-chrome";
import { EditLink } from "./edit-link";
import { Schedule } from "./schedule";
import { SheetActions } from "./sheet-actions";
import { ChangedChip, Contact, LabelledLine, MapLink, Section, SectionHeading } from "./sections";

/**
 * The Day Sheet (M1c-04) — `design/Main.dc.html`, and the thing this product is for.
 *
 * Read entirely through RLS, and more of it than any screen so far. `createServerSupabaseClient`
 * reaches Postgres as `authenticated` carrying the session's JWT, and the embedded resources below
 * are resolved in the same statement as the same role — so `event`, `travel` and
 * `accommodation_booking` are each filtered by their own policies on the way out, including the
 * staff/tour split that ADR 0002 was written for. There is no `visibility` filter in this file and
 * there must never be one.
 *
 * **A Day you may not read and a Day that does not exist are the same answer**, and that is not a
 * missing case. RLS answers both with zero rows, so both land on `notFound()` — which is the
 * behaviour you want: a 403 on a real id and a 404 on a made-up one is an oracle for which Days
 * exist, on a table whose ids will shortly be handed to outsiders in Share Links (M1c-08).
 *
 * **WHAT THE SEED DOES NOT HAVE, AND WHAT THIS DOES ABOUT IT.** The real tour has no Events, no
 * Travel, no Accommodation bookings and no venue addresses, because the real routing has none and
 * M1a-08 refused to invent any — the seed is the grounding context M2's extraction gets graded
 * against, and a plausible fabricated record there is worse than an absent one (docs/adr/0003).
 * That leaves almost the whole body of this screen with nothing to draw on the tour it is built
 * for, and AGENTS.md says the screen has to decide what to do about that and say which it chose.
 *
 * It chose to render honestly and say so on the screen. Every section below appears only when it
 * has content, except the schedule, which is the reason anybody opens a day sheet and so has an
 * empty state that names where the schedule comes from instead of a blank. On the seeded tour that
 * gives a real header, a real day type, and the tour manager's own note on three of the eight
 * Days — which is exactly as much as is true — and the sections fill in as the advance arrives,
 * either through the day editor (M1c-07) or through extraction (M2).
 *
 * That is unverifiable by reading it, so it is not the whole answer. `supabase/fixtures/day-sheet.sql`
 * loads `design/Main.dc.html` into a local stack — the artboard's own times, notes and names, not
 * new fiction — so the built screen can be put beside the approved one. It is not the seed, `db
 * reset` does not apply it, and CI does not run it.
 */

export default async function DaySheetPage({ params }: PageProps<"/day/[id]">) {
  const { id } = await params;
  const supabase = await createServerSupabaseClient();

  const { data, error } = await supabase
    .from("day")
    .select(DAY_SHEET_COLUMNS)
    .eq("id", id)
    .maybeSingle();

  if (error) {
    /*
     * An id that is not a uuid reaches Postgres as one and is refused by the type, not by a
     * policy — `22P02 invalid input syntax for type uuid`. That is "no such day" rather than a
     * fault, and it is the shape a crawler or a mistyped link arrives in, so it is answered the
     * same way a real miss is rather than logged as a failure.
     */
    if (error.code === "22P02") {
      notFound();
    }

    return <LoadFailure error={error} />;
  }

  if (!data) {
    notFound();
  }

  const anchored: SheetDay = data;

  /*
   * THE BOOKINGS COVERING TONIGHT, WHICH IS NOT THE SAME QUESTION AS THE EMBED ABOVE (M2-45).
   *
   * `accommodation_booking.day_id` is where a booking is filed; a stay spanning nights is filed once
   * and covers several Days. On the real tour that was two of three bookings, and the 1st and the 4th
   * both drew "Nothing booked for this night" while the party was asleep in a booked room.
   *
   * **A second round trip and not an embed**, because there is no join from this Day to a booking
   * anchored on another one — the relationship is an interval over two columns, not a foreign key.
   * It is scoped to the Tour and filtered by `coversNight`, whose fallback for a booking with no
   * dates is the anchor, so a Day with an ordinary one-night booking gets exactly what it got before.
   *
   * **A failure here is not a failure of the page.** The Day already loaded; losing this query costs
   * the covering bookings and keeps the anchored ones — a screen that draws the pre-M2-45 answer
   * rather than a broken one, the same call `travelGroups` makes about a `tour` embed that did not
   * come back. **It is a DIFFERENT answer and not a narrower one**, which this sentence claimed until
   * PR #81's review measured it: a booking anchored on the 3rd whose interval covers the 5th and 6th
   * is in the anchored embed on the 3rd and not in the covering set, so a failure here shows a
   * booking the happy path deliberately hides.
   *
   * **Skipped rather than issued with a sentinel when the `tour` embed did not come back.** It read
   * `?? ""` until that review, which is a guaranteed-failing round trip: measured against PostgREST,
   * `day.tour_id=eq.` answers HTTP 400 `22P02 invalid input syntax for type uuid: ""`. Harmless in
   * the safe direction and unreachable in practice, and still a request sent to learn nothing.
   *
   * **Ordered, because a Day can now hold several of these and PostgREST returns heap order** — which
   * moves when any row is updated (M1c-07, and `day-sheet.ts` records the reproduction). One anchored
   * booking never made that visible; a covering set will.
   */
  const tourId = anchored.tour?.id ?? null;

  /*
   * The Tour's Days ride in the same round trip, for the previous/next links (M3-13). Through
   * `tourDays`, the editor rail's own read, so the two screens agree on what the Tour's Days are and
   * what each is called. It answers `[]` on a failure rather than throwing, and then there are no
   * links: navigation, not content, the same call the rail makes.
   */
  const [{ data: tourBookings }, days] = await Promise.all([
    tourId
      ? supabase
          .from("accommodation_booking")
          .select(NIGHT_BOOKING_COLUMNS)
          .eq("day.tour_id", tourId)
          .order("created_at")
      : Promise.resolve({ data: null }),
    tourId ? tourDays(supabase, tourId) : Promise.resolve([]),
  ]);

  const day: SheetDay = tourBookings
    ? { ...anchored, accommodation_booking: bookingsForNight(tourBookings, anchored) }
    : anchored;

  const date = parseCalendarDate(day.date);
  const zone = date ? zoneAbbreviation(day.timezone, date) : null;
  const rows = scheduleRows(day);
  const contacts = contactsOf(day);
  const venueContacts = venueContactsOf(day);
  const mayEdit = await canAdminDay(supabase, id);
  const travel = travelGroups(day);
  /* The flat list, for the two badge helpers and the empty check — see `travelLegs`. */
  const legs = travelLegs(travel);
  const bookings = bookingLines(day);
  /*
   * By the row's own id, not the route's: Postgres accepts an upper-case uuid in the URL, and
   * `adjacentDays` compares with `===` against its own spelling, so the route's would find nothing.
   * The EDIT link below takes the row's id for the same reason, so the editor it opens is on the
   * canonical URL and its rail can find the current Day (PR #125's review).
   */
  const { previous, next } = adjacentDays(days, day.id);

  /*
   * Changed-since-last-viewed (M1c-09). The read is above the stamp and the `await` is what orders
   * them, so this render compares against the previous visit rather than against itself; `after`
   * running later only widens that gap.
   *
   * Widening it is the problem, which is why `renderedAt` exists. The stamp is written after the
   * response has gone, and a write committing in between would be recorded as seen by a reader who
   * was never shown it — and never marked again, because the comparison is one-sided. So the
   * instant `day.updated_at` was read is the instant that gets stamped, not the instant the write
   * happens to run. See `markDayViewed`, and the bounds the function itself puts on it.
   */
  const renderedAt = new Date().toISOString();
  const viewedAt = (await lastViewedAt(supabase, [id])).get(id) ?? null;
  const dayChanged = changedSince(day.updated_at, viewedAt);

  /*
   * The stamp, and the two things that decide where it goes.
   *
   * `after` rather than an await in the render body: recording a read is not something the reader
   * waits for, and it must not be able to fail a screen that is already correct without it. The
   * Supabase client is built *before* the callback because a Server Component may not call
   * `cookies()` or `headers()` inside one — `node_modules/next/dist/docs/01-app/03-api-reference/
   * 04-functions/after.md` says so, and `createServerSupabaseClient` awaits `cookies()`.
   *
   * And not at all when the offline worker is the one asking, for the reason written on
   * `isWarmCrawl` — which is the difference between this marker working and never firing at all.
   */
  if (!(await isWarmCrawl())) {
    after(() => markDayViewed(supabase, id, renderedAt));
  }

  const unresolved = unresolvedLabel(day);
  const kind = kindOf(day.tour);
  /*
   * Built here, on the server, from the same rows the screen below renders — so the clipboard gets
   * exactly the Day this reader was shown and the client component never decides anything about
   * visibility (M1c-05). It crosses to the browser as a finished string.
   */
  const text = daySheetText(day, day.tour?.name ?? null);
  const placeLine = joinParts([placeDetailOf(day), zone]);
  const venueAddress = day.venue?.address?.trim() || null;
  const venueNotes = day.venue?.notes?.trim() || null;

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col">
      <TopBar tourName={day.tour?.name ?? null} editHref={mayEdit ? `/day/${day.id}/edit` : null} />

      <header className="bg-panel border-blue px-gutter border-b-2 pt-5 pb-4">
        <DayPager previous={previous} next={next} />
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <span className="font-label text-dim text-13 tracking-20 uppercase">
              {date ? weekdayFullLabel(date) : ""}
            </span>
            {/*
             * The whole date is here for anything reading the page aloud, because "2 Sep" beside a
             * weekday is a fragment — the same call `src/app/day-row.tsx` makes about its two-line
             * date column, and made the same way rather than left to `dateTime`, which no screen
             * reader announces.
             */}
            <h1 className="font-label text-46 leading-flush font-bold uppercase">
              <span className="sr-only">{date ? fullDateLabel(date) : day.date}</span>
              <span aria-hidden>{date ? dayAndMonthLabel(date) : day.date}</span>
            </h1>
          </div>
          <DayTypeChip dayType={day.day_type} kind={kind} />
        </div>

        <div className="mt-3.5 flex flex-col gap-0.75">
          <p className="flex flex-wrap items-center gap-2">
            <span className="text-19 font-semibold">{titleOf(day)}</span>
            {/*
             * The same chip the Tour view puts on this Day's row, on the screen that row links to.
             * Derived from the record rather than parsed out of the note (M1c-03), and it says
             * which field is missing rather than that something is.
             */}
            {unresolved && <UnresolvedChip label={unresolved} />}
          </p>
          {/*
           * `Big Sur · PDT`. The artboard writes "Big Sur, California" and there is no state on
           * `venue` or on `day` to write — country is a two-letter code, which reads worse than
           * nothing. The zone is not decoration: every time on this sheet is local wall time at
           * the place it happens (docs/adr/0001), so a sheet that prints 21:00 and does not say
           * where is printing a number whose meaning depends on the reader.
           */}
          {placeLine && <p className="text-dim text-14">{placeLine}</p>}
        </div>
      </header>

      {dayChanged && <ChangedBand />}

      {day.notes?.trim() && (
        <div className="bg-selected border-rule px-gutter flex items-start gap-2.5 border-b py-3">
          {/*
           * The artboard draws this lamp in the same amber as the unresolved chip, and it means
           * the same thing in a different tense: a human wrote this down because a human needs to
           * read it. So it takes the `unresolved` role rather than introducing a sixth hue.
           */}
          <NoteIcon size={16} className="text-unresolved mt-px shrink-0" />
          <p className="text-ink-soft text-13 min-w-0 text-pretty break-words">{day.notes}</p>
        </div>
      )}

      <section aria-labelledby="schedule-heading" className="flex flex-col">
        <SectionHeading id="schedule-heading" label="Schedule" />
        {rows.length === 0 ? (
          <p className="text-dim px-gutter text-15 pt-1 pb-4 text-pretty">
            {kind === "trip"
              ? "No schedule on this day yet. Times turn up here as soon as they are in."
              : "No schedule on this day yet. Times arrive from the advance — load-in, soundcheck, doors and the set — and turn up here as soon as they are in."}
          </p>
        ) : (
          <Schedule rows={rows} viewedAt={viewedAt} />
        )}
      </section>

      {(venueAddress || venueNotes || venueContacts.length > 0) && (
        <Section label="Venue">
          {venueAddress && (
            <p className="text-15 text-pretty">
              <MapLink address={venueAddress} />
            </p>
          )}
          {/*
            The venue's own people, inside VENUE where the artboard draws them — which it could not
            do until M1c-07 gave them a table. Above the note, as `design/Main.dc.html` orders it:
            who to call comes before what the room is like.
          */}
          {venueContacts.map((contact) => (
            <Contact key={contact.id} contact={contact} />
          ))}
          {venueNotes && (
            <LabelledLine label="Note">
              <span className="text-ink-soft">{venueNotes}</span>
            </LabelledLine>
          )}
        </Section>
      )}

      {/*
       * The Tour's own people, under their own heading — still not inside VENUE, now that VENUE
       * has real contacts of its own above. Filing Rae Okafor under a heading that says VENUE
       * would say she works at the Juniper Ridge Library, and this section also has to survive a
       * Day with no venue at all, which is three of the eight on the seeded tour.
       */}
      {contacts.length > 0 && (
        <Section label="Contacts">
          {contacts.map((contact) => (
            <Contact key={contact.id} contact={contact} />
          ))}
        </Section>
      )}

      {/*
       * One rule for the section, not one per record. A Day with a drive to the airport and a
       * flight out of it has two Travel records and one TRAVEL heading — the first version drew
       * the rule inside the map and stacked two identical headings, which the fixture could not
       * show because it holds one of each.
       *
       * Which moves the STAFF ONLY badge, and the badge has to stay true. On the rule it is a
       * statement about the whole section, so it goes there only when every record under it is
       * staff-only — the single-record case `design/Main.dc.html` draws, and the case the artboard
       * is therefore still honoured in. A mixed section labels the records instead, because a rule
       * saying STAFF ONLY over a booking the whole tour can read is worse than no badge at all.
       */}
      {legs.length > 0 && (
        <Section label="Travel" badge={sectionBadge(legs, kind)}>
          {travel.map((group) => (
            <div key={group.key} className="flex flex-col gap-1.5">
              {/*
                WHO, AND IT IS THE LOUDEST THING IN THE BLOCK (M2-41). Raised from use against a Day
                of three flights and a van: "the main concern is who — each person needs to know
                what is happening to them." It was drawn leg-first, so a name sat at `text-13
                ink-soft` under a full-width mono line of carrier and record locator, and read as
                part of the paperwork rather than as the answer.

                A NAME IS CONTENT AND `Not assigned` IS A LABEL, so they are not drawn alike. Every
                uppercase tracked string in this app is a label — SCHEDULE, PRODUCTION, STAFF ONLY —
                and a person is not one; `Contact` has printed names in body face since M1c-04.
                So a name takes body face at the block's top ink, and the housekeeping bucket takes
                the label idiom the rest of the screen uses for its headings.

                `h3` because `Section` already owns a level-2 heading. Without it these are loose
                text, and this is the one block on the sheet a reader navigates by name.
              */}
              {group.heading && (
                <div className="flex items-center gap-2.5 pt-1">
                  <h3
                    className={cn(
                      HEADING[group.heading.kind],
                      group.heading.kind === "people" ? "min-w-0 text-pretty" : "shrink-0",
                    )}
                  >
                    {group.heading.text}
                  </h3>
                  <span aria-hidden className="bg-rule-soft h-px grow" />
                </div>
              )}

              {group.legs.map((leg) => (
                <div key={leg.id} className="flex flex-col gap-0.5">
                  <p className="text-14 text-ink-soft flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                    <span>{leg.headline}</span>
                    {/* The time travels with the route rather than trailing a mono line that wraps
                        — the second question anybody asks of a leg, after whose it is. */}
                    {leg.times && <span className="text-ink text-14 font-mono">{leg.times}</span>}
                    {leg.arrivesNextDay && (
                      <span className="text-dim text-13">arrives next day</span>
                    )}
                    {changedSince(leg.updated_at, viewedAt) && <ChangedChip />}
                    {entryBadge(legs, leg.visibility, kind)}
                  </p>
                  {leg.meta && <p className="text-dim text-13 font-mono">{leg.meta}</p>}
                  {/*
                    The seat, not the name (M2-41) — the name is the heading above. Under a group of
                    one this is a bare `12A`, and under a group of several it is prefixed, which is
                    `travelGroups`' decision rather than this component's.
                  */}
                  {leg.details.length > 0 && (
                    <p className="text-13 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      {leg.details.map((entry, index) => (
                        /* Keyed by position, because `name` is not unique — two Persons sharing a
                           `full_name` on one leg produced two identical keys (PR #77's review). The
                           list is derived and re-ordered only by a re-render, so index is safe. */
                        <span key={index} className="flex items-baseline gap-1.5">
                          {index > 0 && (
                            <span aria-hidden className="text-faint">
                              ·
                            </span>
                          )}
                          {/* Body face for the name and mono for the seat — the heading above
                              argues that a name is content, and this line printed one in
                              `font-mono text-dim` until PR #77's review pointed at it. */}
                          {entry.name && <span className="text-ink-soft">{entry.name}</span>}
                          {/*
                            `ink-soft`, not `dim`. At `dim` this line was byte-identical to the
                            `meta` line directly above it — measured on the seed Day, `Drive` and
                            `driver` both IBM Plex Mono 13px `rgb(143,160,170)` — which is the
                            content-versus-paperwork collapse this task exists to remove,
                            reintroduced one line down. A seat is a fact about a person; the
                            carrier and the mode are the record's paperwork.
                          */}
                          <span className="text-ink-soft font-mono">{entry.detail}</span>
                        </span>
                      ))}
                    </p>
                  )}
                  {leg.notes && <p className="text-dim text-13 text-pretty">{leg.notes}</p>}
                </div>
              ))}
            </div>
          ))}
        </Section>
      )}

      {bookings.length > 0 && (
        <Section label="Hotel" badge={sectionBadge(bookings, kind)}>
          {bookings.map((booking) => (
            <div key={booking.id} className="flex flex-col gap-1">
              <p className="text-15 flex flex-wrap items-baseline gap-2 text-pretty">
                {/* The address alone is the link, so the hotel's name is not a map search. */}
                <span>
                  {booking.address ? (
                    <>
                      {booking.name && `${booking.name} · `}
                      <MapLink address={booking.address} />
                    </>
                  ) : (
                    booking.headline
                  )}
                </span>
                {changedSince(booking.updated_at, viewedAt) && <ChangedChip />}
                {entryBadge(bookings, booking.visibility, kind)}
              </p>
              {booking.meta && <p className="text-dim text-14 font-mono">{booking.meta}</p>}
              {booking.people.length > 0 && (
                <p className="text-ink-soft text-13 text-pretty">{booking.people.join(" · ")}</p>
              )}
            </div>
          ))}
        </Section>
      )}
      <SheetActions text={text} />
      {/*
        The tabs, here since M3-13 and on no other screen reached from a Day. This is somewhere a
        reader goes to read, and from it they go on to the rest of the app; the day editor and
        `/changeset/[id]` are tasks with unsaved state, where a tab bar is a way to lose it, so they
        keep their single way back. Hidden in print by `globals.css`, which hides every tab bar.
      */}
      <TourNav current="days" within spacer={false} />
    </main>
  );
}

/**
 * The two kinds of TRAVEL group heading (M2-41), chosen once from a table rather than layered — `cn`
 * joins and does not resolve.
 *
 * `people` is content and takes body face: every uppercase tracked string in this app is a label,
 * and a person is not one — `Contact` has printed names in body face since M1c-04. `label` is the
 * app talking about the record instead of naming anybody, so it takes the label idiom the rest of
 * the screen's headings use.
 *
 * **`label` is `SectionRule`'s `tone="dim"` branch written out by hand, and that is a knowing
 * duplication rather than an oversight** (PR #77's third review asked). The primitive hardcodes
 * `aria-level={2}` and this is a level-3 heading inside a section that already owns the level 2, so
 * reusing it means giving it a `level` prop — a change to a component five screens share, made
 * inside a PR about one block. If a third caller ever wants the same thing, that is the moment.
 */
const HEADING = {
  people: "text-15 font-semibold",
  label: "font-label text-dim text-12 tracking-20 font-semibold uppercase",
} as const;

/**
 * "Changed since you last read this" — the whole point of M1c-09, in one line under the header.
 *
 * It says that and nothing more, deliberately. The rows it can point at are marked below, but this
 * sentence must not claim they are all of them: a deleted Event leaves nothing to mark, a change to
 * the Day's own notes or type is not a row, and a staff-only booking edited by an admin moves the
 * stamp for a member who cannot see it. Any sentence naming what changed would be false in one of
 * those three cases, and the third is the one nobody would think to check. The migration records
 * that last one as a chosen cost rather than an oversight.
 *
 * Blue, because the palette's three roles are a closed system and none of them is a notice —
 * exactly the call M1d-01's offline banner made, and made once so a second bar does not invent a
 * second answer. It shares the `bg-selected` ground with the note band below it and is told apart
 * by the blue rule and the blue ink.
 *
 * Hidden in print (M1c-06): "since you last read this" is a fact about one reader's browser, and a
 * sheet on a production office wall has no reader for it to be about.
 */
function ChangedBand() {
  return (
    <p className="bg-selected border-blue px-gutter text-blue text-13 border-b py-2.5 print:hidden">
      Changed since you last read this.
    </p>
  );
}

/** STAFF ONLY on the rule, but only while it is true of everything under it. */
function sectionBadge(records: { visibility: Visibility }[], kind: TourKind) {
  return isAllStaff(records) ? <StaffOnlyBadge kind={kind} /> : undefined;
}

/** …and on the record itself when the section is mixed, where the rule cannot speak for it. */
function entryBadge(records: { visibility: Visibility }[], visibility: Visibility, kind: TourKind) {
  return !isAllStaff(records) && visibility === "staff" ? <StaffOnlyBadge kind={kind} /> : null;
}

/**
 * The Day before and the Day after, one tap each (M3-13), at the top of the date header so they sit
 * beside the date they move away from.
 *
 * Links and not swipes. A swipe is invisible until somebody knows to try it, and on this screen a
 * horizontal drag is also how a long address or phone number gets selected; a link is the thing
 * the issue's done-when asks for, one tap from any Day Sheet.
 *
 * An end of the Tour draws an empty slot rather than a dimmed link, so nothing that cannot be
 * pressed looks pressable — the rule `tour-chrome.tsx` keeps for its header. The empty `<span>`s
 * hold the other link to its own side. Hidden in print, where a link is a word that does nothing.
 */
function DayPager({
  previous,
  next,
}: {
  previous: { id: string; date: string } | null;
  next: { id: string; date: string } | null;
}) {
  if (!previous && !next) {
    return null;
  }

  return (
    <nav
      aria-label="Other days"
      className="mb-3 flex items-center justify-between gap-3 print:hidden"
    >
      {previous ? <PagerLink day={previous} direction="previous" /> : <span />}
      {next ? <PagerLink day={next} direction="next" /> : <span />}
    </nav>
  );
}

function PagerLink({
  day,
  direction,
}: {
  day: { id: string; date: string };
  direction: "previous" | "next";
}) {
  const date = parseCalendarDate(day.date);
  const short = date ? dayAndMonthLabel(date) : day.date;
  const spoken = date ? fullDateLabel(date) : day.date;

  return (
    <Link
      href={`/day/${day.id}`}
      aria-label={`${direction === "previous" ? "Previous" : "Next"} day, ${spoken}`}
      className="text-blue hover:text-blue-bright touch-target text-13 flex items-center gap-1 font-mono"
    >
      {direction === "previous" && <ChevronLeftIcon size={14} />}
      {short}
      {direction === "next" && <ChevronRightIcon size={14} />}
    </Link>
  );
}

/**
 * The bar across the top, and the way back. It was the only way until M3-13 put the tab bar at the
 * foot of this screen; the chevron stays, because a long sheet puts the tabs a long scroll away.
 *
 * `design/Main.dc.html` draws the wordmark and the tour's name and neither is a link, because the
 * artboards are standalone states — nothing in them arrives from anywhere. This one does: the Tour
 * view's rows point here as of this task, and this is the screen M1d-02 installs to a home screen,
 * where a standalone window has no browser back button. So the wordmark is the way back, with the
 * chevron that makes it look like one.
 *
 * The footer `design/Main.dc.html` draws — COPY AS TEXT and the print button — is not here. Those
 * are M1c-05 and M1c-06, and an orange primary action that does nothing is a worse thing to ship
 * than an absent one; M1c-03 made the same call about its two dead tabs.
 */
function TopBar({ tourName, editHref }: { tourName: string | null; editHref: string | null }) {
  return (
    <div className="border-rule bg-panel px-gutter flex items-center justify-between gap-3 border-b pt-3.5 pb-3">
      {/* `hover:text-blue-bright` for the reason `edit-link.tsx` writes out: the utility pins the
          colour, so the base layer's `a:hover` never reaches it. */}
      <Link
        href="/"
        className="text-blue hover:text-blue-bright touch-target -ml-1 flex items-center gap-1"
      >
        <ChevronLeftIcon size={16} className="print:hidden" />
        <span className="font-label text-13 tracking-22 font-bold uppercase">Mister Tour</span>
      </Link>
      {/*
        EDIT is shown only to a reader `public.can_admin_day` says may write this Day (M1c-07) —
        the same question the policies ask, rather than a second copy of the rule in TypeScript.
        It decides what to draw and nothing else: the editor route asks again, and every write
        asks Postgres a third time. Hidden in print, where a link is a word that does nothing.

        `EditLink` withholds it a second time, on the device, when a write could not reach the
        server anyway (M1d-05). That is a connectivity question and not a permission one, and the
        two are deliberately answered in different places — see the comment on that component.
      */}
      {editHref && <EditLink href={editHref} />}
      {tourName && (
        <span className="font-label text-dim text-13 tracking-12 truncate uppercase">
          {tourName}
        </span>
      )}
    </div>
  );
}

/**
 * A query that came back an error, said plainly and logged loudly — the shape `src/app/page.tsx`
 * settled on, and for the reason written there: a Postgrest error here is a transport or a schema
 * problem, and telling somebody they are off the tour because a connection blipped is a lie.
 */
function LoadFailure({ error }: { error: PostgrestError }) {
  console.error("[day sheet] could not read the day", error.code, error.message);

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col">
      <TopBar tourName={null} editHref={null} />
      <div className="px-gutter flex flex-1 flex-col justify-center gap-5 py-12">
        <h1 className="font-label text-34 tracking-4 font-bold uppercase">
          Could not load this day
        </h1>
        <p className="text-dim text-15 text-pretty">
          Something went wrong reading it. This is not about your access — reload the page and it
          will most likely be here.
        </p>
      </div>
    </main>
  );
}
