import type { DayType } from "@/lib/supabase/types";
import { DAY_TYPES } from "@/lib/supabase/types";

/**
 * The two-column shell every signed-out screen sits in (M1c-01), lifted from
 * `design/SignIn.dc.html`.
 *
 * The left half is fixed: wordmark, promise, the day-type key, one line about what the app is
 * for. The right half is whatever the route is — the sign-in form, or the answer an account that
 * is not on a Tour gets. Both belong to the same moment, so they share a frame rather than each
 * drawing their own.
 *
 * The artboard is the 1280×800 desktop state. Below `md` the two halves stack and the headline
 * steps down the ramp: nothing new is invented, but the phone layout is a decision this file
 * made rather than one the design handed over.
 */

const DAY_TYPE_SWATCHES: Record<DayType, { label: string; className: string }> = {
  show: { label: "Show", className: "bg-day-show" },
  travel: { label: "Travel", className: "bg-day-travel" },
  off: { label: "Off", className: "bg-day-off" },
  press: { label: "Press", className: "bg-day-press" },
  // Abbreviated on the artboard, where five labels share a row 46px wide apiece.
  rehearsal: { label: "Rehrs", className: "bg-day-rehearsal" },
};

export default function AuthLayout({ children }: LayoutProps<"/auth">) {
  return (
    <div className="grid flex-1 grid-cols-1 md:grid-cols-2">
      <aside className="bg-card border-rule px-gutter flex flex-col justify-between gap-10 border-b py-10 md:border-r md:border-b-0 md:px-14 md:py-16">
        <span className="font-label text-blue text-18 tracking-28 font-bold uppercase">
          Mister Tour
        </span>

        <div className="flex flex-col gap-7">
          <h1 className="font-label text-40 leading-flush md:text-62 font-bold text-balance uppercase">
            Every day of the tour, in one place.
          </h1>

          <div className="bg-panel border-rule flex gap-2 border px-6 py-5.5">
            {DAY_TYPES.map((dayType) => {
              const swatch = DAY_TYPE_SWATCHES[dayType];

              return (
                // 46px columns with `min-w-0`, so a label wider than its swatch runs into the
                // gap the way the artboard draws it rather than widening the column and pushing
                // every swatch after it out of true.
                <div key={dayType} className="flex w-11.5 min-w-0 flex-col gap-2.5">
                  <span aria-hidden className={`h-6.5 w-full ${swatch.className}`} />
                  <span className="font-label text-dim text-11 tracking-14 whitespace-nowrap uppercase">
                    {swatch.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <p className="text-dim text-14 max-w-95 text-pretty">
          Day sheets, schedules, venues and accommodation for the whole touring party — readable in
          a venue with no signal.
        </p>
      </aside>

      <main className="px-gutter flex flex-col justify-center gap-8 py-10 md:px-22 md:py-16">
        {children}
      </main>
    </div>
  );
}
