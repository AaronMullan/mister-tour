import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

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
 * should return this file, `extractChangeset`'s read and `sourceInbox`'s, and nothing else.
 * **M2-02 added the second creation path here rather than beside its own screen**, which is what
 * M2-07 asked for; `createFileSource` is it, and M2-08 and M2-09 call it rather than inserting for
 * themselves.
 *
 * **Nothing here re-derives who may write.** `source_insert_admin` is `private.is_tour_admin`, and
 * a caller who does not administer the Tour is refused by Postgres with `42501` (docs/adr/0002).
 * `public.can_admin_tour` exists so a screen can decide what to *draw*; it is not consulted here,
 * because a control that is merely absent from the HTML is not a control that cannot be invoked.
 *
 * **What a paste may be** — the ceiling and the trim — is `src/lib/tour/paste.ts`, which is not
 * `server-only` because the box in the browser counts against the same number. **What Sources a
 * Tour already has** is `src/lib/tour/source-list.ts`, apart for the same reason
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
 * May this reader drop a Source into this Tour? Three answers, not two.
 *
 * Asked of the database rather than worked out here, exactly as `canAdminDay` is and for the
 * reason written out there: `tour_person` is readable to anyone on the Tour, so the app *could*
 * re-derive the rule and would then own a second copy of it in a second language.
 * `public.can_admin_tour` is a `security definer` wrapper over the same `private.is_tour_admin`
 * that `source_insert_admin` calls, so the screen and the policy cannot disagree.
 *
 * Used to decide what to draw, never what to allow. The insert is still RLS's answer.
 *
 * **`unknown` is a third state, and the first version of this did not have one.** It answered
 * `false` on any failure, on `canAdminDay`'s fail-closed reasoning — and a review pointed out that
 * the two screens are not in the same position. `canAdminDay` false sends a reader to the Day Sheet,
 * where "not permitted" and "not there" are one 404 and nothing is asserted about them (M1c-04).
 * This screen *renders*, and what it renders on a false is the sentence "only a tour admin can add
 * an email to this tour" — so one RPC blip tells a tour admin something untrue about their own
 * access, confidently, which is the failure this whole repo is organised around. Fail-closed is
 * still the right direction and is what `unknown` does: no box either way, and a sentence that says
 * the check did not come back rather than one that says who you are.
 */
export type TourAdminAnswer = "yes" | "no" | "unknown";

export async function canAdminTour(
  supabase: SupabaseClient<Database>,
  tourId: string,
): Promise<TourAdminAnswer> {
  const { data, error } = await supabase.rpc("can_admin_tour", { p_tour_id: tourId });

  if (error) {
    console.error("[source] can_admin_tour failed", error.code, error.message);
    return "unknown";
  }

  // A Tour that is not there answers `false` rather than raising, so "no such Tour" and "not yours"
  // arrive here as one answer — which is the same collapse `can_admin_day` makes, and right for the
  // same reason: a distinguishable refusal is an oracle for which Tours exist.
  return data === true ? "yes" : "no";
}

/**
 * The private bucket an image or PDF Source lives in (M2-02), and the shape of a path inside it.
 *
 * **The first segment of every path is the Tour's uuid, and that is load-bearing rather than
 * tidy.** `storage.objects` carries no organization and no Tour — all it has is a text path — so
 * the path is what the storage policies authorize on:
 * `private.is_tour_admin(private.source_object_tour(name))`, which is the identical question
 * `source_select_admin` asks of the row. `source_storage_path_names_its_tour` makes the row and the
 * object agree about which Tour they are on, so this constant and that CHECK are one rule.
 *
 * **There is no file extension on the path, and that is a decision.** The bucket declares its own
 * `allowed_mime_types`, the upload sets the object's content type, and `source.mime_type` keeps it
 * on the row — an extension would be a fourth statement of the same fact, kept in step by nothing.
 * What a reader downloading the file should see it called is `source.label`, which is the filename
 * it arrived as, and `createSignedUrl` takes that as `download` rather than reading it off the path.
 */
export const SOURCE_BUCKET = "source";

/**
 * How long a signed URL is good for.
 *
 * Long enough to open a PDF on hotel wifi, short enough that a URL copied out of a page and pasted
 * into a group chat has stopped working by the time anybody taps it. The URL is a bearer token by
 * construction — anybody holding it reads the object, with no policy consulted — which is the whole
 * reason it expires rather than being a permanent link into a private bucket.
 */
