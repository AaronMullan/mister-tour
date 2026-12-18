/* global self, caches, fetch, Response, Headers, URL */

/**
 * The read cache (M1d-01). Not a sync engine — docs/adr/0004, and the whole shape of this file
 * comes from that decision.
 *
 * Venues are concrete boxes and load-in areas have no signal, so the Day Sheet has to render with
 * no connection. What is cached is the current Tour's Days as the reader's own browser already
 * received them: whole rendered pages, plus the build's static assets so those pages can style and
 * hydrate themselves offline.
 *
 * THE ONE RULE THIS FILE MUST NOT BREAK. Writes fail loudly offline. `fetch` below returns
 * immediately for anything that is not a GET, so every Server Action POST goes to the network
 * untouched and rejects when the network is not there. There is no queue, no replay, no optimistic
 * anything, and adding one is not an extension of this file — ADR 0004 says retrofitting
 * local-first re-founds the data layer, so it would be a rewrite with an ADR change in front of it.
 * Next.js 16 ships a flag that does exactly the forbidden thing (`experimental.useOffline` keeps a
 * failed Server Action pending and retries it when the connection returns); it is deliberately not
 * enabled, and `next.config.ts` is where you would otherwise have found it.
 *
 * WHAT IS CACHED IS ONE READER'S ANSWER. Every page here was rendered through RLS for whoever was
 * signed in when it was fetched (docs/adr/0002) — a member's Day Sheet has no staff-only hotel on
 * it and an admin's does. So the page cache belongs to one account and records which, and a load
 * by anybody else drops it whole. `rememberViewer` says exactly how far that goes, and where it
 * stops, because it stops sooner than it looks.
 *
 * The asset cache is not purged with it, and that is deliberate rather than an oversight: a file
 * under `/_next/static/` is the same bytes for every reader on the tour and carries no data.
 */

const VERSION = "v1";

/** Rendered pages. Per-viewer, and dropped whole when the viewer changes. */
const PAGES = `mt-pages-${VERSION}`;

/** Build output and the icons. Identical for everybody, so it outlives a change of account. */
const SHELL = `mt-shell-${VERSION}`;

/** Two entries: the account the page cache belongs to, and when it was last crawled. */
const META = `mt-meta-${VERSION}`;

const KEEP = [PAGES, SHELL, META];

/** Synthetic keys. They are never fetched; the Cache API just needs a URL to file a value under. */
const VIEWER_KEY = "/__mt__/viewer";
const WARMED_KEY = "/__mt__/warmed-at";

/** The page shown when a navigation has no cached answer. */
const OFFLINE_PATH = "/offline";

/**
 * The fallback page, a manifest and the icons a launcher may re-read.
 *
 * "Precached" overstates it, and M1d-03's review caught the word doing so. These are fetched by
 * `warm()` and by nothing else — `install` only calls `skipWaiting()` — so a worker that has
 * activated without a successful crawl has none of them. A signed-out crawl is exactly the case
 * that returns early, which is why `src/app/offline-cache.tsx` says so where it registers.
 *
 * `/offline` is precached here but is *not* served cache-first: it is a route like any other and
 * goes through `fromNetworkFirst`, so somebody who opens it with a connection gets today's copy.
 */
const PRECACHE_PATHS = [
  OFFLINE_PATH,
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
];

/** The subset of the above that is served from the cache first. Static files, not routes. */
const STATIC_PATHS = PRECACHE_PATHS.filter((path) => path !== OFFLINE_PATH);

/** How often the crawl below is allowed to run, in milliseconds. */
const WARM_INTERVAL = 10 * 60 * 1000;

