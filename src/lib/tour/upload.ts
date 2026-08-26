/**
 * What a dropped file may be, where it goes in the bucket, and how it is reached again (M2-08).
 *
 * **No `server-only` here, and that is the whole reason this is not in `src/lib/tour/source.ts`.**
 * It is `src/lib/tour/paste.ts`'s argument for a file: the control in the browser refuses the same
 * things the Server Function refuses, against the same list and the same ceiling, and a second copy
 * of either is exactly the drift this repo keeps paying for. `source.ts` is `server-only` because it
 * holds a database write; a list of content types and a number of bytes are neither.
 *
 * The client half is a courtesy and nothing more. `readSource` calls `checkUpload` on what actually
 * arrives, because a control that is merely absent from the HTML is not a control that cannot be
 * invoked — and past both of those sit the bucket's own `allowed_mime_types` and `file_size_limit`,
 * which are what a direct POST meets.
 *
 * `src/lib/tour/extract.ts` imports the bucket name from here for the same reason: it is not
 * `server-only` either, so that `npm run probe:eval` and `npm run probe:extract` can run the
 * checked-in module under plain `node`. A `server-only` import would break both, and the failure
 * reads as a bug in the probe (AGENTS.md).
 */

import type { Database } from "@/lib/supabase/database.types";

/**
 * The private bucket an image or PDF Source lives in (M2-02).
 *
 * **The first segment of every path is the Tour's uuid, and that is load-bearing rather than
 * tidy.** `storage.objects` carries no organization and no Tour — all it has is a text path — so
 * the path is what the storage policies authorize on:
 * `private.is_tour_admin(private.source_object_tour(name))`, which is the identical question
 * `source_select_admin` asks of the row. `source_storage_path_names_its_tour` makes the row and the
 * object agree about which Tour they are on, so this constant and that CHECK are one rule.
 */
export const SOURCE_BUCKET = "source";

/**
 * Where one Source's file goes.
 *
 * **A function rather than a template literal at the call site, because the migration names it.**
 * `20260826120000_source_storage.sql` explains its policies by saying this builds the path, and a
 * review found that it did not exist — the path was inline and the sentence was born false. The
 * convention is load-bearing enough to have one name: `private.source_object_tour` parses what this
 * writes, and `source_storage_path_names_its_tour` refuses a row that disagrees with it.
 *
 * **Lowercase, which comes free and is required.** `uuid::text` in Postgres and `crypto.randomUUID`
 * both render lowercase, and both ends of the database agree to accept nothing else.
 *
 * **No file extension**, which is a decision: the bucket declares its content types, the upload sets
 * the object's, and `source.mime_type` keeps it on the row — an extension would be a fourth
 * statement of one fact, kept in step by nothing.
 */
export function sourceObjectPath(tourId: string): string {
  return `${tourId}/${crypto.randomUUID()}`;
}

/**
 * Where a Source's file is read back from, and the one place that string is written (M2-08).
 *
 * **A route of our own rather than a signed URL, which is the mechanism M2-02's review asked for.**
 * That screen minted a signature per row at server render, good for five minutes, and nothing
 * re-signed — so six minutes on the page, or a back-navigation into the router cache, turned every
 * OPEN THE FILE into `HTTP 400 {"error":"InvalidJWT"}`. Raising the expiry was not the fix: a signed
 * URL is a bearer token, and a longer-lived one is a worse leak. `src/app/sources/[id]/file/route.ts`
 * answers per request instead, under the reader's own session, so the policy decides every time and
 * nothing on the page goes stale while somebody reads it.
 */
export function sourceFilePath(sourceId: string): string {
  return `/sources/${sourceId}/file`;
}

