import { calendarDateIn, clockTimeIn, dayAndMonthLabel, parseCalendarDate } from "@/lib/tour/dates";
import type { TourDay } from "@/lib/tour/day-list";
import type { SheetContact, SheetEvent } from "@/lib/tour/day-sheet";
import type { TourKind } from "@/lib/supabase/types";

/**
 * What a logged-out Share Link holder's sheet is made of (M1c-08) — `design/ShareLink.dc.html`.
 *
 * **A select of its own rather than a reuse of `DAY_SHEET_COLUMNS`, and that was not a choice.**
 * The signed-in sheet embeds `travel`, `accommodation_booking` and `venue_person`, and `anon` holds
 * no grant on any of the three — deliberately, because withholding the hotel from a promoter is
 * ADR 0002's founding example. An ungranted table does not come back empty: PostgREST refuses the
 * **whole request** with `42501 permission denied for table travel`, HTTP 401. Measured on the
 * local stack before this file existed, one table at a time, because the first refusal hides the
 * next: `venue_person`, then `travel`, then `tour_person`. So there is no version of
 * `DAY_SHEET_COLUMNS` a Share Link can ask for, and the two selects are two selects.
 *
 * Which is a drift risk worth naming rather than pretending away — two screens describing one Day.
 * What keeps them honest is that everything *below* the query is shared: `ShareDay` is structurally
 * a `TourDay`, so `titleOf` and `placeDetailOf` name this Day exactly as the Tour view and the Day
 * Sheet name it, and the schedule goes through `inScheduleOrder`, so the order the night runs in is
 * decided in one function for all three screens (the reason that function is exported at all).
 *
 * **Every column here is granted to `anon` one by one**, in `20260823120000_share_link_surface.sql`,
 * and asking for one that is not takes the whole request down rather than returning null. That is
 * the fail-closed direction and it means this string is not free to grow: a new field wants a line
 * in that migration first, with a sentence about why a promoter should have it.
 *
 * Embeds are named after the **table** and not the column, for M1a-09's composite foreign keys —
 * `venue(...)` resolves, `venue:venue_id(...)` is a PGRST200.
 */
export const SHARE_SHEET_COLUMNS = `
  id, date, day_type, leg, city, timezone, updated_at,
  venue(name, city, address, updated_at),
  tour(name, kind, act(name), tour_person(id, role, access, person(full_name, phone))),
  event(id, title, starts_at_local, day_offset, timezone, location, notes, sort_order, kind,
        updated_at)
`;

/**
 * Structurally a `TourDay`, so the naming helpers in `day-list.ts` read it without a second
 * implementation — the same contract `SheetDay` signs.
 *
 * `notes` is absent, and its absence is the point rather than an omission: `day.notes` is the tour
 * manager's own working note ("No cell signal on Highway 1 past Ragged Point"), the migration does
 * not grant it, and a request that asked for it would be refused. `event.notes` **is** here, because
 * the artboard draws it — `80 minutes · hard curfew 22:30` under the orange SET row is that column.
 */
export type ShareDay = TourDay & {
  updated_at: string;
  venue: {
    name: string;
    city: string | null;
    address: string | null;
    updated_at: string;
  } | null;
  tour: {
    name: string;
    /** Granted to `anon` by `20270101120000_tour_kind.sql`, so a trip's sheet can read as one. */
    kind: TourKind;
    act: { name: string } | null;
    tour_person: {
      id: string;
      role: string | null;
      access: string;
      person: { full_name: string; phone: string | null } | null;
    }[];
  } | null;
  event: (SheetEvent & { updated_at: string })[];
};

/** Free text, trimmed, and empty is the same as absent — the rule `day-list.ts` sets out. */
function present(value: string | null | undefined): string | null {
  return value?.trim() || null;
}

/**
 * `TOUR MGR · Rae Okafor · +1 503 555 0198` — who a promoter calls.
 *
 * The same `SheetContact` shape `contactsOf` produces, so `Contact` renders both and there is one
 * `tel:` normaliser in the app rather than two. It is a separate function because the filtering it
 * does not do is the interesting part: `contactsOf` narrows to `access === "admin"` in TypeScript,
 * and here that narrowing has already happened in `tour_person_select_share_link` — a member's row
 * never arrives. The predicate stays anyway, and not as belt and braces: it is what makes this
 * function's answer independent of which client fetched the rows, so a future signed-in preview of
 * the Share Link view cannot quietly list the whole crew.
 */