/** Day Sheet URLs, as they appear in the Tour view's markup. A uuid, not thirty-six of anything. */
const DAY_LINK = /\/day\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * The routes that are served but never stored (M1d-05, widened by M2-07 and again by M2-02).
 *
 * `warm()` has never crawled any of these, and until M1d-05 that was mistaken for them never being
 * cached. It is not the same thing: `fromNetworkFirst` below stores **every** successful navigation
 * outside `/auth/*`, so a reload, a typed URL, a bookmark or the App Router's full-load fallback
 * after a failed RSC fetch all put a page in `PAGES` — and then offline it is served back, with the
 * "Nothing can be changed until you're back" bar sitting directly above a form whose every control
 * still looks live. That is the M1d-04 finding 6 shape one route over: a screen contradicting
 * itself.
 *
 * So the intent is enforced rather than assumed. A screen served from a cache is a screen that
 * cannot write, and offline these fall through to `/offline` — NO SIGNAL, which is the honest
 * answer.
 *
 *   - **The day editor** (M1d-05), which is exactly as the Day Sheet's own EDIT link being withheld
 *     implies it should be. Nothing is lost by not storing it: the editor's data is the Day Sheet's
 *     data, and that is cached.
 *   - **The paste box** (M2-07). Pressing it offline reaches a Server Function that goes to the
 *     network unconditionally — the refusal at the top of the fetch handler — so cached it is a
 *     button that cannot work. It also carries the reader's Thread (M2-63, a list of Changesets
 *     still to decide before that), which cached is stale in the same way the review queue below
 *     is: its cards would name proposals as undecided that somebody has since applied.
 *   - **The Changeset review** (M2-05, M2-06), which is the sharper one. Approve, reject and WRITE
 *     N CHANGES are all writes, and a cached copy would also show item statuses and a Source from
 *     whenever it was last online — an approval queue is a thing somebody else may have finished in
 *     the meantime, so a stale one invites a reader to decide items that have already been applied.
 *   - **The Sources inbox** (M2-02), where the only control is a delete with no undo. Cached, it
 *     would list Sources somebody has since deleted and offer to delete them again.
 *     **The second half of this bullet used to be about expiring signed URLs and is gone**: M2-08
 *     replaced them with `/sources/<id>/file`, a route of this app's own, so OPEN THE FILE no longer
 *     stops working while a page sits open.
 *   - **The file behind a Source** (M2-08), which is the one entry here that is not about a stale
 *     screen. It is a private object, admin-only in full (ADR 0003), and a cached copy is those
 *     bytes sitting in a browser profile where no policy is ever consulted again —
 *     `Cache-Control: private, no-store` says nothing to the Cache Storage API. **Both links to it
 *     are `target="_blank"`, which is a top-level navigation**, so it reaches `fromNetworkFirst`
 *     below and would be stored; a review caught this against a first version of this bullet that
 *     said the file "is never stored" because an `<img>` is not a navigation. The `<img>` half was
 *     right and is not the whole of it: the inbox's OPEN THE FILE and the review screen's link both
 *     open a tab.
 *
 * A copy already in `PAGES` from before this rule is pruned by the crawl below, which keeps only
 * `/`, `/offline` and the Days the Tour view links to.
 */
const NEVER_STORED = [
  /^\/day\/[^/]+\/edit\/?$/,
  /^\/chat\/?$/,
  /^\/changeset\/[^/]+\/?$/,
  /^\/sources\/?$/,
  /^\/sources\/[^/]+\/file\/?$/,
];

/** True for a path no cached copy of which could tell the truth — see `NEVER_STORED`. */
function neverStored(pathname) {
  return NEVER_STORED.some((path) => path.test(pathname));
}

/** Set on every cached response by `stamped`, and read back by `src/app/offline-cache.tsx`. */
const CACHED_AT = "x-mt-cached-at";

/** Build assets, as they appear in a rendered page — in `<link>`, `<script>` and the flight data. */
const STATIC_REF = /\/_next\/static\/[A-Za-z0-9._~\-/]+/g;

/**
 * The header every fetch the crawl makes carries, so the server can tell a crawl from a read.
 *
 * **This is not decoration and M1c-09 is the task that needed it.** The Day Sheet stamps
 * `day_view.viewed_at` when it renders, and the crawl below fetches every Day on the tour — so
 * without this, one visit to the front door marks the whole routing as read and the
 * changed-since-last-viewed marker never fires for anybody again. Measured before it was fixed,
 * against `npm run build && npx next start`: loading the Tour view signed in produced eight Day
 * Sheet renders and eight `day_view` rows, from a reader who had opened nothing.
 *
 * A request header rather than a query parameter, because the URL is the cache key — `keyFor`
 * uses it, and `/day/x?warm=1` would file the crawl's copy where no navigation could find it.
 * Custom headers survive to `headers()` in a Server Component and Next's own router headers do
 * not, which is measured in `src/lib/tour/day-view.ts` and is why this exists rather than a check
 * for `next-router-prefetch`.
 *
 * Forging it costs the forger their own marker on their own Day and nothing else, which is why it
 * is a plain header and not something signed.
 */
