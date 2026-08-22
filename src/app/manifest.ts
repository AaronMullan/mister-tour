import type { MetadataRoute } from "next";

/**
 * The install manifest (M1d-02) — what a phone reads when somebody adds the app to their home
 * screen. Next.js serves this file at `/manifest.webmanifest` and writes the `<link>` for it; see
 * `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/01-metadata/manifest.md`.
 *
 * Installing is not a nice-to-have on this project. ADR 0004 ends by saying a PWA with a
 * home-screen install is what covers the crew case without a second codebase, and the offline
 * cache in `public/sw.js` is worth much less from a browser tab that gets closed — an installed
 * app is the thing that is still on the phone when the venue turns out to have no signal.
 *
 * Every colour here is a token from `src/app/globals.css`, written as hex because a manifest is
 * JSON and cannot reference a custom property. `background_color` is the ground the splash screen
 * paints while the app starts, and it has to be the ground the app itself paints or the launch
 * flashes white — which on a dark app reads as a broken load.
 *
 * `display: standalone` is what removes the browser chrome, and it is why `src/app/icons.tsx`
 * grew a back chevron in M1c-04: a standalone window has no browser back button, so a Day Sheet
 * without one is a dead end on exactly the device this exists for.
 *
 * `orientation` is deliberately absent. A day sheet is read one-handed in portrait and a printed
 * one is read in landscape on a tablet at front of house; locking it would only take away a
 * choice the reader is better placed to make.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    /*
     * `id` pins the install identity independently of `start_url`. Without it a browser derives
     * the identity from the start URL, so the day that URL changes the phone treats the app as a
     * second, different app — and the crew end up with two icons, one of which no longer works.
     */
    id: "/",
    name: "Mister Tour",
    short_name: "Mister Tour",
    description: "Day sheets, schedules, venues and accommodation for the whole touring party.",
    /*
     * The Tour view, which is the app's front door and the screen `public/sw.js` warms from. Not a
     * Day Sheet: which Day matters changes every morning, and an installed icon that opens on the
     * 31st of August for the rest of the tour is worse than no icon.
     */
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#101519",
    theme_color: "#101519",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      /*
       * The maskable cut is a separate file rather than a second `purpose` on the one above.
       * A launcher crops a maskable icon to its own shape and only guarantees the middle 80%, so
       * the two need different margins — see `scripts/icons.mts`. Declaring one file as both is
       * how an icon ends up either clipped through the mark or floating in its own padding.
       */
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
