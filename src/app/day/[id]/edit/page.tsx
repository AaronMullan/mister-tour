import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { cn } from "@/lib/cn";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  DAY_EDITOR_COLUMNS,
  EDITOR_NIGHT_BOOKING_COLUMNS,
  type EditorDay,
  type EditorNightBooking,
  canAdminDay,
  tourDays,
} from "@/lib/tour/day-editor";
import { tourMembers, visibleDirectory } from "@/lib/tour/people";
import { sandboxExpiresAt } from "@/lib/sandbox/visitor";
import { shareLinksFor } from "@/lib/tour/share-admin";
import { dayAndMonthLabel, fullDateLabel, parseCalendarDate, weekdayLabel } from "@/lib/tour/dates";
import { placeOf, titleOf } from "@/lib/tour/day-list";
import { inScheduleOrder, inTravelOrder } from "@/lib/tour/day-sheet";
import { coversNight, editorBookingForNight } from "@/lib/tour/nights";
import { DAY_TYPES_OF, TOUR_WORD, hasTouringFields, kindOf } from "@/lib/tour/kind";
import type { TourKind } from "@/lib/supabase/types";
import { dayTypeFillClass } from "@/components/day-type-chip";

import { ChevronLeftIcon } from "../../../icons";
import { AssignmentList, type Candidate } from "./assignment-list";
import { DayCity } from "./day-city";
import { DayRailList } from "./day-rail-list";
import { DayTypePicker } from "./day-type-picker";
import { DayNotes } from "./day-notes";
import { ScheduleEditor } from "./schedule-editor";
import { ShareLinks } from "./share-links";
import { TravelEditor } from "./travel-editor";
import { VenueCard, type DirectoryOption } from "./venue-card";
import { LeaveGuard } from "./unsaved";
import { VisibilityToggle } from "./visibility-toggle";

/**
 * The day editor (M1c-07) — `design/DayEditor.dc.html`, and the first screen in this app that
 * writes anything.
 *
 * **A member is not shown controls RLS will refuse, and the way that is decided is the decision
 * this screen owns.** The obvious implementation reads `tour_person` and looks for `access =
 * 'admin'`, which is one `exists` and is exactly what `private.is_tour_admin` does — and is
 * therefore a second copy of an authorization rule, in a second language, with nothing keeping the
 * two in step. This repo has already paid for that class of drift twice. So the screen asks the
 * database the same question the policies ask, through `public.can_admin_day`, and a reader who is
 * not an admin is sent to the Day Sheet rather than shown a form whose every button would fail.
 *
 * Sent, not refused: a member may *read* this Day, so 404ing them would be a lie, and drawing the
 * editor read-only would be drawing a screen no artboard has. The Day Sheet is where a reader who
 * cannot edit belongs, and it is one hop away.
 *
 * That check decides what to *draw* and nothing else. Every write goes through a Server Function
 * that asks Postgres again — a control absent from the HTML is not a control that cannot be
 * invoked, and `src/lib/auth/person.ts` records exactly how reachable those functions are.
 *
 * A Day that does not exist and a Day this reader may not see are the same 404, which is M1c-04's
 * rule and matters more here: a distinguishable 403 would say which Day ids exist to somebody
 * probing, which is what a Share Link holder must not be able to ask (M1c-08).
 */

export const metadata: Metadata = {
  title: "Edit day · Mister Tour",
};

