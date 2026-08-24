import type { Metadata, Viewport } from "next";
import { Archivo, Barlow_Condensed, IBM_Plex_Mono } from "next/font/google";

import { createServerSupabaseClient } from "@/lib/supabase/server";

import "./globals.css";
import { OfflineCache } from "./offline-cache";

/**
 * Three faces, one job each (M1b-02). `next/font` self-hosts them, which matters more here than
 * on most sites: ADR 0004 says the Day Sheet has to render in a venue with no signal, and a
 * stylesheet fetched from Google at load-in is a request that will not come back.
 *
 * Barlow Condensed and IBM Plex Mono have no variable cut on Google Fonts, so their weights are
 * listed — exactly the ones the artboards use, and no more. Archivo does, so it is loaded as one
 * variable file covering the whole 100–900 range for less weight on the wire than its three
 * static cuts would cost.
 */
const barlowCondensed = Barlow_Condensed({
  variable: "--font-barlow-condensed",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

const archivo = Archivo({
  variable: "--font-archivo",
  subsets: ["latin"],
});

const ibmPlexMono = IBM_Plex_Mono({
  variable: "--font-ibm-plex-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "Mister Tour",
  description: "Day sheets, schedules, venues and accommodation for the whole touring party.",
  /*
   * The parts of an install that live in `<meta>` rather than in `src/app/manifest.ts` (M1d-02).
   *
   * What this actually emits was read out of the built HTML rather than assumed, because it is not
   * what a decade of PWA tutorials say: Next writes `mobile-web-app-capable`, not the Apple-
   * prefixed tag those tutorials still use, which browsers have deprecated in favour of it.
   *
   * The status bar is the one with no manifest equivalent, and it is `black` rather than
   * `default` — default is white with black text, sitting directly above a `#101519` ground.
   * `black-translucent` would be the closer match and is deliberately not used: it puts the page
   * *underneath* the status bar, so the Tour view's top bar would render with the clock over it
   * unless every screen grew safe-area padding.
   *
   * `title` is the label under the home-screen icon, set here so it is the app's name whichever
   * screen somebody installed from — a Day Sheet's `<title>` is that Day, and an icon on a phone
   * saying "2 Sep" for the rest of the tour is worse than no icon.
   */
  appleWebApp: {
    capable: true,
    title: "Mister Tour",
    statusBarStyle: "black",
  },
};

export const viewport: Viewport = {
  themeColor: "#101519",
  colorScheme: "dark",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${barlowCondensed.variable} ${archivo.variable} ${ibmPlexMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">
        {/*
          Wrapping rather than sitting beside `children` since M1d-05: the banner still renders
          first, but anything inside the app can now read `useOffline()` and agree with it. The
          children are a server-rendered slot passed through a client component, so nothing below
          becomes client code by being in here.
        */}
        <OfflineCache viewer={await viewerId()}>{children}</OfflineCache>
      </body>
    </html>
  );
}

/**
 * Which account this browser is reading as, for the offline cache and for nothing else (M1d-01).
 *
 * A cached page is one reader's RLS-filtered answer (docs/adr/0002), so `public/sw.js` has to be
 * able to tell that the person holding the phone has changed and drop what it holds. This is the
 * only thing that can tell it: the worker cannot see the session cookie, and the pages it stores
 * are HTML with no record in them of who they were rendered for.
 *
 * It is deliberately not an authorization check and must never grow into one. Nothing branches on
 * the answer; it is an opaque key that either matches the one the cache was filled under or does
 * not. Whether this account may read anything is settled per query by RLS, and the Next.js docs
 * are explicit that a layout is the wrong place to ask.
 *
 * `getClaims()` rather than `getSession()`, matching `src/proxy.ts`: it verifies the JWT instead
 * of believing the cookie. The three answers are three different things and the caller treats them
 * as three — an id, `null` for signed out, and `undefined` when the check itself failed and the
 * cache must be left alone rather than emptied.
 *
 * **This is the second `getClaims()` on the request**, after the proxy's, and M1d-03 measured what
 * that costs rather than leaving the estimate here. In production: nothing.
 *
 * M1d-01 recorded this as a second round trip to the auth server per render, on the grounds that
 * the project was still issuing HS256. That was wrong. A real access token from
 * `https://mistertour.app`, decoded out of the session cookie, has a header of
 * `{"alg":"ES256","kid":"81ed588b-…","typ":"JWT"}`, and that `kid` is the key the project's
 * `/auth/v1/.well-known/jwks.json` publishes. `GoTrueClient.getClaims` only falls back to a network
 * `getUser()` when `header.alg` starts with `HS`, or there is no `kid`, or WebCrypto is missing —
 * none of which hold. So it verifies locally.
 *
 * The public key is cached rather than re-fetched per client: `GLOBAL_JWKS` in
 * `@supabase/auth-js` is a module-level cache keyed by storage key. It is **not** fetched once and
 * kept: `fetchJwk` re-requests `/.well-known/jwks.json` when the cached copy is older than
 * `JWKS_TTL`, which is ten minutes, and whenever a token arrives with a `kid` the cached set does
 * not contain — which is what happens on every request for a moment after a signing key is rotated.
 *
 * **It is not shared with the proxy, and this comment said it was until M1d-07 measured it.**
 * Module-level means per module *instance*, and `GoTrueClient` is compiled into two of them: the
 * proxy's copy in `.next/server/chunks/[root-of-the-server]…` and the app's in
 * `.next/server/chunks/ssr/…`, which never load each other. Next 16 is explicit that the proxy
 * "can run outside of your application's main runtime", and on Vercel it is a function of its own.
 * So the two calls hold two caches and each fetches its own key — measured directly, one request
 * logging the proxy `signed-in` and this function erroring on a JWKS request that was refused
 * only for it.
 *
 * The honest number is therefore one key fetch per ten minutes **per runtime holding a copy**,
 * rather than one shared by both. Two in a single `next start` process, which is what was measured;
 * one apiece on Vercel if the proxy is the separate function its own config says it is, which was
 * not. Against one `getUser()` per call per render if this were HS256, still
 * small; just not paid by the pair.
 *
 * Deliberately left as it is, then. The two alternatives are both worse and neither buys much:
 * parsing the session cookie by hand would put a copy of `@supabase/ssr`'s storage format in this
 * file, and threading the proxy's answer through on a response header would couple a layout to the
 * proxy to save half of an occasional key fetch.
 *
 * Measured for the local stack as well, in M1d-07, because the paragraph above turns on it: a token
 * minted by `supabase start` carries `{"alg":"ES256","kid":"b81269f1-…"}`, and that `kid` is the one
 * the local project's own JWKS publishes. Dev verifies locally exactly as production does, so a
 * measurement taken against either applies to both.
 *
 * **Where `undefined` actually comes from, since the first answer to that was wrong (M1d-07).**
 * `src/proxy.ts` calls `getClaims` first on every request and reads a failure as signed out, so a
 * check that fails for *both* of them redirects a protected route to the sign-in form and this
 * function is never reached. That much held up. The inference drawn from it — that a success there
 * therefore protects this call — did not, because of the two caches above: the proxy can verify a
 * session happily while this call's own key request fails, and then a protected route renders with
 * `viewer: undefined`. Reproduced by refusing one JWKS request and letting the next through.
 *
 * Which is why nothing downstream may treat `undefined` as rare or as confined to `/auth/*`. The
 * worker refuses to crawl for a reader it cannot name (`warm` in `public/sw.js`), and that is the
 * guard, not the route.
 */
async function viewerId(): Promise<string | null | undefined> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.getClaims();

  if (error) return undefined;
  return data?.claims.sub ?? null;
}