const WARM_HEADERS = { "x-mt-warm": "1" };

/** How many of the Tour's Days to fetch at once while warming. */
const WARM_CONCURRENCY = 4;

/**
 * What this worker did for the navigation the current page is showing.
 *
 * Set on the way past, before any of that page's script runs, and read back by
 * `src/app/offline-cache.tsx` over a `MessageChannel`. Two things depend on it and neither can be
 * worked out from the page alone:
 *
 * - **Whether to believe the page about who is signed in.** A page served from this cache was
 *   rendered for whoever was signed in when it was stored, and it carries that account's id in its
 *   markup. Acting on it is not a stale no-op, it is actively destructive — see `rememberViewer`.
 * - **Whether the reader is looking at a live page or a saved one.** `navigator.onLine` cannot
 *   answer that: it reports link state, so venue wifi behind a captive portal, dead DNS and a
 *   server that is down all read as online while this file is quietly serving yesterday.
 *
 * Lost if the browser terminates the worker between the navigation and the message. The page
 * treats "no answer" as "cannot tell", which is the safe direction for both readers of it.
 */
let servedFrom = null;

self.addEventListener("install", (event) => {
  // Take over straight away rather than waiting for every tab to close. A crew member who installs
  // the app in the van and loses signal at the venue gets one chance at this, and "the worker is
  // installed but not controlling anything yet" spends it.
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        // Only ours. Another origin cannot appear here, but a future cache name can, and deleting
        // everything would make a version bump quietly hostile to whatever comes next.
        if (name.startsWith("mt-") && !KEEP.includes(name)) {
          await caches.delete(name);
        }
      }
      await self.clients.claim();
    })(),
  );
});

/**
 * Messages are handled one at a time.
 *
 * `viewer` and `warm` arrive as separate events and both touch the page cache. Run concurrently,
 * a crawl that opened the cache before a purge deleted it writes every page it fetched into a
 * detached object — and then stamps the throttle, so the account that just signed in waits ten
 * minutes for a cache that is already empty. Nothing leaks either way; it is the tour going
 * missing that matters.
 */
let queue = Promise.resolve();

function serialise(work) {
  queue = queue.then(work).catch((error) => {
    console.error("[sw] background work failed", error);
  });
  return queue;
}

self.addEventListener("message", (event) => {
  const message = event.data;
  if (!message || typeof message !== "object") return;

  if (message.type === "viewer") {
    event.waitUntil(serialise(() => rememberViewer(message.viewer)));
  }
  if (message.type === "warm") {
    event.waitUntil(serialise(() => warm(message.viewer)));
  }
  if (message.type === "served") {
    // Answered from a variable rather than from storage, so there is nothing to await and no way
    // for the answer to arrive after the banner has already decided what to say.
    event.ports[0]?.postMessage(servedFrom);
  }
});

/**
 * Fetch: three kinds of request this worker answers, and one it refuses to touch.
 */
self.addEventListener("fetch", (event) => {
  const request = event.request;

  /*
   * The refusal, and the load-bearing line in this file. Anything that is not a GET is a write —
   * a Server Action, a form post, a sign-out — and it goes to the network with no interference
   * whatsoever, so that offline it fails where the caller can see it (docs/adr/0004).
   */
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  /*
   * Never the auth routes. They mint and destroy sessions, their responses carry `Set-Cookie`, and
   * `src/proxy.ts` marks them `no-store` for exactly that reason. A stored copy of one is a stored
   * copy of somebody's session; and a sign-in form replayed from cache while offline would be a
   * form that cannot possibly work.
   */
  if (url.pathname === "/auth" || url.pathname.startsWith("/auth/")) return;

  /*
   * Never a Share Link either (M1c-08), and for a reason that is not the one above. A share sheet
   * carries no cookie — it is `anon` plus a token in a header — so nothing about it leaks a session.
   * What it carries is a permission that can be taken away: expiry and revocation are checked inside
   * `private.share_link_day_id()` on every request, which is precisely why M1a-04 put the link in a
   * table instead of signing a JWT it could never withdraw. A cached copy hands that back — an admin
   * revokes the link and the phone that has it keeps opening the day sheet — so this is the one
   * screen in the app where offline reading is the wrong answer. `src/proxy.ts` marks the same prefix
   * `no-store` for the same sentence.
   *
   * It is also not a page this worker would ever be asked to warm: the crawl follows the Tour view's
   * own links (`warm` below), and a promoter has no Tour view and no account to have one.
   */
  if (url.pathname === "/s" || url.pathname.startsWith("/s/")) return;

  if (url.pathname.startsWith("/_next/static/") || STATIC_PATHS.includes(url.pathname)) {
    event.respondWith(fromCacheFirst(event));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(fromNetworkFirst(event));
    return;
  }

  /*
   * Everything else falls through to the network, and the important member of "everything else" is
   * the router's own RSC fetch — the request a `<Link>` makes instead of a navigation. Those are
   * deliberately not cached. An RSC payload is a *diff* against the router's current tree: it
   * varies with `Next-Router-State-Tree`, and a prefetch returns a different, partial one under
   * the same URL. Filing several of those under one key and replaying the wrong one produces a
   * page that is subtly wrong rather than one that fails, which is the worst thing a cache can do
   * to a set time. When the fetch fails, the App Router falls back to a full page load, and the
   * navigation arrives back here as a `navigate` request that this file can answer honestly.
   */
});

