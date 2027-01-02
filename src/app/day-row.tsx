import Link from "next/link";

import { DayTypeChip, dayTypeFillClass } from "@/components/day-type-chip";
import { UnresolvedChip } from "@/components/unresolved-chip";
import { cn } from "@/lib/cn";
import { dayOfMonthLabel, fullDateLabel, parseCalendarDate, weekdayLabel } from "@/lib/tour/dates";
import type { TourDay } from "@/lib/tour/day-list";
import { placeDetailOf, placeOf, titleOf, unresolvedLabel } from "@/lib/tour/day-list";
import type { ReadinessSlot } from "@/lib/tour/readiness";
import type { TourKind } from "@/lib/supabase/types";

import { ReadinessCluster } from "./readiness-marks";
import { ReadinessTrigger } from "./readiness-sheet";

/**
 * One Day in the Tour view (M1c-03), from `design/TourView.dc.html`.
 *
 * Today's row is the same row a size up: bigger date, taller bar, a tinted band with a blue rule
 * above and below it, and the TODAY badge on the end. Every one of those is chosen from a table
 * below rather than layered on top of the ordinary row's class, because `cn` joins and nothing
 * more — emitting `py-3` and `py-3.5` together does not resolve to the second one, it resolves to
 * whichever Tailwind happened to write later in the stylesheet. Same reason `PanelButton` keeps its
 * heights out of its type ramp.
 *
 * The row is a link to the Day Sheet as of M1c-04, and is 44px tall — the touch target the design
 * is built to.
 *
 * **The item holds TWO things to press as of M2-51, and this said one until then.** The readiness
 * cluster is a button now, a button inside an `<a>` is invalid, so the trailing column is a sibling
 * of the link rather than inside it. They go different places on purpose: the link opens the Day,
 * the cluster says what is missing from it.
 *
 * Its accessible name is the day, the place and the day type in that order — which is what the row
 * already says visually, so nothing is added for a screen reader that a sighted reader does not
 * get. The `sr-only` full date inside it does the work `<time datetime>` looks like it should.
 */

/*
 * `today` has no hover and that is the convention rather than an oversight (M2-16): `bg-selected` is
 * the top of the surface ramp, so the hover step would have to be a colour past the one that already
 * means "this is the one". `globals.css` writes out the rule this row is the precedent for.
 */
/*
 * **The surface and the border are on the `<li>` as of M2-51; the PADDING stays on the children.**
 * The trailing column had to come out of the anchor — it holds a button now, and a button inside an
 * `<a>` is invalid — and a sibling of the link cannot inherit the link's background, so today's tint
 * would have stopped short of the cluster.
 *
 * **The padding is split rather than lifted, and the first version of this lifted it.** Moving
 * `px-gutter`/`py-3` to the `<li>` takes it out of the anchor's own box, and `items-stretch`
 * stretches a flex child to the container's CONTENT box — exactly the box the padding just left. So
 * the anchor became 248×37 inside a 390×61 row: the 18px gutters and the 12px bands above and below
 * every row stopped navigating, and 37px is under the 44px this app is built to. Measured in a 390px
 * repro, `document.elementFromPoint(9, y)` returning the `<li>` where it used to return the `<a>`.
 * PR #93's review found it, under a comment of mine claiming the touch target had followed.
 *
 * So each child carries its own half: the link takes the left gutter and the vertical padding, the
 * trailing column takes the right gutter, and the 12px between them is the link's `pr-3`.
 * Re-measured on today's row at 390: the `<li>` is 390×69 and the anchor 278×68 from x=0, so
 * `elementFromPoint` returns the `<a>` at the left gutter and in both padding bands. The cluster is
 * still 94px with its right edge at 372 and the title column still 180px, which is the half that was
 * right the first time.
 *
 * `has-[a:hover]` rather than `hover:`: on the `<li>` a plain `hover:` would tint the row when the
 * pointer is over the cluster, which is a different control going somewhere else. The tint means
 * "this link is under you" and has to keep meaning that.
 */
const ROW = {
  today: "bg-selected border-blue border-y",
  other: "border-rule-soft has-[a:hover]:bg-stripe border-b",
} as const;

/**
 * The vertical padding, on both children rather than on the row, for the reason above. Chosen from
 * a table per branch like everything else here — `cn` joins and does not resolve, so `py-3` and
 * `py-3.5` reaching the same element is a coin toss decided by stylesheet order.
 */
const PAD = { today: "py-3.5", other: "py-3" } as const;

