import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import type { Database } from "@/lib/supabase/database.types";
import { AUTH_COOKIE_OPTIONS, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/supabase/env";

/**
 * Session refresh, and the signed-out gate (M1c-01).
 *
 * `proxy.ts`, not `middleware.ts`. The `middleware` convention is deprecated and renamed as of
 * Next.js 16 — see `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/
 * proxy.md`. The file sits beside `app/`, so in this repo that is `src/proxy.ts`.
 *
 * Two jobs, and the first is the one `src/lib/supabase/server.ts` has been waiting for.
 *
 * A Supabase session is a short-lived access token plus a refresh token, both held in cookies. It
 * has to be refreshed before it expires or the app silently signs itself out an hour into a load
 * -in. Only something that runs before the response headers are committed can write the refreshed
 * cookies, and a Server Component cannot — which is why the server client swallows that failure.
 * This is what makes swallowing it safe: every request that matches below passes through here
 * first, and the refresh happens on a response we still own.
 *
 * The second job is authentication and nothing more. Whether a signed-in account resolves to a
 * Person, and what that Person may read, is RLS's answer (docs/adr/0002) and is settled per query
 * rather than per request. The proxy has no business asking Postgres who anyone is on every
 * navigation — and the Next.js docs are explicit that this is not the place to enforce
 * authorization anyway, because Server Functions can be reached by direct POST.
 */

/**
 * The public prefixes, and everything under them is reachable signed out.
 *
 * `/auth` is the sign-in page, the callback the emailed link lands on, and the page an account that
 * is not yet on a Tour is sent to. A prefix rather than a list, so a new auth screen does not have
 * to remember to register itself.
 *
 * `/s` is the Share Link view (M1c-08), and it is logged-out by construction: a promoter holding a
 * link has no account and never will. What they may read is decided by the policies against the
 * token in the header (M1a-04), so there is nothing for this function to add — and a great deal for
 * it to break, because without this entry a share URL redirects to a sign-in form nobody sent them
 * to and the feature simply does not exist.
 *
 * Both get the `no-store` treatment at the bottom of this file. For `/auth` that is because those
 * responses carry `Set-Cookie`; for `/s` it is because expiry and revocation are checked on every
 * request, which is the whole of M1a-04's argument for a row in a table over a signed JWT — a stored
 * copy is a link that cannot be withdrawn.
 *
 * `/api/cron/keepalive` is not a surface anybody reads; it is the daily Supabase keep-alive
 * (M1d-11), which Vercel's scheduler invokes with no session. One path, not `/api/cron`, so a later
 * route under it is not signed-out by accident. Against `next start` the gate answered it with a
 * `307` to the sign-in form, so without this entry it cannot run there; whether this proxy runs at
 * all for a scheduler invocation on Vercel was not measured, and this entry makes that not matter.
 * It does not make the route public on Vercel: measured on the PR's preview, its `schedule/v1beta`
 * trigger leaves it unroutable — GET `404`, POST answered by the not-found page. Where it is
 * reachable, `handleSchedule` checks only that the request is shaped like a schedule dispatch, which
 * is not authentication; the route's own comment has the measurement.
 *
 * `/api/cron/sandbox-cleanup` is the hourly Sandbox cleanup (M3-09) and is listed for the same
 * reason. It matters more there, because that route holds the secret key: the trigger in
 * `vercel.json` is what keeps it unroutable, and this entry neither adds to nor takes from that.
 *
 * `/api/hooks/send-email` is Supabase Auth's send-email hook (M3-09), called by the auth server
 * with no session. Unlike the two above it is meant to be reachable, and its gate is the Standard
 * Webhooks signature the route checks before reading anything.
 */
const PUBLIC_PREFIXES = [
  "/auth",
  "/s",
  "/api/cron/keepalive",
  "/api/cron/sandbox-cleanup",
  "/api/hooks/send-email",
] as const;

const SIGN_IN_PATH = "/auth/sign-in";

const CALLBACK_PATH = "/auth/callback";

export async function proxy(request: NextRequest) {
  // Reassigned in `setAll` below: writing a cookie means rebuilding the response around the
  // updated request, so this cannot be a `const` that is mutated in place.
  let response = NextResponse.next({ request });

  // The cache directives `@supabase/ssr` hands to `setAll`, kept so they can be put back on
  // whichever response actually leaves — which is often a redirect built from scratch, not this
  // one. Only these; the rest of `response.headers` is Next's own middleware plumbing and has no
  // business being copied onto a redirect.
  const cacheHeaders: Record<string, string> = {};

  const supabase = createServerClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    cookieOptions: AUTH_COOKIE_OPTIONS,
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      /*
       * The second argument is not decoration. When `@supabase/ssr` writes auth cookies it hands
       * back `Cache-Control: private, no-cache, no-store…` and expects them on the same response,
       * because a response carrying a `Set-Cookie` is a response that must never be held by a CDN
       * or a reverse proxy — one cached copy of it serves one person's session token to whoever
       * asks next. Dropping the headers is the kind of bug that cannot happen in development and
       * happens immediately behind an edge cache.
       */
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
        for (const [header, value] of Object.entries(headers)) {
          cacheHeaders[header] = value;
          response.headers.set(header, value);
        }
      },
    },
  });

  /*
   * `getClaims()` rather than `getSession()`. It refreshes an access token that is about to
   * expire — which is the whole point of running here — and then verifies the JWT, locally
   * against the project's public signing key where the project uses one, and by asking the auth
   * server where it does not. `getSession()` alone returns whatever the cookie says without
   * checking it, and a cookie is not a thing to trust.
   *
   * An error here means no usable session: no cookies, a refresh token that has been rotated
   * away, a JWT that does not verify. All of them are the same answer — signed out. Note what
   * that lumps in: if the auth server or its JWKS endpoint is unreachable, a perfectly valid
   * unexpired session reads as signed out and the whole touring party is bounced to the sign-in
   * screen. That is the fail-closed direction and it is the right one, but it is a real outage
   * mode rather than a theoretical one. Cookies survive, so recovery is automatic.
   */
  const { data, error } = await supabase.auth.getClaims();
  const signedIn = !error && Boolean(data?.claims);

  const { pathname } = request.nextUrl;
  const isPublic = PUBLIC_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  /*
   * A sign-in link that arrived at the wrong path, forwarded to the callback rather than thrown
   * away. This is not defensive programming for its own sake — it is the documented failure of
   * the thing above it. Supabase does not reject an `emailRedirectTo` that is missing from the
   * project's redirect allow-list; it quietly substitutes the bare Site URL, so the emailed link
   * becomes `https://…/?token_hash=…` and lands on the site root. Without this the gate below
   * strips the query, the reader gets an unexplained sign-in form, and requesting another link
   * reproduces it exactly — forever, with nothing logged. The first production deploy is in that
   * state until M1d-03 fills in the allow-list, and so is every new preview domain.
   */
  if (!isPublic && hasSignInToken(request)) {
    return redirectTo(request, response, CALLBACK_PATH, { keepQuery: true, cacheHeaders });
  }

  /*
   * A signed-out Server Function call, and the answer is not the obvious one (M1c-07).
   *
   * The first version of this branch answered 401, on the strength of a claim that turned out to
   * be false — that an action id posted to a route which does not import it comes back unrun. It
   * does not. `getServerModuleMap()` in `server/app-render/action-handler.js` is **global**, and
   * `selectWorkerForForwarding` forwards the POST to a worker that owns the action. Measured on a
   * production build: `signOut`, whose manifest lists only `/auth/no-access` and `/`, POSTed to
   * `/auth/sign-in` returned the identical `x-action-redirect` flight response it returns at the
   * routes that do own it. `next dev` answers `200 {}` to the same call, which is how the wrong
   * claim survived being checked — see AGENTS.md.
   *
   * So this function cannot gate Server Functions and must not pretend to. `/auth/*` is public by
   * construction, every action in the app is reachable through it, and no matcher fixes that. The
   * gate is `requireSignedInPerson` inside each one (`src/lib/auth/person.ts`).
   *
   * What is left is making the two shapes fail *usefully*, which is docs/adr/0004's business
   * rather than authentication's. They behave differently, and both were measured.
   *
   * The `fetch` a hydrated page sends is let through, to reach the action that refuses it and
   * hands back a state the form renders in place — "that didn't save", beside the field it
   * belongs to. Turning it away here was worse than doing nothing: Next's client throws on a
   * response it cannot parse as a flight stream, and there is no `error.tsx` under `src/app` to
   * catch that.
   *
   * The ordinary form post a page makes before it has hydrated carries no `next-action` header at
   * all — the id rides in a `$ACTION_ID_…` body field. That shape is *not* forwarded: its ids are
   * validated against the route it arrives at, so a 307 to the sign-in page turns it into a 500
   * reading "Failed to find Server Action". Reproduced. 303 instead, the one redirect that turns
   * a POST into a GET, so the reader lands on the sign-in screen and can start again.
   */
  if (!signedIn && !isPublic) {
    if (isFetchServerFunctionCall(request)) {
      return response;
    }

    if (isFormServerFunctionCall(request)) {
      return redirectTo(request, response, SIGN_IN_PATH, { cacheHeaders, status: 303 });
    }
  }

  if (!signedIn && !isPublic) {
    return redirectTo(request, response, SIGN_IN_PATH, { cacheHeaders });
  }

  /*
   * A signed-in reader has no business on the sign-in form — unless the form is carrying the only
   * explanation of something that just failed. The callback answers a dead link with
   * `?error=link`, and on a shared venue laptop the account already in the browser is not the one
   * that opened the link: without this exception the message is swallowed, the reader is bounced
   * to `/`, and they are looking at somebody else's tour with no idea why theirs did not open.
   */
  /*
   * Nor does it apply to a demo visitor's anonymous session (M3-09). A visitor has no sign-out —
   * the account menu withholds it from them since M3-13 — so without this a crew member who tried the demo on their phone could not reach this form in that
   * browser until the account was deleted a day later (PR #78's review; reproduced as a `307` to
   * `/`). A link from this form signs the browser in as the real account in place of the anonymous
   * one, which then waits for the hourly cleanup like any other.
   */
  const anonymous = data?.claims?.is_anonymous === true;

  if (
    signedIn &&
    !anonymous &&
    pathname === SIGN_IN_PATH &&
    !request.nextUrl.searchParams.has("error")
  ) {
    return redirectTo(request, response, "/", { cacheHeaders });
  }

  /*
   * The auth routes mint and destroy sessions, and as of M1c-07 they do it entirely from Server
   * Functions writing through `cookies()` — the last Route Handler here was the callback, which is
   * a page and an action now — which has no response object to hang headers on, so
   * the `Cache-Control` that `@supabase/ssr` hands to `setAll` above never gets set on the way
   * out of the callback. Setting it here covers them, because a proxy response's headers are
   * merged onto the response the route produces. Same reason as above: a cacheable response
   * carrying a `Set-Cookie` is one stored copy away from handing a session to a stranger.
   *
   * `/s/*` is in this set too and for a different reason, which is why the two share a constant
   * rather than a rationale (M1c-08). A Share Link carries no cookie at all — it is `anon` plus a
   * token in a header. What it does carry is expiry and revocation, checked inside
   * `private.share_link_day_id()` on every single request, which is the entire reason M1a-04 chose
   * a row in a table over a signed JWT it could not withdraw. A cached share sheet gives that back:
   * an admin revokes the link, and a CDN or a browser keeps answering with the day sheet. So the
   * one screen in this app that an outsider reads is also the one that must never be stored.
   * `public/sw.js` skips the same prefix, for the same sentence.
   */
  if (isPublic) {
    response.headers.set(
      "Cache-Control",
      "private, no-cache, no-store, must-revalidate, max-age=0",
    );
  }

  return response;
}

