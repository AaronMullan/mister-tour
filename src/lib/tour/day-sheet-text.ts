import {
  dayAndMonthLabel,
  parseCalendarDate,
  weekdayFullLabel,
  yearLabel,
  zoneAbbreviation,
} from "@/lib/tour/dates";
import { placeDetailOf, placeOf } from "@/lib/tour/day-list";
import type { EventKind, Visibility } from "@/lib/supabase/types";
import {
  type SheetDay,
  bookingLines,
  contactsOf,
  venueContactsOf,
  isAllStaff,
  joinParts,
  scheduleRows,
  travelGroups,
  travelLegs,
} from "@/lib/tour/day-sheet";
import { RESTRICTED_LABEL, drawsDayTypeChip, kindOf } from "@/lib/tour/kind";

/**
 * The Day Sheet as plain text, for the clipboard (M1c-05).
 *
 * The point of this feature is that a day sheet gets read by people who are not going to open an
 * app for it. A tour manager pastes the day into the band's group chat, and the thing that arrives
 * has to be readable on a phone in a van — so the target is not "a text version of the screen", it
 * is "a message somebody can act on".
 *
 * **Nothing here decides what a reader may see.** It is built from the same `SheetDay` the screen
 * rendered, which came back through RLS with the staff/tour split already applied (docs/adr/0002).
 * A member copying a Day copies the Day they were shown, because it is the only Day they have.
 *
 * WHAT IT DOES ABOUT STAFF-ONLY RECORDS, which is a real decision and not an oversight. They are
 * included, marked, exactly as the screen marks them. Leaving them out would break the main use —
 * "where are we sleeping" is most of why anybody sends a day sheet to the crew — and it would do it
 * silently, which is the worst version. So the marker travels with the data: a section that is
 * entirely staff-only says so in its heading, and a mixed one says so on the line it belongs to,
 * the same rule the screen uses and from the same predicate. Once the text leaves the clipboard the
 * app cannot enforce anything, and the honest thing is to tell the person pasting what they are
 * about to paste.
 *
 * SURVIVING WHATSAPP is mostly a matter of what it does *not* do. No tabs, no column alignment, no
 * box drawing, no `*bold*` — WhatsApp renders that markup and every other target shows the
 * asterisks, and the same button's output goes into SMS, Signal, email and Slack. Emphasis is
 * carried by capitals, which survive everywhere and were already how the design says SET and VAN
 * CALL. Times are separated from titles by two spaces rather than padded into a column: a
 * proportional font destroys the alignment anyway, and if the spaces get collapsed the line still
 * reads. One fact per line, so wrapping never strands half a fact.
 */
