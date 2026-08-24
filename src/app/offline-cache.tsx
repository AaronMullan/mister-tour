"use client";

import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

/**
 * The app's half of the read cache (M1d-01): it registers `public/sw.js`, tells it who is reading,
 * asks it to pull the Tour down, and says on screen when what you are looking at came off the
 * phone rather than off the network.
 *
 * Read `public/sw.js` first — the decisions live there, and this file is the part of them that has
 * to happen in a page.
 */

/** What `public/sw.js` reports about the navigation this page arrived on. */
type Served = {
  url: string;
  cached: boolean;
  savedAt: string | null;
  /** The `/offline` page, which says NO SIGNAL itself and does not want a bar saying it again. */
  fallback: boolean;
} | null;

/**
 * Whether a write would reach the server right now, as far as anything on this device can tell.
 *
 * This is **the banner's own condition, not a second opinion** — that is the whole point of it
 * being one value. The bar that says "Nothing can be changed until you're back" and any control
 * that would attempt a change have to agree, or the screen contradicts itself; M1d-04's finding 6
 * was exactly that disagreement, with the Day Sheet offering EDIT underneath the sentence saying
 * nothing could be edited.
 *
 * Two ways it becomes true, and they are different situations (see `OfflineNotice`): the worker
 * served this very page out of the cache, or `navigator.onLine` has gone false on a page that came
 * off the network. Neither is complete on its own and both are believed.
 *
 * **What it is not.** It is not a permission check and must never be read as one — a reader who is
 * online still has to satisfy `can_admin_day` and RLS, which is settled in Postgres per query
 * (docs/adr/0002). It only answers whether the network is worth attempting.
 *
 * **And it starts false**, so a control that hides on it is briefly visible before it disappears.
 * How briefly depends on which half answers. `dropped` lands on the first effect flush after
 * hydration, so a reader who is plainly offline loses the control almost at once. `stale` is the
 * slow one — `register()`, then `serviceWorker.ready`, then a `MessageChannel` round trip that
 * `ask()` gives up on after a full second — and that is the path the captive-portal case takes,
 * where `onLine` lies and `stale` is the only true answer. So the window is milliseconds usually
 * and up to a second in the case this is most needed.
 *
 * Worth stating rather than engineering away: what it leaves is the failure that already existed,
 * on a smaller window, and the alternative is the server guessing at a connection it cannot see.
 */
const OfflineContext = createContext(false);

export function useOffline() {
  return useContext(OfflineContext);
}

type OfflineCacheProps = {
  /** The app, so anything inside it can read `useOffline()`. Stays server-rendered. */
  children: ReactNode;
  /**
   * The signed-in account's id, or `null` for signed out, or `undefined` for "the auth check
   * itself failed and nobody knows".
   *
   * Three states rather than two, and the third is not defensive padding. The worker drops the
   * whole page cache when this changes, because every page in it was rendered through RLS for one
   * account (docs/adr/0002) — so `null` where there was an id has to mean "somebody signed out",
   * and must not also mean "Supabase was unreachable for a moment". Collapsing them wipes the tour
   * off a phone at the exact moment its connection is worst, which is the moment the cache exists
   * for.
   */
  viewer: string | null | undefined;
};

export function OfflineCache({ viewer, children }: OfflineCacheProps) {
  const pathname = usePathname();
  const served = useServiceWorker(viewer, pathname);
  const dropped = useDropped();

  /*
   * The worker's answer describes the document, so it stops being about this screen the moment a
   * client-side navigation changes what is on it. After that only the connection is still known.
   */
  const stale =
    served !== null && served.cached && !served.fallback && pathOf(served.url) === pathname;
  const savedAt = stale && served.savedAt !== null ? new Date(served.savedAt) : null;

  /*
   * STALE AND OFFLINE ARE TWO DIFFERENT FACTS, and the first draft of M1d-05 conflated them.
   *
   * `stale` says the bytes on screen came out of the cache. That never becomes untrue while the
   * page is open — the copy is still the copy — and it is deliberately not re-asked, because the
   * worker's answer is about the document, not about the network.
   *
   * Whether a *write* can reach the server is a different question, and it changes underneath a
   * page that is standing still. Reading them as one value meant EDIT stayed hidden after the
   * signal came back: an admin reads a cached sheet in the venue, walks out to the car park, the
   * app notices (the `rewarm` listener fires on exactly that event) — and the control was still
   * gone until a full document load, which in a standalone PWA has no button. That was a
   * regression against the behaviour before the fix, caught in review.
   *
   * So a recovery is remembered. Once `online` has fired, the link is known to have come back and
   * `stale` stops implying anything about it. A captive portal never fires that event — `onLine`
   * was true throughout — so `stale` still carries the answer in the case it was believed for.
   */
  const recovered = useRecovered();
  const offline = dropped || (stale && !recovered);

  return (
    <OfflineContext.Provider value={offline}>
      <OfflineNotice stale={stale} offline={offline} savedAt={savedAt} />
      {children}
    </OfflineContext.Provider>
  );
}

