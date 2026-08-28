import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import type { UploadProblem } from "@/lib/tour/upload";
import { SOURCE_BUCKET, checkBytes, maxBytesForKind, sourceObjectPath } from "@/lib/tour/upload";

/**
 * Creating a Source (M2-07), reaching the file behind one, and deleting it (M2-02) — and the one
 * place in `src/` that inserts into `source`.
 *
 * **That is the constraint this file exists to be, rather than a convenience.** Ingestion is the
 * only surface anything would ever be gated on: no read path in this app — Day Sheet, Tour view,
 * Share Link, plain-text export — consults an organisation's plan or its usage, ever, because a
 * card declining on a Wednesday in Portland must not cost the crew that night's set time. So a
 * limit, if one is ever built, has exactly one place to live, and three routes creating a Source
 * would be three places to forget it. The backlog's Parked section argues the whole thing and says
 * where the gate belongs when it exists (on `source_insert_admin`, not here).
 *
 * The check is mechanical and belongs in this task's review triage: `grep -rn 'from("source")' src/`
 * should return this file, `extractChangeset`'s read, and the two in `source-list.ts` — the inbox's
 * and the one the file route reads a path with — and nothing else. All but the first are reads.
 * **M2-02 added the second creation path here rather than beside its own screen**, which is what
 * M2-07 asked for; `createFileSource` is it, and M2-08 is its first caller in the product
 * (`readSource`) rather than inserting for itself. M2-09 is the same call with a PDF.
 *
 * **Nothing here re-derives who may write.** `source_insert_admin` is `private.is_tour_admin`, and
 * a caller who does not administer the Tour is refused by Postgres with `42501` (docs/adr/0002).
 * `public.can_admin_tour` exists so a screen can decide what to *draw*; it is not consulted here,
 * because a control that is merely absent from the HTML is not a control that cannot be invoked.
 *
 * **What a paste may be** — the ceiling and the trim — is `src/lib/tour/paste.ts`, and **what a
 * dropped file may be** — the content types, the byte ceiling, the bucket and the path convention —
 * is `src/lib/tour/upload.ts` (M2-08). Neither is `server-only`, because the controls in the browser
 * refuse against the same numbers these do, and a second copy of a number is the drift. **What
 * Sources a Tour already has** is `src/lib/tour/source-list.ts`, apart for the same reason
 * `changeset-list.ts` is: a read for one screen, not a rule about writing.
 */

/**
 * `refused` is the database saying no — this Tour is not the caller's to add to, or the row broke a
 * constraint that pressing the button again will break identically. `failed` is a blip, where
 * trying again is the right advice. The day editor and the Changeset screen draw the same line for
 * the same measured reason (`src/app/day/[id]/edit/actions.ts`).
 */
export type SourceCreation =
  | { status: "created"; sourceId: string; tourId: string }
  | { status: "refused" }
  | { status: "failed" };

/**
 * What `createFileSource` answers, which is the above plus one a paste cannot produce (M2-09).
 *
 * `unreadable` is the file being wrong rather than the database saying no — the declared content
 * type disagrees with the file's first bytes, or the bytes that arrived are past the ceiling for
 * their kind. Separate from `refused` because they are different sentences to a reader, and separate
 * from `SourceCreation` because saying so in the type is what stops the shared tail of `readSource`
 * from having to answer for a state it cannot reach. The `problem` is `uploadMessage`'s, so the box
 * and the Server Function say the same thing about the same file whichever of them caught it.
 */
export type FileSourceCreation = SourceCreation | { status: "unreadable"; problem: UploadProblem };

