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
 * **All five since M2-09, where M2-08 filtered this to the image kinds.** That filter was there
 * because `extractChangeset` refused a PDF by name and an `accept` offering one would have been an
 * affordance whose whole result is a Source nothing can read. `sourceAsPrompt` reads both now, so
 * the filter is gone rather than widened: the list the bucket takes, the list the model reads and
 * the list the picker offers are one object again.
 */
export const ACCEPTED_MIME_TYPES = Object.keys(SOURCE_MIME_TYPES) as SourceMimeType[];

/**
 * The most an image Source may weigh, and it is the **model's** limit rather than the bucket's.
 *
 * The bucket stops at 10 MiB, which is a bound on what a stranger can push into storage and says
 * nothing about what can be read. Claude's vision limits are stated per image in **base64**: 10 MB
 * on the Claude API directly and **5 MB on Amazon Bedrock and Google Cloud**. Extraction goes
 * through the Vercel AI Gateway, which routes across a model's providers on its own — M2-10 watched
 * it report four of them for one model — so when this was set the number that had to hold was the
 * strictest, not the one the happy path happened to get. Base64 costs four bytes for every three,
 * so 5 MB encoded is 3.75 MB of file, and this sits under that with room for the request that wraps
 * it. **Since M3-10 extraction is pinned to the `anthropic` provider** (`EXTRACTION_ROUTING`), so
 * the Bedrock and Google figure no longer applies. It was not raised in that task: raising it is a
 * decision about what a reader may upload, not a fix, and **UNVERIFIED: whether the gateway has a
 * request-size limit of its own** is the thing to measure before doing so.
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
 * **`experimental.serverActions.bodySizeLimit` is NOT set from this number, and it was until M2-09.**
 * It is derived from `MAX_PDF_BYTES` — the larger of the two — because one framework ceiling has to
 * clear both. So an image between this and that — measured at 5 MB — lands at `readSource` and is
 * refused with a sentence about the photograph, where before M2-09 the framework refused it first;
 * past 8.5 MB the framework still does, measured at 9 MB. Named here because this docblock claimed
 * the opposite, and a review caught it in the one file the widening grep cannot help with: its own.
 */
export const MAX_IMAGE_BYTES = 3_500_000;

/**
 * The most a PDF Source may weigh, and it is a **different** limit from the image one above with a
 * different argument behind it (M2-09).
 *
 * A PDF does not go to the model as an image. It goes as a document, where the stated bound is the
 * **whole request** rather than 5 MB of base64 per image: 32 MB on the Claude API, and — read off
 * the same page — **20 MB on Amazon Bedrock and 30 MB on Google Cloud**. The gateway routes across a
 * model's providers on its own, so when this was set 20 MB was the number that had to hold, exactly
 * as 5 MB was for an image — and since M3-10's pin to `anthropic` it is conservative in the same
 * way and was left alone for the same reason. Base64 costs four bytes for every three, so this
 * leaves a 10.7 MB payload inside that 20, with the grounding context and the response schema in
 * the same request. (Documentation read 2026-08-26, alongside the vision limits above.)
 *
 * **So the bucket's 10 MiB is not what a reader meets, and that is the point.** The image ceiling
 * exists because a file the bucket takes and the model refuses is a Source that can never be
 * extracted; this one exists for the same reason and lands in a different place because the model's
 * limit is a different shape.
 *
 * **What this does NOT bound is pages, and the page limit is the real one.** Claude reads at most
 * **600 pages per request, or 100 when the request's context window is under 1M tokens**, and the
 * documentation is explicit that a dense PDF can fill the context before reaching either — each
 * page is processed as text *and* as an image, at roughly 1,500–3,000 text tokens per page plus the
 * image cost. `EXTRACTION_MODEL` has a 1M context, so 600 is the number that should apply, and
 * **UNVERIFIED: whether a request through the gateway is served with that context window**, which is
 * what decides between 600 and 100. Nothing here counts pages: doing it honestly means parsing the
 * document, because a page tree in a compressed object stream is not greppable, and this app does
 * not carry a PDF parser to answer one question. A PDF past the limit is therefore refused by the
 * provider rather than at the door — which is the failure the two ceilings above exist to avoid, and
 * is a gap rather than a decision. It is written up in `docs/BACKLOG.md` against this task.
 *
 * A phone photograph of one page is two to five megabytes (the storage migration measured that); a
 * born-digital advance of a dozen pages is a few hundred kilobytes. Eight megabytes is a scan of a
 * long advance and is not a limit an ordinary Source meets.
 */
