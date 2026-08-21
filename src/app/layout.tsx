import type { Metadata, Viewport } from "next";
import { Archivo, Barlow_Condensed, IBM_Plex_Mono } from "next/font/google";

import "./globals.css";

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
};

export const viewport: Viewport = {
  themeColor: "#101519",
  colorScheme: "dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${barlowCondensed.variable} ${archivo.variable} ${ibmPlexMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