/**
 * Write one pasted email into `source`, and answer with the row.
 *
 * **`organization_id` is read off the Tour rather than taken from the caller**, which is the same
 * move `public.create_changeset` makes for the same reason: a caller who can name the organization
 * is a caller who can name the wrong one. The composite foreign key would refuse a mismatch
 * (M1a-09) — this means nobody has to have got it right.
 *
 * That read is itself under RLS, so a Tour the reader cannot see comes back as no row and this
 * answers `refused` without ever reaching the insert. It is **not** an authorization check and must
 * not be read as one: everyone on a Tour can read it, and only an admin may insert. The insert is
 * where the question is asked.
 *
 * **`created_by` is the Person the session resolved to, and never a value from the browser.**
 * `requireSignedInPerson` reads it from the JWT's `sub` through `person.auth_user_id`, so what
 * arrives here is something the server worked out rather than something a form posted — which is
 * what makes it worth storing at all. There is no column default doing this: a `default` expression
 * runs as the inserting role, and `private` grants that role no USAGE, so
 * `private.current_person_id()` in a default would fail exactly as a `security invoker` function
 * body does (AGENTS.md). The composite foreign key `(created_by, organization_id)` keeps it inside
 * the Source's organization whatever is passed.
 *
 * **`label` is left null, and that is a decision.** The column is "the filename it arrived as, or a
 * subject line — never the content" (M2-01), and a paste has neither: taking the first line would
 * be the content by another name, and an optional "what is this?" field on a paste box is a field
 * people leave blank. The review screen already renders a null label as "Pasted text". M2-08 and
 * M2-09 are where the column starts earning its keep, because a dropped file has a name.
 *
 * **There is no de-duplication.** Pasting the same email twice makes two Sources and two model
 * calls, and the second is a real charge. A unique index on the content hash was the alternative
 * and is wrong: re-extracting the same Source is a thing this schema deliberately allows (M2-01
 * refused `unique (source_id)` on `changeset` to keep it), and a second paste of a corrected
 * forward is the ordinary case, not a mistake.
 */
export async function createTextSource(
  supabase: SupabaseClient<Database>,
  { tourId, text, createdBy }: { tourId: string; text: string; createdBy: string },
): Promise<SourceCreation> {
  const tour = await supabase
    .from("tour")
    .select("id, organization_id")
    .eq("id", tourId)
    .maybeSingle();

  if (tour.error) {
    console.error("[source] could not read the tour", tour.error.code, tour.error.message);
    return { status: "failed" };
  }

  if (!tour.data) {
    return { status: "refused" };
  }

  const { data, error } = await supabase
    .from("source")
    .insert({
      organization_id: tour.data.organization_id,
      tour_id: tour.data.id,
      kind: "text",
      content: text,
      created_by: createdBy,
    })
    .select("id")
    .single();

  if (error) {
    console.error("[source] could not write the source", error.code, error.message);

    /*
     * `42501` is RLS refusing the insert — the reader is on this Tour and does not administer it.
     * `23514` is `source_content_matches_kind`, which `checkPaste` is meant to have answered first;
     * both mean pressing the button again fails identically, which is what separates the two words.
     *
     * Note this is a real `insert … returning` and works, unlike the same shape on `person`
     * (AGENTS.md): `RETURNING` is a read, and `source_select_admin` admits the writer to the row
     * they just wrote because both ask `private.is_tour_admin(tour_id)`. `person` is the exception
     * because its SELECT policy is about sharing a Tour, which a Person created a second ago does
     * not yet do.
     */
    const refused = error.code === "42501" || error.code === "23514";
    return { status: refused ? "refused" : "failed" };
  }

  return { status: "created", sourceId: data.id, tourId: tour.data.id };
}

/**
 * May this reader administer this Tour? Three answers, not two.
 *
 * **It was "may this reader drop a Source into this Tour" until M2-23, which is a widening**: the
 * Tour view's note panel is a third caller and has nothing to do with Sources. The question the RPC
 * asks was always the general one — `private.is_tour_admin` — and only this docstring was scoped to
 * the first two callers. Found by PR #72's review, which is also where the widening grep would have
 * put it had this file's name been the thing grepped for.
 *
 * Asked of the database rather than worked out here, exactly as `canAdminDay` is and for the
 * reason written out there: `tour_person` is readable to anyone on the Tour, so the app *could*
 * re-derive the rule and would then own a second copy of it in a second language.
 * `public.can_admin_tour` is a `security definer` wrapper over the same `private.is_tour_admin`
 * that `source_insert_admin` calls, so the screen and the policy cannot disagree.
 *
 * Used to decide what to draw, never what to allow. The write is still RLS's answer, whichever
 * write it is — `source_insert_admin` for the two Source screens, `tour_update_admin` for the note.
 *
 * **M2-44 made it gate a read as well, which is a second widening and a different shape.** The Tour
 * view issues its readiness query only on `yes`, so this now decides whether a query is *made*
 * rather than only what is drawn from one. That is still not a permission check and must not become
 * one: every row that query returns is RLS's answer, and skipping it costs an admin whose RPC
 * blipped five glyphs rather than admitting anybody to anything. The reason the gate is there at all
 * is the opposite of access — a crew reader's `travel` and `accommodation_booking` policies answer
 * them the `tour`-visible subset, so the marks would be drawn from an incomplete count and would say
 * a booked Day has nowhere to sleep. `src/lib/tour/readiness.ts` writes that out.
 *
 * **`unknown` is a third state, and the first version of this did not have one.** It answered
 * `false` on any failure, on `canAdminDay`'s fail-closed reasoning — and a review pointed out that
 * the two screens are not in the same position. `canAdminDay` false sends a reader to the Day Sheet,
 * where "not permitted" and "not there" are one 404 and nothing is asserted about them (M1c-04).
 * The Source screens *render*, and what they render on a false is the sentence "only a tour admin
 * can add a source to this tour" — so one RPC blip tells a tour admin something untrue about their
 * own access, confidently, which is the failure this whole repo is organised around. Fail-closed is
 * still the right direction and is what `unknown` does: no box either way, and a sentence that says
 * the check did not come back rather than one that says who you are.
 *
 * **The Tour view is the caller that does not need the third state and gets it anyway.** It folds
 * `unknown` to false, which now costs two things rather than one: the note draws without an edit
 * button, and the day rows draw without their readiness marks (M2-44). Both assert nothing about the
 * reader — a row with no cluster is the row as it was before that task, which does not claim the Day
 * is ready — so the blip costs an admin one reload rather than a false sentence. `src/app/page.tsx`
 * argues that where it makes the fold.
 */