/**
 * A Server Function called by a page that has hydrated: a `fetch`, with the action id in a header.
 * `next-action` is `ACTION_HEADER` in `client/components/app-router-headers.js`. The method test is
 * what keeps a navigation carrying a forged header out of it.
 */
function isFetchServerFunctionCall(request: NextRequest) {
  return request.method === "POST" && request.headers.has("next-action");
}

/**
 * A Server Function called by a page that has *not* hydrated: an ordinary `<form>` post, with the
 * action id in a `$ACTION_ID_…` body field and no header to read. This is the shape the sign-in
 * form and the day editor both rely on working (M1c-01), so it is not a rare case.
 *
 * Classified the way Next classifies it — `server/lib/server-action-request-meta.js` tests the
 * method and a `multipart/form-data` content type and nothing else — rather than by reading the
 * body, which cannot be done here without consuming the stream the route still needs. Nothing else
 * in this app posts multipart, so the only cost of the imprecision is redirecting a future upload
 * form that a signed-out caller could not have completed anyway.
 */
function isFormServerFunctionCall(request: NextRequest) {
  return (
    request.method === "POST" &&
    (request.headers.get("content-type") ?? "").startsWith("multipart/form-data")
  );
}

/**
 * The two shapes a sign-in link can carry — see the callback for which is which — and `code` is
 * only one of them at the site root (M1c-08, from M1c-02's review).
 *
 * `token_hash` is unambiguous: it is what `supabase/templates/magic-link.html` sends, no other part
 * of this app or the web uses that name, and a request carrying one anywhere is a sign-in link that
 * missed. `code` is not. It is the PKCE fallback, it is the most generic parameter name in the
 * world, and honoured everywhere it silently hijacked any request that happened to carry one into a
 * sign-in attempt — a promoter code, a discount code, a Share Link that had been built that way.
 * Latent rather than live, because nothing in the app used `code` until this task went looking.
 *
 * The narrowing is exact, not a guess about which routes are safe. This branch exists for one
 * documented failure: Supabase does not reject a `redirect_to` missing from the project's allow-list,
 * it substitutes **the bare Site URL** — so the emailed link becomes `https://site/?code=…` and
 * lands on the root, with the path it asked for gone entirely. The root is therefore the only place
 * a stray `code` can be a sign-in link, and everywhere else it is somebody else's parameter.
 *
 * Checked rather than reasoned about: the `/auth/v1/verify` curl under "Deploying" in AGENTS.md
 * shows the substitution happening, and it answers with the Site URL itself — no path, no query of
 * its own.
 */
