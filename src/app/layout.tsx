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
        <OfflineCache viewer={await viewerId()} />
        {children}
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
 * **This is the second `getClaims()` on the request**, after the proxy's, and on a project still
 * issuing HS256 tokens that is a second round trip to the auth server per render rather than a
 * local verify. Accepted rather than hidden, because the two honest ways out are both worse from
 * here: parsing the session cookie by hand puts a copy of `@supabase/ssr`'s storage format in this
 * file, and threading the proxy's answer through on a response header means editing `src/proxy.ts`,
 * which this task does not own. Recorded against M1d-03, which sets the production signing keys
 * and can make both calls local in one setting.
 */
async function viewerId(): Promise<string | null | undefined> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.getClaims();

  if (error) return undefined;
  return data?.claims.sub ?? null;
}
