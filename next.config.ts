import type { NextConfig } from "next";

import { MAX_IMAGE_BYTES } from "./src/lib/tour/upload";

const nextConfig: NextConfig = {
  /*
   * Let `next dev` serve `/_next/*` to a browser sitting on `127.0.0.1` (M1c-05).
   *
   * Next's dev server refuses cross-site requests for its own internals, and its allow list is
   * `localhost` plus whatever it was bound as — so `127.0.0.1` is not on it. Local sign-in always
   * lands there, because the Supabase stack's site URL is `http://127.0.0.1:3000` and the emailed
   * magic link opens on that host.
   *
   * WHAT ACTUALLY TRIPS IT, measured rather than assumed, because the first version of this comment
   * got it wrong and an adversarial review caught it. A plain same-origin `<script src>` is **not**
   * blocked: it carries no `Origin` and `sec-fetch-site: same-origin`, and
   * `block-cross-site-dev.js` allows exactly that — "Allow requests with no origin since those are
   * just GET requests from same-site". The 403 needs either an `Origin: http://127.0.0.1:3000`
   * header or a request the browser classifies `sec-fetch-site: cross-site`; verified by curling a
   * live dev server with each shape in turn, 200 for the first and 403 for the other two.
   *
   * Browser-automation tooling sends those shapes, which is how this surfaced: driving the app
   * through Claude-in-Chrome, `/_next/hmr` and two static chunks — one of them Next's client
   * runtime — came back 403, so React never loaded and every client component was inert. The page
   * renders, a button takes its click, and nothing happens. Toggling only this line, against the
   * same wiped `.next`, flips hydration off and back on.
   *
   * So it stays: it costs nothing, applies to dev only, and makes the app drivable by the tooling
   * that reviews it. It is *not* known to affect a human developer typing the URL by hand, and the
   * claim that it had silently broken the sign-in form since M1c-01 is withdrawn — nothing
   * established that.
   */
  allowedDevOrigins: ["127.0.0.1"],

  /**
   * How big a Server Function's request body may be (M2-08).
   *
   * Next caps it at 1 MB by default, which is smaller than a photograph of a running order — so
   * without this the image half of `/chat` would fail at the framework edge, before `readSource`
   * ran, and the reader would meet the error boundary rather than a sentence about their file.
   *
   * **Derived from `MAX_IMAGE_BYTES` rather than written beside it**, because two numbers that must
   * stay in a fixed relationship and are typed out separately are two numbers that drift. That
   * constant is what the browser and the Server Function both refuse against; this is the framework
   * ceiling above it, with room for what `multipart/form-data` adds — Next's own guidance puts the
   * boundaries, part headers and field metadata at 10–20 KB for a typical upload, and this leaves
   * an order of magnitude more than that.
   *
   * It is a ceiling and not a permission. A body under it still meets `checkUpload` in `readSource`,
   * and past that the bucket's own 10 MiB `file_size_limit` and `allowed_mime_types`.
   */
  experimental: {
    serverActions: {
      bodySizeLimit: MAX_IMAGE_BYTES + 500_000,
    },
  },

  /**
   * Nothing in this app may be put in a frame (M1c-07).
   *
   * The sign-in callback is why. It used to establish a session from a bare `GET`, which is a
   * zero-click login CSRF; it now asks first, which makes it a **one-click** one — and a one-click
   * confirmation with no framing defence is a clickjack target. An attacker requests a link to
   * their own address, frames the callback invisibly under a decoy button, and spends one stolen
   * click to sign a tour manager into their tour. Next's `Origin`/`Host` check does not help: the
   * submit genuinely comes from this origin, from inside the frame.
   *
   * Found by an adversarial review of the PR that introduced the confirmation, which is exactly
   * the class of thing it is for — the fix made the old attack harder and a new one possible.
   *
   * Both headers, because they are not the same thing: `frame-ancestors` is the one that is
   * actually specified and the one modern browsers honour, and `X-Frame-Options` is what an older
   * one reads. Applied to every route rather than to `/auth`, because there is no screen here that
   * wants to be embedded and the toggle on the day editor is one click too.
   */
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
          // A sign-in URL carries a bearer token in its query string; do not hand it to whatever
          // the reader clicks next.
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
      {
        /*
         * The one route that serves bytes somebody else uploaded, from this app's own origin
         * (M2-08). `default-src 'none'; sandbox` on top of the closed content-type list in
         * `src/app/sources/[id]/file/route.ts` and the `nosniff` above: three separate reasons a
         * Source cannot execute in this app's security context, and the one that will still hold
         * when M2-09 serves a PDF, which is a format with a scriptable viewer.
         *
         * **It is here and not on the route's own `Response`, because a header set there does not
         * survive.** Measured against `next start`: the route returned
         * `content-security-policy: default-src 'none'; sandbox` and the browser was served
         * `frame-ancestors 'none'` — the catch-all above wins over a header a Route Handler sets
         * for the same key. A second, more specific entry here does not lose that way, and
         * `frame-ancestors` is restated so this route keeps it too.
         */
        source: "/sources/:id/file",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'none'; default-src 'none'; sandbox",
          },
        ],
      },
    ];
  },

  /*
   * There is deliberately no `experimental.useOffline` here (M1d-01).
   *
   * It is the flag anybody adding offline support to a Next.js 16 app reaches for, and it does the
   * one thing docs/adr/0004 forbids: a Server Action that fails with no connection stops throwing,
   * stays pending, and is retried when the connection returns — a write queue, arriving as a line
   * of config. The ADR is explicit that writes fail loudly and that retrofitting local-first is a
   * re-founding of the data layer rather than an addition to it, so turning this on is an ADR
   * change and not a config change.
   *
   * The offline *reading* it is often confused with is `public/sw.js`, and the guide at
   * `node_modules/next/dist/docs/01-app/02-guides/offline-support.md` says as much in a note: this
   * flag covers soft navigations into prefetched routes, and a full page load with no connection
   * needs a service worker.
   */
};

export default nextConfig;
