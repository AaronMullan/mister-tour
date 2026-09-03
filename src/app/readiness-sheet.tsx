"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

import { cn } from "@/lib/cn";
import type { ReadinessSlot } from "@/lib/tour/readiness";
import { readinessSentence } from "@/lib/tour/readiness";

import { ReadinessMark, TONE } from "./readiness-marks";

/**
 * The sheet the readiness cluster opens (M2-51) — what is wrong with this Day, and what is right.
 *
 * **The cluster answers "is this Day ready" and could never answer "what is missing", and that is
 * a property of 14px rather than a shortfall in M2-44.** Five glyphs in three colours is the most a
 * row of a scannable list can carry, and it is genuinely enough to find the Day worth opening. It
 * is not enough to act on: grey means both "nothing is recorded" and — one slot over — nothing at
 * all, because a requirement that does not apply draws an empty box. So the mark finds the Day and
 * the sheet says what to do about it.
 *
 * **One target, not five.** The obvious reading of "tooltips on the icons" is a tooltip per glyph,
 * and it is wrong twice: a 14px mark is far under the 44px every control in this app is built to,
 * and five of them would put five hit areas inside a row that is already one link. The whole
 * cluster is one button, and the sheet names all five requirements including the done ones —
 * because a screen that only ever marks what is wrong never tells anybody they have finished.
 *
 * **A `<dialog>` rather than a positioned div**, for the three behaviours that are otherwise hand
 * -written and usually wrong: `showModal` traps focus, makes the rest of the page inert, and closes
 * on Escape. What it does not do is close on a click outside, because the backdrop is a pseudo
 * element of the dialog itself — so a click landing on the dialog's own box, which is what a
 * backdrop click reports, is compared against its rectangle below.
 *
 * **Measured on the local stack against the day-sheet fixtures, in a 390px `window.open` popup** —
 * `resize_window` reports success and changes nothing here, which AGENTS.md records. Opening the
 * cluster on 2 Sep: `dialog.open` and `:modal` both true, `document.activeElement` inside the
 * dialog, and the five rows read `Not asked · travel days`, `Riverbend Cottage Inn · 5512-KR`,
 * `Set 21:00`, `Addressed, with a contact`, `Missing: Assignments` — so the `accommodation(name)`
 * embed and the widened `event` embed both resolve. Escape closed it; reopening on a different row
 * redrew the header, so the subject does not go stale. The header is 254px on one line at 390 with
 * the subtitle untruncated, and the whole sheet is 374px of an 826px viewport.
 *
 * **The close paths were re-measured after PR #93's review, because the first pass tested only the
 * one that worked.** Three cases now, and the middle one is the bug it found: a click dispatched on
 * a row inside the panel leaves it open; `link.click()` inside the panel — a keyboard activation,
 * `clientX/clientY` both 0 — leaves it open, where before the target test it closed the dialog; and
 * a click on the dialog itself at 5,5 closes it. `touch-target` on the trigger was measured the same
 * way: `elementFromPoint` at the cluster's centre and at 12px above and below it all return the
 * button, and at 30px above it does not.
 */

/** What the sheet needs to draw itself. The row hands this over; nothing is looked up. */
export type ReadinessSubject = {
  dayId: string;
  /** `Wed 2 Sep` — the dialog's accessible name, with the title below it. */
  when: string;
  /** `Juniper Ridge Mem. Library` — what the row calls this Day. */
  title: string;
  slots: ReadinessSlot[];
};

const OpenContext = createContext<((subject: ReadinessSubject) => void) | null>(null);

/**
 * How a requirement is named in the sheet. `assigned` is `CONTEXT.md`'s word rather than "who is on
 * what", the same choice `readinessSentence` makes and for the same reason: it survives being put
 * in a column.
 */
const HEADING: Record<ReadinessSlot["requirement"], string> = {
  travel: "Travel",
  accommodation: "Hotel",
  schedule: "Schedule",
  venue: "Venue",
  assigned: "Assigned",
};

/**
 * A slot that was never asked is `dim`, not `faint`.
 *
 * `faint` is the MISSING mark's colour, and a reading in it beside a mark in it would say the two
 * are the same state. They are opposites: one is work nobody has done, the other is work nobody
 * has to. The glyph is what carries the distinction — a not-asked row draws none, exactly as the
 * cluster draws an empty box — so the ink only has to stay out of its way.
 */
