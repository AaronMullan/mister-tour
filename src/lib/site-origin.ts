import "server-only";

import { headers } from "next/headers";

/**
 * The origin this app is served from, for building a URL that will be opened somewhere else
 * (M1c-01, shared with M1c-08).
 *
 * `SITE_URL` wins when it is set, and setting it is the correct thing to do anywhere the app is
 * deployed. Everything below it derives the origin from request headers, and request headers are
 * the attacker's to write: Next.js only checks that `Origin` agrees with `Host`, and both arrive on
 * the same request, so a direct POST carrying `Host: evil.com` and `Origin: https://evil.com` gets
 * this function to hand back `https://evil.com`. For the sign-in link that is account takeover if
 * the link is ever built — Supabase's redirect allow-list is what stops it today, verified against
 * the local project with host-confusion variants included, and that is one dashboard setting
 * standing between a header and someone else's tour.
 *
 * **The two callers are exposed to that differently, and it is worth saying which is which.** The
 * sign-in action emails the result to an address the caller names, so a forged header sends a
 * credential somewhere the caller chose. A Share Link's URL is rendered straight back to the admin
 * who asked for it: forge the header and you are handed a link with your own forged host in it,
 * which opens nothing. The token was minted by `create_share_link` either way and does not depend
 * on this string. So this function is not load-bearing for M1c-08, and it is shared anyway rather
 * than copied, because two functions deriving one origin is how the two quietly stop agreeing.
 *
 * The header path stays as the fallback because it is what makes `next dev` and an unconfigured
 * preview work at all. `.env.example` says to set `SITE_URL` in any deployed environment, and
 * M1d-03 made that true in production — where Preview deliberately carries the production origin,
 * so an admin minting a link on a preview is handed a `https://mistertour.app/s/…` URL. That URL
 * works: preview and production read the same Supabase project, so the row is the same row.
 */
export async function requestOrigin() {
  const configured = process.env.SITE_URL;
  if (configured) {
    return configured.replace(/\/$/, "");
  }

  const requestHeaders = await headers();

  const origin = requestHeaders.get("origin");
  if (origin) {
    return origin;
  }

  const host = requestHeaders.get("host");
  const protocol = requestHeaders.get("x-forwarded-proto") ?? "https";
  return `${protocol}://${host}`;
}