export const SIGNED_URL_SECONDS = 300;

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
 * What the bucket will accept, and which `source_kind` each one is.
 *
 * **This list exists twice on purpose, and only one direction of the drift is asserted.** The
 * bucket's own `allowed_mime_types` is the enforcement — a direct POST past this app is refused by
 * Postgres and the storage API, not by TypeScript — and this is what the app checks before spending
 * an upload on something that will bounce.
 *
 * `npm run probe:storage` uploads one object of every type named here, so **narrowing the bucket
 * below this list fails**. The other direction does not: the types it expects to be refused are a
 * literal `["image/heic", "text/plain", "video/mp4"]` in that file, so widening
 * `allowed_mime_types` to anything outside those three is asserted by nothing. That is this repo's
 * own "a list, not a rule" hazard and it is stated rather than hidden, because the honest fix —
 * reading `storage.buckets` back — needs the secret key, which a session client does not have.
 *
 * **And the probe does not run in CI**, because it needs a claimed account and a session client.
 * `ci.yml` runs `probe:dates` and `probe:repair` only. So both halves of this are a thing somebody
 * has to run, which is recorded against M2-08 rather than left as an assumption.
 *
 * **HEIC is absent, which matters because it is what an iPhone photograph is.** Accepting a format
 * the extraction call cannot read would store a Source that can never be extracted — a worse failure
 * than a refusal at the door, because it arrives after the upload as a failed model call. Whether
 * M2-08 converts, refuses in the browser, or widens this, the bucket's list has to move with it.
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
 * Write one dropped file into the bucket and then into `source` — the second of the two ways a
 * Source is created, and beside `createTextSource` rather than anywhere else, which is M2-07's
 * constraint and the reason this file exists.
 *
 * **No caller in the product yet.** M2-08 and M2-09 are the uploaders; this is the path they will
 * call, and `npm run probe:storage` is what has exercised it. The same shape as `extractChangeset`
 * shipping without a caller in M2-04.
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
): Promise<SourceCreation> {
  const kind = sourceKindForMimeType(mimeType);

  if (!kind) {
    // Refused rather than failed: the bucket will say no to this content type every time, and
    // that is the distinction the two words carry everywhere else in this app.
    return { status: "refused" };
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
   * **An ArrayBuffer and not the Blob, and the probe is what found this.** supabase-js sends a Blob
   * as `multipart/form-data` and lets the part carry the Blob's own `type`, so the `contentType`
   * option below is ignored for that body shape — measured: `new Blob([png])` with
   * `contentType: "image/png"` was refused by the bucket as `application/octet-stream`, which is the
   * Blob's type when nothing sets one. Any other body is sent raw with `contentType` as the header.
   *
   * That is not merely a bug to route around, it is the shape this function needs. The content type
   * is validated above, stored on the row below, and enforced by the bucket, and all three have to
   * be the same string — with a Blob they would instead be whatever the browser happened to put on
   * the `File`, which is a fourth value nothing checked.
   */
  const uploaded = await supabase.storage
    .from(SOURCE_BUCKET)
    .upload(path, await file.arrayBuffer(), {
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
 * A URL that opens one Source's file, good for {@link SIGNED_URL_SECONDS}.
 *
 * **Minted through the reader's own session, so the policy is what answers.** `createSignedUrl`
 * goes to the storage API carrying the caller's JWT and is refused unless
 * `source_objects_select_admin` admits them to that object — so this is not a check this function
 * performs and then trusts, it is the check itself. Nothing here uses the secret key, exactly as no
 * read path in this app does (docs/adr/0002).
 *
 * `download` puts a filename on the response rather than leaving the browser to name the file after
 * the uuid in the path. Null when there is no signed URL to give, which the caller draws as no link
 * rather than as a broken one.
 *
 * **Nothing in `src/` calls this yet, and the inbox deliberately does not.** That screen signs a
 * whole page of rows at once through `createSignedUrls`, which takes one `download` for the batch
 * rather than one per path — `source-list.ts` says why it stays that way. This is the single-Source
 * form, for the screen that shows one file at a time, which is M2-08's. `npm run probe:storage` is
 * what exercises it in the meantime, including the filename on the way out.
 */
export async function signedSourceUrl(
  supabase: SupabaseClient<Database>,
  { path, downloadAs }: { path: string; downloadAs?: string | null },
): Promise<string | null> {
  const { data, error } = await supabase.storage
    .from(SOURCE_BUCKET)
    .createSignedUrl(path, SIGNED_URL_SECONDS, downloadAs ? { download: downloadAs } : undefined);

  if (error) {
    console.error("[source] could not sign", path, error.message);
    return null;
  }

  return data?.signedUrl ?? null;
}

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
