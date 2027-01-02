import type { TourKind, TravelMode } from "@/lib/supabase/types";
import type { ReadinessSlot, ReadinessState, Requirement } from "@/lib/tour/readiness";
import { REQUIREMENTS_OF } from "@/lib/tour/readiness";

/**
 * The five marks on the end of a Tour view row (M2-44) — is this Day ready, and if not, where.
 *
 * **These glyphs are traced from a canvas rather than from `design/`, which is the one thing to
 * know before editing them.** `icons.tsx` opens by saying every path in it comes from an artboard,
 * and the six approved screens are the `.dc.html` files in `design/`; this task's seven artboards
 * are not among them. They live at the canvas linked from M2-44 in `docs/BACKLOG.md`, and the paths
 * below are copied from its `States.dc.html` and `TravelModes.dc.html` unchanged, including
 * `stroke-linecap="square"` and the `stroke-linejoin="miter"` the closed shapes carry — the design
 * has no round corners anywhere and a stray one reads as a different family of icon.
 *
 * Three states and no new colour, because the palette already had all three: `faint` is
 * not-yet-actionable, `unresolved` is a human still has to decide this — the same amber as the chip
 * further up the same row — and `green` is confirmed. Missing and partial are the hollow glyph in
 * the first two; done is a filled silhouette in the third.
 *
 * **Done knocks its interior detail out with a mask, so the row's own surface shows through it.**
 * The alternative is drawing the seam in the surface's colour, which needs the glyph to know which
 * surface it is on — `ground`, `stripe` on hover, `selected` on today — and gets it wrong on hover,
 * where the row changes surface and the glyph does not. A mask has no opinion about any of that:
 * the interior is transparent and whatever is behind the row is what is seen. The canvas draws the
 * seams in flat hex per artboard, which is the same picture by the only means a static artboard
 * has.
 *
 * Each mask carries an id built from the Day and the slot, so it is unique in the document without
 * a shared `<defs>` block for the marks to depend on being rendered.
 */

type Glyph = {
  /** Stroked in `currentColor`. Drawn for missing and for partial; the colour is the difference. */
  hollow: React.ReactNode;
  /** The filled silhouette. */
  done: React.ReactNode;
  /**
   * What is cut back out of the silhouette — the bed's seam, the clock's hands, the wheel hubs.
   * Absent on the glyphs that read as themselves filled solid.
   */
  knockout?: React.ReactNode;
};

/* The five requirements ------------------------------------------------------------------------ */

const PLANE =
  "M12 2l1.5 4v3l8.5 5v2l-8.5-2.5V18l2.5 2v1.5L12 20.2 8 21.7V20l2.5-2v-4.5L2 16v-2l8.5-5V6z";

const BED: Glyph = {
  hollow: (
    <>
      <path d="M3 19V9" />
      <path d="M3 13h18v6" />
      <path d="M3 16h18" />
      <rect x="6" y="9" width="5" height="4" />
    </>
  ),
  done: (
    <>
      <path d="M3 13h18v6H3z" fill="currentColor" stroke="currentColor" strokeLinejoin="miter" />
      <rect x="6" y="9" width="5" height="4" fill="currentColor" />
      <path d="M3 19V9" />
    </>
  ),
  knockout: <path d="M4 16h17" />,
};

const CLOCK: Glyph = {
  hollow: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l4 2" />
    </>
  ),
  done: <circle cx="12" cy="12" r="9" fill="currentColor" stroke="currentColor" />,
  knockout: <path d="M12 7v5l4 2" />,
};

const MARQUEE: Glyph = {
  hollow: (
    <>
      <rect x="4" y="3" width="16" height="2.5" />
      <path d="M5.5 5.5V17M18.5 5.5V17" />
      <path d="M8 6v1.9M12 6v1.9M16 6v1.9" />
      <path d="M3 17h18" />
      <path d="M2 20.5h20" />
    </>
  ),
  done: (
    <>
      <rect
        x="4"
        y="3"
        width="16"
        height="2.5"
        fill="currentColor"
        stroke="currentColor"
        strokeLinejoin="miter"
      />
      <path d="M5.5 5.5V17M18.5 5.5V17" />
      <rect x="7.3" y="5.8" width="1.4" height="2.2" fill="currentColor" stroke="currentColor" />
      <rect x="11.3" y="5.8" width="1.4" height="2.2" fill="currentColor" stroke="currentColor" />
      <rect x="15.3" y="5.8" width="1.4" height="2.2" fill="currentColor" stroke="currentColor" />
      <path d="M3 17h18" />
      <path d="M2 20.5h20" />
    </>
  ),
};