/**
 * What the bucket will accept, and which `source_kind` each one is.
 *
 * **This list exists three times and only two of the pairs are asserted.** The bucket's own
 * `allowed_mime_types` is the enforcement — a direct POST past this app is refused by the storage
 * API, not by TypeScript — this is what the app checks before spending an upload on something that
 * will bounce, and the `accept` attribute on the control is built from the same object rather than
 * typed out again.
 *
 * `supabase/tests/rls.sql` asserts the bucket's list against a literal, so **widening
 * `allowed_mime_types` in a migration fails CI**, which is the direction `npm run probe:storage`
 * could never assert — a session client cannot read `storage.buckets`. `probe:storage` asserts the
 * other direction behaviourally, by uploading one object of every type named here. Between them,
 * only a widening of *this* object with no migration behind it goes uncaught, and its symptom is an
 * upload the bucket refuses rather than a Source nobody can read.
 *
 * **The four image types are exactly the four the model can read**, which is worth knowing before
 * adding a fifth: JPEG, PNG, GIF and WebP are what Claude's vision documentation lists, and an
 * animated GIF is read as its first frame only. So this list is not merely what a bucket happens to
 * hold — it is what `extractChangeset` can send, and widening it without checking that is how a
 * Source that can never be extracted gets stored.
 *
 * **HEIC is absent, and it is what an iPhone photograph is.** It is not on the model's list, so
 * accepting it would store a Source that can never be read — a worse failure than a refusal at the
 * door, because it arrives after the upload as a failed model call. M2-08's alternatives were to
 * convert it in the browser or to widen both lists; it refuses instead, and says the word, because a
 * Source is kept verbatim (M2-01) and a re-encoded photograph is not the thing that arrived.
 * `checkUpload` names it rather than letting it fall into the generic refusal.
 */
export const SOURCE_MIME_TYPES = {
  "image/jpeg": "image",
  "image/png": "image",
  "image/gif": "image",
  "image/webp": "image",
  "application/pdf": "pdf",
} as const satisfies Record<string, Database["public"]["Enums"]["source_kind"]>;

export type SourceMimeType = keyof typeof SOURCE_MIME_TYPES;

/** The `source_kind` a content type is stored as, or null when the bucket would refuse it. */
export function sourceKindForMimeType(
  mimeType: string,
): (typeof SOURCE_MIME_TYPES)[SourceMimeType] | null {
  return SOURCE_MIME_TYPES[mimeType as SourceMimeType] ?? null;
}

/**
 * What the file control offers, derived from the list above rather than written beside it.
 *
 * Images only, because M2-08 is the image half and `extractChangeset` still refuses a PDF by name —
 * M2-09 is the other one, and the day it lands this filter is what changes. An `accept` that offered
 * a PDF today would be an affordance whose whole result is a Source nothing can read.
 */
export const IMAGE_MIME_TYPES = Object.keys(SOURCE_MIME_TYPES).filter(
  (mimeType) => SOURCE_MIME_TYPES[mimeType as SourceMimeType] === "image",
) as SourceMimeType[];

/**
 * The most an image Source may weigh, and it is the **model's** limit rather than the bucket's.
 *
 * The bucket stops at 10 MiB, which is a bound on what a stranger can push into storage and says
 * nothing about what can be read. Claude's vision limits are stated per image in **base64**: 10 MB
 * on the Claude API directly and **5 MB on Amazon Bedrock and Google Cloud**. Extraction goes
 * through the Vercel AI Gateway, which routes across a model's providers on its own — M2-10 watched
 * it report four of them for one model — so the number that has to hold is the strictest, not the
 * one the happy path happens to get. Base64 costs four bytes for every three, so 5 MB encoded is
 * 3.75 MB of file, and this sits under that with room for the request that wraps it.
 *
 * **So this is the HEIC argument applied to size.** A file the bucket takes and the model refuses is
 * a Source that can never be extracted, discovered after the upload as a failed model call rather
 * than at the door. `checkUpload` refuses it where somebody can still do something about it, and
 * `extractChangeset` refuses it again on the way out, because a row can predate this number or
 * arrive by a POST that never met it.
 *
 * **It costs less than the number suggests, and that is the thing to know before raising it.** The
 * migration that made the bucket puts a phone photograph of a printed itinerary at two to five
 * megabytes, so this refuses the top of that range — and what it refuses is bytes rather than
 * detail. Claude scales an image to at most 2,576 pixels on the long edge before reading it, so a
 * full-resolution capture is the same Source as a smaller one with more of it thrown away on
 * arrival. A screenshot or a photo taken at a smaller size reads exactly as well, which is what the
 * refusal says.
 *
 * Nothing here resizes to make that true automatically, and that is deliberate. A Source is kept
 * verbatim (M2-01), and a photograph this app re-encoded is not the evidence the approver is
 * checking a proposal against (docs/adr/0003) — so the reader is told, rather than quietly given a
 * different file than the one they chose.
 *
 * `experimental.serverActions.bodySizeLimit` in `next.config.ts` is set from this number, so the
 * framework's own ceiling and this one cannot drift apart.
 */