export default async function DayEditorPage({ params }: PageProps<"/day/[id]/edit">) {
  const { id } = await params;
  const supabase = await createServerSupabaseClient();

  const { data, error } = await supabase
    .from("day")
    .select(DAY_EDITOR_COLUMNS)
    .eq("id", id)
    .maybeSingle();

  if (error) {
    /*
     * Rendered, not thrown, and that is a correction the review earned. A read that failed is not
     * a Day that is missing, so `notFound()` would send somebody looking for a deleted record —
     * but throwing was worse: `error.tsx` is this segment's boundary, and it speaks about a write.
     * Someone who merely *opened* the editor during a database blip was told "That didn't save.
     * The edit did not reach the tour" about an edit they had never made.
     *
     * The Day Sheet already answers this case in place (`LoadFailure`), so the editor does too,
     * and `error.tsx` is left for the thing it is actually for — an action that could not reach
     * the server.
     */
    console.error("[day-editor] could not read the day", error.code, error.message);

    return (
      <div className="px-gutter flex flex-1 flex-col justify-center gap-5 py-12 md:px-14">
        <h1 className="font-label text-34 tracking-4 font-bold uppercase">
          Could not load this day
        </h1>
        <p className="text-dim text-15 max-w-125 text-pretty">
          Something went wrong reading it. This is not about your access, and nothing has been
          changed — reload and it will most likely be here.
        </p>
        <Link href="/" className="text-14">
          Back to the tour
        </Link>
      </div>
    );
  }

  if (!data) {
    notFound();
  }

  const day = data as unknown as EditorDay;

  if (!(await canAdminDay(supabase, id))) {
    redirect(`/day/${id}`);
  }

  const tourId = day.tour?.id ?? null;
  const kind = kindOf(day.tour);

  const [days, shareLinks, members, directory, tourBookings, sandbox] = await Promise.all([
    tourDays(supabase, day.tour?.id ?? ""),
    /*
     * `new Date()` is read here, once, and passed down — rather than inside `shareLinksFor`, so the
     * whole render agrees about what "expired" means. A helper calling `Date.now()` for itself is
     * how one list row disagrees with another on a slow render, and it is untestable besides.
     */
    shareLinksFor(supabase, { id, timezone: day.timezone ?? "UTC" }, new Date()),
    /*
     * Who may be put on a leg or in a room (M2-22): the Tour's own People, and nobody else.
     *
     * Not the whole directory `person_select_colleague` would hand back, which also carries this
     * reader's colleagues on other Tours and every venue contact they can see. Two reasons, and the
     * second is the load-bearing one. A picker listing the promoter's box office alongside the crew
     * is a picker nobody can find a name in. And `travel_person` deliberately adds no policy to
     * `person` — the migration says so — so the assignment list can name a Person only because
     * everyone it offers shares this Tour with the reader; offering somebody who does not would draw
     * a row this screen cannot label the moment the page reloads.
     */
    tourMembers(supabase, day.tour?.id ?? ""),
    /*
     * Who may be a venue contact (M2-49): every Person this reader can read, which is deliberately
     * the list the assignment picker above refuses. The two questions are different. Being on a
     * flight is a fact about the touring party, so that picker offers the Tour and nobody else; a
     * venue contact is by convention somebody on no Tour (M1c-07), so the roster is exactly the
     * wrong list. `visibleDirectory` writes no filter and needs none — it is `person` under RLS,
     * which is `person_select_colleague` plus `person_select_venue_contact` (docs/adr/0002).
     *
     * Read on every load of this route rather than only for a Day that has a Venue, because the
     * three reads above are already one round trip and a fourth in the same `Promise.all` costs
     * less than a second one conditioned on the first. The card drops it when there is no Venue.
     */
    visibleDirectory(supabase),
    /*
     * The bookings covering this night (M2-75), which is not the embed above: that returns the
     * bookings FILED here, and a stay filed on the 31st covers the 1st as well. Scoped to the Tour
     * and filtered below by the Day Sheet's own `coversNight`. Skipped rather than sent with an
     * empty id when the `tour` embed did not come back — the sheet records what that costs.
     */
    tourId
      ? supabase
          .from("accommodation_booking")
          .select(EDITOR_NIGHT_BOOKING_COLUMNS)
          .eq("day.tour_id", tourId)
          .order("created_at")
      : Promise.resolve({ data: null, error: null }),
    // In a Sandbox the database refuses a Share Link (ADR 0007), so the block is not offered.
    sandboxExpiresAt(supabase),
  ]);

  if (tourBookings.error) {
    console.error(
      "[day-editor] could not read the tour's bookings",
      tourBookings.error.code,
      tourBookings.error.message,
    );
  }

  const candidates: Candidate[] = members
    .filter((member) => member.person !== null)
    .map((member) => ({
      id: member.person!.id,
      full_name: member.person!.full_name,
      role: member.role,
    }));
  /*
   * The venue-contact picker's own pool, narrowed to the three fields it draws. `DirectoryPerson`
   * also carries an email, a note and whether an account was claimed, none of which belong on an
   * option in a select — and passing the whole row would send a colleague's note to the browser on
   * a card that never shows it.
   */
  const contacts: DirectoryOption[] = directory.map((person) => ({
    id: person.id,
    full_name: person.full_name,
    phone: person.phone,
  }));
  const date = parseCalendarDate(day.date);
  /*
   * Which booking the HOTEL card draws: `editorBookingForNight` says why, and why the order is
   * fixed rather than whatever a query returned.
   *
   * **When the Tour's bookings did not come back, the bookings filed here stand in**, carried as
   * undated so `coversNight` falls back to this Day for every one of them — the pre-M2-75 editor,
   * which is the answer the Day Sheet gives in the same failure rather than a broken screen.
   */
  const nightBookings: EditorNightBooking[] =
    (tourBookings.data as EditorNightBooking[] | null) ??
    day.accommodation_booking.map((booking) => ({
      ...booking,
      day_id: day.id,
      check_in_local: null,
      check_out_local: null,
    }));
  const booking = editorBookingForNight(nightBookings, day);
  /* The Day a covering booking is filed on, when that is not this one — the card says which. */
  /*
   * A booking filed here whose dates are on other nights (PR #52's review) is still drawn and still
   * editable — this is the only editor that owns it — but the card says so rather than drawing it
   * as if it were tonight's. `editorBookingForNight` records why it is a candidate at all.
   */
  const filedOn =
    booking && booking.day_id !== day.id
      ? {
          id: booking.day_id,
          date: days.find((other) => other.id === booking.day_id)?.date ?? null,
        }
      : null;

  /*
   * **The whole width of a desktop, where every other screen is a phone column — on purpose**, and
   * the owner's call on 2026-12-29 (M3-14). This is where a tour manager does the advancing, at a
   * laptop with an email open beside it. `design/DayEditor.dc.html` is drawn at 1280×900, and the
   * schedule's six columns and the rail both need the room. Below `md` it is a phone screen like the
   * rest (`DayRail` says how).
   */
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <LeaveGuard />
      <DayRail days={days} currentId={day.id} tourName={day.tour?.name ?? null} kind={kind} />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-rule bg-panel flex flex-wrap items-center gap-4 border-b px-7 py-4.5">
          <h1 className="font-label text-30 font-bold uppercase">
            {date ? `${weekdayLabel(date)} ${dayAndMonthLabel(date)}` : day.date}
            <span className="sr-only">{date ? ` — ${fullDateLabel(date)}` : ""}</span>
          </h1>

          <div className="flex-1" />

          {/*
            The artboard's PREVIEW SHEET, and it is a real link because the sheet is a real screen
            — unlike ADD DAY beside the rail, which is drawn on the artboard and is not here. A day
            needs a date to exist and there is no artboard for asking for one, so building it would
            mean inventing a screen; M1c-03 made the same call about its two dead tabs, on the
            grounds that an affordance which does nothing is worse than an absent one.
          */}
          <Link
            href={`/day/${id}`}
            className="font-label border-rule text-ink text-13 tracking-16 flex h-9.5 items-center border px-4.5 uppercase"
          >
            Preview sheet
          </Link>
        </header>

        <div className="border-rule-soft flex flex-col gap-3 border-b px-7 pt-5.5 pb-3.5">
          <h2 className="font-label text-dim text-12 tracking-20 font-semibold uppercase">
            Day type
          </h2>
          <DayTypePicker dayId={id} dayType={day.day_type} types={DAY_TYPES_OF[kind]} />
        </div>

        {/*
          CITY, which no artboard draws — `day-city.tsx` states that deviation. Directly under the
          day type because the two together are what the unresolved chip is derived from: the type
          decides which question the Tour view and the Day Sheet ask, and this is the Day's half of
          the answer. Above SCHEDULE for the same reason the Day's own fields come before the rows
          hanging off it.
        */}
        <div className="border-rule-soft flex flex-col gap-3 border-b px-7 pt-5 pb-4">
          <DayCity dayId={id} city={day.city} />
        </div>

        <section className="flex flex-col gap-2.5 px-7 pt-5 pb-2">
          <div className="flex items-center gap-2.5">
            <h2 className="font-label text-dim text-12 tracking-20 font-semibold uppercase">
              Schedule
            </h2>
            <span className="bg-rule h-px flex-1" />
            {/* The Day's zone, so a tour manager typing 21:00 knows whose 21:00 it is
                (docs/adr/0001). Not editable here — it belongs to the Day, and no artboard asks. */}
            <span className="text-dim text-12 font-mono">{day.timezone ?? "no timezone set"}</span>
          </div>
          {/*
            Sorted through the same function the Day Sheet sorts with, never rendered in the order
            the embed happened to return. PostgREST hands an embed back in heap order, which moves
            when a row is updated — so without this every save reshuffled the table under the
            person typing into it. See `inScheduleOrder`.
          */}
          <ScheduleEditor dayId={id} events={inScheduleOrder(day.event, day)} kind={kind} />
        </section>

        {/*
          TRAVEL, which no artboard draws — `travel-editor.tsx` states that deviation and its cost.
          Above VENUE and HOTEL because it is the record with the most fields and the one this task
          exists for, and because the Day Sheet already prints travel between the schedule and the
          hotel (`src/app/day/[id]/page.tsx`), so the two screens run in the same order.
        */}
        <section className="flex flex-col gap-2.5 px-7 pt-5 pb-2">
          <div className="flex items-center gap-2.5">
            <h2 className="font-label text-dim text-12 tracking-20 font-semibold uppercase">
              Travel
            </h2>
            <span className="bg-rule h-px flex-1" />
          </div>
          <TravelEditor
            dayId={id}
            dayTimezone={day.timezone ?? "UTC"}
            travel={inTravelOrder(day.travel, day)}
            candidates={candidates}
            kind={kind}
          />
        </section>

        <div className="grid gap-6 px-7 pt-4 pb-8 md:grid-cols-2">
          {/* No VENUE on a trip (M3-23): the database refuses a trip's Day a Venue (ADR 0009). */}
          {hasTouringFields(kind) && (
            <VenueCard dayId={id} venue={day.venue} place={placeOf(day)} directory={contacts} />
          )}
          <HotelCard
            kind={kind}
            dayId={id}
            booking={booking}
            filedOn={filedOn}
            datedElsewhere={booking !== null && filedOn === null && !coversNight(booking, day)}
            candidates={candidates}
          />
        </div>

        <div className="border-rule-soft border-t px-7 py-5">
          <DayNotes dayId={id} notes={day.notes} />
        </div>

        {/*
          The Share Link block, last because it is the only thing on this screen that leaves the
          building. Everything above changes what the tour knows; this decides who outside it gets
          to look. `src/lib/tour/share-admin.ts` records why it is on this route and not the sheet.
        */}
        <div className="border-rule-soft border-t px-7 py-5">
          {sandbox ? (
            /*
              Off because a Share Link is public, and in the demo it would serve whatever a visitor
              pasted to anybody holding it (ADR 0007).
            */
            <p className="text-dim text-14 text-pretty">Share links are off in the demo.</p>
          ) : (
            <ShareLinks dayId={id} links={shareLinks} />
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The rail of Days down the left, from the artboard.
 *
 * `titleOf` from `day-list.ts`, so a Day is named here exactly as the Tour view and the Day Sheet
 * name it — the rail draws the title and nothing under it, so `placeDetailOf` was never part of
 * this and the sentence said it was until M2-37. A rail that called Big Sur "Juniper Ridge
 * Memorial Library" while the
 * list beside it said "Big Sur" is the drift M1a-10 spent a migration deleting from the type layer,
 * and it is cheaper to avoid than to find.
 *
 * Below `md` it becomes a horizontal strip above the editor rather than disappearing: the artboard
 * is the 1280×900 desktop state and this app is read on a phone, which is the same call
 * `src/app/auth/layout.tsx` made about its two columns.
 *
 * **Pinned at both widths since M3-13**, because a day list that scrolls away is empty exactly when
 * somebody editing VENUE or NOTE wants to see what comes next. At `md` and up it is a column the
 * height of the window, sticky against the top and scrolling inside itself when a Tour has more
 * Days than fit; `self-start` is what stops the row's stretch from making it as tall as the editor,
 * which would leave nothing to stick. Below `md` the whole block sticks above the editor, and to
 * keep that from eating a phone's screen its header is one row there: the wordmark goes and the
 * tour's name stays, because the name is what says which run these Days belong to.
 *
 * Measured on `next dev` against the seeded Tour, opening the editor for 1 Sep in a `window.open`
 * popup (AGENTS.md's way of driving a width): at 1280×743 the column's top stayed at 0 after
 * scrolling the page 1,181px; at 500px, where `md` does not match, the strip's top stayed at 0
 * after 1,500px, and with `position: static` forced on it the same scroll put it at −1,500. The
 * pinned block is 107px tall there, with the current Day centred in the strip.
 *
 * What it does not do: bring the current Day into view in a column that scrolls. `DayRailList`
 * centres the strip sideways and deliberately touches nothing else, so on a Tour with more Days
 * than the window holds, the current one can start below the column's fold.
 */
function DayRail({
  days,
  currentId,
  tourName,
  kind,
}: {
  days: Awaited<ReturnType<typeof tourDays>>;
  currentId: string;
  tourName: string | null;
  kind: TourKind;
}) {
  return (
    <nav
      aria-label={`Days on this ${TOUR_WORD[kind]}`}
      // What `globals.css` pins the scroll padding to below `md`. Not the label, which varies by kind.
      data-day-rail=""
      className="border-rule bg-card sticky top-0 z-10 flex shrink-0 flex-col border-b md:h-dvh md:w-59 md:self-start md:overflow-y-auto md:border-r md:border-b-0"
    >
      <div className="border-rule flex items-center gap-3 border-b px-4.5 py-4 max-md:py-2.5">
        <Link href="/" aria-label={`Back to the ${TOUR_WORD[kind]}`} className="text-blue">
          <ChevronLeftIcon size={16} />
        </Link>
        <div className="flex min-w-0 flex-col gap-2">
          <span className="font-label text-blue text-13 tracking-22 font-bold uppercase max-md:hidden">
            Mister Tour
          </span>
          {tourName && (
            <span className="font-label text-17 tracking-4 truncate font-semibold uppercase">
              {tourName}
            </span>
          )}
        </div>
      </div>

      <DayRailList currentId={currentId}>
        {days.map((day) => {
          const current = day.id === currentId;
          const date = parseCalendarDate(day.date);

          return (
            <li key={day.id} className="border-rule-soft shrink-0 border-b max-md:border-r">
              <Link
                href={`/day/${day.id}/edit`}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2.5 px-4.5",
                  current ? "bg-selected border-blue border-l-3 py-3" : "py-2.5",
                )}
              >
                {/* The day-type bar the artboard draws beside every row except the selected one,
                    which trades it for the blue selection edge. */}
                {!current && (
                  <span
                    aria-hidden
                    className={cn("h-5.5 w-0.75", dayTypeFillClass(day.day_type, kind))}
                  />
                )}
                <span
                  className={cn("text-13 w-11.5 font-mono", current ? "text-blue" : "text-dim")}
                >
                  {date ? dayAndMonthLabel(date) : day.date}
                </span>
                <span className={cn("text-14 truncate", current ? "font-semibold" : "text-dim")}>
                  {titleOf(day)}
                </span>
              </Link>
            </li>
          );
        })}
      </DayRailList>
    </nav>
  );
}

/**
 * The HOTEL card and the STAFF ONLY switch beside its heading.
 *
 * One booking, which is what the artboard draws — and if a night has two, this shows the one
 * `editorBookingForNight` picks and the Day Sheet shows both. Stated because it is a real limit
 * rather than an oversight: the sheet grew a rule about one heading per section for exactly that
 * case (M1c-04), and the editor has no artboard for a second card.
 *
 * **A booking filed on another Day is drawn read-only, with no toggle and no guest picker** (M2-75).
 * It covers this night because the stay runs through it, and both of those controls write the
 * booking rather than the night — so flipping it here would change every other night of the stay,
 * from a screen that says it is editing one. The card names the Day it is filed on and links to
 * that Day's editor, which owns it.
 */
function HotelCard({
  kind,
  dayId,
  booking,
  filedOn,
  datedElsewhere,
  candidates,
}: {
  kind: TourKind;
  dayId: string;
  booking: EditorNightBooking | null;
  filedOn: { id: string; date: string | null } | null;
  datedElsewhere: boolean;
  candidates: Candidate[];
}) {
  const editable = booking !== null && filedOn === null;
  const filedDate = filedOn?.date ? parseCalendarDate(filedOn.date) : null;
  const stayDates = [booking?.check_in_local, booking?.check_out_local].map((stamp) => {
    const date = stamp ? parseCalendarDate(stamp.slice(0, 10)) : null;

    return date ? dayAndMonthLabel(date) : "?";
  });
  const guests = (booking?.accommodation_booking_person ?? []).flatMap((guest) =>
    guest.person
      ? [guest.room ? `${guest.person.full_name} (${guest.room})` : guest.person.full_name]
      : [],
  );

  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2.5">
        <h2 className="font-label text-dim text-12 tracking-20 font-semibold uppercase">Hotel</h2>
        <span className="bg-rule h-px flex-1" />
        {booking && editable && (
          <VisibilityToggle
            kind={kind}
            dayId={dayId}
            bookingId={booking.id}
            visibility={booking.visibility}
            accommodationName={booking.accommodation?.name}
          />
        )}
      </div>

      <div className="bg-card border-rule-soft flex flex-col gap-1.5 border px-4 py-3.5">
        {booking ? (
          <>
            <span className="text-15 font-semibold">
              {booking.accommodation?.name ?? "Accommodation"}
            </span>
            {booking.accommodation?.address && (
              <p className="text-dim text-14">{booking.accommodation.address}</p>
            )}
            <p className="text-ink-soft text-13 font-mono">
              {[
                booking.confirmation_code && `Conf. ${booking.confirmation_code}`,
                booking.room_count && `${booking.room_count} rooms`,
                booking.notes,
              ]
                .filter(Boolean)
                .join(" · ") || "No details yet"}
            </p>
            {datedElsewhere && (
              <p className="text-unresolved text-14 text-pretty">
                Its dates, {stayDates[0]} to {stayDates[1]}, miss this night, so the sheet skips it.
              </p>
            )}

            {filedOn ? (
              <div className="border-rule-soft mt-1 flex flex-col gap-1.5 border-t pt-2.5">
                {/* Who is in it, read-only, dropping a guest this reader cannot read — as the
                    Day Sheet does, rather than drawing a name the screen does not have. */}
                {guests.length > 0 && (
                  <p className="text-ink-soft text-13 text-pretty">{guests.join(" · ")}</p>
                )}
                <p className="text-dim text-14 text-pretty">
                  This stay is filed on{" "}
                  <Link href={`/day/${filedOn.id}/edit`}>
                    {filedDate
                      ? `${weekdayLabel(filedDate)} ${dayAndMonthLabel(filedDate)}`
                      : "another day"}
                  </Link>
                  , which covers this night. Edit it there.
                </p>
              </div>
            ) : (
              /*
                Whose room is 412 (M2-22). The card above it is still read-only — choosing an
                Accommodation means a picker with no artboard, which is the call this file already
                makes about ADD DAY and the VENUE block — so this is the first thing on it that
                writes, and it writes a different table.

                `room_count` and this list are two facts and neither derives the other: six rooms
                with four names against them is an ordinary state of an advance halfway through,
                and the card draws both rather than picking one. Nothing here reconciles them,
                deliberately — a screen that quietly corrected `room_count` to the number of names
                would be overwriting what the hotel confirmed with what the tour manager has typed
                so far.
              */
              <div className="border-rule-soft mt-1 border-t pt-2.5">
                <AssignmentList
                  kind="booking"
                  dayId={dayId}
                  parentId={booking.id}
                  assignments={booking.accommodation_booking_person.map((guest) => ({
                    id: guest.id,
                    detail: guest.room,
                    person: guest.person,
                  }))}
                  candidates={candidates}
                />
              </div>
            )}
          </>
        ) : (
          <p className="text-dim text-14 text-pretty">Nothing booked for this night.</p>
        )}
      </div>
    </section>
  );
}