export function daySheetText(day: SheetDay, tourName: string | null): string {
  const blocks: string[] = [];
  const kind = kindOf(day.tour);
  /* STAFF ONLY, or ORGANISERS ONLY on a trip (M3-23): the marker the screen's badge carries. */
  const restricted = RESTRICTED_LABEL[kind].toUpperCase();
  /* No day type on a trip's off Day, where the screen draws no chip (ADR 0009). */
  const dayType = drawsDayTypeChip(kind, day.day_type) ? ` · ${day.day_type.toUpperCase()}` : "";

  const date = parseCalendarDate(day.date);
  const zone = date ? zoneAbbreviation(day.timezone, date) : null;

  /*
   * The heading, and the tour's name above it. A message arriving in a group chat has none of the
   * context the screen has around it — no tour picked, no app open — so the run it belongs to is
   * the first line, and the day type rides with the date because "2 SEP" alone does not say
   * whether anybody is playing.
   */
  blocks.push(
    [
      tourName?.trim() ? tourName.trim().toUpperCase() : null,
      /*
       * With the year, unlike the screen. On screen the tour is picked and the run is on the
       * header, so the year is context the reader already has; this is the one artifact that
       * leaves the app entirely and gets forwarded down a chat thread weeks later, where "31 AUG"
       * is genuinely ambiguous. The tour's name happens to carry a year today, but that is free
       * text somebody typed and not a date.
       */
      date
        ? `${weekdayFullLabel(date).toUpperCase()} ${dayAndMonthLabel(date).toUpperCase()} ${yearLabel(date)}${dayType}`
        : `${day.date}${dayType}`,
      /*
       * `placeOf` and not `titleOf`, which is the difference between naming the place and naming
       * the day. When a Day names nowhere, `titleOf` falls back to the day type — and the day type
       * is already on the line above, so a travel Day came out as "MONDAY 31 AUG · TRAVEL" over a
       * line reading "Travel". On screen those two are a chip and a heading and read as different
       * things; in a message they are the same word twice.
       *
       * The unresolved chip is deliberately not here either. It is a prompt to the admin that a
       * field is empty, and "Venue?" in a message to the crew is not something they can act on —
       * where the routing is genuinely open, the tour manager has said so in the note, which is
       * two lines further down in their own words.
       */
      placeOf(day),
      joinParts([placeDetailOf(day), zone]),
    ]
      .filter(Boolean)
      .join("\n"),
  );

  if (day.notes?.trim()) {
    blocks.push(day.notes.trim());
  }

  /*
   * The schedule, and the empty case is a line rather than a missing section. A day sheet pasted
   * with no schedule under a SCHEDULE heading reads as a bug at the sender's end; saying there is
   * nothing yet is both true and the answer to the question the reader was about to ask.
   */
  const rows = scheduleRows(day);
  blocks.push(
    section(
      "Schedule",
      rows.length === 0
        ? ["Nothing scheduled yet."]
        : rows.map((row) =>
            joinParts(
              [
                /*
                 * Two spaces between the time and the title, and nothing padded into a column —
                 * see the note at the top. An Event with no time loses the gap rather than
                 * keeping an empty one: on screen the blank column holds the row in sequence, and
                 * in a message it would just be a line that starts oddly.
                 */
                [
                  row.time,
                  `${emphasise(row.event.title, row.event.kind)}${
                    row.event.day_offset === 1 ? " (+1)" : ""
                  }${row.zone ? ` ${row.zone}` : ""}`,
                ]
                  .filter(Boolean)
                  .join("  "),
                row.location,
                row.detail,
              ],
              " — ",
            ),
          ),
    ),
  );

  /*
   * VENUE carries the venue's own contacts as of M1c-07, in the order the screen shows them:
   * address, then who to call about the room, then the note. Same `sentenceCase` treatment as the
   * tour's contacts below and for the same reason — the caps on screen are typography, and
   * shouting PRODUCTION in a message is not the equivalent of them.
   *
   * A crew member pasting this into a group chat is the reason it is here at all: the production
   * manager's number is the single most-asked-for line on a day sheet, and leaving it in the app
   * would mean the number gets retyped from a screenshot.
   */
  const venue = [
    day.venue?.address,
    ...venueContactsOf(day).map((contact) =>
      joinParts([`${sentenceCase(contact.label)}: ${contact.name}`, contact.phone]),
    ),
    day.venue?.notes,
  ]
    .map((line) => line?.trim())
    .filter((line): line is string => Boolean(line));

  if (venue.length > 0) {
    blocks.push(section("Venue", venue));
  }

  const contacts = contactsOf(day);

  if (contacts.length > 0) {
    blocks.push(
      section(
        "Contacts",
        /*
         * `Tour manager: Rae Okafor · +1 503 555 0198`. The screen shows this label in caps and
         * that is a typographic treatment, not a property of the data — `tour_person.role` is
         * whatever an admin typed, usually lower case. Plain text has no CSS to do it with, and
         * shouting TOUR MANAGER on every line of a message is not the equivalent; a capitalised
         * label and a colon is how a person writing the same line by hand would do it.
         */
        contacts.map((contact) =>
          joinParts([`${sentenceCase(contact.label)}: ${contact.name}`, contact.phone]),
        ),
      ),
    );
  }

  const travel = travelGroups(day);
  /* The flat list, for the two badge helpers and the empty check — see `travelLegs`. */
  const legs = travelLegs(travel);

  if (legs.length > 0) {
    blocks.push(
      section(
        "Travel",
        travel.flatMap((group) => [
          /*
           * WHO, ON ITS OWN LINE AND FIRST (M2-41). The screen made the name the loudest thing in
           * the block and this is the same decision in a medium with no sizes: it goes above the
           * legs it owns rather than under them. The colon is doing the work the type ramp does
           * over there — `Rae Okafor · Casey Lindqvist:` says what follows belongs to them, where a
           * bare name line reads as another leg.
           *
           * **This export is where "who" matters most, not least**, which is the argument the old
           * per-leg version already made: the point of it is that the crew read the day sheet in a
           * group chat, and "who is on the 06:40" is exactly what somebody asks there.
           *
           * Null on a Day where nothing is assigned, so no heading appears where there is nobody to
           * name — `section` filters null. **Not "exactly as it read before", which is what this
           * said**: the leg line itself changed on every Day, because the time moved ahead of the
           * mode and carrier. Found by PR #77's second review, and it is the same sentence corrected
           * in three other places.
           */
          /*
           * NO MARKER ON THE HEADING, which is a correction rather than an omission. It carried one
           * when the whole group was staff-only in a mixed section, and on the fixture that put
           * `(STAFF ONLY)` on four consecutive lines for a single leg — heading, route, seat, note.
           * A group is a heading over records, not a record, so it does not carry one.
           *
           * **That takes it to three lines and not to one, which is what this said.** The marker
           * travels per LINE here — the two comments below say so and are right — because a line is
           * all a plain-text reader has; the screen's one-badge-per-record is a different medium, not
           * a rule this file keeps. Measured: a staff-only leg with a seat and a note prints
           * `(STAFF ONLY)` three times. Born false, and found by PR #77's third review.
           */
          group.heading ? `${group.heading.text}:` : null,
          ...group.legs.flatMap((leg) => [
            // The marker rides with the headline rather than trailing the line, which is where the
            // screen puts it and where a reader skimming the left edge will actually see it.
            joinParts([
              joinParts(
                [
                  /*
                   * `(arrives next day)` follows the TIME, not the route — it is about the arrival,
                   * and the screen draws route → time → the phrase. Putting `times` after the
                   * suffix read `PDX → LAX (arrives next day) 11:00 – 14:05`, which attaches it to
                   * the destination; the comment below claiming this is "where the screen puts it"
                   * was false for one release. Found by PR #77's review.
                   */
                  leg.headline,
                  leg.times,
                  leg.arrivesNextDay ? "(arrives next day)" : null,
                  entryMarker(legs, leg.visibility, restricted),
                ],
                " ",
              ),
              leg.meta,
            ]),
            /*
             * The seat rather than the name (M2-41), since the name is the heading above. Carries
             * the marker for the reason the note below does: it is a separate line, so without one
             * it sits unlabelled under a labelled headline.
             */
            ...(leg.details.length > 0
              ? [
                  joinParts(
                    [
                      /* `name` is null under a heading naming one person, and `joinParts` drops it
                         — so this reads `12A` there and `Rae Okafor 12A` under a pair. */
                      leg.details
                        .map((entry) => joinParts([entry.name, entry.detail], " "))
                        .join(" · "),
                      entryMarker(legs, leg.visibility, restricted),
                    ],
                    " ",
                  ),
                ]
              : []),
            /*
             * The note carries the marker too when the section is mixed. It is its own line, so
             * without one it sits unlabelled below a labelled headline — and the whole claim of
             * this export is that the marker travels with the data rather than with the layout.
             */
            ...(leg.notes
              ? [joinParts([leg.notes, entryMarker(legs, leg.visibility, restricted)], " ")]
              : []),
          ]),
        ]),
        isAllStaff(legs) ? restricted : null,
      ),
    );
  }

  const bookings = bookingLines(day);

  if (bookings.length > 0) {
    blocks.push(
      section(
        "Hotel",
        bookings.flatMap((booking) => [
          joinParts([
            joinParts(
              [booking.headline, entryMarker(bookings, booking.visibility, restricted)],
              " ",
            ),
            booking.meta,
          ]),
          ...(booking.people.length > 0
            ? [
                joinParts(
                  [
                    booking.people.join(" · "),
                    entryMarker(bookings, booking.visibility, restricted),
                  ],
                  " ",
                ),
              ]
            : []),
        ]),
        isAllStaff(bookings) ? restricted : null,
      ),
    );
  }

  return blocks.join("\n\n");
}

