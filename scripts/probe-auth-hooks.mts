/**
 * The two auth hooks, run for real against the local stack (M3-09, #9; ADR 0007).
 * `npm run probe:auth-hooks`. Costs nothing and sends no real mail: every address is
 * `@example.test`, and the hook delivers to Mailpit off production.
 *
 * Needs the local stack started with this checkout's `supabase/config.toml` (sign-ups, anonymous
 * sign-in, confirmations and both hooks on) and `next dev` serving the send-email hook on port 3000.
 * It checks the second before anything else, because without it every mail case fails as a timeout
 * that reads like a bug in the hook.
 *
 * What it asserts is the door ADR 0007 describes, from the outside, through the publishable key a
 * stranger holds: a sign-up by link or by password is refused, an anonymous sign-in is admitted, an
 * anonymous visitor cannot make us mail an address, and the invite path `scripts/invite.mts` uses
 * still mails the invitee. `rls.sql` asserts the before-user-created function's answers directly;
 * this asserts that the auth server calls it, and the send-email route, the way the config says.
 *
 * Every account it made is deleted at the end, whether or not a case failed.
 */
import { createClient } from "@supabase/supabase-js";

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL!;
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(URL_)) {
  throw new Error(`refusing to run against ${URL_}: this probe creates accounts and sends mail`);
}
const MAILPIT = "http://127.0.0.1:54324";
const HOOK = "http://127.0.0.1:3000/api/hooks/send-email";

const admin = createClient(URL_, process.env.SUPABASE_SECRET_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const stranger = () =>
  createClient(URL_, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

const tag = Math.random().toString(36).slice(2, 8);
const address = (name: string) => `probe-hooks-${tag}-${name}@example.test`;
const made: string[] = [];

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
  }
}

async function mailTo(to: string): Promise<string[]> {
  // The hook answers Supabase after Mailpit has accepted, so there is no delivery lag to wait out.
  const response = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`);
  const body = (await response.json()) as { messages: { Subject: string }[] };
  return body.messages.map((m) => m.Subject);
}

async function accountExists(email: string): Promise<boolean> {
  const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
  return data.users.some((u) => u.email === email);
}

const reachable = await fetch(HOOK, { method: "POST", body: "{}" }).then(
  (r) => r.status,
  () => 0,
);
if (reachable === 0) {
  console.log(`The send-email hook is not being served at ${HOOK}. Start \`next dev\` on 3000.`);
  process.exit(1);
}

try {
  // An unsigned request reaches the route and is refused by it, not by the proxy.
  const unsigned = (await fetch(HOOK, { method: "POST", body: "{}" }).then((r) => r.json())) as {
    error?: { http_code?: number };
  };
  check("an unsigned request to the hook is refused", unsigned.error?.http_code === 401, unsigned);

  // Sign-up, both ways a stranger can ask for it ------------------------------------------------
  const otp = await stranger().auth.signInWithOtp({
    email: address("otp"),
    options: { shouldCreateUser: true },
  });
  check("a sign-up by link is refused", otp.error?.status === 403, otp.error);
  check("and makes no account", !(await accountExists(address("otp"))));
  check("and sends no mail", (await mailTo(address("otp"))).length === 0);

  const password = await stranger().auth.signUp({
    email: address("password"),
    password: "correct-horse-battery-9",
  });
  check("a sign-up by password is refused", password.error?.status === 403, password.error);
  check("and makes no account", !(await accountExists(address("password"))));

  const inviteByEmail = await admin.auth.admin.inviteUserByEmail(address("invited"));
  check(
    "admin.inviteUserByEmail is refused too (why invite.mts does not use it)",
    inviteByEmail.error?.status === 403,
    inviteByEmail.error,
  );

  // An unknown address on the sign-in form's own call ----------------------------------------------
  const unknown = await stranger().auth.signInWithOtp({
    email: address("unknown"),
    options: { shouldCreateUser: false },
  });
  check(
    "an unknown address gets otp_disabled",
    unknown.error?.code === "otp_disabled",
    unknown.error,
  );

  // The invite path ---------------------------------------------------------------------------
  const created = await admin.auth.admin.createUser({
    email: address("crew"),
    email_confirm: true,
  });
  check("admin.createUser is admitted", !created.error, created.error);
  if (created.data.user) made.push(created.data.user.id);

  const link = await stranger().auth.signInWithOtp({
    email: address("crew"),
    options: {
      shouldCreateUser: false,
      emailRedirectTo: "http://127.0.0.1:3000/auth/callback/probe-token",
    },
  });
  check("a sign-in link to that account is accepted", !link.error, link.error);
  const crewMail = await mailTo(address("crew"));
  check(
    "and arrives as an invite, through the hook",
    crewMail.length === 1 && crewMail[0] === "You're on the tour — Mister Tour",
    crewMail,
  );

  const recovery = await stranger().auth.resetPasswordForEmail(address("crew"));
  // Answered either as sent or as the per-account frequency limit, which the second link inside a
  // second can trip locally (`max_frequency`); what matters is that no mail goes.
  check(
    "a password reset sends nothing",
    (!recovery.error || recovery.error.code === "over_email_send_rate_limit") &&
      (await mailTo(address("crew"))).length === 1,
    recovery.error,
  );

  // The anonymous visitor -----------------------------------------------------------------------
  const visitor = stranger();
  const anon = await visitor.auth.signInAnonymously();
  check("an anonymous sign-in is admitted", anon.data.user?.is_anonymous === true, anon.error);
  if (anon.data.user) made.push(anon.data.user.id);

  for (const n of [1, 2]) {
    const change = await visitor.auth.updateUser({ email: address(`typed-${n}`) });
    check(`a visitor's email change is refused (${n})`, change.error?.status === 403, change.error);
    check(`and mails nothing (${n})`, (await mailTo(address(`typed-${n}`))).length === 0);
  }
  if (anon.data.user) {
    const after = await admin.auth.admin.getUserById(anon.data.user.id);
    const user = after.data.user as { is_anonymous?: boolean; new_email?: string } | null;
    check(
      "and leaves the visitor anonymous, with no pending address",
      user?.is_anonymous === true && !user?.new_email,
      user,
    );
  }
} finally {
  for (const id of made) await admin.auth.admin.deleteUser(id);
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
