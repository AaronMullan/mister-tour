"use client";

import Link from "next/link";

import { useOffline } from "@/app/offline-cache";

/**
 * The Day Sheet's EDIT control (M1d-05, findings 4 and 6).
 *
 * A client component for one reason: whether this page can reach the network is known only on the
 * device. The server rendered this markup — or, offline, `public/sw.js` replayed a copy of it that
 * a server rendered days ago — and neither knows anything about the connection the phone has now.
 *
 * **It is not drawn at all when a write cannot work.** M1d-04's walk found the sheet offering EDIT
 * directly beneath a bar reading "Nothing can be changed until you're back". Tapping it landed on
 * NO SIGNAL, whose only control goes to `/`, so the Day being read was gone and had to be found
 * again from the list: three taps back to where you already were, in the exact situation the cache
 * exists for. A door that cannot open should not be drawn.
 *
 * That the editor cannot be opened offline is now true rather than assumed. M1d-04 and the first
 * draft of this comment both said the route is "one the crawl deliberately never caches", which is
 * true of `warm()` and was the wrong thing to lean on: `fromNetworkFirst` stored every successful
 * navigation, so a reload of the editor put it in the page cache and offline it came back — form
 * and all — under a bar saying nothing could be changed. `NEVER_STORED` in `public/sw.js` now
 * enforces what that sentence claimed, for this route and for the two M2 screens that write.
 *
 * `useOffline()` is the banner's own condition rather than a second opinion, so the two cannot
 * disagree — which is the whole failure being fixed. It starts false, so on a cached page this is
 * briefly visible before it goes; that window ends in a tap landing on NO SIGNAL, which is exactly
 * the old behaviour and no worse. The length of it is written out where the hook is defined.
 *
 * **This is not an authorization check and must not be mistaken for one.** Whether this reader may
 * write the Day is `public.can_admin_day`'s answer, asked before `editHref` is passed in at all,
 * asked again by the editor route, and asked a third time by Postgres on every write (ADR 0002).
 * This decides only whether the network is worth attempting.
 */
export function EditLink({ href }: { href: string }) {
  const offline = useOffline();

  if (offline) return null;

  return (
    <Link
      href={href}
      /*
       * `touch-target` grows the thumb area to 44px and leaves the 42×27 chip exactly where it is.
       * The size is drawn nowhere — the phone artboard has no edit control at all, so M1c-07
       * invented it — but the artboard keeps a 44px box ten times on
       * its schedule rows and twice more on the footer action bar this screen does not render, and
       * this was the one interactive thing on it ignoring that. Not `PanelButton`, which is a 44px-tall
       * `<button>`: this is a navigation, and giving the top bar a 44px box would push the bar past
       * the 42px the drawing gives it to fix a hit target that was never about the bar's height.
       */
      /*
       * The bordered-control hover from `globals.css` (M2-16): border to `blue`, label one ink step
       * to `blue-bright`. Written out here rather than inherited, because `text-blue` is a utility
       * and a utility beats the base layer's `a:hover` whatever the state — the same thing
       * `src/app/day-row.tsx` records about its own row. This chip and the wordmark beside it were
       * both pinned at `--color-blue` through hover for exactly that reason.
       */
      className="font-label border-rule text-blue hover:border-blue hover:text-blue-bright text-11 tracking-16 touch-target ml-auto border px-2 py-1 uppercase print:hidden"
    >
      Edit
    </Link>
  );
}
