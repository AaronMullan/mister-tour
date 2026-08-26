/**
 * The private Sources bucket, measured end to end (M2-02).
 *
 *   npm run probe:storage
 *
 * **It was written because nothing in the product could put an object in that bucket**, which
 * M2-08 changed: `/chat` calls `createFileSource` now, and the object half of `deleteSource` is
 * pressed on `/sources`. What it still does that no screen does is read the policies back — every
 * claim in `20260826120000_source_storage.sql` and in `src/lib/tour/upload.ts` about what the bucket
 * accepts, what a session may read and what survives a delete is asserted here rather than
 * described.
 *
 * **It does not run in CI, which is a decision M2-08 made rather than inherited.** It needs a
 * claimed account and a live stack; `ci.yml` runs `probe:dates` and `probe:repair`, which need
 * neither. What that leaves unguarded is not nothing, so the half that could be moved was:
 * `supabase/tests/rls.sql` asserts the bucket's `allowed_mime_types` and `file_size_limit` against
 * literals and runs on every pull request, which is the direction this file could never assert — a
 * session client cannot read `storage.buckets`. See the backlog entry for what remains.
 *
 * **It runs the checked-in modules unmodified**, which is what `scripts/at-alias.mjs` is for and why
 * `npm run probe:storage` passes `--conditions=react-server`: `src/lib/tour/source.ts` opens with
 * `import "server-only"`, and that package throws under plain Node — its `exports` map sends the
 * default condition at a module whose whole body is a `throw`. The `react-server` condition selects
 * the empty file instead, which is the same resolution Next uses for a Server Component. Measured:
 * without the flag this file dies on its first import with "This module cannot be imported from a
 * Client Component module", which reads as a bug in the probe rather than as a resolution condition.
 *
 * Everything goes through a real session client, so every refusal below is a policy answering and
 * not a check this script performed. It cleans up after itself; a failed run may leave a Source
 * behind, and the sweep at the top of the next run removes it.
 */
import { createClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { createFileSource, deleteSource } from "@/lib/tour/source";
import {
  MAX_IMAGE_BYTES,
  SOURCE_BUCKET,
  SOURCE_MIME_TYPES,
  checkUpload,
  sourceObjectPath,
} from "@/lib/tour/upload";

import { seededTourId, signedInClient } from "./probe-session";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;

/** Everything this probe writes is labelled, so the sweep can find it without guessing. */
const LABEL = "probe:storage";

/** A real 1×1 PNG, so nothing here depends on the storage API declining to look at the bytes. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

let failed = 0;

function assert(ok: boolean, subject: string, detail: string): void {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${subject.padEnd(46)} ${detail}`);
}

const supabase = await signedInClient();
const tourId = await seededTourId(supabase);

const { data: account } = await supabase.auth.getUser();
const me = await supabase
  .from("person")
  .select("id")
  .eq("auth_user_id", account.user!.id)
  .maybeSingle();

if (!me.data) {
  throw new Error("the probe account resolves to no Person — claim the invite first (AGENTS.md)");
}

// A leftover from a run that failed halfway. Deleting the row takes the object with it, which is
// itself one of the things below.
const leftovers = await supabase.from("source").select("id").eq("label", LABEL);
for (const stale of leftovers.data ?? []) {
  await deleteSource(supabase, stale.id);
}

// 1 — the bucket takes every content type the app is prepared to send it, and nothing else.
//
// Two lists exist: `allowed_mime_types` on the bucket, which enforces, and `SOURCE_MIME_TYPES` in
// TypeScript, which decides whether to spend an upload. This is what stops them drifting — the
// assertion is behavioural rather than a comparison of two arrays, so it is still right if either
// side changes shape.
for (const mimeType of Object.keys(SOURCE_MIME_TYPES)) {
  const path = `${tourId}/${crypto.randomUUID()}`;
  const { error } = await supabase.storage
    .from(SOURCE_BUCKET)
    .upload(path, PNG, { contentType: mimeType });

  assert(!error, `bucket accepts ${mimeType}`, error ? error.message : "uploaded");
  if (!error) await supabase.storage.from(SOURCE_BUCKET).remove([path]);
}

// HEIC is what an iPhone photograph is, and it is deliberately absent from both lists — a format
// the extraction call cannot read would be stored as a Source that can never be extracted.
for (const mimeType of ["image/heic", "text/plain", "video/mp4"]) {
  const path = `${tourId}/${crypto.randomUUID()}`;
  const { error } = await supabase.storage
    .from(SOURCE_BUCKET)
    .upload(path, PNG, { contentType: mimeType });

  assert(error !== null, `bucket refuses ${mimeType}`, error ? error.message : "IT UPLOADED");
  if (!error) await supabase.storage.from(SOURCE_BUCKET).remove([path]);
}

// 2 — the size ceiling is the bucket's and not the app's, so a direct POST past the app meets it.
{
  const path = `${tourId}/${crypto.randomUUID()}`;
  const { error } = await supabase.storage
    .from(SOURCE_BUCKET)
    .upload(path, Buffer.alloc(11 * 1024 * 1024), { contentType: "image/png" });

  assert(error !== null, "bucket refuses 11 MiB", error ? error.message : "IT UPLOADED");
  if (!error) await supabase.storage.from(SOURCE_BUCKET).remove([path]);
}

// 3 — an unsupported type never reaches the bucket at all, and writes no row on the way.
{
  const before = await supabase.from("source").select("id", { count: "exact", head: true });
  const created = await createFileSource(supabase, {
    tourId,
    file: new Blob([PNG]),
    mimeType: "image/heic",
    label: LABEL,
    createdBy: me.data.id,
  });
  const after = await supabase.from("source").select("id", { count: "exact", head: true });

  assert(created.status === "refused", "createFileSource refuses HEIC", created.status);
  assert(
    before.count === after.count,
    "and writes no source row",
    `${before.count} -> ${after.count}`,
  );
}

// 4 — the happy path: an object and a row that agree about which Tour they are on.
const created = await createFileSource(supabase, {
  tourId,
  file: new Blob([PNG]),
  mimeType: "image/png",
  label: LABEL,
  createdBy: me.data.id,
});

assert(created.status === "created", "createFileSource writes a source", created.status);

if (created.status !== "created") {
  console.log(`\n${failed} failed — nothing further could be measured`);
  process.exit(1);
}

const row = await supabase
  .from("source")
  .select("id, kind, mime_type, content, storage_path, created_by")
  .eq("id", created.sourceId)
  .single();

assert(row.data?.kind === "image", "the row is an image Source", String(row.data?.kind));
assert(row.data?.content === null, "and holds no content", JSON.stringify(row.data?.content));
assert(
  row.data?.mime_type === "image/png",
  "and keeps its content type",
  String(row.data?.mime_type),
);
assert(row.data?.created_by === me.data.id, "and who dropped it", String(row.data?.created_by));
assert(
  row.data?.storage_path?.startsWith(`${tourId}/`) === true,
  "and its path names its own Tour",
  String(row.data?.storage_path),
);

const path = row.data!.storage_path!;

// 5 — reading the object back through the reader's own session, which is what
// `src/app/sources/[id]/file/route.ts` does and what `extractChangeset` does for the vision call.
// Nothing here signs anything: M2-08 took the signed URL out, and this is the read that replaced it.
{
  const { data, error } = await supabase.storage.from(SOURCE_BUCKET).download(path);
  assert(!error && data !== null, "the session client reads the object", error?.message ?? "read");

  if (data) {
    const bytes = Buffer.from(await data.arrayBuffer());
    assert(bytes.equals(PNG), "and the bytes come back unchanged", `${bytes.length} bytes`);
  }
}

// 6 — the bucket is private, so the unsigned route serves nothing. A public bucket consults no
// policy at all, which is the failure this asserts against rather than describes.
{
  const response = await fetch(`${SUPABASE_URL}/storage/v1/object/public/${SOURCE_BUCKET}/${path}`);
  assert(!response.ok, "the public route serves nothing", `HTTP ${response.status}`);
}

// 7 — and signed out, nothing comes back. `source_objects_select_admin` is `to authenticated`, so
// an `anon` caller meets a table with no policy for them at all (docs/adr/0002). Downloading rather
// than signing, because downloading is what the app now does.
{
  const loggedOut = createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await loggedOut.storage.from(SOURCE_BUCKET).download(path);

  assert(
    error !== null && !data,
    "signed out, the object cannot be read",
    error ? error.message : "IT SERVED",
  );
}

// 8 — ADR 0003's "individually deletable", both halves. The row goes and the object goes with it,
// and afterwards there is nothing left to sign.
{
  const deleted = await deleteSource(supabase, created.sourceId);
  assert(deleted.status === "deleted", "deleteSource deletes the Source", deleted.status);

  const gone = await supabase.from("source").select("id").eq("id", created.sourceId).maybeSingle();
  assert(!gone.data, "the row is gone", gone.data ? "STILL THERE" : "gone");

  const orphan = await supabase.storage.from(SOURCE_BUCKET).download(path);
  assert(
    orphan.error !== null,
    "and so is the object",
    orphan.error ? orphan.error.message : "STILL THERE",
  );
}

// 9 — the app's ceiling and the bucket's, which are two numbers doing different jobs (M2-08).
//
// `MAX_IMAGE_BYTES` is what the *model* will read: Claude's per-image limit is stated in base64, at
// 5 MB on the strictest of the providers the gateway may route to, which is 3.75 MB of file. The
// bucket's 10 MiB is what a stranger with a session may push into storage. So the app's number has
// to be the smaller one, or a file lands, extracts nowhere, and is discovered as a failed model
// call rather than as a refusal at the door — which is the HEIC argument applied to size.
{
  const heic = checkUpload({ type: "image/heic", size: 1_000 });
  assert(
    "problem" in heic && heic.problem === "heic",
    "checkUpload names HEIC rather than refusing it generically",
    "problem" in heic ? heic.problem : "ACCEPTED",
  );

  const big = checkUpload({ type: "image/png", size: MAX_IMAGE_BYTES + 1 });
  assert(
    "problem" in big && big.problem === "too-large",
    "checkUpload refuses one byte past the ceiling",
    "problem" in big ? big.problem : "ACCEPTED",
  );

  const atCeiling = checkUpload({ type: "image/png", size: MAX_IMAGE_BYTES });
  assert(!("problem" in atCeiling), "and takes a file exactly at it", JSON.stringify(atCeiling));

  // And the bucket takes that same size, so the app's ceiling is the one that bites rather than a
  // number sitting uselessly above the bucket's own.
  const ceilingPath = sourceObjectPath(tourId);
  const { error } = await supabase.storage
    .from(SOURCE_BUCKET)
    .upload(ceilingPath, Buffer.alloc(MAX_IMAGE_BYTES), { contentType: "image/png" });

  assert(!error, "the bucket accepts a file at the app's ceiling", error?.message ?? "uploaded");
  if (!error) await supabase.storage.from(SOURCE_BUCKET).remove([ceilingPath]);
}

console.log(`\n${failed} failed`);

if (failed > 0) {
  process.exitCode = 1;
}