export const MAX_IMAGE_BYTES = 3_500_000;

export type UploadProblem = "empty" | "heic" | "unsupported-type" | "too-large";

export type UploadCheck =
  | { mimeType: SourceMimeType; kind: (typeof SOURCE_MIME_TYPES)[SourceMimeType] }
  | { problem: UploadProblem };

/** What the browser reports about a chosen file, and all this needs of one. */
export type ChosenFile = { type: string; size: number };

/**
 * Is this worth an upload, let alone a model call?
 *
 * **HEIC is a case of its own rather than a member of the generic refusal**, because the generic
 * refusal is useless to the person it happens to: an iPhone photograph is HEIC by default, and
 * "that isn't an image this can read" about a file the Photos app calls a photo reads as a bug. The
 * message names the format and says what to do instead.
 *
 * A zero-byte file is refused before the type is consulted. It is what a drag that went wrong
 * produces, the bucket would take it, and the model would be sent nothing to look at.
 *
 * **`empty` is reachable from the browser only, and that is a consequence of the bug above it in
 * `readSource`.** An empty file input arrives at a Server Function as a `File` named `"blob"` with
 * zero bytes, so that function now decides "is there a file at all?" on the size — which makes a
 * zero-byte file *no file* by the time it could reach here. The branch stays because this is called
 * at the moment of choosing as well, where the reader can still do something about it, and because
 * a check that fires where the mistake is being made is the only kind that helps (AGENTS.md).
 */
export function checkUpload(file: ChosenFile): UploadCheck {
  if (file.size === 0) {
    return { problem: "empty" };
  }

  // The browser reports HEIC as `image/heic` and, from some cameras, `image/heif`. Neither is on
  // the model's list; both are the same conversation with whoever dropped it.
  if (file.type === "image/heic" || file.type === "image/heif") {
    return { problem: "heic" };
  }

  const kind = sourceKindForMimeType(file.type);

  if (kind !== "image") {
    return { problem: "unsupported-type" };
  }

  if (file.size > MAX_IMAGE_BYTES) {
    return { problem: "too-large" };
  }

  return { mimeType: file.type as SourceMimeType, kind };
}

/**
 * A number of bytes as a reader would say it, so the box and the Server Function say it the same
 * way. Decimal MB rather than MiB, matching how the model's own limit is stated.
 *
 * **Kilobytes below a megabyte, which is not tidiness.** A screenshot is routinely 40–150 KB, and
 * rendering that as "0.0 MB" beside its filename reads as a file that did not arrive — which is
 * exactly the thing `checkUpload` has a separate answer for. Measured on the real control before it
 * was fixed: a 112 KB advance showed as "0.1 MB" and a small PNG as "0.0 MB".
 */
export function fileSizeLabel(bytes: number): string {
  if (bytes < 1_000_000) {
    return `${Math.max(1, Math.round(bytes / 1_000))} KB`;
  }

  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}