const READING: Record<"missing" | "partial" | "done" | "none", string> = {
  missing: "text-ink-soft",
  partial: "text-ink-soft",
  done: "text-ink-soft",
  none: "text-dim",
};

function SheetRow({ slot }: { slot: ReadinessSlot }) {
  const tone = slot.state === null ? "text-dim" : TONE[slot.state];

  return (
    <li className="border-rule-soft min-h-touch flex items-center gap-3 border-b px-4">
      {/*
       * The slot is 16px whether or not anything is in it, which is the cluster's own rule one size
       * up: a not-asked requirement draws nothing here either, so the two surfaces agree about what
       * a blank means and grey is left saying one thing.
       */}
      <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
        {slot.state !== null && (
          <ReadinessMark
            requirement={slot.requirement}
            state={slot.state}
            mode={slot.mode}
            size={16}
            id={`sheet-${slot.requirement}`}
          />
        )}
      </span>

      <span className={cn("font-label text-12 tracking-16 w-19 shrink-0 uppercase", tone)}>
        {HEADING[slot.requirement]}
      </span>

      <span className={cn("text-13 grow text-pretty", READING[slot.state ?? "none"])}>
        {slot.detail}
      </span>
    </li>
  );
}

/**
 * The count in the sheet's header — and the green half of it, which is the point.
 *
 * A Day with nothing outstanding says READY rather than "0 gaps": the absence of a number is what
 * a reader is looking for, and a zero is still a number to read.
 */
function gapCountOf(slots: ReadinessSlot[]): { label: string; tone: string } {
  const gaps = slots.filter((slot) => slot.state === "missing" || slot.state === "partial").length;

  if (gaps === 0) {
    return { label: "Ready", tone: "text-green border-green" };
  }

  return {
    label: gaps === 1 ? "1 gap" : `${gaps} gaps`,
    tone: "text-unresolved border-unresolved",
  };
}

