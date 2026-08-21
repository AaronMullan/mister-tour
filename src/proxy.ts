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
 * Everything under `/auth` is reachable signed out: the sign-in page, the callback the emailed
 * link lands on, and the page an account that is not yet on a Tour is sent to. One prefix rather
 * than a list, so a new auth screen does not have to remember to register itself.
 *
 * The Share Link view (M1c-08) is the other public surface. It is logged-out by construction — a
 * promoter holding a link has no account — so its route joins this when it lands.
 */
const PUBLIC_PREFIX = "/auth";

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
  const isPublic = pathname === PUBLIC_PREFIX || pathname.startsWith(`${PUBLIC_PREFIX}/`);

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
  if (signedIn && pathname === SIGN_IN_PATH && !request.nextUrl.searchParams.has("error")) {
    return redirectTo(request, response, "/", { cacheHeaders });
  }

  /*
   * The auth routes mint and destroy sessions, and they do it from Route Handlers and Server
   * Actions writing through `cookies()` — which has no response object to hang headers on, so
   * the `Cache-Control` that `@supabase/ssr` hands to `setAll` above never gets set on the way
   * out of the callback. Setting it here covers them, because a proxy response's headers are
   * merged onto the response the route produces. Same reason as above: a cacheable response
   * carrying a `Set-Cookie` is one stored copy away from handing a session to a stranger.
   */
  if (isPublic) {
    response.headers.set(
      "Cache-Control",
      "private, no-cache, no-store, must-revalidate, max-age=0",
    );
  }

  return response;
}

/** The two shapes a sign-in link can carry — see the callback for which is which. */
function hasSignInToken(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  return params.has("token_hash") || params.has("code");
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
  }: { keepQuery?: boolean; cacheHeaders?: Record<string, string> } = {},
) {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  if (!keepQuery) {
    url.search = "";
  }

  const redirect = NextResponse.redirect(url);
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
     * `[^/]*` rather than `.*` before the extension, so the exclusion means what the sentence
     * above says it means — a file at the root, in `public/`. Written with `.*` it excludes any
     * path whose last segment ends in one of these at any depth, which would quietly take a
     * future `/tour/[id]/opengraph-image.png` or a Share Link ending `.xml` out of the gate.
     */
    "/((?!_next/static|_next/image|favicon.ico|[^/]*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|webmanifest)$).*)",
  ],
};
