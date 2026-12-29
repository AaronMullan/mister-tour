/**
 * The glyphs the artboards draw, traced from them rather than taken from an icon set.
 *
 * It said "the three `design/TourView.dc.html` draws" until M2-05, and by then it was eight from
 * four artboards — the ordinary way a sentence goes stale, in a file nobody was editing when it
 * stopped being true. The count is gone rather than corrected; each icon's own comment names the
 * artboard it came from where that is worth knowing.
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

/**
 * The lamp `design/Main.dc.html` draws beside a Day's note. Traced from the artboard like the
 * three above, including the two-stroke shade and the stand.
 */
export function NoteIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M3 18a9 9 0 0 1 18 0" />
      <path d="M12 3v3M4 7l2 2M20 7l-2 2" />
      <path d="M9 21h6" />
    </Icon>
  );
}

/**
 * Not in any artboard, and here for the same reason the focus ring in `globals.css` is: the
 * screens were drawn as standalone states and nothing in them is a route back. The Day Sheet is
 * reached from the Tour view and is the one screen the app installs to a home screen for
 * (M1d-02), where a standalone window has no browser back button at all — so without this it is
 * a dead end on exactly the device it was built for.
 */
export function ChevronLeftIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M15 5l-7 7 7 7" />
    </Icon>
  );
}

/** Its mirror, for the Day Sheet's next-day link (M3-13). Not in any artboard either. */
export function ChevronRightIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M9 5l7 7-7 7" />
    </Icon>
  );
}

/** The two glyphs `design/Main.dc.html` puts in its footer, traced from it (M1c-05, M1c-06). */
export function ClipboardIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="9" y="9" width="11" height="11" />
      <path d="M5 15V4h11" />
    </Icon>
  );
}

export function PrinterIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 9V3h12v6" />
      <path d="M6 18H3v-7h18v7h-3" />
      <rect x="6" y="14" width="12" height="7" />
    </Icon>
  );
}

/**
 * The padlock in the Share Link header bar, traced from `design/ShareLink.dc.html` — which draws it
 * green, in the palette role that means confirmed and staff-only (M1b). Here it means neither of
 * those and it is still the right colour: what the bar says is that this page is a deliberate,
 * scoped share rather than a leak, which is the same reassurance in a different tense.
 */
export function LockIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="4" y="10" width="16" height="11" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </Icon>
  );
}

/**
 * The tick in the APPROVED button, traced from `design/Changeset.dc.html` (M2-05).
 *
 * The artboard draws it at `stroke-width: 3` rather than the 2 every other glyph here uses, and
 * that is kept: it sits inside a filled green chip at 12px, where the shared weight reads as grey
 * rather than as a mark. The only icon in this file that overrides it, and the only one that needs
 * to.
 */
export function CheckIcon({ size, className }: { size: number; className?: string }) {
  return (
    <svg
      aria-hidden
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={3}
      strokeLinecap="square"
      className={className}
    >
      <path d="M4 12l5 5L20 6" />
    </svg>
  );
}

/**
 * The warning triangle beside a caveat on a proposed item, traced from
 * `design/Changeset.dc.html`. Drawn in `unresolved` there and here, which is the token's own
 * meaning: a human still has to decide this (M1b).
 */
export function WarningIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3l9 17H3z" />
      <path d="M12 10v4M12 17v.5" />
    </Icon>
  );
}

/**
 * The envelope over the Source's subject line, traced from `design/Changeset.dc.html`.
 */
export function MailIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3" y="5" width="18" height="14" />
      <path d="M3 6l9 7 9-7" />
    </Icon>
  );
}

/**
 * The arrow between a stored value and a proposed one, traced from `design/Changeset.dc.html`.
 */
export function ArrowRightIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4 12h15M14 7l5 5-5 5" />
    </Icon>
  );
}

/**
 * The mark on the paste box in `design/Changeset.dc.html` — a tray with an arrow going up out of
 * it. The artboard draws it beside "Paste an email, or drop an image…", so it is the glyph for
 * putting something in rather than for a file, and M2-08 uses it on the control that chooses one.
 */
export function UploadIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M21 12v7H3v-7" />
      <path d="M12 16V3M7 8l5-5 5 5" />
    </Icon>
  );
}

/**
 * A framed picture, traced to `MailIcon`'s weight rather than taken from an icon set — no artboard
 * draws a Source that is an image, because none of the six has one in it (M2-08).
 */
export function ImageIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3" y="5" width="18" height="14" />
      <path d="M3 16l5-5 4 4 3-3 6 6" />
    </Icon>
  );
}