/**
 * Whether the browser says the link is down.
 *
 * Lifted out of `OfflineNotice` in M1d-05 so the banner and `useOffline()` cannot drift apart.
 * `navigator.onLine` is half an answer on its own — it reports link state, so venue wifi behind a
 * captive portal reads as online — which is why `stale` is believed alongside it rather than
 * instead of it.
 */
function useDropped() {
  const [dropped, setDropped] = useState(false);

  useEffect(() => {
    const update = () => setDropped(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  return dropped;
}

/**
 * Whether the connection has been seen to come back since this document loaded.
 *
 * One way only, and that is the point rather than a simplification: `offline` going false again is
 * what `dropped` is for. This answers the narrower question of whether a page that was served out
 * of the cache is still evidence about the network, and once the browser has fired `online` it is
 * not — the fetch that failed happened before a connection the device has since had.
 */
function useRecovered() {
  const [recovered, setRecovered] = useState(false);

  useEffect(() => {
    const onOnline = () => setRecovered(true);
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  return recovered;
}

/**
 * Register, identify, warm — and find out what the worker did for this page.
 *
 * Production only, and that is not a convenience. In development Turbopack serves `/_next/static/`
 * under URLs that keep their name while their contents change, so the worker's cache-first rule —
 * which is correct against a real build, where those names are content hashes — would pin the app
 * to whatever the first load happened to compile and make every subsequent edit invisible. The
 * Next.js offline guide says the same in one line: dev mode is not a reliable reference for this,
 * test it with `next build && next start`.
 *
 * The other half of that is the cleanup. `next start` and `next dev` both answer on the same
 * origin, so a worker installed by a production build would stay registered and keep controlling
 * the dev server afterwards — an hour of "my edit does nothing" with nothing in the terminal to
 * explain it. So a development build actively unregisters whatever it finds and deletes the caches
 * on its way past, which closes that trap in code rather than in a note somebody has to read.
 */
function useServiceWorker(viewer: string | null | undefined, pathname: string) {
  const [served, setServed] = useState<Served>(null);

  /**
   * Whether the effect below has already run in this document.
   *
   * Not a guard against running twice — it is allowed to, and M1d-06 turned on the fact that it
   * does. It is how the run can tell a `viewer` that *arrived* with the document from one that
   * *changed* underneath it, which are two different claims about who is signed in. The comment on
   * the `viewer` message below says why that distinction is the whole of this.
   */
  const hasRunHere = useRef(false);

  /* Register, ask what this page was served from, and say who is reading. Again if `viewer` moves. */
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    if (process.env.NODE_ENV !== "production") {
      void (async () => {
        for (const registration of await navigator.serviceWorker.getRegistrations()) {
          await registration.unregister();
        }
        if ("caches" in window) {
          for (const name of await caches.keys()) {
            if (name.startsWith("mt-")) await caches.delete(name);
          }
        }
      })();
      return;
    }

    let live = true;
    let stopListening: (() => void) | null = null;

    /*
     * Read before anything awaits, so a second run cannot race the first into setting it: false on
     * the run that came with the document, true on any run caused by `viewer` moving afterwards.
     */
    const viewerChangedHere = hasRunHere.current;
    hasRunHere.current = true;

    void (async () => {
      try {
        /*
         * Registered from every screen, auth screens included. Until M1d-03 this was guarded to
         * signed-in pages only, because `src/proxy.ts`'s matcher did not exclude `.js` and a
         * signed-out request for `/sw.js` came back as a 307 to the sign-in form — which is a hard
         * registration failure rather than a retry. That is one word in the matcher now, and the
         * guard went with it: leaving a workaround in place beside a comment describing a bug that
         * is fixed is how the next reader learns to distrust the comments.
         *
         * Nothing here needs a session, but nothing here fills the cache either, and the review of
         * M1d-03 was right to make that explicit. `warm()` fetches `/` first and returns before it
         * stamps `WARMED_KEY` if that came back a redirect, which it does for a signed-out reader —
         * and `install` only calls `skipWaiting()`, so there is no install-time precache to fall
         * back on. A worker registered here therefore controls the origin with three empty caches.
         *
         * **What ends that window is this effect running again, and M1d-06 measured that it does.**
         * This comment asserted the opposite for three milestones: that the callback's
         * `redirect("/")` is a client-side navigation through the shared root layout, so `viewer`
         * never changes and the effect never re-runs. It *is* a client-side navigation and the
         * layout *is* shared, and the conclusion was still wrong: `viewer` goes from `null` to the
         * account id, the dependency changes, and everything below runs again. Measured three times
         * against `npm run build && next start`, entering the way an invited phone does: straight
         * to the emailed link as the first visit to the origin. The tour is in the cache about a
         * second after the button. So do not shorten this back to "no `warm` is posted after a
         * sign-in" — what was actually broken is the `viewer` message further down, not this one.
         *
         * **The mechanism M1d-06 gave for that is not what happens, and M1d-07 logged it.** It said
         * a Server Function's `redirect()` re-renders from the root, inside the POST. On Next 16.3.1
         * the server sees `POST /auth/callback` and then a *separate* `GET /`, with no layout render
         * in the POST at all: the redirect is answered by the router's own **RSC fetch**, and that
         * request is what renders this layout with the new session.
         *
         * Read that as a document navigation and the paragraph below about `servedFrom` stops making
         * sense — so read it as what it is. `public/sw.js` deliberately does not treat an RSC fetch
         * as a navigation, so it sets no `servedFrom` for it. On the phone this was measured on that
         * leaves `ask()` answering nothing at all; on a worker that has handled an earlier
         * navigation it answers that one, which is stale by definition — and either way it is
         * `viewerChangedHere` below, not the answer, that lets the sign-in speak. It is the
         * same document throughout, which is how this was measured: a probe installed on the
         * callback page was still there, recording, after the app landed on `/`.
         *
         * Two other things also end it, and one of them is why the window was never total: an
         * `online` event, because the `rewarm` listener below is still attached and posts `warm`
         * again — though only usefully while this render could name the reader, since it carries
         * that answer and the worker refuses the rest — and the next full document load. That
         * window is not a regression either — with no worker at all a reader offline in it got the
         * browser's own error page, and with an empty one they get it via `Response.error()`.
         *
         * **A full document load is not a guarantee and is not always available, which is the price
         * of the M1d-07 refusal.** It ends the window only if its own `getClaims` succeeds, and
         * `src/app/layout.tsx` says why that can fail on any route. Meanwhile the effect below
         * re-runs only when `viewer` changes, a client-side navigation reuses this layout's answer
         * rather than asking again, and a standalone PWA has no reload button — the same absence
         * M1d-05 ran into one paragraph up. So a reader whose auth check blipped at exactly the
         * wrong moment holds no offline copy until the app is closed and reopened. That is the
         * trade the refusal buys, and it is the right way round: the alternative is a tour cached
         * for a reader nobody can name and a sign-out that cannot clear it.
         *
         * **M1d-04 settled the question this used to defer: `install` should not precache the
         * shell.** Not on cost — because it cannot work. This route is inside `src/proxy.ts`'s gate,
         * so a signed-out install fetches a 307 to the sign-in form, follows it, and hands
         * `isStorable` a `redirected` response it correctly refuses; the precache stores nothing in
         * the one case that motivates it. Signed in it duplicates what `warm()` does moments later.
         *
         * On a *first* run from an auth screen this stays quiet about who is reading, and only
         * then: `public/sw.js` returns early for `/auth/*` before setting `servedFrom`, so `ask()`
         * resolves `null` and the `answer && !answer.cached` half of the test below is false. On a
         * re-run it speaks — `/auth/sign-in` is where `signOut` lands, and `viewer` moving to `null`
         * there is a live render saying so. This paragraph said "never from an auth screen" until
         * the review of M1d-06 caught it still saying it one screen below the line that had just
         * stopped making it true. Do not put that sentence back.
         *
         * `updateViaCache: "none"` so the browser revalidates the worker script itself instead of
         * serving it from its own HTTP cache. Without it a fix to `sw.js` can sit unapplied for up
         * to a day — and the thing left running in the meantime is the thing that decides what a
         * reader with no signal sees.
         */
        await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });

        const worker = await controller();
        if (!live || !worker) return;

        const answer = await ask(worker);
        if (!live) return;

        /*
         * Adopted only on the run that describes this document. `servedFrom` is set by a navigation
         * the worker handled, and a re-run means there has not been a new one — so on a re-run this
         * answer is about a document state that has since moved on, which is exactly the staleness
         * the `viewer` message below refuses to act on.
         *
         * Nothing reachable turns on it today: every `viewer` change lands on `/` or `/auth/sign-in`
         * through an action redirect, and a *cached* `servedFrom` for either implies a document
         * loaded with no signal, which could not then have signed anybody in or out. It is guarded
         * rather than left to that coincidence, because the comment below argues this answer is
         * stale on a re-run and the line above it should not be quietly disagreeing — which is the
         * failure this whole task was about.
         */
        if (!viewerChangedHere) setServed(answer);

        /*
         * Only a page that came off the network may say who is signed in. A page served from the
         * cache carries the account id it was rendered for, which can be days old and can be
         * somebody else's — and telling the worker that would not be a harmless no-op, it would
         * delete the current reader's whole tour on the way past. `undefined` is the worker's word
         * for "leave it alone", and "the worker did not answer" is treated the same way.
         *
         * **`viewerChangedHere` is the second way to know the answer is fresh, and M1d-06 is what
         * happens without it.** `servedFrom` describes the last navigation the worker handled, and
         * on a just-invited phone it never handled one: `/auth/*` returns before `respondWith`, so
         * the callback sets nothing, and the redirect out of it is client-side, so nothing else
         * does either. `ask()` answers `null`, the second test below is false, and the sign-in
         * fills the page cache with `VIEWER_KEY` still saying `""`. Measured, and it cost two
         * things. The whole crawl is thrown away on the next document load — 9 of 9 pages refetched,
         * which is the wasted-work half the backlog predicted. And the half it did not: a sign-out
         * in between purges **nothing**, because `rememberViewer` compares `""` against `""` and
         * keeps its hands off — leaving a signed-out reader's day sheets, staff-only Accommodation
         * and Travel included, on a phone that is about to be handed over. That is the exact failure
         * the effect below exists to prevent, defeated by a stale key rather than by a missing call.
         *
         * Why a re-run is enough on its own: a change in `viewer` inside one document can only come
         * from a live server render. Cached HTML is the *first* render of a document and never a
         * later one, and a client-side navigation fetches its RSC payload over the network — when
         * that fetch fails the router falls back to a full load, which is a new document.
         *
         * **Back and Forward across the sign-in were the case worth driving rather than asserting**,
         * and the review of M1d-06 was right to ask. The action redirect is a `push` — `history`
         * grows by one — so the pre-sign-in entry is still there, and restoring it from the router's
         * own client cache would post `viewer: null` under a live session and undo all of this.
         * Driven against a production build, it does not: Back re-renders the callback live, session
         * and all, so `viewer` never goes backwards and this effect does not run in either
         * direction. `VIEWER_KEY` and all nine pages survived a Back and a Forward untouched.
         *
         * So a re-run is precisely the case where `servedFrom` is stale and the prop is not.
         *
         * The order of these two messages is load-bearing. The worker serialises them, so `viewer`
         * lands first, the purge it triggers finds an empty cache, and the crawl `warm` starts is
         * kept. Posted the other way round the crawl is deleted the moment it finishes.
         */
        if (viewerChangedHere || (answer && !answer.cached)) {
          worker.postMessage({ type: "viewer", viewer });
        }

        /*
         * The crawl says who it is for — including when that is `undefined`, which is the worker's
         * cue to leave the cache alone rather than fill it (M1d-07; `warm` in `public/sw.js` has
         * the failure it prevents and how it was measured).
         *
         * This value and the message above it are the same fact reaching the worker twice, and the
         * two are silent in different ways. The `viewer` message is withheld whenever this page
         * cannot vouch for the answer, and the full list matters now that it is also the list of
         * loads on which `warm` claims or refuses the cache: a cached page, a worker that did not
         * handle this navigation, and either way of `ask()` coming back empty — the one-second
         * timeout it gives up after, below, or the browser having terminated the worker in between,
         * which `public/sw.js` notes where `servedFrom` is declared. A withheld message used to
         * leave the crawl running,
         * filling
         * `PAGES` for a live session under whatever `VIEWER_KEY` already said, or under none at all.
         * Carrying the value here closes the case where the answer is `undefined`; the case where it
         * is withheld is closed in `warm` itself, which settles the key before it stores anything.
         * Neither is closed by this line alone, and the review of M1d-07 was right to say so.
         */
        if (navigator.onLine) worker.postMessage({ type: "warm", viewer });

        // And again when the signal comes back, which on tour is a car park rather than a desk.
        // The `viewer` this run captured, which is this render's answer and not necessarily the
        // document's last one — when it moves, the effect re-runs and the cleanup below swaps this
        // listener for one holding the new answer. The worker throttles the crawl; asking often
        // costs nothing.
        const rewarm = () => worker.postMessage({ type: "warm", viewer });
        window.addEventListener("online", rewarm);
        stopListening = () => window.removeEventListener("online", rewarm);
      } catch (error) {
        // Not a reason to break the page. A refused registration — a private window, a browser
        // with workers disabled, an origin that is not secure — costs offline reading and nothing
        // else, and the app is online-first either way.
        console.error("[offline] could not register the service worker", error);
      }
    })();

    return () => {
      live = false;
      stopListening?.();
    };
  }, [viewer]);

  /*
   * Signing out, asked of the cookie rather than of a render.
   *
   * "Which the effect above cannot catch" is what this heading said until M1d-06, on the reasoning that
   * `signOut`'s `redirect("/auth/sign-in")` is a client-side navigation through a shared root
   * layout, so `viewer` never moves and the effect never re-runs. Measured, it does re-run — but it
   * arrived silenced, because `/auth/sign-in` is a route the worker returns early for, so
   * `servedFrom` is `null` and its test refused to speak. The conclusion was right and the
   * mechanism was not; this effect was doing the purging on its own. Since that task the effect
   * above speaks on a re-run too, so a sign-out is now told to the worker twice, which
   * `rememberViewer` handles as one purge and one no-op.
   *
   * That does not make this redundant, because it answers a different question: it asks the cookie
   * on every change of page, so it catches a session that ended with no render to say so — expired,
   * cleared in another tab, revoked. What it prevents when it is the one that fires is one reader's
   * day sheets, staff-only Accommodation and Travel included, left on a phone that is about to be
   * handed to somebody else.
   *
   * Asked of the cookie rather than of the markup: the session cookie is on the device now, while
   * the markup is a description of who was signed in when the page was rendered. Only the
   * unambiguous direction is acted on. No cookie means signed out and the cache goes; a cookie
   * present proves nothing about *which* account, and the paths above are what answer that.
   */
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    if (hasSessionCookie()) return;

    let live = true;
    void (async () => {
      const worker = await controller();
      if (live && worker) worker.postMessage({ type: "viewer", viewer: null });
    })();

    return () => {
      live = false;
    };
  }, [pathname]);

  return served;
}

