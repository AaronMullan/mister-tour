import Link from "next/link";

import { PanelButton } from "@/components/panel-button";
import type { TourKind } from "@/lib/supabase/types";
import { dateRangeLabel } from "@/lib/tour/dates";
import { TOUR_LABEL, TOUR_WORD } from "@/lib/tour/kind";

import { signOut } from "./auth/actions";
import { PersonIcon } from "./icons";
import { chooseTour } from "./tour-actions";

export type MenuTour = {
  id: string;
  name: string;
  kind: TourKind;
  starts_on: string | null;
  ends_on: string | null;
  act: { name: string } | null;
};

const MENU_ID = "account-menu";

/**
 * The person icon in the Tour header, and what it opens (M3-13): who is signed in, the Tour these
 * screens are on and the others they could be, the Sources inbox, and sign-out.
 *
 * **A native `popover`, not a client component.** `popovertarget` on the button gives the menu
 * light dismiss, Escape and the top layer with no script, the same argument the Tour view's
 * `<details>` switcher (M2-55) made before it moved in here; the two forms inside reach the server,
 * which is what a form already is. Driven on `next dev` in Chrome: a real Escape and a click on the
 * page outside each closed it, and at 1420px and in a 390px `window.open` popup its right edge sat
 * on the icon's (1046.5 and 372).
 *
 * **Nothing on the panel may set `display`.** The UA hides a closed popover with `display: none`,
 * and an author class beats it: measured by adding `flex` to the closed panel, which then read
 * `display: flex` at 358px tall. The layout lives on the `div` inside.
 *
 * **The panel scrolls itself**, capped at the viewport less the header, because it is fixed and
 * lists every Tour: page scroll does not move it (PR #126's review). Measured with six extra Tours
 * in a 390×607 popup: the panel ran 60–595px over 714px of content, and scrolled to its end put
 * Sign out at 582.
 *
 * **Keyed on the Tour by `TourHeader`**, so choosing one closes the menu — the Tour view's old
 * switcher stayed open offering the Tour just left until it was keyed the same way. Driven on
 * `next dev` with a second Tour on the local stack: choosing it from `/people` redrew that screen on
 * the chosen Tour with the menu closed.
 *
 * **Sign-out sits behind a second press, and a demo visitor gets none.** This screen is read at a
 * load-in, often with no signal (docs/adr/0004): signing out there also purges the Tour the offline
 * worker stored (`offline-cache.tsx`, "Signing out"), and getting back in needs a signal and an
 * inbox. So the first press only says that. A visitor's anonymous account is the only key to their
 * Sandbox, so signing out loses it for good; they are told to close the tab instead, which is the
 * ending the start screen describes.
 */
export function AccountMenu({
  name,
  current,
  others,
  sources,
  sandbox,
}: {
  /** The signed-in Person's name, or null when it did not come back. */
  name: string | null;
  current: MenuTour | null;
  others: MenuTour[];
  /** Whether to offer the Sources inbox — not to a member, for whom it is a page saying no. */
  sources: boolean;
  /** Whether the reader is a demo visitor in a Sandbox. */
  sandbox: boolean;
}) {
  return (
    <>
      <button
        type="button"
        popoverTarget={MENU_ID}
        aria-label="Account"
        className="border-rule text-blue hover:text-blue-bright touch-target flex h-8 w-8 cursor-pointer items-center justify-center border"
      >
        <PersonIcon size={16} />
      </button>

      <div
        id={MENU_ID}
        popover="auto"
        aria-label="Account"
        className="border-rule bg-panel text-ink inset-auto top-15 right-[max(1.125rem,calc((100vw-42rem)/2+1.125rem))] m-0 max-h-[calc(100dvh-4.5rem)] w-80 max-w-[calc(100vw-2.25rem)] overflow-y-auto border p-0 shadow-lg"
      >
        <div className="flex flex-col">
          <Section>
            <Label>{sandbox ? "Demo visitor" : "Signed in as"}</Label>
            {!sandbox && name && <p className="text-15 font-semibold">{name}</p>}
          </Section>

          {current && (
            <Section>
              <Label>{TOUR_LABEL[current.kind]}</Label>
              <TourLines tour={current} />
              {others.length > 0 && (
                <ul
                  aria-label={`Switch ${switchWord(current, others)}`}
                  className="border-rule-soft mt-2 flex flex-col border-t"
                >
                  {others.map((other) => (
                    <li key={other.id} className="border-rule-soft border-b">
                      <form action={chooseTour}>
                        <input type="hidden" name="tour_id" value={other.id} />
                        <button
                          type="submit"
                          className="min-h-touch text-ink-soft hover:text-ink flex w-full cursor-pointer flex-col justify-center py-1.5 text-left"
                        >
                          <span className="font-label text-blue text-11 tracking-16 uppercase">
                            Switch to
                          </span>
                          <TourLines tour={other} />
                        </button>
                      </form>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          )}

          {sources && (
            <Link
              href="/sources"
              className="border-rule-soft px-gutter min-h-touch text-blue hover:text-blue-bright text-15 flex items-center border-b"
            >
              Every source on this {current ? TOUR_WORD[current.kind] : "tour"}
            </Link>
          )}

          <div className="px-gutter py-3">
            {sandbox ? (
              <p className="text-dim text-13 text-pretty">
                There is no sign-out in the demo: this browser is the only key to your copy. Close
                the tab when you are done and it is deleted on schedule.
              </p>
            ) : (
              <details>
                <summary className="min-h-touch text-dim hover:text-ink-soft text-15 flex cursor-pointer list-none items-center [&::-webkit-details-marker]:hidden">
                  Sign out…
                </summary>
                <p className="text-dim text-13 mb-3 text-pretty">
                  This also removes the {current ? TOUR_WORD[current.kind] : "tour"} saved on this
                  device for offline, and getting back in needs a signal and your email.
                </p>
                <form action={signOut}>
                  <PanelButton type="submit" tone="dim">
                    Sign out
                  </PanelButton>
                </form>
              </details>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * What the switch list holds: `tour`, `trip`, or `tour or trip` when a reader is on both kinds.
 * Each entry's own lines carry its name, so the word only has to not be wrong about any of them.
 */
function switchWord(current: MenuTour, others: MenuTour[]): string {
  const kinds = new Set([current, ...others].map((tour) => tour.kind));

  return kinds.size > 1 ? "tour or trip" : TOUR_WORD[current.kind];
}

function Section({ children }: { children: React.ReactNode }) {
  return (
    <div className="border-rule-soft px-gutter flex flex-col gap-1 border-b py-3">{children}</div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return (
    <span className="font-label text-dim text-11 tracking-16 font-semibold uppercase">
      {children}
    </span>
  );
}

function TourLines({ tour }: { tour: MenuTour }) {
  const facts = [tour.act?.name, dateRangeLabel(tour.starts_on, tour.ends_on)].filter(Boolean);

  return (
    <>
      <span className="text-15 font-semibold">{tour.name}</span>
      {facts.length > 0 && <span className="text-dim text-13">{facts.join(" · ")}</span>}
    </>
  );
}
