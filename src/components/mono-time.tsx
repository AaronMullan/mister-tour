import { cn } from "@/lib/cn";
import type { DayOffset } from "@/lib/supabase/types";

type MonoTimeProps = {
  /** Local wall time at the place it happens, `HH:MM`, never converted for display (ADR 0001). */
  time: string;
  /** `1` marks an Event after midnight, which belongs to the Day it followed rather than moving. */
  offset?: DayOffset;
  /** Orange and heavier. Reserved for the set time and the van call, and nothing else. */
  emphasis?: boolean;
  className?: string;
};

/**
 * A time in IBM Plex Mono, so a column of them lines up digit under digit (M1b-03).
 *
 * The `+1` badge rides with the time here. It is a property of when the Event happens, and the
 * editor's grid gives it its own DAY column for exactly that reason. The Day Sheet artboard puts
 * it beside the event name instead — if M1c-04 still wants it there once it is built, that is a
 * placement choice to make with the real layout in hand rather than a knob to guess at now.
 *
 * One size for ordinary rows and one for emphasis. The artboard drops the van call to 16px where
 * the set time is 19px; both are emphasised here at 19px until a screen proves it needs the
 * smaller step.
 */
export function MonoTime({ time, offset, emphasis = false, className }: MonoTimeProps) {
  return (
    <span className={cn("inline-flex items-baseline gap-2 font-mono", className)}>
      <span className={emphasis ? "text-orange text-19 font-semibold" : "text-15"}>{time}</span>
      {offset === 1 && (
        <span className="bg-orange text-ground text-11 px-1.25 py-0.5">
          <span className="sr-only">next day, </span>+1
        </span>
      )}
    </span>
  );
}