const PEOPLE: Glyph = {
  hollow: (
    <>
      <circle cx="9.5" cy="8" r="3.5" />
      <path d="M3 20v-1.5A5.5 5.5 0 0 1 8.5 13h2a5.5 5.5 0 0 1 5.5 5.5V20" />
      <circle cx="17.5" cy="7" r="2.5" />
      <path d="M17 13h1a4 4 0 0 1 4 4v3" />
    </>
  ),
  done: (
    <>
      <circle cx="9.5" cy="8" r="3.5" fill="currentColor" />
      <path
        d="M3 20v-1.5A5.5 5.5 0 0 1 8.5 13h2a5.5 5.5 0 0 1 5.5 5.5V20z"
        fill="currentColor"
        stroke="currentColor"
        strokeLinejoin="miter"
      />
      <circle cx="17.5" cy="7" r="2.5" fill="currentColor" />
      <path
        d="M17 13h1a4 4 0 0 1 4 4v3z"
        fill="currentColor"
        stroke="currentColor"
        strokeLinejoin="miter"
      />
    </>
  ),
};

/* The six travel modes -------------------------------------------------------------------------- */

/**
 * `Record<TravelMode, Glyph>` rather than a lookup with a fallback, so a seventh mode in a
 * migration fails the typecheck here until somebody has drawn it — the same shape `PLACELESS_TITLE`
 * uses in `day-list.ts`.
 */
const MODE: Record<TravelMode, Glyph> = {
  flight: {
    hollow: <path d={PLANE} strokeLinejoin="miter" />,
    done: <path d={PLANE} fill="currentColor" stroke="currentColor" strokeLinejoin="miter" />,
  },
  drive: {
    hollow: (
      <>
        <path d="M2 16V8h12v8" strokeLinejoin="miter" />
        <path d="M14 11h4l3 3v2h-3" strokeLinejoin="miter" />
        <circle cx="7" cy="16" r="2" />
        <circle cx="17.5" cy="16" r="2" />
      </>
    ),
    done: (
      <>
        <path d="M2 16V8h12v8z" fill="currentColor" stroke="currentColor" strokeLinejoin="miter" />
        <path
          d="M14 11h4l3 3v2h-7z"
          fill="currentColor"
          stroke="currentColor"
          strokeLinejoin="miter"
        />
        <circle cx="7" cy="16" r="2" fill="currentColor" />
        <circle cx="17.5" cy="16" r="2" fill="currentColor" />
      </>
    ),
    knockout: (
      <>
        <circle cx="7" cy="16" r="0.7" fill="#000" />
        <circle cx="17.5" cy="16" r="0.7" fill="#000" />
      </>
    ),
  },
  bus: {
    hollow: (
      <>
        <rect x="3" y="3" width="18" height="14" />
        <path d="M3 9h18" />
        <circle cx="7.5" cy="19" r="1.8" />
        <circle cx="16.5" cy="19" r="1.8" />
      </>
    ),
    done: (
      <>
        <rect
          x="3"
          y="3"
          width="18"
          height="14"
          fill="currentColor"
          stroke="currentColor"
          strokeLinejoin="miter"
        />
        <circle cx="7.5" cy="19" r="1.8" fill="currentColor" />
        <circle cx="16.5" cy="19" r="1.8" fill="currentColor" />
      </>
    ),
    knockout: <path d="M4 9h16" />,
  },
  train: {
    hollow: (
      <>
        <rect x="5" y="3" width="14" height="13" />
        <path d="M5 9h14" />
        <path d="M6 16l-2 5M18 16l2 5" />
      </>
    ),
    done: (
      <>
        <rect
          x="5"
          y="3"
          width="14"
          height="13"
          fill="currentColor"
          stroke="currentColor"
          strokeLinejoin="miter"
        />
        <path d="M6 16l-2 5M18 16l2 5" />
      </>
    ),
    knockout: <path d="M6 9h12" />,
  },
  ferry: {
    hollow: (
      <>
        <path d="M3 15h18l-2.5 5H5.5z" strokeLinejoin="miter" />
        <path d="M8 15V9h8v6" />
        <path d="M12 5v4" />
      </>
    ),
    done: (
      <>
        <path
          d="M3 15h18l-2.5 5H5.5z"
          fill="currentColor"
          stroke="currentColor"
          strokeLinejoin="miter"
        />
        <path d="M8 15V9h8v6z" fill="currentColor" stroke="currentColor" strokeLinejoin="miter" />
        <path d="M12 5v4" />
      </>
    ),
  },
  other: {
    hollow: (
      <>
        <circle cx="5" cy="6" r="2.5" />
        <circle cx="19" cy="18" r="2.5" />
        <path d="M5 8.5V14a4 4 0 0 0 4 4h7.5" />
      </>
    ),
    done: (
      <>
        <circle cx="5" cy="6" r="2.5" fill="currentColor" />
        <circle cx="19" cy="18" r="2.5" fill="currentColor" />
        <path d="M5 8.5V14a4 4 0 0 0 4 4h7.5" />
      </>
    ),
  },
};