/**
 * The worker controlling this page, if there is one.
 *
 * `ready` rather than `controller`, because on the very first load the worker is claiming the page
 * asynchronously and `controller` is often still null. Posting to `registration.active` instead
 * means the identity check happens on the first visit rather than the second, and the first visit
 * is the one that might be followed by a tunnel.
 */
async function controller(): Promise<ServiceWorker | null> {
  const registration = await navigator.serviceWorker.ready;
  return registration.active ?? navigator.serviceWorker.controller;
}

/**
 * Ask the worker what it did for this navigation, over a one-shot `MessageChannel`.
 *
 * It answers from a variable it set while handling the request — before any of this page's script
 * ran — so there is no race to lose. It can still answer nothing, if the browser terminated the
 * worker in between; every caller treats that as "cannot tell" and does the cautious thing.
 */
function ask(worker: ServiceWorker): Promise<Served> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => resolve(null), 1000);
    channel.port1.onmessage = (event) => {
      window.clearTimeout(timer);
      resolve((event.data ?? null) as Served);
    };
    worker.postMessage({ type: "served" }, [channel.port2]);
  });
}

/**
 * Whether a Supabase session cookie is on this device at all.
 *
 * Deliberately shallow: it asks whether the cookie exists, not what is in it. The value is a
 * chunked, base64-wrapped session blob whose layout belongs to `@supabase/ssr`, and reading it
 * here would be a second copy of that library's format waiting to go quietly wrong. The name is
 * stable and the only thing this needs.
 *
 * `-code-verifier` is excluded: it is written *before* a sign-in completes and would read as a
 * session on the one screen where there certainly is not one.
 */