export type TourAdminAnswer = "yes" | "no" | "unknown";

export async function canAdminTour(
  supabase: SupabaseClient<Database>,
  tourId: string,
): Promise<TourAdminAnswer> {
  const { data, error } = await supabase.rpc("can_admin_tour", { p_tour_id: tourId });

  if (error) {
    console.error("[tour-admin] can_admin_tour failed", error.code, error.message);
    return "unknown";
  }

  // A Tour that is not there answers `false` rather than raising, so "no such Tour" and "not yours"
  // arrive here as one answer — which is the same collapse `can_admin_day` makes, and right for the
  // same reason: a distinguishable refusal is an oracle for which Tours exist.
  return data === true ? "yes" : "no";
}

/**
 * Where the bucket, its path convention and its content-type list live now — `src/lib/tour/upload.ts`,
 * which is not `server-only` (M2-08).
 *
 * They moved because two other callers need them and neither may import this file. The control in
 * the browser builds its `accept` from `SOURCE_MIME_TYPES` and refuses an oversized file against
 * `maxBytesForKind` — `MAX_IMAGE_BYTES` for a photograph and `MAX_PDF_BYTES` for a document since
 * M2-09, which is a distinction this sentence did not have until a review put it back — and
 * `src/lib/tour/extract.ts` reads the object out of `SOURCE_BUCKET` for the vision call while still
 * running under plain `node` in `npm run probe:eval`. It is the same split
 * `paste.ts` already makes for text: the rule about what a Source may be is not `server-only`, and
 * the write is.
 */

/**
 * Write one dropped file into the bucket and then into `source` — the second of the two ways a
 * Source is created, and beside `createTextSource` rather than anywhere else, which is M2-07's
 * constraint and the reason this file exists.
 *
 * **Its caller in the product is `readSource` on `/chat`** (M2-08, and a PDF since M2-09), which
 * checks the same file against `checkUpload` before it gets here and is refused by this function
 * again if it did not. `npm run probe:storage` is what exercised it for the milestone it had none.
 *
 * **What this asks that no caller can** is whether the file *is* what it says: `checkUpload` reads a
 * `{type, size}` a browser filled in, and `checkBytes` here reads the first bytes of the thing
 * itself. That is why the two are separate functions in `upload.ts` and why the answer to the second
 * one is a `status` of its own rather than a `refused`.
 *
 * **The object is written before the row, because it has to be.** `source_content_matches_kind`
 * requires `storage_path` to be non-null for an image or a PDF, so there is no row to write until
 * the path is known — and a path is not known to be writable until the write happens. That leaves
 * exactly one bad window: the upload lands and the insert does not, which is an object no row points
 * at. So the insert's failure path removes it, and that removal is best-effort — an orphan costs
 * storage and nothing else, because nothing can reach it: `storage_path` is the only index into this
 * bucket and there is no listing anywhere in the app.
 *
 * The opposite order would trade that for a `source` row whose `storage_path` names nothing, which
 * is the failure M2-01's CHECK is named for — a Source that cannot be traced back to. An invisible
 * orphan is the better of the two.
 */