/**
 * A requirement that is not travel draws one shape whatever the Day is. Travel draws its record's
 * own mode, and a Day with no Travel record has no mode to read — so the missing state is the
 * plane, which is `travel.mode`'s own `default 'flight'` rather than a fallback invented here.
 */
const GLYPH: Record<Exclude<Requirement, "travel">, Glyph> = {
  accommodation: BED,
  schedule: CLOCK,
  venue: MARQUEE,
  assigned: PEOPLE,
};

/**
 * How a requirement is named in the sheet and in the legend. `assigned` is `CONTEXT.md`'s word rather
 * than "who is on what", the same choice `readinessSentence` makes and for the same reason: it
 * survives being put in a column. Moved here from `readiness-sheet.tsx` by M3-15 so the legend,
 * which is server-rendered, can read it: a value exported from a `"use client"` module reaches a
 * Server Component as a client reference, not as the object.
 */
export const REQUIREMENT_LABEL: Record<Requirement, string> = {
  travel: "Travel",
  accommodation: "Hotel",
  schedule: "Schedule",
  venue: "Venue",
  assigned: "Assigned",
};

/** Exported so the sheet's rows are tinted by the same table the marks are (M2-51). */
export const TONE: Record<ReadinessState, string> = {
  missing: "text-faint",
  partial: "text-unresolved",
  done: "text-green",
};

/** 14px, which is what the artboard ships. The slot is 14px whether or not anything is in it. */
const SIZE = 14;

/**
 * One mark, named by its requirement (M2-51).
 *
 * The cluster drew these inline until the sheet needed the same five glyphs a size up, and two
 * copies of "which glyph is a travel slot" is one more than this app should have — the travel
 * slot's fallback to `flight` is a claim about `travel.mode`'s own default and belongs in exactly
 * one place.
 */
export function ReadinessMark({
  requirement,
  state,
  mode,
  size = SIZE,
  id,
}: {
  requirement: Requirement;
  state: ReadinessState;
  mode: TravelMode | null;
  size?: number;
  id: string;
}) {
  return (
    <Mark
      glyph={requirement === "travel" ? MODE[mode ?? "flight"] : GLYPH[requirement]}
      state={state}
      size={size}
      id={id}
    />
  );
}

function Mark({
  glyph,
  state,
  size = SIZE,
  id,
}: {
  glyph: Glyph;
  state: ReadinessState;
  size?: number;
  id: string;
}) {
  const masked = state === "done" && glyph.knockout !== undefined;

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
      className={TONE[state]}
    >
      {masked && (
        <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          {/*
           * White is kept, black is cut. The rect is the whole glyph; the knockout takes the seam
           * back out of it, and what shows through is the row underneath.
           *
           * **`stroke="none"` is load-bearing and its absence is invisible.** Without it the rect
           * inherits `currentColor` and `strokeWidth={2}` from the `<svg>` above, which paints a
           * one-unit border of the mask in the glyph's own colour — a luminance mask, so that band
           * comes out part-transparent rather than white. Measured: a full-bleed square masked
           * this way renders `79,98,62` in the corner against `127,156,90` in the middle, and with
           * the attribute the two are equal. No glyph in this file paints inside that border today
           * — the shipped marks are pixel-identical either way — so this costs nothing now and
           * saves the next one traced to the edge from coming back with a dimmed outline and no
           * cause to find. PR #78's review found it.
           */}
          <rect x="0" y="0" width="24" height="24" fill="#fff" stroke="none" />
          <g fill="none" stroke="#000" strokeWidth={2} strokeLinecap="square">
            {glyph.knockout}
          </g>
        </mask>
      )}
      <g mask={masked ? `url(#${id})` : undefined}>
        {state === "done" ? glyph.done : glyph.hollow}
      </g>
    </svg>
  );
}