function hasSignInToken(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  if (params.has("token_hash")) {
    return true;
  }

  return request.nextUrl.pathname === "/" && params.has("code");
}

/**
 * Redirect, carrying any cookies the refresh above just wrote.
 *
 * `NextResponse.redirect` builds a fresh response, so a refreshed session written onto `response`
 * would be dropped on the floor and the next request would have to refresh again — or, once the
 * old refresh token had been rotated out, fail to.
 *
 * `cacheHeaders` travels with them, for the same reason `setAll` is handed it in the first place.
 * A refresh here produces a redirect carrying `Set-Cookie`, and a response carrying `Set-Cookie`
 * must never be held by a CDN — one stored copy of a 307 hands the next caller somebody else's
 * session. Copying the cookies and leaving the cache directives behind is the version of this bug
 * that cannot happen in development and happens immediately behind an edge cache, which is
 * precisely what the comment on `setAll` above warns about. Only those headers are copied: the
 * rest of the proxied response is Next's own middleware plumbing.
 *
 * The query string is dropped unless the caller asks to keep it. Carrying it to the sign-in
 * screen would only take whatever was on a protected URL along for the ride; carrying it to the
 * callback is the entire point of going there.
 */
function redirectTo(
  request: NextRequest,
  response: NextResponse,
  pathname: string,
  {
    keepQuery = false,
    cacheHeaders = {},
    status,
  }: { keepQuery?: boolean; cacheHeaders?: Record<string, string>; status?: 303 } = {},
) {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  if (!keepQuery) {
    url.search = "";
  }

  const redirect = NextResponse.redirect(url, status ? { status } : undefined);
  for (const cookie of response.cookies.getAll()) {
    redirect.cookies.set(cookie);
  }
  for (const [header, value] of Object.entries(cacheHeaders)) {
    redirect.headers.set(header, value);
  }

  return redirect;
}