function hasSessionCookie() {
  return document.cookie
    .split(";")
    .some((cookie) => /^sb-.+-auth-token(\.\d+)?=/.test(cookie.trim()));
}

/**
 * The line that says you are offline, and how old the page under it is.
 *
 * A cached day sheet with nothing to date it is the failure this feature is one step away from:
 * crew reading a set time that moved this morning and believing it, in a room where they cannot
 * check. The worker stamps every response it stores and reports the stamp for the page actually on
 * screen, so the time shown is the time these bytes arrived rather than a guess made when the
 * banner rendered.
 *
 * **Two different sentences, because they are two different situations.** The worker having served
 * this page from the cache is the one that matters, and `navigator.onLine` cannot detect it — it
 * reports link state, so venue wifi behind a captive portal reads as online while every request
 * fails. But `onLine` going false is worth saying too, on a page that came off the network moments
 * ago: it is live, so there is nothing to date, and the only true thing left to say is that a write
 * will not work.
 */
function OfflineNotice({
  stale,
  offline,
  savedAt,
}: {
  stale: boolean;
  offline: boolean;
  savedAt: Date | null;
}) {
  /*
   * The live region is always in the document and only its contents change. Rendered only while
   * offline it would be inserted and populated in the same paint, which is the case screen readers
   * are least reliable about announcing — and this is the one message in the app whose whole job is
   * to interrupt somebody who is about to try something that will not work.
   */
  return (
    <div role="status" aria-live="polite">
      {(stale || offline) && (
        // Constrained to the same column as every screen's own header, so on anything wider than a
        // phone the bar sits over the app rather than across the window behind it.
        <div className="border-blue bg-panel px-gutter mx-auto flex w-full max-w-2xl flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b py-2 print:hidden">
          {/*
           * Blue, which is the palette's "structure" role. The three roles are a closed system and
           * none of them is a warning — orange is spent on the set time, the van call and the
           * primary action, and `unresolved` means a human has a decision to make, which this is
           * not. Adding a fourth hue for one banner would be the first crack in that.
           */}
          {/*
            The label follows the connection, not the copy. A page that came off the cache while
            the signal is back is old, not offline, and calling it "Offline" beside a working EDIT
            button would be the contradiction this whole fix is about — one word out of step with
            what the screen lets you do.
          */}
          <span className="font-label text-blue text-12 tracking-16 font-bold uppercase">
            {offline ? "Offline" : "Saved copy"}
          </span>
          {/*
            Two sentences answering two different questions, and they are emitted independently
            because they can now disagree. What is on screen is old whenever `stale`; a write is
            refused only while `offline`. Written as one string, a reader whose signal came back
            was told nothing could be changed while the control to change it was right there.
          */}
          <span className="text-ink-soft text-13 text-pretty">
            {savedAt ? (
              <>
                Showing the copy saved <MomentSaved at={savedAt} />.{" "}
              </>
            ) : stale ? (
              <>Showing what already reached this phone. </>
            ) : null}
            {offline ? (
              <>Nothing can be changed until you&rsquo;re back.</>
            ) : (
              <>Reload to see the current version.</>
            )}
          </span>
        </div>
      )}
    </div>
  );
}

/** The path out of the worker's cache key, which is an origin and a path and never a query. */
function pathOf(url: string) {
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
}

/**
 * When a cached page arrived, in the reader's own clock.
 *
 * `src/lib/tour/dates.ts` is emphatic that a Day's times are resolved against the Day's zone and
 * never the browser's, and this is the exception that proves it: this is not a time on the tour, it
 * is a thing that happened to this phone, in whatever room the person holding it was standing in.
 * Their own zone is the only one that means anything.
 *
 * The date is added only when the stamp is not from today, because "saved 14:32" on a page fetched
 * three days ago is the lie the banner exists to prevent.
 */
function MomentSaved({ at }: { at: Date }) {
  const sameDay = at.toDateString() === new Date().toDateString();

  const clock = at.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  if (sameDay) {
    return (
      <>
        at{" "}
        <time dateTime={at.toISOString()} className="font-mono">
          {clock}
        </time>
      </>
    );
  }

  const date = at.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return (
    <>
      on{" "}
      <time dateTime={at.toISOString()} className="font-mono">
        {date}, {clock}
      </time>
    </>
  );
}
