/**
 * The hourly Sandbox cleanup, run for real against the local stack (M3-09, #9). `npm run
 * probe:cleanup`. It costs nothing: no model is called.
 *
 * `supabase/tests/rls.sql` asserts the database half: the upload refusal, what
 * `expired_sandboxes()` lists, and that `delete_expired_sandbox()` refuses while a file is stored.
 * What it cannot reach is the other half, which is other people's code: that the Storage API's
 * `remove` really deletes the object row the database counts, and that the Auth admin API lists
 * anonymous accounts with `is_anonymous` and their `created_at`. So this runs
 * `src/lib/sandbox/cleanup.ts` unmodified, with the secret key, as the route does.
 *
 * The visitors are made the way `rls.sql` makes them, not by `signInAnonymously` (which is on
 * locally since M3-09's auth half), because the cases need accounts older than 24 hours and a real
 * sign-in cannot backdate one: an account created through the admin API, marked anonymous and backdated in SQL, and a
 * Sandbox made by `create_sandbox` as that account. SQL goes through `docker exec … psql`, the form
 * AGENTS.md documents. Everything it made is deleted at the end, whether or not a case failed.
 *
 * It runs the cleanup over the WHOLE local stack, not only its own fixtures: any expired Sandbox or
 * old anonymous account already there is deleted too. The checks name this probe's own rows.
 */
import { execFileSync } from "node:child_process";

import { createClient } from "@supabase/supabase-js";

import { cleanUpSandboxes } from "@/lib/sandbox/cleanup";
import type { Database } from "@/lib/supabase/database.types";
import { SOURCE_BUCKET } from "@/lib/tour/upload";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(URL)) {
  throw new Error(`refusing to run the cleanup against ${URL}: it deletes accounts and files`);
}

const admin = createClient<Database>(URL, process.env.SUPABASE_SECRET_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const DEMO_TOUR = "b1a5e000-0000-4000-8000-000000000003";

function sql(text: string): string {
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      "supabase_db_mister-tour",
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-qtA",
    ],
    { input: text, encoding: "utf8" },
  ).trim();
}

let failed = 0;
let passed = 0;
function check(what: string, ok: boolean, answer: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what.padEnd(52)} -> ${answer}`);
  if (ok) passed++;
  else failed++;
}

/** An account made by the admin API, so every column Auth reads is filled, then made anonymous. */
async function account(label: string, anonymous: boolean, hoursOld: number): Promise<string> {
  const { data, error } = await admin.auth.admin.createUser({
    email: `probe-cleanup-${label}-${crypto.randomUUID()}@example.test`,
    email_confirm: true,
  });
  if (error) throw error;
  const id = data.user.id;
  sql(
    `update auth.users set is_anonymous = ${anonymous}, ` +
      `email = ${anonymous ? "null" : "email"}, ` +
      `created_at = now() - interval '${hoursOld} hours' where id = '${id}';`,
  );
  return id;
}

/** A Sandbox made by `create_sandbox` as the account, which returns its Tour. */
function sandboxFor(accountId: string): { tour: string; org: string } {
  const out = sql(`
    begin;
    select set_config('request.jwt.claims',
      json_build_object('sub', '${accountId}', 'role', 'authenticated', 'is_anonymous', true)::text,
      true);
    set local role authenticated;
    create temp table _t on commit drop as select public.create_sandbox() as tour;
    reset role;
    select tour || ' ' || (select organization_id from public.tour where id = _t.tour) from _t;
    commit;
  `)
    .split("\n")
    .filter((line) => /^[0-9a-f-]{36} [0-9a-f-]{36}$/.test(line))
    .pop()!;
  const [tour, org] = out.split(" ");
  return { tour, org };
}

async function upload(path: string): Promise<void> {
  const pdf = new TextEncoder().encode("%PDF-1.4\n%probe-cleanup\n");
  const { error } = await admin.storage
    .from(SOURCE_BUCKET)
    .upload(path, pdf.buffer, { contentType: "application/pdf" });
  if (error) throw error;
}

function exists(table: string, id: string): boolean {
  return sql(`select count(*) from ${table} where id = '${id}';`) === "1";
}

function objectExists(path: string): boolean {
  return (
    sql(`select count(*) from storage.objects where bucket_id = 'source' and name = '${path}';`) ===
    "1"
  );
}

const madeAccounts: string[] = [];
const madePaths: string[] = [];
const madeOrgs: string[] = [];

try {
  // Expired: an old visitor whose Sandbox ran out an hour ago, holding two files.
  const expiredVisitor = await account("expired", true, 25);
  // Live: a visitor who arrived an hour ago, holding one file.
  const liveVisitor = await account("live", true, 1);
  // A stray: an old anonymous account that never made a Sandbox.
  const lurker = await account("lurker", true, 25);
  // An old account that is not anonymous, which the job must never delete.
  const named = await account("named", false, 25);
  madeAccounts.push(expiredVisitor, liveVisitor, lurker, named);

  const expired = sandboxFor(expiredVisitor);
  const live = sandboxFor(liveVisitor);
  madeOrgs.push(expired.org, live.org);
  sql(
    `update public.organization set sandbox_expires_at = now() - interval '1 hour' ` +
      `where id = '${expired.org}';`,
  );

  const expiredFiles = [
    `${expired.tour}/${crypto.randomUUID()}`,
    `${expired.tour}/${crypto.randomUUID()}`,
  ];
  const liveFile = `${live.tour}/${crypto.randomUUID()}`;
  const demoFile = `${DEMO_TOUR}/${crypto.randomUUID()}`;
  for (const path of [...expiredFiles, liveFile, demoFile]) {
    await upload(path);
    madePaths.push(path);
  }

  const report = await cleanUpSandboxes(admin);
  console.log("report:", JSON.stringify(report));

  check("no failures", report.failures.length === 0, report.failures.join("; ") || "none");
  check("the expired Sandbox is deleted", !exists("public.organization", expired.org), expired.org);
  check(
    "its Tour went with it",
    !exists("public.tour", expired.tour),
    exists("public.tour", expired.tour) ? "still there" : "gone",
  );
  check(
    "its two files are removed",
    expiredFiles.every((p) => !objectExists(p)),
    expiredFiles.map((p) => (objectExists(p) ? "kept" : "gone")).join(", "),
  );
  check("the live Sandbox is kept", exists("public.organization", live.org), live.org);
  check("the live Sandbox's file is kept", objectExists(liveFile), liveFile);
  check("the demo's file is kept", objectExists(demoFile), demoFile);
  check(
    "the old visitor's account is deleted",
    !exists("auth.users", expiredVisitor),
    expiredVisitor,
  );
  check("the old stray account is deleted", !exists("auth.users", lurker), lurker);
  check("the young visitor's account is kept", exists("auth.users", liveVisitor), liveVisitor);
  check("an old named account is kept", exists("auth.users", named), named);
  check(
    "the counts include this probe's",
    report.sandboxesDeleted >= 1 && report.filesRemoved >= 2 && report.accountsDeleted >= 2,
    `${report.sandboxesDeleted} Sandboxes, ${report.filesRemoved} files, ${report.accountsDeleted} accounts`,
  );
} finally {
  const left = madePaths.filter(objectExists);
  if (left.length > 0) await admin.storage.from(SOURCE_BUCKET).remove(left);
  for (const org of madeOrgs) sql(`delete from public.organization where id = '${org}';`);
  for (const id of madeAccounts) {
    if (exists("auth.users", id)) await admin.auth.admin.deleteUser(id);
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
