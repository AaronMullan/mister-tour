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
  /**
   * `touch` is the 44px control the rest of the app is built to. `form` is the 52px one the
   * sign-in screen uses, sized to match the field above it rather than the rows of a day sheet.
   * `iconOnly` is a touch-size affordance and keeps its 44px square either way.
   */
  size?: "touch" | "form";
  /** A square 44×44 button with no label. Give it an `aria-label`. */
  iconOnly?: boolean;
};

/*
 * Tone and its hover step, chosen together from one table because they are one decision, the way
 * every other pair in this repo is. **This is the one place a hover class is NOT the usual `cn`
 * coin toss**, and it is worth saying so rather than leaving somebody to worry: a hover utility
 * carries its pseudo-classes into the selector, so what this table emits is
 * `.enabled\:hover\:text-blue-bright:enabled:hover` — three components against `.text-blue`'s one,
 * winning on specificity whatever order Tailwind writes them in. Read out of the built stylesheet.
 * (`edit-link.tsx` uses the ungated two-component form, which beats one just the same; PR #76's
 * review caught this sentence quoting that selector while describing this table.) `ink` is already
 * the top of the ink ramp and has nowhere to lift to, so it lifts on the border alone; the border
 * step is the same for all three and is below.
 *
 * `enabled:` on every one of them, because `disabled` is real here — the sign-in button and
 * `/chat`'s READ THIS both carry it while a write is in flight, and a button that brightens under
 * the pointer while refusing the press is telling the reader the opposite of the truth.
 */
const TONE_CLASSES = {
  ink: "text-ink",
  blue: "text-blue enabled:hover:text-blue-bright",
  dim: "text-dim enabled:hover:text-ink-soft",
} as const;

/**
 * The height and type of each size, per variant. Spelled out rather than composed because the
 * two are not independent: an outline button steps down to 13px at touch size where a filled one
 * holds 15px, and at form size both take the 17px the artboard gives the SEND LINK button.
 */
/*
 * Height is kept apart from the type ramp, which looks like a needless split until `iconOnly`
 * needs to override one and not the other. `cn` joins and nothing more — there is no
 * `tailwind-merge` — so emitting `h-13` and `h-touch` together does not resolve to the later one,
 * it resolves to whichever Tailwind happened to emit last in the stylesheet. Splitting them means
 * the height is chosen once, in one place, rather than asserted in a comment and left to luck.
 */
const SIZE_HEIGHTS = {
  touch: "h-touch",
  form: "h-13",
} as const;

const SIZE_TYPE = {
  touch: {
    primary: "text-15 tracking-16",
    outline: "text-13 tracking-16",
  },
  form: {
    primary: "text-17 tracking-20",
    outline: "text-17 tracking-20",
  },
} as const;

/**
 * The bordered or filled action that sits on a panel (M1b-03).
 *
 * 44px tall by default, which is the touch target every row and control in the design is built to
 * — this is read on a phone, in the dark, at a load-in dock. `cursor-pointer` is set explicitly
 * because Tailwind 4's preflight leaves buttons on the default arrow.
 *
 * The artboards also have 32px, 38px and 40px buttons inside the editor and the Changeset review,
 * and a green filled one for an approved item. Both belong to screens that do not exist yet, so
 * neither is guessed at here.
 */
export function PanelButton({
  variant = "outline",
  tone = "ink",
  size = "touch",
  iconOnly = false,
  className,
  type = "button",
  ...props
}: PanelButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        /*
         * `disabled:cursor-default` is the cursor half of the `enabled:` argument on `TONE_CLASSES`,
         * and it was missing until PR #76's review pointed out that the comment there refutes this
         * line: a disabled button that keeps the pointer finger is making the same false promise as
         * one that brightens. `src/app/tour-notes.tsx` already pairs the two on its own button.
         */
        "font-label inline-flex cursor-pointer items-center justify-center gap-2 uppercase disabled:cursor-default",
        SIZE_TYPE[size][variant],
        // An icon is 44px square at every size, so it takes its own height instead of the one the
        // size would have set — rather than pairing `h-13` with a 44px width and rendering an
        // oblong. Exclusive branches, so only one height is ever emitted.
        iconOnly ? "h-touch w-touch" : cn(SIZE_HEIGHTS[size], "px-4"),
        /*
         * The hover convention, and `globals.css` has the whole of it. An outlined button lifts its
         * border to `blue` and its label one ink step; a filled one has no brighter orange in the
         * palette to go to, so it takes a filter instead. Exclusive branches, so one or the other.
         */
        variant === "primary"
          ? "bg-orange text-ground font-bold enabled:hover:brightness-110"
          : cn("border-rule enabled:hover:border-blue border font-medium", TONE_CLASSES[tone]),
        className,
      )}
      {...props}
    />
  );
}
