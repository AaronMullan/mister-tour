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
 *   4. Brings the authentication account into being and mails the link. Sign-in creates no
 *      accounts (`shouldCreateUser: false`), and once the project's sign-ups are off (M3-17,
 *      #62) this is the only thing that can. `inviteUserByEmail` is an admin call and works with sign-ups
 *      off, measured on the local stack.
 *
 * The account may already exist — someone re-invited, or made by hand while following AGENTS.md.
 * `inviteUserByEmail` refuses in that case, so it falls back to a magic link carrying the same
 * claim URL. Both templates append `?token_hash=…&type=…` to the redirect, so both arrive at the
 * same place.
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

const { error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
  redirectTo: claimUrl,
});

let sentAs = "invite";

if (inviteError) {
  const alreadyHasAnAccount =
    inviteError.code === "email_exists" || /already been registered/i.test(inviteError.message);

  if (!alreadyHasAnAccount) {
    fail(
      `The invite row was written but the email could not be sent: ${inviteError.message}\n` +
        `Send this by hand, or run the command again to replace it:\n\n  ${claimUrl}`,
    );
  }

  const { error: linkError } = await admin.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: claimUrl, shouldCreateUser: false },
  });

  if (linkError) {
    fail(
      `${email} already has an account, and the sign-in link could not be sent: ` +
        `${linkError.message}\nSend this by hand instead:\n\n  ${claimUrl}`,
    );
  }

  sentAs = "sign-in link (the account already existed)";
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
    "The link, in case the mail does not arrive — it is the whole credential, so treat it as one:",
    `  ${claimUrl}?token_hash=<from the email>&type=invite`,
    "",
    "Locally, read the mail at http://127.0.0.1:54324.",
  ]
    .filter((line) => line !== null)
    .join("\n"),
);
