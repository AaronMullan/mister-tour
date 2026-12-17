import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Verifies a Supabase Auth HTTP hook request (M3-09, #9).
 *
 * Supabase signs HTTP hooks with the Standard Webhooks scheme, which is what its docs' examples
 * verify with the `standardwebhooks` package. It is small enough to write out rather than add a
 * dependency for, and writing it out is what lets `npm run probe:auth-email` check it:
 *
 * - The secret is `v1,whsec_<base64>`, and the HMAC key is the base64 part decoded.
 * - The signed content is `<webhook-id>.<webhook-timestamp>.<raw body>`.
 * - `webhook-signature` is a space-separated list of `v1,<base64 HMAC-SHA256>`, any one of which may
 *   match (that is how a secret is rotated).
 * - `webhook-timestamp` is Unix seconds, and a request more than five minutes either side of now is
 *   refused, so a captured request cannot be replayed later.
 *
 * The body has to be the raw text as received. Parsing and re-serialising it changes the bytes and
 * fails every signature.
 */

const TOLERANCE_SECONDS = 5 * 60;
const SECRET_PREFIX = "v1,whsec_";

export type HookHeaders = {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
};

export function verifyHookSignature(
  secret: string,
  headers: HookHeaders,
  body: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (!secret.startsWith(SECRET_PREFIX)) return false;
  const key = Buffer.from(secret.slice(SECRET_PREFIX.length), "base64");
  if (key.length === 0) return false;

  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature) return false;

  // Digits only: `Number("")` is 0 and `Number(" 1 ")` is 1, and neither is a timestamp.
  if (!/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > TOLERANCE_SECONDS) return false;

  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();

  return signature.split(" ").some((candidate) => {
    const [version, encoded] = candidate.split(",", 2);
    if (version !== "v1" || !encoded) return false;
    const given = Buffer.from(encoded, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/** The three headers, read off a request. */
export function hookHeadersOf(headers: Headers): HookHeaders {
  return {
    id: headers.get("webhook-id"),
    timestamp: headers.get("webhook-timestamp"),
    signature: headers.get("webhook-signature"),
  };
}
