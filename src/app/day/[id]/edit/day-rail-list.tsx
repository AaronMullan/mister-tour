"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * The editor's list of Days, scrolled so the one being edited is visible (M1d-05, finding 2).
 *
 * Below `md` the rail is a horizontal strip: `flex overflow-x-auto`, 393px of box holding about
 * 1589px of Days, correctly scrolling inside itself. What it never did was start anywhere useful.
 * M1d-04's walk opened the editor for 2 Sep at 393px and found the selected item's box beginning at
 * x=365 of a 393px viewport — hard against the right edge, effectively off screen. The screen whose
 * job is to tell you which Day you are changing did not show it until you swiped.
 *
 * Only the `<ol>` is a client component. The rows stay server-rendered and arrive as `children`, so
 * nothing about the Days — their titles, types or dates — is shipped as client code to get this.
 *
 * **`scrollLeft` rather than `scrollIntoView`.** `scrollIntoView` walks every scrollable ancestor,
 * so on a short viewport it also scrolls the document to bring the rail into view — moving the page
 * out from under a reader who has not touched it yet. Assigning `scrollLeft` cannot affect anything
 * but this element.
 *
 * **And it is deliberately inert above `md`,** where the rail becomes `md:flex-col
 * md:overflow-visible` and there is nothing to scroll: the guard is measured (`scrollWidth` against
 * `clientWidth`) rather than a media query in JavaScript, so it answers the question the scroll
 * actually depends on and cannot drift from the class list above it.
 *
 * Instant, not smooth. This runs on load, and a rail that animates sideways on arrival reads as the
 * page still settling rather than as an answer to where you are.
 *
 * **What this does not avoid: the rail is painted at 0 and then corrected.** An effect runs after
 * paint, so the first frame shows the strip at its start — about 180px from where it lands at
 * 393px. `useLayoutEffect` is the usual answer and would not help here, because the frame in
 * question is the server-rendered HTML painting before hydration has run at all; both hooks are
 * downstream of it. Removing the jump properly means expressing a scroll offset in the markup,
 * which HTML has no way to say. Left as it is, and written down rather than discovered.
 */
export function DayRailList({ children, currentId }: { children: ReactNode; currentId: string }) {
  const rail = useRef<HTMLOListElement>(null);

  /**
   * Whether this Day has been centred yet. Reset below whenever the Day changes.
   *
   * It is what keeps the resize handler from fighting the reader: the rail is re-centred only when
   * it has never been positioned for the Day on screen, so rotating a phone that was too wide to
   * scroll finally centres it, while a resize after somebody has swiped the strip leaves their
   * scroll position alone.
   */
  const centred = useRef(false);

  /*
   * Keyed on the Day being edited rather than `[]`.
   *
   * An earlier version of this comment justified that by saying a route change re-renders this
   * component in place rather than remounting it. **That is not what Next 16.3.1 does** — review
   * caught it and `node_modules/next/dist/client/components/layout-router.js` settles it: the
   * segment subtree is rendered under `key={createRouterCacheKey(segment)}`, which for a dynamic
   * segment is `` `id|<value>|d` ``, so changing the Day changes the key and React unmounts and
   * remounts everything below `[id]`. A `[]` effect would in fact have run.
   *
   * The dependency stays, because it is correct either way and does not depend on knowing which:
   * remount or re-render, the rail is repositioned exactly when the Day it points at changes. The
   * measurement that was quoted for this — navigating between Days and watching it reposition —
   * cannot tell the two mechanisms apart, which is why the claim outran it.
   */
  useEffect(() => {
    centred.current = false;

    const list = rail.current;
    if (!list) return;

    const centre = () => {
      // Below `md` only, and asked as a measurement rather than as a media query in JavaScript, so
      // it answers the question the scroll actually depends on and cannot drift from the classes.
      if (list.scrollWidth <= list.clientWidth) return;
      if (centred.current) return;

      const current = list.querySelector('[aria-current="page"]');
      const item = current?.closest("li") ?? current;
      if (!item) return;

      /*
       * Measured off bounding rectangles rather than `offsetLeft`, which is relative to whatever
       * the nearest positioned ancestor happens to be — today that is not this list, and a
       * `relative` added to any wrapper above would silently change the arithmetic.
       */
      const listBox = list.getBoundingClientRect();
      const itemBox = item.getBoundingClientRect();

      // The browser clamps to the scrollable range, so the first and last Days simply sit at their
      // end of the strip rather than being centred against empty space.
      list.scrollLeft += itemBox.left - listBox.left - (listBox.width - itemBox.width) / 2;
      centred.current = true;
    };

    centre();

    /*
     * And again on resize, because the guard above is width-dependent and the width changes without
     * this component remounting. A phone in landscape is 852–932 CSS px, which is past `md`, so the
     * editor opened in landscape returns early — and rotating to portrait would otherwise leave the
     * rail at 0, which is exactly the failure this component exists to fix, reachable by a turn of
     * the wrist.
     */
    window.addEventListener("resize", centre);
    return () => window.removeEventListener("resize", centre);
  }, [currentId]);

  return (
    <ol ref={rail} className="flex overflow-x-auto md:flex-col md:overflow-visible">
      {children}
    </ol>
  );
}