export async function createFileSource(
  supabase: SupabaseClient<Database>,
  {
    tourId,
    file,
    mimeType,
    label,
    createdBy,
  }: {
    tourId: string;
    file: Blob;
    mimeType: string;
    /** The filename it arrived as — what `source.label` is for (M2-01), and never the content. */
    label: string | null;
    createdBy: string;
  },
): Promise<FileSourceCreation> {
  /*
   * **The bytes, not the declaration, and this is the one place that difference is settled**
   * (M2-09). `mimeType` is `File.type` — on most platforms a lookup of the filename's extension —
   * and the bucket validates the *declared* type without sniffing, so a HEIC photograph renamed
   * `.png` is agreed on by the picker, this function, the storage API and `source.mime_type`, and is
   * first contradicted by the provider on a model call already paid for in latency. M2-08's review
   * named that gap and handed it here.
   *
   * Reading the whole file rather than the head, because the upload needs the buffer anyway — this
   * is the same `arrayBuffer()` that used to sit inline in the `upload` call below, moved up so
   * there is something to look at before anything is written.
   *
   * `checkBytes` subsumes the content-type check that was here: an unrecognised or disagreeing file
   * cannot be one of the five, so there is no separate `sourceKindForMimeType` branch left to fail.
   * The kind written on the row is the one the *bytes* resolved to, which is the same string as the
   * declaration by the time this passes.
   */
  const bytes = new Uint8Array(await file.arrayBuffer());
  const checked = checkBytes(mimeType, bytes);

  if ("problem" in checked) {
    return { status: "unreadable", problem: checked.problem };
  }

  const { kind } = checked;

  /*
   * The byte ceiling again, after `checkUpload` refused it in the browser and in `readSource`
   * (M2-09). `checkUpload` reads `File.size`, which is what the browser said; this is what arrived.
   * They are the same number for every honest caller and this is the one that the upload is spent
   * on — and past it sits the bucket's own 10 MiB, which is a bound on storage rather than on what a
   * model will read.
   */
  if (bytes.byteLength > maxBytesForKind(kind)) {
    return {
      status: "unreadable",
      problem: kind === "pdf" ? "pdf-too-large" : "image-too-large",
    };
  }

  // The same read `createTextSource` makes, for the same reason: `organization_id` comes off the
  // Tour rather than from the caller, and a Tour the reader cannot see is no row and no insert.
  const tour = await supabase
    .from("tour")
    .select("id, organization_id")
    .eq("id", tourId)
    .maybeSingle();

  if (tour.error) {
    console.error("[source] could not read the tour", tour.error.code, tour.error.message);
    return { status: "failed" };
  }

  if (!tour.data) {
    return { status: "refused" };
  }

  const path = sourceObjectPath(tour.data.id);

  /*
   * **The bytes and not the Blob, and the probe is what found this.** supabase-js sends a Blob as
   * `multipart/form-data` and lets the part carry the Blob's own `type`, so the `contentType` option
   * below is ignored for that body shape — measured: `new Blob([png])` with
   * `contentType: "image/png"` was refused by the bucket as `application/octet-stream`, which is the
   * Blob's type when nothing sets one. Any other body is sent raw with `contentType` as the header.
   *
   * That is not merely a bug to route around, it is the shape this function needs. The content type
   * is checked against the file's first bytes above, stored on the row below, and enforced by the
   * bucket, and all of those have to be the same string — with a Blob it would instead be whatever
   * the browser happened to put on the `File`, which is a value nothing agreed to.
   */
  const uploaded = await supabase.storage.from(SOURCE_BUCKET).upload(path, bytes, {
    contentType: mimeType,
    /*
     * Never an upsert, and there is no storage `update` policy that would let one through anyway.
     * Every path here carries a fresh uuid, so an upload landing on an existing object would mean
     * two Sources were about to claim one file — and a Source is kept verbatim (M2-01), so
     * overwriting one is the one thing this bucket must not do.
     */
    upsert: false,
  });

  if (uploaded.error) {
    console.error("[source] could not upload the file", uploaded.error.message);
    return { status: "failed" };
  }

  const { data, error } = await supabase
    .from("source")
    .insert({
      organization_id: tour.data.organization_id,
      tour_id: tour.data.id,
      kind,
      label,
      storage_path: path,
      mime_type: mimeType,
      created_by: createdBy,
    })
    .select("id")
    .single();

  if (error) {
    console.error("[source] could not write the source", error.code, error.message);

    /*
     * Best-effort, and logged rather than surfaced: the reader is being told their file did not
     * land, which is true either way, and a second sentence about tidying up is not their problem.
     *
     * **Counted, not `if (error)`, which is the correction a review earned.** `storage.remove()`
     * answers `{ error: null, data: [] }` for a path that was never there, for one in a Tour the
     * caller does not administer, and for one naming no Tour at all — measured, all three — and
     * `{ data: [one row] }` only when something was actually removed. So `if (error)` is false in
     * exactly the cases this line exists to catch, and the log would never fire. It is the same
     * defect `deleteSource` below corrects for the row delete, and the one M1c-07 found in the day
     * editor: a write that no policy admits is a success with nothing in it.
     */
    const removed = await supabase.storage.from(SOURCE_BUCKET).remove([path]);
    if (removed.error || removed.data?.length !== 1) {
      console.error("[source] orphaned an object at", path, removed.error?.message ?? "removed 0");
    }

    const refused = error.code === "42501" || error.code === "23514";
    return { status: refused ? "refused" : "failed" };
  }

  return { status: "created", sourceId: data.id, tourId: tour.data.id };
}