/**
 * The link's right edge: the 12px gap when something follows it, the gutter when nothing does.
 *
 * A row with no TODAY badge and no readiness — every row a crew reader sees — has no trailing column
 * at all, and the link is `grow`, so without this its contents would run to the frame edge.
 */
const LINK_END = { withTrailing: "pr-3", alone: "pr-gutter" } as const;

const WEEKDAY = { today: "text-blue", other: "text-dim" } as const;
const DAY_NUMBER = { today: "text-26", other: "text-22" } as const;
const BAR = { today: "h-10", other: "h-8.5" } as const;
const STACK = { today: "gap-0.75", other: "gap-0.5" } as const;
const TITLE = { today: "text-16 font-semibold", other: "text-15" } as const;

export function DayRow({
  kind,
  day,
  isToday,
  setTime,
  changed,
  readiness,
}: {
  /** The Tour's kind, which decides whether an off Day draws a chip and a colour (M3-23). */
  kind: TourKind;
  day: TourDay;
  isToday: boolean;
  /**
   * `21:00` on today's row, from the Day's Event marked `kind = 'set'` (M1c-04). Null on every
   * other row, and on a today that is not a show — `design/TourView.dc.html` draws it on one row
   * only, because on the day you are living the useful fact is when you go on, and which city you
   * are in is the one thing you already know.
   */
  setTime: string | null;
  /**
   * Something drawn on this Day's sheet moved since this reader last opened it (M1c-09). False for
   * a Day they have never opened, which is deliberate and is argued in `day-view.ts`: never read is
   * not the same as changed, and drawing it as one would light up the whole tour on a first sign-in.
   */
  changed: boolean;
  /**
   * Whether this Day is ready, in five fixed slots (M2-44) — or null, which is what every reader
   * who is not a tour admin gets, and what an admin gets when the readiness query failed. Both
   * draw the row exactly as it was before this task, which asserts nothing about the Day either
   * way.
   */
  readiness: ReadinessSlot[] | null;
}) {
  const state = isToday ? "today" : "other";
  /* The TODAY badge, the readiness cluster, or both — and nothing at all for a crew reader. */
  const hasTrailing = isToday || readiness !== null;

  const date = parseCalendarDate(day.date);
  const place = placeOf(day);
  const detail = placeDetailOf(day);
  const unresolved = unresolvedLabel(day);

  return (
    /*
     * `items-stretch`, so the trailing column is as tall as the link rather than as tall as its own
     * contents — the two are the row, and a short one would leave a dead band beside a live one.
     */
    <li className={cn("min-h-touch flex items-stretch", ROW[state])}>
      <Link
        href={`/day/${day.id}`}
        // On the link rather than on the `<li>`, because the link is the thing a reader lands on:
        // in a screen reader's list of links, current-item state on the element around it is state
        // nobody reaches. The TODAY badge beside it is the same fact drawn, and `"date"` rather
        // than `"true"` because this is the row for today's date.
        aria-current={isToday ? "date" : undefined}
        /*
         * `text-ink` because the row is an anchor now, and `globals.css` paints every anchor blue
         * — which is right for a phone number in a day sheet and wrong for a whole row, where the
         * venue name would come out the colour the design reserves for structure and navigation. A
         * utility beats the base layer whatever the state, so this holds through `a:hover` too, and
         * the hover cue is a background rather than a colour. Chosen once per state in the table
         * above for the usual reason: `cn` joins and does not resolve.
         */
        className={cn(
          "pl-gutter text-ink flex min-w-0 grow items-center gap-3",
          PAD[state],
          hasTrailing ? LINK_END.withTrailing : LINK_END.alone,
        )}
      >
        {/*
         * The column shows two lines, "MON" and "31", which is all anyone needs beside seven other
         * rows and is useless read out on its own. `dateTime` is machine-readable and looks like the
         * fix; it is not, because no screen reader announces the attribute — left at that, the
         * accessible name is still "Mon" "31", and with no text node between the two spans it can
         * come out as "Mon31". So the whole date is here as text and the two halves are hidden from
         * the accessibility tree, rather than said twice.
         */}
        <time dateTime={day.date} className="flex w-10 shrink-0 flex-col items-center text-center">
          <span className="sr-only">{date ? fullDateLabel(date) : day.date}</span>
          <span
            aria-hidden
            className={cn("font-label text-11 tracking-14 uppercase", WEEKDAY[state])}
          >
            {date ? weekdayLabel(date) : ""}
          </span>
          <span aria-hidden className={cn("font-label leading-none font-bold", DAY_NUMBER[state])}>
            {date ? dayOfMonthLabel(date) : day.date}
          </span>
        </time>

        {/* The day type, as a colour. The word for it is in the chip below. */}
        <span
          aria-hidden
          className={cn("w-1 shrink-0", BAR[state], dayTypeFillClass(day.day_type, kind))}
        />

        <span className={cn("flex min-w-0 grow flex-col", STACK[state])}>
          {/*
           * A venue name is the day, so it takes full ink. "Travel" or "Day off" is a label for the
           * absence of one and steps back to `ink-soft`, which is what the artboard does on both.
           */}
          <span className={cn("truncate", TITLE[state], !place && "text-ink-soft")}>
            {titleOf(day)}
          </span>
          <span className="flex min-w-0 items-center gap-2">
            <DayTypeChip dayType={day.day_type} kind={kind} variant="inline" />
            {/*
             * On today's row the set time takes the slot the city has on every other row, which is
             * what `design/TourView.dc.html` draws — and it is the right trade rather than a
             * shortage of space. On the day you are living, "Big Sur" is the one fact you have
             * already got; what you keep reopening the app for is what time you go on. The city is
             * still on the Day Sheet this row links to, one tap away.
             */}
            {setTime ? (
              // "set 21:00" is already a phrase, unlike the bare "+1" the badge prefixes.
              <span className="text-ink-soft text-13 font-mono">set {setTime}</span>
            ) : (
              detail && <span className="text-dim text-13 truncate">{detail}</span>
            )}
            {unresolved && <UnresolvedChip label={unresolved} className="shrink-0" />}
          </span>
        </span>

        {/*
         * The changed marker: a blue dot, before the TODAY badge on the one row that has one.
         *
         * A dot rather than the Day Sheet's UPDATED chip because a row is 44px with a venue name
         * already truncating in it, and a second word would push the city out of a row whose whole
         * job is to say where you are. It is blue for the reason the band on the sheet is — the
         * three palette roles are a closed system and none of them is a notice, so structure's
         * colour is what points at something.
         *
         * The text is `sr-only` rather than absent: a dot is not a word, and this is the only
         * signal on the row that the Day has moved. It goes inside the link, which is what a
         * screen reader reads as one item.
         *
         * `print:hidden` on the wrapper, so the sentence goes with the dot rather than being left
         * behind in the accessible name of a printed page. The band and the chip on the Day Sheet
         * are hidden for the same reason and it applies here too — a printed tour list has no
         * reader for "since you last looked" to be about, and `globals.css` prints this screen.
         */}
        {changed && (
          <span className="flex shrink-0 items-center print:hidden">
            <span className="sr-only">Changed since you last read this</span>
            <span aria-hidden className="bg-blue size-2 rounded-full" />
          </span>
        )}

        {/*
         * The end of the row: the TODAY badge, the readiness cluster, or the two of them stacked.
         *
         * Stacked rather than side by side, which is the artboard's call and is about the column
         * rather than about the badge. Beside each other the two want 160px and the venue name
         * truncates to three words; stacked they want the cluster's own 94px, so the cluster's
         * right edge stays on the gutter and the straight column of glyphs runs through the one row
         * the screen draws differently.
         *
         * One branch rather than a table, because a column with a single child lays out exactly
         * where that child was: today's badge alone is unmoved from where M1c-03 put it, and this
         * is the whole of the layout change on a row with no readiness to draw.
         */}
      </Link>

      {/*
       * OUTSIDE the link, which is M2-51's structural cost and the reason the row's surface moved
       * up to the `<li>`. The cluster is a button now, a button inside an anchor is invalid, and
       * the two go different places besides: the link opens the Day, the cluster says what is
       * missing from it. The column is `justify-center` because the link is what sets the row's
       * height and this has to sit against it.
       */}
      {hasTrailing && (
        <span
          className={cn(
            "pr-gutter flex shrink-0 flex-col items-end justify-center gap-1.5",
            PAD[state],
          )}
        >
          {isToday && (
            <span className="font-label text-ground bg-blue text-11 tracking-16 shrink-0 px-1.75 py-0.75 font-bold uppercase">
              Today
            </span>
          )}
          {readiness && (
            <ReadinessTrigger
              subject={{
                dayId: day.id,
                when: date ? fullDateLabel(date) : day.date,
                title: titleOf(day),
                slots: readiness,
              }}
            >
              <ReadinessCluster slots={readiness} dayId={day.id} />
            </ReadinessTrigger>
          )}
        </span>
      )}
    </li>
  );
}
