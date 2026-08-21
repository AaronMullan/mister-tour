import type { ComponentProps } from "react";

import { cn } from "@/lib/cn";

type PanelButtonProps = ComponentProps<"button"> & {
  /**
   * `primary` is the orange fill, and orange is spent carefully — one primary action to a screen
   * (AGENTS.md). `outline` is everything else.
   */
  variant?: "primary" | "outline";
  /** `outline` only. Blue for a navigating or additive action, dim for a retreating one. */
  tone?: "ink" | "blue" | "dim";
  /** A square 44×44 button with no label. Give it an `aria-label`. */
  iconOnly?: boolean;
};

const TONE_CLASSES = {
  ink: "text-ink",
  blue: "text-blue",
  dim: "text-dim",
} as const;

/**
 * The bordered or filled action that sits on a panel (M1b-03).
 *
 * 44px tall, which is the touch target every row and control in the design is built to — this is
 * read on a phone, in the dark, at a load-in dock. `cursor-pointer` is set explicitly because
 * Tailwind 4's preflight leaves buttons on the default arrow.
 *
 * The artboards also have 32px, 38px and 40px buttons inside the editor and the Changeset review,
 * and a green filled one for an approved item. Both belong to screens that do not exist yet, so
 * neither is guessed at here.
 */
export function PanelButton({
  variant = "outline",
  tone = "ink",
  iconOnly = false,
  className,
  type = "button",
  ...props
}: PanelButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "font-label h-touch inline-flex cursor-pointer items-center justify-center gap-2 uppercase",
        iconOnly ? "w-touch" : "px-4",
        variant === "primary"
          ? "bg-orange text-ground text-15 tracking-16 font-bold"
          : cn("border-rule text-13 tracking-16 border font-medium", TONE_CLASSES[tone]),
        className,
      )}
      {...props}
    />
  );
}