/** Content-hashed under a name that changes when the bytes do, so the cache is the fast path. */
async function fromCacheFirst(event) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(event.request, { ignoreSearch: true });
  if (hit) return hit;

  const response = await fetch(event.request);
  // Cloned and handed to `waitUntil` rather than awaited: storing on the way past would hold the
  // whole file in memory before a byte of it reached the page, on exactly the connections this
  // feature exists for.
  event.waitUntil(store(cache, keyFor(event.request), response.clone()));
  return response;
}

/**
 * Network first, cache second, and the offline page last.
 *
 * Network first rather than cache first because a day sheet that is wrong is worse than a day
 * sheet that is slow: set times move, and a reader with a bar of signal should be reading what the
 * database says now. The cache is what is left when there is no signal at all.
 */
async function fromNetworkFirst(event) {
  const cache = await caches.open(PAGES);
  const key = keyFor(event.request);

  try {
    const response = await fetch(event.request);
    servedFrom = { url: key, cached: false, savedAt: null, fallback: false };
    // Served, not stored, for the write screens — see `NEVER_STORED`. The `match` below therefore
    // never hits for them, and offline they fall to `/offline` rather than to a form that cannot
    // save.
    if (!neverStored(new URL(key).pathname)) {
      event.waitUntil(store(cache, key, response.clone()));
    }
    return response;
  } catch {
    const hit = await cache.match(key);
    if (hit) {
      servedFrom = {
        url: key,
        cached: true,
        savedAt: hit.headers.get(CACHED_AT),
        fallback: false,
      };
      return hit;
    }

    const shell = await caches.open(SHELL);
    const offline = await shell.match(OFFLINE_PATH);
    if (offline) {
      // `fallback: true` so the banner keeps quiet: this page says NO SIGNAL in 34px type, and a
      // bar above it saying the same thing in 13px is not a second piece of information.
      servedFrom = { url: key, cached: true, savedAt: null, fallback: true };
      return offline;
    }

    // Nothing cached and nothing to say. Let the browser draw its own failure rather than invent
    // a page here — an offline notice built out of a string in a service worker would be the one
    // screen in the app that owes nothing to `src/app/globals.css`.
    servedFrom = null;
    return Response.error();
  }
}

/**
 * Put one response in one cache, and never let that failure reach the page.
 *
 * Storage is refusable and finite: a quota that is full rejects `put`. Awaited on the response
 * path, that rejection becomes a network error for a stylesheet that downloaded perfectly well, or
 * — worse, in `fromNetworkFirst` — throws the fresh day sheet away and falls through to the cached
 * one while the reader is online, with no banner to date it because they never went offline.
 */
async function store(cache, key, response) {
  if (!isStorable(response)) return;
  try {
    await cache.put(key, await stamped(response));
  } catch (error) {
    console.warn("[sw] could not cache", key, error);
  }
}

/**
 * What may be stored.
 *
 * `redirected` is the one that matters and is easy to miss. It is not about navigations — those
 * carry `redirect: "manual"`, so `fetch` hands back an opaque redirect the browser follows itself.
 * It is about the crawl in `warm`, whose requests are built here and follow redirects: when a
 * session has expired, `/` answers 307 to the sign-in form and the result is a 200 whose body is a
 * sign-in page. Stored under `/`, that is the tour view replaced by a login screen for as long as
 * the cache lives.
 */
