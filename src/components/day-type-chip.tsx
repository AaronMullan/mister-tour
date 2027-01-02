import { cn } from "@/lib/cn";
import type { DayType, TourKind } from "@/lib/supabase/types";
import { drawsDayTypeChip } from "@/lib/tour/kind";

/**
 * The one place a day type becomes a colour.
 *
 * Written out rather than composed, because Tailwind reads class names as literal strings — a
 * `bg-day-${dayType}` would compile to nothing at all. Typing it as `Record<DayType, …>` means
 * adding a sixth day type in a migration fails the typecheck here until it has a colour.
 */
const DAY_TYPE_CLASSES: Record<DayType, { solid: string; inline: string }> = {
  show: { solid: "bg-day-show", inline: "text-day-show" },
  travel: { solid: "bg-day-travel", inline: "text-day-travel" },
  off: { solid: "bg-day-off", inline: "text-day-off" },
  press: { solid: "bg-day-press", inline: "text-day-press" },
  rehearsal: { solid: "bg-day-rehearsal", inline: "text-day-rehearsal" },
};

/**
 * The day's colour as a fill, for the things that are not chips — the 4px bar down the left of a
 * Tour view row (M1c-03).
 *
 * Reads the same table rather than restating it, which is the whole reason that table is typed as
 * a `Record<DayType, …>`: two lists of five colours in two files is exactly the drift M1a-10 spent
 * a migration deleting from the other end.
 */
/*
 * A Day that draws no chip draws no colour either (M3-23): an off Day on a trip gets the rule's grey,
 * because a green bar with no word beside it would still be saying "off".
 */
export function dayTypeFillClass(dayType: DayType, kind: TourKind) {
  return drawsDayTypeChip(kind, dayType) ? DAY_TYPE_CLASSES[dayType].solid : "bg-rule";
}

type DayTypeChipProps = {
  dayType: DayType;
  /** The Tour's kind. An off Day on a trip draws nothing at all (`drawsDayTypeChip`). */
  kind: TourKind;
  /**
   * `solid` is the filled block that labels the day at the top of a Day Sheet. `inline` is the
   * coloured word that sits under a venue name in the Tour view, where the day's colour is
   * already carried by the bar beside it and a second filled block would shout.
   */
  variant?: "solid" | "inline";
  className?: string;
};

/**
 * The day type, in its colour (M1b-03).
 *
 * Show is orange, travel blue, off green — three of the five reuse a role colour on purpose, so a
 * show day reads as a show day with the same orange that marks its set time.
 *
 * The label is the enum value uppercased in CSS, not in the string, so it stays a word for
 * anything that reads the page aloud.
 */
export function DayTypeChip({ dayType, kind, variant = "solid", className }: DayTypeChipProps) {
  if (!drawsDayTypeChip(kind, dayType)) {
    return null;
  }

  const classes = DAY_TYPE_CLASSES[dayType];

  return (
    <span
      className={cn(
        "font-label uppercase",
        variant === "solid"
          ? cn("text-ground text-13 tracking-18 px-3 py-1.5 font-bold", classes.solid)
          : cn("text-12 tracking-16 font-medium", classes.inline),
        className,
      )}
    >
      {dayType}
    </span>
  );
}
