import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { cn } from "@/lib/cn";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { DAY_EDITOR_COLUMNS, type EditorDay, canAdminDay, tourDays } from "@/lib/tour/day-editor";
import { tourMembers } from "@/lib/tour/people";
import { shareLinksFor } from "@/lib/tour/share-admin";
import { dayAndMonthLabel, fullDateLabel, parseCalendarDate, weekdayLabel } from "@/lib/tour/dates";
import { placeOf, titleOf } from "@/lib/tour/day-list";
import { inScheduleOrder, inTravelOrder } from "@/lib/tour/day-sheet";

import { ChevronLeftIcon } from "../../../icons";
import { AssignmentList, type Candidate } from "./assignment-list";
import { DayCity } from "./day-city";
import { DayRailList } from "./day-rail-list";
import { DayTypePicker } from "./day-type-picker";
import { DayNotes } from "./day-notes";
import { ScheduleEditor } from "./schedule-editor";
import { ShareLinks } from "./share-links";
import { TravelEditor } from "./travel-editor";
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

  const [days, shareLinks, members] = await Promise.all([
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
  ]);

  const candidates: Candidate[] = members
    .filter((member) => member.person !== null)
    .map((member) => ({
      id: member.person!.id,
      full_name: member.person!.full_name,
      role: member.role,
    }));
  const date = parseCalendarDate(day.date);
  /*
   * Oldest first, then id — not "whatever the embed returned". The card writes the STAFF ONLY
   * toggle, and an unordered pick means two loads of the same URL can hang that toggle on
   * different records, so an admin flips visibility on a booking they were not looking at. Not
   * reachable on the fixture, which has one booking per Day, which is exactly why it needed
   * catching by reading rather than by using the screen.
   */
  const booking =
    [...day.accommodation_booking].sort(
      (a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
    )[0] ?? null;

  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <DayRail days={days} currentId={id} tourName={day.tour?.name ?? null} />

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
          <DayTypePicker dayId={id} dayType={day.day_type} />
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
          <ScheduleEditor dayId={id} events={inScheduleOrder(day.event, day)} />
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
          />
        </section>

        <div className="grid gap-6 px-7 pt-4 pb-8 md:grid-cols-2">
          <VenueCard day={day} />
          <HotelCard dayId={id} booking={booking} candidates={candidates} />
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
          <ShareLinks dayId={id} links={shareLinks} />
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
 */
function DayRail({
  days,
  currentId,
  tourName,
}: {
  days: Awaited<ReturnType<typeof tourDays>>;
  currentId: string;
  tourName: string | null;
}) {
  return (
    <nav
      aria-label="Days on this tour"
      className="border-rule bg-card flex shrink-0 flex-col border-b md:w-59 md:border-r md:border-b-0"
    >
      <div className="border-rule flex items-center gap-3 border-b px-4.5 py-4">
        <Link href="/" aria-label="Back to the tour" className="text-blue">
          <ChevronLeftIcon size={16} />
        </Link>
        <div className="flex min-w-0 flex-col gap-2">
          <span className="font-label text-blue text-13 tracking-22 font-bold uppercase">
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
                  <span aria-hidden className={cn("h-5.5 w-0.75", DAY_BAR[day.day_type])} />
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

const DAY_BAR = {
  show: "bg-day-show",
  travel: "bg-day-travel",
  off: "bg-day-off",
  press: "bg-day-press",
  rehearsal: "bg-day-rehearsal",
} as const;

/**
 * The VENUE card.
 *
 * Read-only, and that is stated rather than hidden. The artboard draws a LINKED badge and no
 * control, and choosing a Venue means searching every Venue the organization holds — a picker with
 * no artboard, writing `day.venue_id`. It is the same shape as ADD DAY above: inventing the screen
 * is a bigger decision than this task, and an input that does not work is worse than a card that
 * says what it is.
 *
 * The contact is the reason this task carried a migration at all — `venue_person`, so
 * `design/Main.dc.html`'s `PRODUCTION  Dana Whitfield · +1 831 555 0147` finally has somewhere to
 * live. See the migration for why it is a join table and not three columns on `venue`.
 */
function VenueCard({ day }: { day: EditorDay }) {
  const contacts = day.venue?.venue_person ?? [];
  const place = placeOf(day);

  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2.5">
        <h2 className="font-label text-dim text-12 tracking-20 font-semibold uppercase">Venue</h2>
        <span className="bg-rule h-px flex-1" />
      </div>

      <div className="bg-card border-rule-soft flex flex-col gap-1.5 border px-4 py-3.5">
        {day.venue ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-15 font-semibold">{day.venue.name}</span>
              <span className="font-label text-blue border-blue text-11 tracking-14 border px-1.5 py-px uppercase">
                Linked
              </span>
            </div>
            {day.venue.address && <p className="text-dim text-14">{day.venue.address}</p>}
            {day.venue.notes && (
              <p className="text-ink-soft text-13 text-pretty">{day.venue.notes}</p>
            )}
            {contacts.map((contact) => (
              <p key={contact.id} className="text-ink-soft text-13">
                <span className="font-label text-dim text-13 tracking-14 mr-2.5 uppercase">
                  {contact.role ?? "Contact"}
                </span>
                {contact.person?.full_name ?? "—"}
                {contact.person?.phone ? ` · ${contact.person.phone}` : ""}
              </p>
            ))}
          </>
        ) : (
          <p className="text-dim text-14 text-pretty">
            {/*
              `placeOf` and not `placeDetailOf`, which is what this said until M2-37's review and
              which could never render anything. `placeDetailOf` returns null the moment `venueOf`
              is null (`day-list.ts`), and this branch is *only* reached when the Day has no Venue —
              so the left side of the `??` was unreachable and the card always read "Nowhere named
              yet." Latent while nothing could write `day.city`; live the moment the CITY box above
              could, which is AGENTS.md's widening rule landing two sections down the same screen.
              Anybody tempted to put the "detail" helper back: the two differ exactly here.
            */}
            No venue linked. {place ? `The day is in ${place}.` : "Nowhere named yet."}
          </p>
        )}
      </div>
    </section>
  );
}

/**
 * The HOTEL card and the STAFF ONLY switch beside its heading.
 *
 * One booking, which is what the artboard draws — and if a Day has two, this shows the first and
 * the Day Sheet shows both. Stated because it is a real limit rather than an oversight: the sheet
 * grew a rule about one heading per section for exactly that case (M1c-04), and the editor has no
 * artboard for a second card.
 *
 * The card is absent rather than empty when there is no booking, and absent when the reader may not
 * read one — but this route is admin-only and an admin may read every booking on their Tour, so in
 * practice here the two cannot be confused. On the Day Sheet they deliberately can (docs/adr/0002).
 */
function HotelCard({
  dayId,
  booking,
  candidates,
}: {
  dayId: string;
  booking: EditorDay["accommodation_booking"][number] | null;
  candidates: Candidate[];
}) {
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2.5">
        <h2 className="font-label text-dim text-12 tracking-20 font-semibold uppercase">Hotel</h2>
        <span className="bg-rule h-px flex-1" />
        {booking && (
          <VisibilityToggle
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

            {/*
              Whose room is 412 (M2-22). The card above it is still read-only — choosing an
              Accommodation means a picker with no artboard, which is the call this file already
              makes about ADD DAY and the VENUE block — so this is the first thing on it that
              writes, and it writes a different table.

              `room_count` and this list are two facts and neither derives the other: six rooms with
              four names against them is an ordinary state of an advance halfway through, and the
              card draws both rather than picking one. Nothing here reconciles them, deliberately —
              a screen that quietly corrected `room_count` to the number of names would be
              overwriting what the hotel confirmed with what the tour manager has typed so far.
            */}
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
          </>
        ) : (
          <p className="text-dim text-14 text-pretty">
            Nothing booked for this night — bookings arrive from an advance (M2).
          </p>
        )}
      </div>
    </section>
  );
}
