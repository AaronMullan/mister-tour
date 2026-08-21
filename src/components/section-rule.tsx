import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

type SectionRuleProps = {
  /** Written in sentence case and rendered in caps, so a screen reader says "Schedule". */
  label: string;
  /**
   * Blue at 13px is the read side — Day Sheet, Share Link. Dim at 12px is the editor, where the
   * section headings step back so the fields can lead. The size travels with the colour because
   * the artboards have two section rules, not one with a colour knob.
   */
  tone?: "blue" | "dim";
  /** Sits past the rule: a STAFF ONLY badge, a timezone, a count. */
  children?: ReactNode;
  className?: string;
};

/**
 * `LABEL ─────────────────` — the heading that opens every section of a Day Sheet (M1b-03).
 *
 * Carries no padding of its own. Every artboard pads it differently because the padding belongs
 * to the surface around it, not to the rule.
 */
export function SectionRule({ label, tone = "blue", children, className }: SectionRuleProps) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <span
        className={cn(
          "font-label font-semibold uppercase",
          tone === "blue" ? "text-blue text-13 tracking-20" : "text-dim text-12 tracking-20",
        )}
      >
        {label}
      </span>
      <span aria-hidden className="bg-rule h-px grow" />
      {children}
    </div>
  );
}
