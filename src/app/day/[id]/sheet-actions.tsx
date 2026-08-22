"use client";

import { useEffect, useRef, useState } from "react";

import { PanelButton } from "@/components/panel-button";

import { ClipboardIcon, PrinterIcon } from "../../icons";

/**
 * The footer `design/Main.dc.html` draws: COPY AS TEXT, and the print button beside it
 * (M1c-05, M1c-06).
 *
 * The first client component in the app, and it is one for a reason rather than by drift — the
 * clipboard and the print dialogue are both browser APIs and neither has a server equivalent. What
 * crosses the boundary is a finished string: the text is built on the server by `daySheetText`,
 * from the same rows the screen rendered, so nothing about *what* a reader may copy is decided out
 * here (docs/adr/0002). This component knows how to put a string somewhere, and nothing else.
 *
 * **`mt-auto` and `sticky` together**, because the artboard's position needs both and neither
 * alone gets there. The artboard is a 1180px frame with a flex-grow spacer above the footer, so
 * the bar sits at the bottom of the screen; a real day sheet is longer than a phone, so it also
 * has to stay reachable while scrolling.
 *
 * Sticky handles the long case and cannot handle the short one: a sticky box is only ever shifted
 * *up* to stay in the scrollport, never pushed down past where it sits in flow. On a Day with no
 * travel and no bookings — a day off, and the seeded tour has three Days with neither — it landed
 * directly under the schedule's empty state with ground below it, which is not what the artboard
 * draws and is not what the comment here used to claim. `mt-auto` restores the flex-grow spacer.
 */
export function SheetActions({ text }: { text: string }) {
  return (
    <div className="border-rule bg-panel px-gutter sticky bottom-0 mt-auto flex items-center gap-2.5 border-t py-3 print:hidden">
      <CopyButton text={text} />
      <PrintButton />
    </div>
  );
}

/**
 * Three states, and the third is the one that usually gets skipped.
 *
 * `navigator.clipboard` needs a secure context, and the app does not always have one. https in
 * production and localhost in development both qualify — but the way anybody actually checks a
 * phone-first day sheet on a phone is `http://192.168.x.x:3000` off the same wifi, and that is
 * plain HTTP on a LAN address, where `navigator.clipboard` is `undefined` rather than merely
 * unwilling. Reaching for `.writeText` on it throws a `TypeError`, which is caught here like any
 * other failure — so the first version of this told that reader to "press again to copy", forever,
 * with no press that could ever work.
 *
 * So there are two failures and they say different things. `unavailable` is permanent and names
 * the reason; `failed` is the recoverable one — a refused permission, or Safari declining a write
 * that did not happen inside the gesture that asked for it — and pressing again is genuinely worth
 * a try. A copy button that silently does nothing is the one outcome ruled out either way, because
 * the person walks off believing they have the day sheet.
 */
type CopyState = "idle" | "copied" | "failed" | "unavailable";

const LABEL: Record<CopyState, string> = {
  idle: "Copy as text",
  copied: "Copied",
  failed: "Press again to copy",
  unavailable: "Select the sheet to copy",
};

export function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The timeout outlives the component if somebody taps and navigates, and React will warn about
  // the state update. Cleared on the way out, and before each new one, so repeated taps do not
  // stack up timers that each reset the label.
  useEffect(() => () => (timer.current ? clearTimeout(timer.current) : undefined), []);

  async function copy() {
    if (timer.current) {
      clearTimeout(timer.current);
    }

    if (!navigator.clipboard) {
      // Nothing to retry, so this one stays put rather than resetting to a label that lies.
      setState("unavailable");
      return;
    }

    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }

    timer.current = setTimeout(() => setState("idle"), 2500);
  }

  return (
    <PanelButton
      variant="primary"
      onClick={copy}
      className="grow"
      // The label changes under the pointer, so it is announced rather than only seen. `polite`
      // because it is a confirmation and not an interruption.
      aria-live="polite"
    >
      <ClipboardIcon size={16} />
      {LABEL[state]}
    </PanelButton>
  );
}

/**
 * `window.print()`, and the stylesheet does the rest — `@media print` in `globals.css` (M1c-06).
 *
 * No render service and no PDF library: every browser that can open this app can already turn a
 * page into a PDF, and the one thing a venue printer at 4pm needs is that it works without a
 * network round trip (docs/adr/0004).
 */
export function PrintButton() {
  return (
    <PanelButton iconOnly tone="blue" aria-label="Print this day sheet" onClick={() => print()}>
      <PrinterIcon size={18} />
    </PanelButton>
  );
}