export const MAX_PDF_BYTES = 8_000_000;

/** The ceiling for one kind, which is the only thing about the two that varies. */
export function maxBytesForKind(kind: (typeof SOURCE_MIME_TYPES)[SourceMimeType]): number {
  return kind === "pdf" ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;
}

export type UploadProblem =
  | "empty"
  | "heic"
  | "unsupported-type"
  | "image-too-large"
  | "pdf-too-large"
  /** The declared content type is not what the first bytes say — see `sniffMimeType`. */
  | "not-what-it-says";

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
 * `readSource`.** An empty file input arrives at a Server Function as a **zero-byte `File` whatever
 * it is named** — the name differs by whether the form was submitted through React or natively, and
 * the table on `readSource` has all four shapes — so that function decides "is there a file at all?"
 * on the size, which makes a zero-byte file *no file* by the time it could reach here. The branch
 * stays because this is called at the moment of choosing as well, where the reader can still do
 * something about it, and because a check that fires where the mistake is being made is the only
 * kind that helps (AGENTS.md).
 *
 * **This asks only what the file *says* it is**, which is the whole of what a `File` in a browser
 * carries and is why `sniffMimeType` exists below. Two questions, deliberately not one: this is
 * synchronous and runs at the moment of choosing, on a `{type, size}` the control already has, and
 * reading the first bytes of an eight-megabyte file is neither.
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

  if (!kind) {
    return { problem: "unsupported-type" };
  }

  if (file.size > maxBytesForKind(kind)) {
    return { problem: kind === "pdf" ? "pdf-too-large" : "image-too-large" };
  }

  return { mimeType: file.type as SourceMimeType, kind };
}

/* What the bytes say ------------------------------------------------------------------------------ */

/**
 * What a file actually is, read off its first bytes rather than off what the browser called it
 * (M2-09).
 *
 * **Nothing checked this until now, and M2-08's review is what named the hole.** `File.type` is the
 * browser's word — on most platforms an extension lookup — so a HEIC photograph renamed `.png` is
 * declared `image/png` by the picker, accepted by `checkUpload`, uploaded with that content type,
 * *stored* with it by Supabase Storage (which validates the declared type and does not sniff), and
 * written onto `source.mime_type`. Every layer agrees, all of them about the same wrong string, and
 * the first thing that looks at the bytes is the provider — after the upload, and on a model call
 * already paid for in latency. That is precisely the failure the HEIC refusal and the two byte
 * ceilings exist to move to the door, arriving through the one door nobody was watching.
 *
 * So this is the assertion that replaces the claim: the declared type has to agree with the first
 * bytes before anything is written. `createFileSource` is where it runs, because that is the one
 * place in `src/` that inserts into `source` and it is already holding the `ArrayBuffer`.
 *
 * **HEIC is recognised on purpose even though it is not accepted**, because it is the motivating
 * case and it deserves the same sentence here that a correctly-declared one gets at the picker.
 * Anything else unrecognised comes back null and is refused generically — this is a closed list of
 * five formats, not a general-purpose detector, and a null means "not one of the five" rather than
 * "unknown file type".
 *
 * The signatures, and where each is written down: PNG and GIF and the JPEG SOI marker are the first
 * bytes of their own file headers; WebP is a RIFF container, so `RIFF` at 0 and `WEBP` at 8; a PDF
 * begins `%PDF-`; HEIC is an ISO base media file, where `ftyp` sits at 4 and the brand at 8.
 *
 * **The PDF header is required at offset zero**, which is stricter than a viewer. Readers tolerate
 * up to a kilobyte of junk before `%PDF-` and recover from a missing header entirely; a file that
 * needs that tolerance is not one somebody meant to send here, and accepting it would mean this
 * function's answer and the provider's could differ.
 */
