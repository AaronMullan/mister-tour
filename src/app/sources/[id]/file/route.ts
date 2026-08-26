import { createServerSupabaseClient } from "@/lib/supabase/server";
import { sourceObject } from "@/lib/tour/source-list";
import { SOURCE_BUCKET, sourceKindForMimeType } from "@/lib/tour/upload";

/**
 * The bytes behind one Source, served under the reader's own session (M2-08).
 *
 * **This is the mechanism M2-02's review asked for, and the first Route Handler in this app.** That
 * screen minted a signed URL per row at server render — a bearer token good for five minutes,
 * measured expiring while the page was still open and answering `HTTP 400 {"error":"InvalidJWT"}`
 * when it had. Raising the expiry was not the fix, because a longer-lived bearer token for an
 * admin-only object is a worse leak, not a better link. This asks the question again on every
 * request instead: the policy answers, nothing on the page can go stale, and a URL copied out of the
 * page and pasted into a group chat is a sign-in page to whoever taps it.
 *
 * **Two independent refusals, and neither is this file's own opinion.** `sourceObject` reads the row
 * as `authenticated`, so `source_select_admin` decides whether there is a row at all; the download
 * below reaches `storage.objects` through the same client, where `source_objects_select_admin` asks
 * `private.is_tour_admin(private.source_object_tour(name))` of the path. `src/proxy.ts` sits in
 * front of both and sends a signed-out request to `/auth/sign-in` — this route is not in
 * `PUBLIC_PREFIXES` — which is authentication and not authorization (docs/adr/0002).
 *
 * **Proxied rather than redirected to storage**, which costs this app the bandwidth and buys the
 * paragraph above: a redirect would have to carry a signature, and then everything the first
 * paragraph says stops being true.
 *
 * **Not cached, and the second half of that took a review to get right.** `Cache-Control:
 * private, no-store` on the response is the browser's copy, and it is there because the object is
 * admin-only and the next reader of that machine may not be an admin. The service worker is the
 * other, and it needed a line: `public/sw.js` caches every same-origin **navigation** it does not
 * exclude, and both links to this route are `target="_blank"`, which is one. An `<img>` really is
 * not — it falls through to the network uncached — and a first version of this comment stopped
 * there and was wrong. `/sources/<id>/file` is in that file's `NEVER_STORED` now. A
 * `Cache-Control` header would not have covered it either way: the Cache Storage API does not read
 * one.
 *
 * **The CSP for this route is in `next.config.ts` and not here, which is not where it was first
 * written.** A `content-security-policy` set on this `Response` was measured being replaced by the
 * catch-all `frame-ancestors 'none'` that config already applies to every path — so the sandbox this
 * route wants is a second, more specific entry over there. The comment beside it has the
 * measurement, and a second one M2-09 took: **that `sandbox` does not apply to a PDF at all.** What
 * keeps a PDF from executing here is the content type below, `nosniff`, and PDFium's script engine
 * not being the web platform's — not the directive that was written believing it would cover this.
 *
 * **`inline` for a PDF as well as for an image, which M2-09 had to decide rather than inherit.**
 * `attachment` was the alternative and it moves the file rather than making it safer: the bytes land
 * on a disk and open in Preview or Acrobat, which are more capable readers of a PDF than Chrome's
 * viewer is, under no policy of ours at all. A tab is also what an approver actually needs — the
 * Changeset screen's whole job is checking a proposal against the document it came from, and a
 * download interrupts that with a file manager. The bytes are already only reachable by a Tour admin
 * who put them there.
 */