/**
 * **There is no signing function here any more, and its absence is a decision (M2-08).**
 *
 * `signedSourceUrl` minted a URL good for five minutes, and M2-02's review measured what that costs
 * on a page somebody reads: it expires while still on screen, and an expired one answers
 * `HTTP 400 {"error":"InvalidJWT"}`. Every reader of a Source file now goes through
 * `src/app/sources/[id]/file/route.ts`, which asks the policy per request under the reader's own
 * session and so cannot go stale, cannot be pasted into a group chat as a working link, and puts the
 * filename on the way out without a round trip per row. `sourceFilePath` in
 * `src/lib/tour/upload.ts` is the one place that path is written.
 */

/** Deleting a Source: gone, refused by the database, or a blip worth retrying. */
export type SourceDeletion = { status: "deleted" } | { status: "refused" } | { status: "failed" };

/**
 * Delete one Source — ADR 0003's "individually deletable", and the whole of what that means.
 *
 * **What it takes with it, and what it does not.** The Changesets proposed from it cascade, because
 * they hold the Source restated as JSON and keeping them would defeat the delete. Everything ever
 * written out of it stands, with `source_id` set to null: the record is the tour, the Source was the
 * evidence, and null says the true thing — this is here, and where it came from is gone (M2-01).
 * There is no undo and there cannot be one.
 *
 * **The row goes first and the object second**, which is the reverse of how it was written and is
 * the same argument in the other direction. Between the two steps the failure modes are not
 * symmetrical: a row with no object behind it is a Source that cannot be traced back to — the thing
 * `source_content_matches_kind` exists to prevent — while an object with no row is unreachable
 * garbage, because `storage_path` is the only index into this bucket. So the reachable half is
 * destroyed first, and the removal that may be left undone is the invisible one.
 *
 * **`.select("id")` rather than `if (error)`.** A DELETE no policy admits matches zero rows and
 * reports success, which over PostgREST is a bare `204` that supabase-js hands back as
 * `{ error: null }` — so `if (error)` would tell somebody their Source was deleted when it was not
 * (M1c-07, and `share-actions.ts` records the same correction).
 */
export async function deleteSource(
  supabase: SupabaseClient<Database>,
  sourceId: string,
): Promise<SourceDeletion> {
  /*
   * Read the path before deleting the row, because after the delete there is nothing left that
   * knows it. Under RLS, so a Source the caller may not see is no row and the delete below would
   * match nothing anyway — this read is not the authorization and must not be read as one.
   */
  const found = await supabase
    .from("source")
    .select("id, storage_path")
    .eq("id", sourceId)
    .maybeSingle();

  if (found.error) {
    console.error("[source] could not read the source", found.error.code, found.error.message);
    return { status: "failed" };
  }

  if (!found.data) {
    return { status: "refused" };
  }

  const { data, error } = await supabase.from("source").delete().eq("id", sourceId).select("id");

  if (error) {
    console.error("[source] could not delete the source", error.code, error.message);
    return { status: error.code === "42501" ? "refused" : "failed" };
  }

  if (!data || data.length === 0) {
    console.warn("[source] delete matched no rows — already gone, or RLS refused it");
    return { status: "refused" };
  }

  if (found.data.storage_path) {
    const removed = await supabase.storage.from(SOURCE_BUCKET).remove([found.data.storage_path]);

    // Counted rather than tested for an error, for the reason written out in `createFileSource`:
    // a `remove` that removed nothing is reported as a success with an empty `data`.
    if (removed.error || removed.data?.length !== 1) {
      // The Source is gone, which is what the reader asked for and what they are told. The object
      // left behind is unreachable and costs storage; it is a line in the log, not a failure.
      console.error(
        "[source] deleted the row and orphaned the object at",
        found.data.storage_path,
        removed.error?.message ?? "removed 0",
      );
    }
  }

  return { status: "deleted" };
}