export function sniffMimeType(bytes: Uint8Array): SourceMimeType | "image/heic" | null {
  const at = (offset: number, ascii: string): boolean => {
    if (bytes.byteLength < offset + ascii.length) return false;
    for (let i = 0; i < ascii.length; i += 1) {
      if (bytes[offset + i] !== ascii.charCodeAt(i)) return false;
    }
    return true;
  };

  if (at(0, "\x89PNG\r\n\x1a\n")) return "image/png";
  // The JPEG SOI marker plus the first byte of the next one, which is what every JPEG variant —
  // JFIF, Exif, raw — has in common. `FF D8 FF` and nothing beyond it.
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (at(0, "GIF87a") || at(0, "GIF89a")) return "image/gif";
  if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  if (at(0, "%PDF-")) return "application/pdf";

  // Every HEIC/HEIF brand, because a camera picks one and the answer is the same sentence for all
  // of them. `mif1` and `msf1` are the generic HEIF image and sequence brands.
  if (at(4, "ftyp")) {
    for (const brand of [
      "heic",
      "heix",
      "heim",
      "heis",
      "hevc",
      "hevx",
      "hevm",
      "hevs",
      "mif1",
      "msf1",
    ]) {
      if (at(8, brand)) return "image/heic";
    }
  }

  return null;
}

/**
 * Do the bytes agree with what the file said it was? The answer a caller can act on.
 *
 * Beside `checkUpload` rather than inside it for the reason written there — one is synchronous and
 * about a declaration, the other needs the file in hand — and in this module rather than in
 * `source.ts` so that the same answers are available to a probe, and to a browser-side check if one
 * is ever wanted, without importing a `server-only` module.
 *
 * **It answers `checkUpload`'s questions too, in `checkUpload`'s words, and the order is the whole
 * design.** A caller reaching this has a file rather than a claim about one, so:
 *
 * 0. **Nothing at all**, because zero bytes sniff as nothing and would otherwise be reported as a
 *    disagreement between the name and the contents — see the guard.
 * 1. **HEIC, from either side.** Bytes that are HEIC, or a declaration that says so, get the
 *    sentence naming the format — that message is the useful one however the file arrived, and it is
 *    the case this check was built for.
 * 2. **Then the declaration**, which is `checkUpload`'s question repeated for a caller that never
 *    asked it: a content type the bucket would refuse is `unsupported-type` and not a disagreement.
 * 3. **Then the disagreement**, which is the only answer nothing else in the app can reach.
 *
 * Getting 2 and 3 the wrong way round is a message bug rather than a hole — a `video/mp4` would come
 * back as "its name says one thing and its contents say another", which is true of nothing and
 * useless to whoever chose it.
 */
export function checkBytes(declared: string, bytes: Uint8Array): UploadCheck {
  /*
   * **Nothing, before anything else, because the alternative was measured and is a lie.** Zero bytes
   * sniff as nothing, so without this an empty file fell to the disagreement below and came back
   * "That file's name says one thing and its contents say another" — false about an empty file, and
   * advice ("re-save or re-export it") that does not apply to one. Reproduced against the
   * checked-in module: `checkBytes("image/png", new Uint8Array(0))` answered `not-what-it-says`.
   * Raised by review, which also named why it matters despite `/chat` never reaching it — the box
   * runs `checkUpload` first, and `createFileSource` is the last line of defence for every caller
   * that is not the box.
   */
  if (bytes.byteLength === 0) {
    return { problem: "empty" };
  }

  const sniffed = sniffMimeType(bytes);

  if (sniffed === "image/heic" || declared === "image/heic" || declared === "image/heif") {
    return { problem: "heic" };
  }

  const kind = sourceKindForMimeType(declared);

  if (!kind) {
    return { problem: "unsupported-type" };
  }

  if (sniffed !== declared) {
    return { problem: "not-what-it-says" };
  }

  return { mimeType: declared as SourceMimeType, kind };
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