export const config = {
  matcher: [
    /*
     * Everything except Next's own static output and the files in `public/`. Without a matcher
     * the proxy runs on every asset request, which would mean a Supabase round trip per icon.
     *
     * The extension list is what `public/` actually holds plus the obvious near neighbours; the
     * app's own images go through `_next/image`, which is excluded by name.
     *
     * `js` is on that list for `public/sw.js`, and it is the one entry that is load-bearing rather
     * than a saved round trip (M1d-01, fixed in M1d-03). A service worker script that answers with
     * a redirect is a hard registration failure — not a retry, not a warning — so while `.js` was
     * missing here a signed-out request for `/sw.js` got a 307 to the sign-in form and offline
     * reading simply did not exist for anyone who had not signed in first. There is nothing to
     * protect: the worker is the same public asset for every reader, and what it may *cache* is
     * whatever the session it fetches with is allowed to read, which is RLS's answer per request
     * (docs/adr/0002) and not this matcher's.
     *
     * `[^/]*` rather than `.*` before the extension, so the exclusion means what the sentence
     * above says it means — a file at the root, in `public/`. Written with `.*` it excludes any
     * path whose last segment ends in one of these at any depth, which would quietly take a
     * future `/tour/[id]/opengraph-image.png` or a Share Link ending `.xml` out of the gate.
     *
     * **`favicon.ico` is named and is now redundant**, twice over: `[^/]*\.ico$` already covers it,
     * and since M2-28 item 6 there is no `favicon.ico` in the tree — the tab icon is
     * `src/app/icon.svg`, which Next serves at `/icon.svg` and the `svg` entry excludes. Kept
     * because a browser probes that path unprompted whatever is in the tree.
     *
     * **The extension is load-bearing for anything Next's `icon` convention serves, and the local
     * docs' spelling is not what Next does.** `app-icons.md` shows `href="/icon?<generated>"`;
     * measured against a production build, `/icon` and `/apple-icon` both answer `307` to
     * `/auth/sign-in` while `/icon.svg` and `/apple-icon.png` answer `200`. So a new icon file has
     * to be checked against this matcher by its real served path — and a nested one, which the
     * convention allows at `app/**\/*`, is not excluded by the anchor above: `app/day/icon.svg` is
     * served at `/day/icon.svg` and would be redirected signed out.
     */
    "/((?!_next/static|_next/image|favicon.ico|[^/]*\\.(?:js|svg|png|jpg|jpeg|gif|webp|ico|txt|xml|webmanifest)$).*)",
  ],
};
