import type { NextConfig } from "next";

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
};

export default nextConfig;