function isStorable(response) {
  return (
    response &&
    response.ok &&
    response.status === 200 &&
    !response.redirected &&
    response.type !== "opaque" &&
    response.type !== "opaqueredirect"
  );
}

/**
 * The cache key: origin and path, with the query dropped.
 *
 * Nothing this worker stores varies by query today — a Day Sheet is `/day/<id>` and the Tour view
 * is `/` — while the things that arrive with one are `?_rsc=` router fetches, which are not cached
 * at all, and analytics-shaped junk pasted onto a shared link. Keying on the full URL would file
 * `/day/x?utm_source=whatsapp` as a second copy and miss the one that is already there.
 */
function keyFor(request) {
  const url = new URL(request.url);
  return url.origin + url.pathname;
}

/**
 * Stamp a response with when it was fetched, so the app can say how old what you are reading is.
 *
 * A cached day sheet with no date on it is the failure this whole feature is one step away from:
 * crew reading yesterday's set time and believing it.
 *
 * `Content-Encoding` and `Content-Length` are dropped on the way through. `blob()` hands back
 * decoded bytes, so a `Content-Encoding: gzip` copied onto them — and `next start` sets one on
 * every stylesheet — describes an encoding that is no longer there.
 */
async function stamped(response) {
  const body = await response.blob();
  const headers = new Headers(response.headers);
  headers.delete("content-encoding");
  headers.delete("content-length");
  headers.set(CACHED_AT, new Date().toISOString());

  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * The account the page cache belongs to.
 *
 * `viewer` is the signed-in account's id, or null for signed out. A different id, or null where
 * there was an id, means the pages in the cache were rendered for somebody who is no longer the
 * person holding the phone — so they go, whole, rather than being filtered (there is nothing here
 * to filter with: a page is HTML, and which rows RLS put in it is not recoverable from the bytes).
 *
 * `undefined` is a third answer and means "could not tell": the app sends it when the auth check
 * failed, and sends nothing at all when the page that would have answered came out of this cache
 * and is therefore quoting an account that may have signed out days ago. Either way nothing is
 * deleted. Wiping the tour off a phone because a JWKS lookup timed out would empty the cache at
 * precisely the moment the reader is about to need it.
 *
 * WHAT THIS DOES NOT DO, stated because the shape of it invites a stronger reading. It is not a
 * gate in front of the cache: nothing here runs before a response is served, so the check happens
 * after a page has rendered and only ever on the *next* load. What it reliably catches is the
 * thing it was written for — a second account signing in on a shared phone, and a sign-out — both
 * of which involve a live page and a real session change. What it cannot catch is somebody picking
 * up an unlocked phone with no connection: the page they get is the cached one, which quotes the
 * account it was cached for, so nothing here fires. The boundary there is the lock screen, and
 * that is the same boundary as the screenshot of a day sheet this feature exists to replace
 * (docs/adr/0004). Making it anything stronger means the worker verifying a session offline, which
 * is a JWT check with no way to see the cookie holding the JWT.
 */
async function rememberViewer(viewer) {
  if (viewer === undefined) return;

  const meta = await caches.open(META);
  const stored = await meta.match(VIEWER_KEY);
  const previous = stored ? await stored.text() : null;
  const next = viewer === null ? "" : String(viewer);

  if (previous !== null && previous !== next) {
    await caches.delete(PAGES);
    await meta.delete(WARMED_KEY);
  }

  await meta.put(VIEWER_KEY, new Response(next));
}

/**
 * Pull the current Tour's Days down before anybody needs them.
 *
 * Caching only what has been visited would mean the reader who opened the app once in the van has
 * the tour list and nothing else — and the Day Sheet is the screen ADR 0004 exists for. So this
 * fetches the Tour view and follows the Day links in it.
 *
 * Following links rather than querying is the point. The Tour view is already this reader's own
 * RLS-filtered answer, so the set of Days it links to is exactly the set they are allowed to read
 * — there is no second place where "which Days" is decided, and so no second place to get it
 * wrong. The Day Sheets that come back are filtered the same way, by the same session.
 *
 * Throttled, because it costs a server render per Day and the app calls it on every load.
 *
 * **A crawl says who it is for, and one that cannot is not run (M1d-07).** `viewer` is the same
 * three-valued answer `rememberViewer` takes, from the same render, and `undefined` means the app
 * could not identify the reader — `getClaims` failing is the way that happens. Crawling anyway is
 * not merely unhelpful: `rememberViewer` returns without writing on `undefined`, so the pages land
 * under whatever `VIEWER_KEY` already said. On a phone that has just signed in that is `""`, and a
 * sign-out before the next document load then compares `""` against `""` and purges nothing —
 * M1d-06's failure reached through a different door. Driven in a browser against a production
 * build with the project's JWKS endpoint made to fail for the length of one navigation: nine Day
 * Sheets of a live session cached under `""`, and all nine still there after the sign-out message.
 * The identity and the crawl were one fact arriving as two messages, and only one of them was
 * allowed to be silent.
 *
 * What this cannot cover, because nothing in this file can: a page served from this cache quotes
 * the account it was rendered for, so its `viewer` may be *stale* rather than unknown, and no
 * comparison here would tell. `servedFrom` and the guard in `src/app/offline-cache.tsx` are what
 * stand there — but only over the `viewer` *message*. This one is ungated by design, so a stale id
 * does now reach this function, and below it can be written into `META` when nothing has claimed
 * the cache. Traced rather than assumed: a stale id can only have come from a page already in
 * `PAGES`, writing it can only *add* purges (an unclaimed cache never purges at all), and the next
 * live render either agrees with it or purges against it.
 *
 * A `warm` posted by a page built before this change carries no `viewer` at all, which arrives as
 * `undefined` and is refused for the same reason. The next live render posts one.
 */
async function warm(viewer) {
  if (viewer === undefined) return;

  const meta = await caches.open(META);

  /*
   * Whose cache this is, settled before anything is put in it — the second half of M1d-07, and the
   * one the first fix missed.
   *
   * `rememberViewer` writes `VIEWER_KEY` only when the app is in a position to vouch for the
   * answer, and on the first load after this worker installs it is not: the worker did not handle
   * that navigation, so `servedFrom` is `null`, `ask()` answers nothing and the `viewer` message is
   * withheld. A reader who was **already signed in** when the worker first appeared therefore had a
   * tour cached under no key at all — and `rememberViewer`'s own `previous !== null` guard then
   * skips the purge on the way out, so the sign-out that follows deletes nothing. Reproduced in a
   * browser: nine Day Sheets cached with `VIEWER_KEY` absent, all nine still there after the
   * sign-out message. Same failure as the `undefined` one above, reached by never being told rather
   * than by being told "I don't know".
   *
   * So: an unclaimed cache is claimed here, and a cache claimed by somebody else is left alone.
   *
   * Claimed *here* and not by the crawl, which is a real difference and the ordering is deliberate:
   * this runs before the throttle below and before the first fetch, so a `warm` that is throttled
   * away, or one whose `/` comes back a redirect, still leaves the cache claimed. That is what
   * stops a throttled load from having to leave it unclaimed for ten minutes. The cost is that the
   * key can name a reader whose crawl stored nothing, which no other part of this file minds.
   *
   * The refusal is deliberately not a purge — this value can be a *stale* id off a cached page, and
   * M1d-06's rule is that a claim nothing vouches for must never delete a tour. It is sticky for
   * the life of the document rather than for one crawl: the effect that posts this only re-runs
   * when `viewer` changes, and the `online` retry re-posts the same refused value. What ends it is
   * the next document load whose own auth check succeeds.
   */
  const stored = await meta.match(VIEWER_KEY);
  const next = viewer === null ? "" : String(viewer);
  if (stored) {
    if ((await stored.text()) !== next) return;
  } else {
    await meta.put(VIEWER_KEY, new Response(next));
  }

  const last = await meta.match(WARMED_KEY);
  if (last) {
    const at = Number(await last.text());
    if (Number.isFinite(at) && Date.now() - at < WARM_INTERVAL) return;
  }

  const index = await fetch("/", { credentials: "same-origin", headers: WARM_HEADERS }).catch(
    () => null,
  );
  if (!isStorable(index)) return;

  // Written before the crawl, not after: a warm that dies half way through a tunnel should not be
  // retried on the very next navigation, and half a tour cached is still most of a tour cached.
  await meta.put(WARMED_KEY, new Response(String(Date.now())));

  const pages = await caches.open(PAGES);
  const shell = await caches.open(SHELL);
  const html = await index.clone().text();
  await store(pages, "/", index);

  const assets = new Set(html.match(STATIC_REF) ?? []);
  const days = [...new Set(html.match(DAY_LINK) ?? [])];

  /** Whether every asset this build references came back. Only a clean run may prune the shell. */
  let everyAsset = true;

  for (let start = 0; start < days.length; start += WARM_CONCURRENCY) {
    await Promise.all(
      days.slice(start, start + WARM_CONCURRENCY).map(async (path) => {
        const response = await fetch(path, {
          credentials: "same-origin",
          headers: WARM_HEADERS,
        }).catch(() => null);
        if (!isStorable(response)) {
          everyAsset = false;
          return;
        }
        for (const asset of (await response.clone().text()).match(STATIC_REF) ?? []) {
          assets.add(asset);
        }
        await store(pages, path, response);
      }),
    );
  }

  /*
   * The offline page and the install's own files. Fetched before the assets below so that what
   * the offline page references is counted among them — it is a screen like any other and needs
   * the same stylesheet to look like one.
   */
  for (const path of PRECACHE_PATHS) {
    const response = await fetch(path, {
      credentials: "same-origin",
      headers: WARM_HEADERS,
    }).catch(() => null);
    if (!isStorable(response)) {
      everyAsset = false;
      continue;
    }
    if ((response.headers.get("content-type") ?? "").includes("text/html")) {
      for (const asset of (await response.clone().text()).match(STATIC_REF) ?? []) {
        assets.add(asset);
      }
    }
    await store(shell, path, response);
  }

  /*
   * The build's own files, taken from the markup that references them rather than from a list
   * generated at build time. There is no build step wiring a manifest into this worker, and the
   * pages just fetched name every stylesheet and chunk the app needs to draw itself — so the pages
   * and the code that renders them are cached in the same pass and cannot drift apart.
   *
   * Without this a phone that installed the app and immediately lost signal would reload into
   * unstyled, unhydrated HTML: the documents are in the cache and the CSS that makes them a day
   * sheet is not.
   *
   * Fonts are the one thing this takes from the markup rather than from the truth. The stylesheet
   * declares twenty-seven `.woff2` cuts and names them *relatively*, as `url(../media/…)`, so the
   * pattern above cannot see them and only the seven the document preloads are stored. That is
   * deliberate now that it has been measured: the seven are the ones `next/font` decided this
   * document needs, and the other twenty are subsets for scripts the app does not set — three
   * hundred kilobytes, downloaded to a phone at a load-in, so that a sentence in a comment can be
   * true. If a screen ever renders text those cuts cover, this is where to change it.
   */
  await Promise.all(
    [...assets].map(async (path) => {
      if (await shell.match(path, { ignoreSearch: true })) return;
      const response = await fetch(path, { credentials: "same-origin" }).catch(() => null);
      if (!isStorable(response)) {
        everyAsset = false;
        return;
      }
      await store(shell, path, response);
    }),
  );

  /*
   * Throw away the Days this reader can no longer read.
   *
   * This is about more than disk. A Day pulled from the routing, or one on a Tour somebody has
   * been taken off, would otherwise sit here and keep opening offline long after the Tour view
   * stopped linking to it. The crawl above just asked the server what this reader's Days are, and
   * that answer is complete on its own — it does not depend on whether a stylesheet came back, so
   * it is not gated on the asset crawl below it.
   */
  const kept = new Set(["/", OFFLINE_PATH, ...days]);
  for (const request of await pages.keys()) {
    if (!kept.has(new URL(request.url).pathname)) {
      await pages.delete(request);
    }
  }

  /*
   * And throw away the build before this one.
   *
   * `/_next/static/` names are content hashes, so nothing in there is ever updated in place — a
   * deploy adds a whole new set beside the old one and the cache grows by the size of the app
   * every time. On a phone that is on the same tour for six weeks that is the difference between
   * a few megabytes and a storage warning, and a browser that hits its quota may drop the whole
   * origin's storage rather than the part nobody wants.
   *
   * Only when every asset came back. A crawl that lost signal half way through has an incomplete
   * idea of what the current build references, and pruning against that would delete files the app
   * is using — turning a patchy connection into a broken offline app, which is the exact opposite
   * of the job.
   */
  if (!everyAsset) return;

  for (const request of await shell.keys()) {
    const path = new URL(request.url).pathname;
    if (path.startsWith("/_next/static/") && !assets.has(path)) {
      await shell.delete(request);
    }
  }
}
