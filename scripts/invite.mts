/**
 * Invite a Person to claim an account (M1c-02).
 *
 *   npm run invite -- <person id or name fragment> [email]
 *
 * WHY THIS IS A SCRIPT AND NOT A SCREEN. Somebody has to create invites and M1c has no admin
 * surface to hang one on — the screens in `design/` are the Tour view, the Day Sheet and the
 * editor, and inventing a seventh artboard on the way past is how a milestone doubles. The two
 * alternatives were worse rather than smaller. A Server Function with no UI is a POST endpoint
 * with no caller, reachable from anywhere by construction (see the note under M1c-07), which is a
 * strange thing to leave lying around unexercised. A minimal admin page is a design decision made
 * by a script author at midnight.
 *
 * So: run by an operator holding the secret key, which is the same standing the seed has. The rule
 * about who may invite still lives in the database — `public.create_person_invite` requires an
 * organization admin and lets the service role through explicitly — so the admin screen that turns
 * up later calls the same function as the signed-in admin and inherits the check rather than
 * reimplementing it.
 *
 * WHAT IT DOES, in order:
 *   1. Resolves the Person. They must already exist; an invite links an account to a record an
 *      admin put there and never creates one (docs/adr/0005).
 *   2. Revokes any invite still outstanding for them, so a link sent to a mistyped address stops
 *      working the moment a corrected one is sent.
 *   3. Mints a new invite and gets its plaintext token back exactly once.
 *   4. Brings the authentication account into being with `admin.createUser`, then mails a sign-in
 *      link whose redirect is the claim URL. Sign-in creates no accounts (`shouldCreateUser:
 *      false`), and since M3-09 the before-user-created hook refuses every account but an
 *      anonymous one, so an admin call the hook does not see is the only way in (step 4 below).
 *
 * The account may already exist — someone re-invited, or made by hand while following AGENTS.md —
 * and then only the link is sent. The send-email hook gives a link to `/auth/callback/<token>` the
 * invite's words (`src/lib/auth/auth-email.ts`), so the mail reads as an invite either way.
 */

import { createClient } from "@supabase/supabase-js";

// Type-only, so it is erased before Node ever looks at the path — which is what lets a script
// outside `src/` share the generated types without a build step.
import type { Database } from "../src/lib/supabase/database.types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const USAGE = `
Usage: npm run invite -- <person id or name fragment> [email]

  npm run invite -- b1a5e000-0000-4000-8000-000000000004
  npm run invite -- "Rae"
  npm run invite -- "Rae" rae@example.com

