import { cn } from "@/lib/cn";

type MonoTimeProps = {
  /** Local wall time at the place it happens, `HH:MM`, never converted for display (ADR 0001). */
  time: string;
  /**
   * `plain` is every ordinary schedule row. The other two are the only orange the Day Sheet
   * spends on a time — the set at 19px and the van call at 16px, which is the step
   * `design/Main.dc.html` draws between them.
   */
  emphasis?: "plain" | "set" | "call";
  className?: string;
};

const EMPHASIS = {
  plain: "text-15",
  set: "text-orange text-19 font-semibold",
  call: "text-orange text-16 font-semibold",
} as const;

/**
 * A time in IBM Plex Mono, so a column of them lines up digit under digit (M1b-03).
 *
 * Two sizes of orange rather than one, as of M1c-04. M1b-03 collapsed the artboard's 19px set and
 * 16px van call into a single emphasised size "until a screen proves it needs the smaller step",
 * and the Day Sheet is that screen: the two rows sit eight lines apart on the same sheet, and at
 * one size the van call reads as a second set rather than as the deadline after it.
 */
export function MonoTime({ time, emphasis = "plain", className }: MonoTimeProps) {
  return <span className={cn("font-mono", EMPHASIS[emphasis], className)}>{time}</span>;
}

/**
 * `+1` — this happens after midnight, and belongs to the Day it followed rather than the date it
 * lands on (ADR 0001).
 *
 * A separate primitive rather than a knob on `MonoTime`, which is the placement question M1b-03
 * left open for this screen to answer with a real layout in hand. The answer is beside the label,
 * which is where `design/Main.dc.html` puts it — and the layout says the same thing: the time
 * column is a fixed 58px so that a column of times aligns, and "00:30" plus a badge does not fit
 * in it. Anything that puts them together would have to give up the alignment the mono face is
 * there for.
 */
export function NextDayBadge({ className }: { className?: string }) {
  return (
    <span className={cn("bg-orange text-ground text-11 px-1.25 py-0.5 font-mono", className)}>
      <span className="sr-only">next day, </span>+1
    </span>
  );
}
