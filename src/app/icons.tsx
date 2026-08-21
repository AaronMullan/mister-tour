/**
 * The three glyphs `design/TourView.dc.html` draws, traced from it rather than from an icon set.
 *
 * Every path below is the artboard's, unchanged, including `stroke-linecap="square"` — the design
 * has no round ends anywhere and a stray `round` reads as a different family of icon. `stroke` is
 * `currentColor` so the colour comes from a token on the element that holds it, rather than being
 * a second place a palette value is written down.
 *
 * They are decorative: every one sits beside its own label. So they are hidden from anything
 * reading the page aloud, which would otherwise announce them twice.
 */

type IconProps = { size: number; className?: string };

function Icon({ size, className, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      aria-hidden
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="square"
      className={className}
    >
      {children}
    </svg>
  );
}

export function PersonIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2" />
    </Icon>
  );
}

export function CalendarIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3" y="4" width="18" height="17" />
      <path d="M3 9h18M8 2v4M16 2v4" />
    </Icon>
  );
}

export function ChatIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 4h16v12H8l-4 4z" />
    </Icon>
  );
}