export async function GET(_request: Request, context: RouteContext<"/sources/[id]/file">) {
  const { id } = await context.params;
  const supabase = await createServerSupabaseClient();

  const found = await sourceObject(supabase, id);

  if (found.status === "failed") {
    // Not a 404: the row may well be there and the read did not come back. A reader told "not
    // found" about a Source that exists is the confident wrong answer this repo is organised
    // around; 503 says try again, which is true.
    return new Response("Could not read that source.", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  if (found.status === "missing") {
    return notFound();
  }

  const { data, error } = await supabase.storage
    .from(SOURCE_BUCKET)
    .download(found.object.storagePath);

  if (error || !data) {
    // The row said there is an object and storage disagrees. That is the orphan `createFileSource`
    // and `deleteSource` both log about — a `source` row whose `storage_path` names nothing — and
    // it is a 404 rather than a 503 because trying again produces the same nothing.
    console.error("[source-file] could not read the object", id, error?.message ?? "no body");
    return notFound();
  }

  /*
   * The content type comes off the row and is narrowed to the list the bucket accepts, rather than
   * being passed through from `data.type`. Two reasons and the second is the one that matters. A
   * `Blob` from the storage client carries whatever the server said, and this response is served
   * from **this app's own origin** — so a content type that a browser will execute in our security
   * context is the difference between showing somebody a photograph and running a script as them.
   * `sourceKindForMimeType` admits five strings, none of which is `image/svg+xml` or `text/html`;
   * anything else becomes a download of unknown bytes. `X-Content-Type-Options: nosniff` is already
   * set on every route by `next.config.ts`, so the browser will not go looking for a better guess.
   */
  const mimeType = found.object.mimeType ?? "";
  const served = sourceKindForMimeType(mimeType) ? mimeType : "application/octet-stream";

  return new Response(data, {
    headers: {
      "content-type": served,
      /*
       * `inline` because the review screen draws an image in an `<img>` and both screens open a
       * file in a tab, and `source.label` because that column's whole job is being the filename it
       * arrived as (M2-01) — which is what M2-02's batch signing could not do, one `download` per
       * request rather than per path. The argument for keeping `inline` once a PDF could arrive is
       * at the top of this file.
       *
       * **Encoded, not interpolated.** A label is a filename somebody's browser handed us, and a
       * quote or a newline in one is a response header the reader wrote. `filename*` is RFC 6266's
       * escaping, and the ASCII `filename` beside it is the fallback for a client that does not
       * read it — built by dropping everything outside a safe set rather than by trusting the
       * string twice.
       */
      "content-disposition": contentDisposition(found.object.label),
      "cache-control": "private, no-store",
    },
  });
}

/**
 * The same body for "no such Source", "not yours" and "that one is a paste".
 *
 * Text rather than a rendered page: this route is reached by an `<img>` and by opening a tab, and a
 * 404 page with a tab bar on it would be a screen somebody navigated to rather than an answer about
 * a file. `/sources` is where the reader belongs, and it is one line away.
 */
function notFound(): Response {
  return new Response("No such source, or it isn't yours.", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

/** Everything a filename may contain in the plain `filename` parameter, and nothing else. */
const HEADER_SAFE = /[^A-Za-z0-9._-]+/g;

/**
 * The five characters `encodeURIComponent` leaves raw that RFC 5987's `attr-char` does not admit.
 *
 * A review measured this: `O'Brien (final).png` came out as `filename*=UTF-8''O'Brien%20(final).png`,
 * whose apostrophe sits inside the value after the two delimiters that separate charset, language
 * and text. Lenient parsers cope and a strict one falls back to the ASCII `filename` beside it, so
 * nothing was broken — but the comment above claimed RFC escaping and this was not quite it.
 */
const NOT_ATTR_CHAR = /['()!*]/g;

function rfc5987(value: string): string {
  return encodeURIComponent(value).replace(
    NOT_ATTR_CHAR,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function contentDisposition(label: string | null): string {
  const named = (label ?? "").trim();

  if (named === "") {
    // No label, so no opinion about the name — the browser falls back to the last path segment,
    // which is this Source's uuid. Better than inventing one.
    return "inline";
  }

  const ascii = named.replace(HEADER_SAFE, "_").slice(0, 120) || "source";

  return `inline; filename="${ascii}"; filename*=UTF-8''${rfc5987(named)}`;
}
