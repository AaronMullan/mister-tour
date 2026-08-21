import { DayTypeChip, dayTypeFillClass } from "@/components/day-type-chip";
import { UnresolvedChip } from "@/components/unresolved-chip";
import { cn } from "@/lib/cn";
import { dayOfMonthLabel, fullDateLabel, parseCalendarDate, weekdayLabel } from "@/lib/tour/dates";
import type { TourDay } from "@/lib/tour/day-list";
import { placeDetailOf, placeOf, titleOf, unresolvedLabel } from "@/lib/tour/day-list";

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
 * The row does not link anywhere yet. Its destination is the Day Sheet, which is M1c-04.
 */

const ROW = {
  today: "bg-selected border-blue border-y py-3.5",
  other: "border-rule-soft border-b py-3",
} as const;

const WEEKDAY = { today: "text-blue", other: "text-dim" } as const;
const DAY_NUMBER = { today: "text-26", other: "text-22" } as const;
const BAR = { today: "h-10", other: "h-8.5" } as const;
const STACK = { today: "gap-0.75", other: "gap-0.5" } as const;
const TITLE = { today: "text-16 font-semibold", other: "text-15" } as const;

export function DayRow({ day, isToday }: { day: TourDay; isToday: boolean }) {
  const state = isToday ? "today" : "other";

  const date = parseCalendarDate(day.date);
  const place = placeOf(day);
  const detail = placeDetailOf(day);
  const unresolved = unresolvedLabel(day);

  return (
    // `aria-current="date"` rather than "true": this is the row for today's date, and the TODAY
    // badge beside it is the same fact drawn.
    <li
      aria-current={isToday ? "date" : undefined}
      className={cn("px-gutter min-h-touch flex items-center gap-3", ROW[state])}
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
        className={cn("w-1 shrink-0", BAR[state], dayTypeFillClass(day.day_type))}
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
          <DayTypeChip dayType={day.day_type} variant="inline" />
          {detail && <span className="text-dim text-13 truncate">{detail}</span>}
          {unresolved && <UnresolvedChip label={unresolved} className="shrink-0" />}
        </span>
      </span>

      {isToday && (
        <span className="font-label text-ground bg-blue text-11 tracking-16 shrink-0 px-1.75 py-0.75 font-bold uppercase">
          Today
        </span>
      )}
    </li>
  );
}