export function ReadinessSheetProvider({ children }: { children: React.ReactNode }) {
  const [subject, setSubject] = useState<ReadinessSubject | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  const open = useCallback((next: ReadinessSubject) => setSubject(next), []);

  /*
   * `showModal()` rather than the `open` attribute, which renders the dialog without any of the
   * behaviour that makes it worth using — no focus trap, no inertness, no Escape. It has to run
   * after the element is in the DOM, so it is an effect keyed on the subject rather than a prop.
   */
  useEffect(() => {
    const element = dialog.current;

    if (!element) {
      return;
    }

    if (subject && !element.open) {
      element.showModal();
    } else if (!subject && element.open) {
      element.close();
    }
  }, [subject]);

  return (
    <OpenContext.Provider value={open}>
      {children}

      <dialog
        ref={dialog}
        aria-labelledby="readiness-sheet-when"
        /*
         * Escape fires `cancel` and then `close`; the close button and the backdrop both go through
         * `close` too. Clearing the subject on `close` alone means one path back to the closed
         * state whatever shut it, so the effect above and the state cannot disagree about whether
         * the dialog is open.
         */
        onClose={() => setSubject(null)}
        /*
         * A backdrop click reports the DIALOG as its target — the backdrop is its pseudo element
         * and has none of its own — so "outside" has to be measured rather than read off `target`.
         * Anything inside the panel hits a child and never reaches this comparison at all.
         */
        onClick={(event) => {
          /*
           * **The target test is load-bearing and the rectangle alone is not enough**, which PR
           * #93's review measured: a click ACTIVATED BY THE KEYBOARD reports `clientX/clientY` of
           * 0, 0, so Enter on any control inside the sheet looked like a click above and to the
           * left of it and closed the dialog. Harmless while the only keyboard targets are Close
           * and the editor link — both leaving anyway — and a trap for the next control added.
           * A drag-select released past the panel edge does the same thing.
           *
           * A real click inside the panel hits a child, so `target` is not the dialog and the
           * rectangle is never consulted. Only a genuine backdrop click reports the dialog itself.
           */
          if (event.target !== event.currentTarget) {
            return;
          }

          const box = event.currentTarget.getBoundingClientRect();
          const outside =
            event.clientX < box.left ||
            event.clientX > box.right ||
            event.clientY < box.top ||
            event.clientY > box.bottom;

          if (outside) {
            event.currentTarget.close();
          }
        }}
        /*
         * Bottom sheet, and on a wide screen a bottom sheet with a ceiling on it rather than the
         * row-anchored popover the artboard draws — anchoring wants a measured position per row and
         * is a second layout, recorded against M2-51 rather than smuggled in here.
         *
         * `max-h` plus `overflow-y-auto` because the reader's font size is theirs: the ramp is in
         * rem, so six 44px rows are not 264px for everybody.
         */
        className={cn(
          "bg-panel text-ink border-blue mx-auto mt-auto mb-0 w-full max-w-125 border-t-2 p-0",
          "backdrop:bg-ground/70 max-h-[85vh] overflow-y-auto",
        )}
      >
        {subject && (
          <>
            <div className="border-rule flex items-center gap-2.5 border-b px-4.5 pt-3.5 pb-3">
              <div className="flex min-w-0 grow flex-col gap-0.75">
                <h2 id="readiness-sheet-when" className="font-label text-20 tracking-4 font-bold">
                  {subject.when}
                </h2>
                <p className="text-dim text-13 truncate">{subject.title}</p>
              </div>

              <span
                className={cn(
                  "font-label text-12 tracking-16 shrink-0 border px-1.75 py-0.75 font-bold uppercase",
                  gapCountOf(subject.slots).tone,
                )}
              >
                {gapCountOf(subject.slots).label}
              </span>

              {/*
               * `formMethod="dialog"` would close it without JavaScript, and is not used: the
               * subject has to be cleared as well, and routing every path through `close()` keeps
               * that in one place — `onClose` above.
               */}
              <button
                type="button"
                onClick={() => dialog.current?.close()}
                className="border-rule flex size-8 shrink-0 items-center justify-center"
              >
                <span className="sr-only">Close</span>
                <svg
                  aria-hidden
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="square"
                  className="text-dim"
                >
                  <path d="M5 5l14 14M19 5L5 19" />
                </svg>
              </button>
            </div>

            <ul>
              {subject.slots.map((slot) => (
                <SheetRow key={slot.requirement} slot={slot} />
              ))}
            </ul>

            {/*
             * Straight to the editor rather than to the Day Sheet, which is where the row already
             * goes. Somebody who opened this sheet has read what is missing and the next thing
             * they want is the field — and the cluster is drawn for tour admins only, so everyone
             * who can reach this link can reach that route.
             */}
            <Link
              href={`/day/${subject.dayId}/edit`}
              className="border-blue text-blue font-label text-13 tracking-16 mx-4.5 my-3.5 flex h-11 items-center justify-center gap-2 border font-semibold uppercase"
            >
              Open the editor
              <svg
                aria-hidden
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="square"
              >
                <path d="M9 5l7 7-7 7" />
              </svg>
            </Link>
          </>
        )}
      </dialog>
    </OpenContext.Provider>
  );
}

/**
 * The cluster, made pressable.
 *
 * A `<button>` rather than the anchor's own contents, which is why `day-row.tsx` had to take the
 * trailing column out of its `<Link>`: a button inside an anchor is invalid and browsers disagree
 * about what it does. The row now holds two things to press and says so — the link goes to the Day,
 * this says what is wrong with it.
 */
export function ReadinessTrigger({
  subject,
  children,
}: {
  subject: ReadinessSubject;
  children: React.ReactNode;
}) {
  const open = useContext(OpenContext);
  const sentence = readinessSentence(subject.slots);

  return (
    <button
      type="button"
      onClick={() => open?.(subject)}
      /*
       * `touch-target`, because this file's own argument against per-glyph tooltips is that 14px is
       * under the 44px this app is built to — and `py-1.5` made it 26px, which is also under it.
       * PR #93's review named the hypocrisy. The utility overhangs rather than taking layout, so
       * the cluster stays 94px on the gutter and the row does not grow; `globals.css` writes out
       * what that costs, and the one hazard it names — two of these stacked less than 44px apart —
       * does not apply, since the nearest other target is the next row's, a row height away.
       */
      className="touch-target flex cursor-pointer items-center print:hidden"
    >
      {/*
       * The name names the DAY, because there are eight of these buttons and "readiness" would be
       * the name of all eight. `readinessSentence` is what the cluster used to say silently and it
       * returns null on a Day with nothing outstanding — which is why the ready half is spelled out
       * here rather than left to it. A nameless button was the alternative.
       */}
      <span className="sr-only">
        {sentence
          ? `${subject.when}. ${sentence} Open readiness.`
          : `${subject.when}. Nothing outstanding. Open readiness.`}
      </span>
      {children}
    </button>
  );
}