The address defaults to the one on the Person record. Overriding it is deliberate: whoever reads
that mail becomes this Person on the tour.
`.trim();

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const [personRef, emailOverride] = process.argv.slice(2);

if (!personRef) {
  fail(USAGE);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secretKey = process.env.SUPABASE_SECRET_KEY;

if (!url || !secretKey) {
  fail(
    "NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set — copy .env.example to " +
      ".env.local and fill in the secret key. Point it at the local stack unless you mean to " +
      "email a real address.",
  );
}

/**
 * `SITE_URL` is where the emailed link comes back to, and it must be on Supabase's redirect
 * allow-list or the link silently lands on the project's Site URL instead (M1c-01). Locally it is
 * unset on purpose, so the default is the origin `next dev` prints.
 */
const site = (process.env.SITE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");

const admin = createClient<Database>(url, secretKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// 1. The Person ------------------------------------------------------------------------------

const COLUMNS = "id, full_name, email, auth_user_id";

const lookup = UUID.test(personRef)
  ? admin.from("person").select(COLUMNS).eq("id", personRef)
  : admin.from("person").select(COLUMNS).ilike("full_name", `%${personRef}%`);

const { data: candidates, error: lookupError } = await lookup.order("full_name").limit(10);

if (lookupError) {
  fail(`Could not read People: ${lookupError.message}`);
}

if (!candidates || candidates.length === 0) {
  fail(
    `No Person matches "${personRef}". An invite links an account to a record that already ` +
      `exists — add the Person first, then invite them.`,
  );
}

if (candidates.length > 1) {
  fail(
    [`"${personRef}" matches ${candidates.length} People. Name one by id:`, ""]
      .concat(candidates.map((p) => `  ${p.id}  ${p.full_name}${p.email ? ` <${p.email}>` : ""}`))
      .join("\n"),
  );
}

const person = candidates[0];
const email = (emailOverride ?? person.email ?? "").trim().toLowerCase();

if (!email) {
  fail(
    `${person.full_name} has no email address on record. Pass one:\n\n` +
      `  npm run invite -- ${person.id} someone@example.com`,
  );
}

/*
 * A Person already claimed by a *different* account cannot be claimed again — the invite would
 * send, the link would work as far as signing in, and `claim_person_invite` would then return
 * null because somebody else holds the record. That is a dead end with no error anywhere: the
 * recipient lands on /auth/no-access permanently and nothing in the admin's terminal said so.
 *
 * Re-inviting the *same* address is the ordinary "send me that link again" case and stays
 * allowed, because the claim recognises the account that already holds the Person.
 */
if (person.auth_user_id) {
  const { data: holder, error: holderError } = await admin.auth.admin.getUserById(
    person.auth_user_id,
  );

  if (holderError) {
    fail(`Could not check who already holds ${person.full_name}: ${holderError.message}`);
  }

  const heldBy = (holder?.user?.email ?? "").toLowerCase();

  if (heldBy !== email) {
    fail(
      [
        `${person.full_name} is already claimed by ${heldBy || "another account"}, so an invite`,
        `to ${email} would send, sign that address in, and then refuse the claim — leaving them`,
        `on /auth/no-access with nothing to explain it.`,
        "",
        `If this Person has changed address, clear the old link first:`,
        "",
        `  update public.person set auth_user_id = null`,
        `   where id = '${person.id}';`,
        "",
        `If they are a different human, they are a different Person (docs/adr/0005) — add them`,
        `and invite that record instead.`,
      ].join("\n"),
    );
  }
}

// 2. Withdraw anything still outstanding -------------------------------------------------------
// Not tidiness. An invite sent to a mistyped address stays claimable until it expires, and the
// person who received it by accident becomes this Person on the tour if they click it.

const { data: withdrawn, error: revokeError } = await admin
  .from("person_invite")
  .update({ revoked_at: new Date().toISOString() })
  .eq("person_id", person.id)
  .is("claimed_at", null)
  .is("revoked_at", null)
  .select("id");

if (revokeError) {
  fail(`Could not revoke the outstanding invites: ${revokeError.message}`);
}

// 3. Mint --------------------------------------------------------------------------------------

const { data: minted, error: mintError } = await admin.rpc("create_person_invite", {
  p_person_id: person.id,
  p_email: email,
  p_expires_in: "7 days",
});

if (mintError || !minted || minted.length === 0) {
  fail(`Could not mint the invite: ${mintError?.message ?? "no row returned"}`);
}

const invite = minted[0];
const claimUrl = `${site}/auth/callback/${invite.invite_token}`;

// 4. Bring the account into being and send it ---------------------------------------------------
// `admin.createUser`, not `admin.inviteUserByEmail`, since M3-09. The before-user-created hook
// admits anonymous accounts only, and it refuses `inviteUserByEmail` (whose event looks exactly like
// a public sign-up) while `createUser` never reaches it — both measured on the local stack, ADR 0007.
//
// `email_confirm: true` because the send-email hook sends a sign-in link and nothing else: a sign-in
// link asked for by an unconfirmed account reaches it as a `signup` confirmation, which it drops,
// so an unconfirmed invitee would get no mail at all (measured, the same run). Confirming here
// grants nothing: the account still signs in only through a link mailed to that address, and it
// resolves to no Person until the invite token in that link is claimed.

let sentAs = "sign-in link to a new account";

const { error: createError } = await admin.auth.admin.createUser({ email, email_confirm: true });

if (createError) {
  const alreadyHasAnAccount =
    createError.code === "email_exists" || /already been registered/i.test(createError.message);

  if (!alreadyHasAnAccount) {
    fail(
      `The invite row was written but the account could not be created: ${createError.message}\n` +
        `Run the command again to replace it.`,
    );
  }

  // An account invited before M3-09 may never have confirmed. Confirm it, for the reason above.
  const existing = await findUserByEmail(email);
  if (existing && !existing.email_confirmed_at) {
    const { error: confirmError } = await admin.auth.admin.updateUserById(existing.id, {
      email_confirm: true,
    });
    if (confirmError) {
      fail(
        `${email} has an unconfirmed account that could not be confirmed: ${confirmError.message}`,
      );
    }
  }

  sentAs = "sign-in link (the account already existed)";
}

const { error: linkError } = await admin.auth.signInWithOtp({
  email,
  options: { emailRedirectTo: claimUrl, shouldCreateUser: false },
});

if (linkError) {
  fail(
    `The sign-in link to ${email} could not be sent: ${linkError.message}\n` +
      `Send this by hand, or run the command again to replace it:\n\n  ${claimUrl}`,
  );
}

/** The Auth admin API has no lookup by address, so this pages through every account. */
async function findUserByEmail(address: string) {
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) fail(`Could not list accounts: ${error.message}`);
    const match = data.users.find((u) => (u.email ?? "").toLowerCase() === address);
    if (match || data.users.length < 1000) return match ?? null;
  }
}

console.log(
  [
    `Invited ${person.full_name} <${email}>`,
    `  person    ${person.id}`,
    `  invite    ${invite.invite_id}`,
    `  expires   ${invite.invite_expires_at}`,
    `  sent as   ${sentAs}`,
    withdrawn && withdrawn.length > 0
      ? `  withdrew  ${withdrawn.length} outstanding invite(s) for this Person`
      : null,
    "",
    "THIS DOES NOT PROVE THE MAIL LEFT. The send-email hook answers a failed send as sent, so the",
    "invitee is never told which addresses work (ADR 0007). On production, look for",
    "`[send-email hook] sent magiclink via resend` in the function logs; `NOT SENT` means it did not,",
    "and re-running this is the repair.",
    "",
    "Locally, read the mail at http://127.0.0.1:54324. It is sent by the send-email hook, so it",
    "arrives only while `next dev` is serving it on port 3000 (supabase/config.toml).",
  ]
    .filter((line) => line !== null)
    .join("\n"),
);
