import Link from "next/link";

/**
 * What a navigation gets when there is no connection and no cached copy of what was asked for
 * (M1d-01). `public/sw.js` serves it as the last answer in `fromNetworkFirst`.
 *
 * **It is not precached, and this comment said it was until M1d-04.** `install` in that file only
 * calls `skipWaiting()`; this page is fetched by `warm()` and by nothing else. M1d-03 corrected the
 * same word where `PRECACHE_PATHS` is declared and it survived here, one file over — which is the
 * whole argument for reading the diff rather than the sentence next to it.
 *
 * The consequence is not academic: a signed-out crawl never reaches this page at all, because
 * `warm()` gives up when `/` comes back a redirect. And it could not reach it even if it tried,
 * because the route is inside `src/proxy.ts`'s gate — the matcher exempts root files by extension
 * and this one has none, so a signed-out GET is a 307 to the sign-in form. M1d-04 measured that
 * and used it to answer "should `install` precache the shell?" with no.
 *
 * It is a route rather than a string inside the worker because it is a screen, and every other
 * screen in the app is drawn out of the tokens in `src/app/globals.css`. An offline page built
 * from inline hex in a service worker would be the one thing in the app that goes stale when the
 * palette moves, and it would go stale invisibly — nobody looks at it on purpose.
 *
 * It queries nothing, which is what lets the worker keep it beside the build's assets and not
 * throw it away when the reader changes. **That is not the same as holding no data**, and an
 * earlier version of this comment claimed it did. Every page in this app renders the root layout,
 * and the root layout serialises the signed-in account's id into its markup for the offline cache
 * — so a stored copy of this page names whoever was signed in when it was stored, exactly like a
 * Day Sheet does. Nothing on screen comes from that id, so there is no reading of one account's
 * answer by another; what it *would* have done, before `public/sw.js` learned to distinguish a
 * cached document from a live one, is far worse than a leak — a stale copy of this page told the
 * worker the wrong reader had arrived and had it delete the right reader's entire tour, offline,
 * at the moment this page is the one thing they can see. See `servedFrom` in that file.
 *
 * Reached online it is an ordinary page, and `src/proxy.ts` treats it as one — a signed-out
 * request for it goes to the sign-in form like any other. That is correct and it does not affect
 * the offline case, which never reaches the proxy at all.
 */

export const metadata = {
  title: "Offline · Mister Tour",
};

export default function OfflinePage() {
  return (
    <main className="px-gutter mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-5 py-12">
      <h1 className="font-label text-34 tracking-4 font-bold uppercase">No signal</h1>
      <p className="text-dim text-15 text-pretty">
        This page hasn&rsquo;t been saved to this phone, so there is nothing here to read until
        you&rsquo;re back on a connection.
      </p>
      <p className="text-dim text-14 text-pretty">
        The days you opened while you had signal are still here, and so is the tour list.
      </p>
      <p className="pt-2">
        <Link href="/" className="font-label text-15 tracking-16 touch-target uppercase">
          Back to the tour
        </Link>
      </p>
    </main>
  );
}