/**
 * `SCHEDULE` over its lines, with the staff marker on the heading when it speaks for all of them.
 *
 * Lines are allowed to be null and are dropped, rather than every caller asserting that its
 * `joinParts` cannot have come back empty. It can: `event.title` is `not null` and still permitted
 * to be an empty string, and a blank line in a pasted message is a worse answer than one fewer.
 */
function section(label: string, lines: (string | null)[], marker: string | null = null): string {
  const heading = marker ? `${label.toUpperCase()} (${marker})` : label.toUpperCase();
  return [heading, ...lines.filter((line): line is string => Boolean(line))].join("\n");
}

/** …and on the line itself when the section is mixed, exactly as the screen does it. */
function entryMarker(
  records: { visibility: Visibility }[],
  visibility: Visibility,
  marker: string,
) {
  return !isAllStaff(records) && visibility === "staff" ? `(${marker})` : null;
}

/** `tour manager` → `Tour manager`, leaving anything already capitalised alone. */
function sentenceCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/**
 * The two Events the sheet draws in orange, capitalised.
 *
 * Plain text has no colour, and these two are the reason anybody opens the sheet twice — when the
 * Act goes on, and when the vehicle leaves. Capitals are the only emphasis that survives every
 * paste target, and they are already the words the design uses. The title is still the tour
 * manager's own, so a bus tour reads BUS CALL (M1c-04).
 *
 * `Record<EventKind, …>` rather than "anything with a kind gets shouted", which is what this was
 * and which had the default backwards: `src/app/day/[id]/schedule.tsx` names the two values and
 * falls through to plain, so a third kind added later would have printed in capitals here while
 * rendering as an ordinary row there. Typed as a record, adding one fails the typecheck in both
 * files until somebody has decided what it does — the same reason `DAY_TYPE_CLASSES` and
 * `PLACELESS_TITLE` are records.
 */
const EMPHASISED: Record<EventKind, boolean> = {
  set: true,
  van_call: true,
};

function emphasise(title: string, kind: EventKind | null): string {
  return kind !== null && EMPHASISED[kind] ? title.toUpperCase() : title;
}
