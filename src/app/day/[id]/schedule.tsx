import { MonoTime, NextDayBadge } from "@/components/mono-time";
import { cn } from "@/lib/cn";
import type { ScheduleRow } from "@/lib/tour/day-sheet";
import { changedSince } from "@/lib/tour/day-view";

import { ChangedChip } from "./sections";

/**
 * The schedule, from `design/Main.dc.html` (M1c-04).
 *
 * Three shapes of row, and the two that are orange are the reason `event.kind` exists: the set and
 * the van call are picked out by the column, never by matching their titles. The migration says
 * why at length. What that buys here is that the *label* is still the Event's own `title` — a bus
 * tour writes "Bus call" and gets BUS CALL — so nothing on this screen puts a word in a tour
 * manager's mouth.
 *
 * Every class is chosen once, per state, from the tables below rather than layered on top of a
 * base. `cn` joins and nothing more, so emitting `py-2.75` and `py-3.5` together does not resolve
 * to the second one — it resolves to whichever Tailwind wrote later in the stylesheet.
 * `src/app/day-row.tsx` is the same shape for the same reason.
 */

type Emphasis = "plain" | "set" | "call";

const ROW: Record<Emphasis, string> = {
  plain: "items-baseline py-2.75",
  set: "bg-band-set border-orange items-center border-y py-3.5",
  call: "bg-band-set items-center py-3",
};

const TITLE: Record<Emphasis, string> = {
  plain: "text-15",
  set: "font-label text-orange text-20 tracking-14 font-bold uppercase",
  call: "font-label text-orange text-17 tracking-14 font-bold uppercase",
};

const DETAIL: Record<Emphasis, string> = {
  plain: "text-dim text-13",
  set: "text-ink-set text-13",
  call: "text-ink-set text-13",
};

function emphasisOf(row: ScheduleRow): Emphasis {
  if (row.event.kind === "set") return "set";
  if (row.event.kind === "van_call") return "call";
  return "plain";
}

export function Schedule({
  rows,
  viewedAt,
}: {
  rows: ScheduleRow[];
  /**
   * When this reader last opened the Day, or null if they never have (M1c-09). Passed down rather
   * than resolved here: the stamp is one row of `day_view` read once by the page, and a component
   * that queried for it would ask again per schedule row.
   */
  viewedAt: string | null;
}) {
  return (
    <ol>
      {rows.map((row, index) => (
        <ScheduleEntry
          key={row.event.id}
          row={row}
          index={index}
          changed={changedSince(row.event.updated_at, viewedAt)}
        />
      ))}
    </ol>
  );
}

function ScheduleEntry({
  row,
  index,
  changed,
}: {
  row: ScheduleRow;
  index: number;
  changed: boolean;
}) {
  const state = emphasisOf(row);

  /*
   * The artboard stripes alternate rows and gives the two orange ones their own band, so the
   * stripe is skipped rather than painted under a band it would not show through. Chosen here,
   * once, so only one background class is ever emitted for a row.
   */
  const stripe = state === "plain" && index % 2 === 1 ? "bg-stripe" : null;

  return (
    <li className={cn("px-gutter min-h-touch flex gap-3.5", ROW[state], stripe)}>
      {/*
       * A fixed 58px column, which is what makes a page of times line up digit under digit — and
       * why the `+1` badge lives beside the label instead. An Event with no time keeps the column
       * and leaves it blank rather than closing it up: the row still belongs in the sequence, and
       * a ragged left edge on one row reads as a rendering fault rather than as missing data.
       */}
      <span className="w-14.5 shrink-0">
        {row.time ? <MonoTime time={row.time} emphasis={state} /> : null}
      </span>

      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2">
          <span className={TITLE[state]}>{row.event.title}</span>
          {row.event.day_offset === 1 && <NextDayBadge />}
          {changed && <ChangedChip />}
          {/*
           * The Event's own zone, on the rows that are not in the Day's (docs/adr/0001). A Day
           * that crosses zones holds its Events in different ones, and a time printed without
           * saying which zone it is in is a time nobody can act on.
           */}
          {row.zone && <span className="text-dim text-12 font-mono">{row.zone}</span>}
        </span>
        {row.location && <span className={DETAIL[state]}>{row.location}</span>}
        {row.detail && <span className={cn("text-pretty", DETAIL[state])}>{row.detail}</span>}
      </span>
    </li>
  );
}
