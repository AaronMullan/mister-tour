/**
 * Empty the Sources bucket of everything outside a Sandbox, through the Storage API, for
 * `scripts/demo-reset.sh` (M3-09, #9).
 *
 *   node --env-file=<file> scripts/empty-source-bucket.mts --local|--linked [--list]
 *
 * The demo reset deletes every row in `public`, so after it commits no `source` row points at any
 * stored file, except in a Sandbox made since (below). Files cannot be deleted from SQL — `storage.protect_delete` refuses a
 * plain `delete`, because removing the row would leave the bytes (AGENTS.md) — so the reset calls
 * this once its transaction has committed. Before M3-09 the reset refused to run while the bucket
 * held anything; Sandboxes made that refusal the normal case, since a visitor may upload, and the
 * presenter may too.
 *
 * **It spares every file under a Sandbox that exists when it runs.** The reset deleted every Sandbox
 * there was, so any Sandbox left was made after the reset committed, by a visitor arriving in the
 * seconds between the commit and this, and its files are theirs. Everything else is under the demo,
 * the template or a Tour that no longer exists, and no row points at it. The first version removed
 * everything, on the reasoning that no account was left to upload, which stops being true the day
 * anonymous sign-in opens (PR #76's review).
 *
 * `--list` counts and deletes nothing. The reset runs it before its transaction, so a missing or
 * wrong credentials file stops the run before anything is wiped, and on a `--dry-run` it is the only
 * part that runs.
 *
 * The target is checked against the URL in the env file, both ways, so `.env.local` pointed at
 * production (what `vercel env pull` does, per AGENTS.md) cannot be emptied by `--local`, and the
 * local stack cannot be what `--linked` empties.
 */
import { createClient } from "@supabase/supabase-js";

const [target, mode] = process.argv.slice(2);
if ((target !== "--local" && target !== "--linked") || (mode && mode !== "--list")) {
  console.error("usage: empty-source-bucket.mts --local|--linked [--list]");
  process.exit(2);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secretKey = process.env.SUPABASE_SECRET_KEY;
if (!url || !secretKey) {
  console.error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set in the env file");
  process.exit(1);
}

const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(url);
if (isLocal !== (target === "--local")) {
  console.error(`Refusing: ${target} but the env file points at ${url}`);
  process.exit(1);
}

const BUCKET = "source";
const PAGE = 1000;

const client = createClient(url, secretKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const storage = client.storage.from(BUCKET);

/** The first segment of every path a live Sandbox owns: its Tours' ids. */
async function sandboxTours(): Promise<Set<string>> {
  const { data, error } = await client
    .from("tour")
    .select("id, organization!inner(sandbox_expires_at)")
    .not("organization.sandbox_expires_at", "is", null);
  if (error) throw new Error(`sandbox tours: ${error.code} ${error.message}`);
  return new Set(data.map((t: { id: string }) => t.id));
}

async function orphans(): Promise<string[]> {
  const keep = await sandboxTours();
  return (await everyPath("")).filter((path) => !keep.has(path.split("/")[0]));
}

/**
 * Every object's path. `list` answers one folder at a time, with a subfolder as an entry whose `id`
 * is null, so this walks down. The app writes `<tour id>/<uuid>`, one level, and this does not
 * depend on that.
 */
async function everyPath(prefix: string): Promise<string[]> {
  const paths: string[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await storage.list(prefix, { limit: PAGE, offset });
    if (error) throw new Error(`list ${prefix || "/"}: ${error.message}`);
    for (const entry of data) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.id === null) paths.push(...(await everyPath(path)));
      else paths.push(path);
    }
    if (data.length < PAGE) return paths;
  }
}

const paths = await orphans();

if (mode === "--list") {
  console.log(`Sources bucket on ${target}: ${paths.length} stored files outside a Sandbox.`);
  process.exit(0);
}

for (let i = 0; i < paths.length; i += 100) {
  const { error } = await storage.remove(paths.slice(i, i + 100));
  if (error) throw new Error(`remove: ${error.message}`);
}

const left = await orphans();
if (left.length > 0) {
  console.error(`Sources bucket on ${target}: ${left.length} files outside a Sandbox still stored`);
  process.exit(1);
}
console.log(`Sources bucket on ${target}: removed ${paths.length} stored files outside a Sandbox.`);