export function shareContactsOf(day: ShareDay): SheetContact[] {
  return (day.tour?.tour_person ?? [])
    .filter((member) => member.access === "admin" && present(member.person?.full_name))
    .map((member) => ({
      id: member.id,
      label: present(member.role) ?? "Contact",
      name: member.person!.full_name,
      phone: present(member.person!.phone),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * `updated 11:04` in the footer, which the artboard draws and which is the most load-bearing eight
 * characters on the page.
 *
 * A Share Link is forwarded, screenshotted and read hours later off a phone in a production office.
 * The failure it exists to prevent is the one M1d-01 wrote a whole offline banner about: somebody
 * acting on a set time that moved this morning, with no way to tell how old what they are looking
 * at is. So the stamp is the latest thing that changed on this sheet.
 *
 * **THE DELETION HOLE IS CLOSED, AS OF M1c-09.** This function used to be a maximum over rows that
 * are *present*, which meant it moved when a row was written and could not move when one was taken
 * away — pull the support slot at 16:00 and the footer still said whatever the last edit said,
 * which is precisely the failure the paragraph above says it prevents.
 * `20260824120000_day_view.sql` added an `AFTER INSERT OR UPDATE OR DELETE` trigger on `event`
 * that touches `day.updated_at`, so a deletion now moves the Day's own stamp. Measured against the local stack, on the fixture Day: after deleting one Event,
 * `day.updated_at` was 19:37:54 while the newest surviving `event.updated_at` was 19:37:34 — the
 * Day's stamp ahead of every row still there, which is exactly what a maximum over present rows
 * cannot produce.
 *
 * **The three terms below are therefore not redundant, and each is here for its own reason.**
 * `day.updated_at` is the one that sees a deletion. The Events are still in the maximum because
 * the trigger is not retroactive: a row edited before that migration left its Day's stamp where it
 * was, so on data that predates it the Day alone can still read older than its own schedule.
 * `venue.updated_at` is load-bearing rather than belt-and-braces — a Venue is organization-level
 * and outlives any Tour, so the trigger deliberately does not touch every Day that ever played the
 * room, and a corrected address reaches this stamp through this term and no other.
 *
 * **`travel` and `accommodation_booking` are deliberately not in the trigger and must not be added
 * to it, and this function is the reason.** A draft of that migration had them, on the reasoning
 * that both hang off one Day. But `day.updated_at` is granted to `anon` and read right here, and
 * those are precisely the two tables a Share Link holder reads zero rows of — so stamping from
 * them would move a promoter's footer for a staff-only hotel booking they cannot see the existence
 * of. Measured before it was changed: a `visibility = 'staff'` booking edit moved
 * `day.updated_at` from 19:58:33.340 to 19:58:33.454. `constraints.sql` now fails if either
 * trigger comes back. The cost is that a hotel or a Travel leg changing does not date this
 * footer, which is recorded against M1c-09 for whichever task first edits either table.
 *
 * A note on a claim this comment used to make, since it is the kind this repo keeps producing.
 * It said `private.set_updated_at` was `BEFORE UPDATE` on `event` and on `day` "and on nothing
 * else — checked in `pg_trigger`, not assumed". `pg_trigger` says fourteen tables, `venue` among
 * them, which matters because `venue.updated_at` is read in the very same expression. The half
 * that was doing the work — BEFORE UPDATE, so blind to INSERT and DELETE — was right, and held for
 * all fourteen.
 *
 * In the Day's zone, like every other time on the sheet (docs/adr/0001) — see `clockTimeIn`.
 */
export function updatedStampOf(day: ShareDay): string {
  const stamps = [day.updated_at, day.venue?.updated_at, ...day.event.map((e) => e.updated_at)]
    .filter((stamp): stamp is string => typeof stamp === "string")
    .map((stamp) => new Date(stamp).getTime())
    .filter((time) => Number.isFinite(time));

  const latest = stamps.length > 0 ? Math.max(...stamps) : null;

  return latest === null ? "" : clockTimeIn(day.timezone, new Date(latest));
}

/**
 * `4 Sep` — the calendar date an instant falls on, in a named zone.
 *
 * Both screens that print a Share Link's expiry go through this, and that is the whole reason it
 * exists. They did not, and an adversarial review caught what that produced: the holder's sheet
 * formatted in UTC (every calendar date in this app does — `dates.ts`) while the admin's list
 * formatted in the reader's browser zone, so a link expiring at 05:30 UTC read `4 Sep` to the
 * promoter and `3 Sep` to the tour manager who sent it. Each file justified its own choice and
 * neither mentioned the other, which is how two right-sounding decisions add up to a wrong screen.
 *
 * The Day's zone is the tie-break, because it is the only zone both screens can agree on without
 * asking a browser: docs/adr/0001 already puts every time on a day sheet in the zone of the place
 * it happens, and an expiry printed beside a schedule read in Big Sur belongs on Big Sur's calendar.
 * It also makes the label server-renderable, which is what removes the hydration hazard — see
 * `share-links.tsx`, where this used to be a `toLocaleDateString` under a comment claiming the
 * browser rendered it.
 *
 * The instant is resolved to a calendar date in the zone first and then formatted as one, rather
 * than formatted directly, so the same `parseCalendarDate`/`dayAndMonthLabel` pair every other date
 * in this app goes through is the pair that prints this one.
 */
export function expiryLabel(timeZone: string, isoInstant: string): string | null {
  const at = new Date(isoInstant);

  if (!Number.isFinite(at.getTime())) {
    return null;
  }

  const onCalendar = parseCalendarDate(calendarDateIn(timeZone, at));
  return onCalendar && dayAndMonthLabel(onCalendar);
}