/**
 * The trailing cluster: five slots on a tour and three on a trip (`REQUIREMENTS_OF`), 14px
 * each, 6px apart, right edge on the gutter.
 *
 * 94px of the row, which is what it costs the venue name — the artboard measures
 * `Alder Creek Estate Winery` as about the longest that still fits beside it. What it buys is a
 * column of glyphs running dead straight down every row, which is the only reason a gap is
 * findable without reading each row in turn. An empty slot is a 14px box with nothing in it rather
 * than a missing element, and that is the whole of what keeps the column straight.
 *
 * `print:hidden`, on the changed dot's argument: a printed tour list has no reader who can act on
 * a gap.
 *
 * **It says nothing out loud, which is a change M2-51 made and not the state M2-44 shipped.** The
 * sr-only sentence used to live here, because the cluster was the only thing there was; it is now
 * inside a button, and a button's own contents ARE its accessible name. Left here it would be that
 * name, and then a Day with no gaps would have a nameless button on it — `readinessSentence`
 * returns null for exactly that Day. So the sentence moved to `ReadinessTrigger`, which can say
 * both halves and always has something to say.
 */
export function ReadinessCluster({ slots, dayId }: { slots: ReadinessSlot[]; dayId: string }) {
  return (
    <span aria-hidden className="flex shrink-0 items-center gap-1.5 print:hidden">
      {slots.map((slot) => (
        <span key={slot.requirement} className="flex size-3.5 shrink-0 items-center justify-center">
          {slot.state !== null && (
            <ReadinessMark
              requirement={slot.requirement}
              state={slot.state}
              mode={slot.mode}
              id={`ko-${dayId}-${slot.requirement}`}
            />
          )}
        </span>
      ))}
    </span>
  );
}

/**
 * What the marks mean, folded under the Day list for a reader who has them (M3-15).
 *
 * Raised in a walkthrough on 2026-12-11: five glyphs in three colours with nothing saying what any
 * of them is, or that the cluster opens the sheet. A `<details>` rather than a one-time hint, so it
 * needs no stored state to remember being dismissed and is still there the second time somebody
 * wonders; closed by default, so the rows keep the screen. The glyphs are the marks themselves at
 * the row's own size, drawn hollow in `faint` for the key and then once per state. Travel is drawn
 * once per mode, from `MODE`'s own keys, because a row draws its travel mark as the way the party
 * travels and a key showing only the plane would not explain a van (PR #114's review).
 *
 * `print:hidden`, on the cluster's own argument: the printed list carries no marks to explain.
 */
const TRAVEL_MODES = Object.keys(MODE) as TravelMode[];

export function ReadinessLegend({ kind }: { kind: TourKind }) {
  const states: { state: ReadinessState; label: string }[] = [
    { state: "done", label: "Done" },
    { state: "partial", label: "Half done" },
    { state: "missing", label: "Missing" },
  ];

  return (
    <details className="px-gutter py-4 print:hidden">
      <summary className="font-label border-rule text-blue text-12 tracking-16 inline-block cursor-pointer list-none border px-2 py-1 font-medium uppercase [&::-webkit-details-marker]:hidden">
        What the marks mean
      </summary>

      <div className="text-ink-soft text-14 mt-3 flex flex-col gap-3">
        <ul className="flex flex-wrap gap-x-4 gap-y-2">
          {/* Only the slots this Tour's rows draw: a trip's legend explains three (M3-23). */}
          {REQUIREMENTS_OF[kind].map((requirement) => (
            <li key={requirement} className="flex items-center gap-1.5">
              {(requirement === "travel" ? TRAVEL_MODES : [null]).map((mode) => (
                <ReadinessMark
                  key={mode ?? "none"}
                  requirement={requirement}
                  state="missing"
                  mode={mode}
                  id={`ko-legend-${requirement}-${mode ?? "none"}`}
                />
              ))}
              {REQUIREMENT_LABEL[requirement]}
            </li>
          ))}
        </ul>
        <ul className="flex flex-wrap gap-x-4 gap-y-2">
          {states.map(({ state, label }) => (
            <li key={label} className="flex items-center gap-1.5">
              {/* The example glyph is one this Tour's rows draw: a trip has no schedule slot. */}
              <ReadinessMark
                requirement={kind === "trip" ? "accommodation" : "schedule"}
                state={state}
                mode={null}
                id={`ko-legend-state-${state}`}
              />
              {label}
            </li>
          ))}
        </ul>
        <p className="text-dim text-13 text-pretty">
          No mark means it doesn&rsquo;t apply to that day. Tap a row&rsquo;s marks to see what is
          missing.
        </p>
      </div>
    </details>
  );
}
