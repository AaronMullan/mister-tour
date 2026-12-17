/**
 * The send-email hook's rules and its signature check, asserted (M3-09, #9; ADR 0007).
 *
 * `decideAuthEmail` is what stands between an anonymous visitor and a mailer that writes to any
 * address they type, and `verifyHookSignature` is the only thing between the public internet and
 * that route. Most of the cases below are refusals, so each was aimed: the implementation was
 * mutated to the thing the case forbids, the probe run, the one case watched going red, and the
 * mutation reverted. Which mutation turns which case red is written on the case.
 *
 * `npm run probe:auth-email`, gating CI through `probe:pure`. No database, network or model call.
 * `npm run probe:auth-hooks` is the live half, against the local stack.
 */
import { createHmac } from "node:crypto";

import { decideAuthEmail } from "@/lib/auth/auth-email";
import { verifyHookSignature } from "@/lib/auth/hook-signature";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    passed++;
  } else {
    failed++;
    console.log(`FAIL ${name}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
  }
}

function event(
  actionType: string,
  overrides: { is_anonymous?: boolean; redirect_to?: string; email?: string } = {},
) {
  return {
    user: {
      id: "00000000-0000-4000-8000-000000000001",
      email: overrides.email ?? "crew@example.test",
      is_anonymous: overrides.is_anonymous ?? false,
    },
    email_data: {
      token: "123456",
      token_hash: "abc123hash",
      redirect_to: overrides.redirect_to ?? "https://mistertour.app/auth/callback",
      email_action_type: actionType,
      site_url: "https://mistertour.app",
      token_new: "",
      token_hash_new: "",
    },
  };
}

// The one email that is sent --------------------------------------------------------------------

const signIn = decideAuthEmail(event("magiclink"));
check("a sign-in link to an account is sent", signIn.kind === "send", signIn);
if (signIn.kind === "send") {
  check("to the account's address", signIn.email.to === "crew@example.test");
  check("with the sign-in words", signIn.email.subject === "Your Mister Tour sign-in link");
  check(
    "linking the callback with token_hash and type=magiclink",
    signIn.email.text.includes(
      "https://mistertour.app/auth/callback?token_hash=abc123hash&type=magiclink",
    ),
    signIn.email.text,
  );
  // Aimed at escaping: with `escapeHtml` an identity, this goes red.
  check("with & escaped in the HTML", signIn.email.html.includes("abc123hash&amp;type=magiclink"));
}

const invite = decideAuthEmail(
  event("magiclink", { redirect_to: "https://mistertour.app/auth/callback/tok-abc" }),
);
check(
  "a sign-in link to /auth/callback/<token> gets the invite's words",
  invite.kind === "send" && invite.email.subject === "You're on the tour — Mister Tour",
  invite,
);
// Aimed at the path pattern: with `INVITE_PATH` loosened to a prefix test, this goes red.
const deeper = decideAuthEmail(
  event("magiclink", { redirect_to: "https://mistertour.app/auth/callback/a/b" }),
);
check(
  "a deeper path is not an invite",
  deeper.kind === "send" && deeper.email.subject === "Your Mister Tour sign-in link",
  deeper,
);

// NOT aimed at escaping, and it cannot be: `URL` percent-encodes `"`, `<` and `>` in a query before
// `escapeHtml` sees them, so this passes with the escape removed. It holds the href against a
// change of URL handling instead. The `&amp;` case above is the one escaping answers for.
const quoted = decideAuthEmail(
  event("magiclink", { redirect_to: 'https://mistertour.app/auth/callback?x="><script>' }),
);
check(
  "a redirect cannot break out of the href",
  quoted.kind === "send" && !quoted.email.html.includes('"><script>'),
  quoted.kind === "send" ? quoted.email.html : quoted,
);

// Refusals -------------------------------------------------------------------------------------

// Aimed at the anonymous check: deleted, the `magiclink` case here is sent instead.
for (const action of ["magiclink", "email_change", "signup", "recovery"]) {
  const d = decideAuthEmail(event(action, { is_anonymous: true, email: "anyone@example.test" }));
  check(
    `anything for an anonymous account is refused (${action})`,
    d.kind === "refuse" && d.httpCode === 403,
    d,
  );
}

// Aimed at the email_change line: deleted, this is dropped (answered as sent) and not refused.
for (const action of ["email_change", "reauthentication"]) {
  const d = decideAuthEmail(event(action));
  check(`${action} is refused for every account`, d.kind === "refuse" && d.httpCode === 403, d);
}

// Drops: answered as sent, nothing sent. Aimed at the allow-list: with `actionType !== "magiclink"`
// widened to also admit `recovery`, the recovery case is sent.
for (const action of ["recovery", "signup", "invite", "email", "password_changed_notification"]) {
  const d = decideAuthEmail(event(action));
  check(`${action} is dropped, not refused`, d.kind === "drop", d);
}

check(
  "a redirect that is not http(s) is dropped",
  decideAuthEmail(event("magiclink", { redirect_to: "javascript:alert(1)" })).kind === "drop",
);
check(
  "a redirect that is not a URL is dropped",
  decideAuthEmail(event("magiclink", { redirect_to: "/auth/callback" })).kind === "drop",
);
check("a malformed event is refused", decideAuthEmail({ user: {} }).kind === "refuse");
// Aimed at the type check: with `is_anonymous` read as truthy-or-missing, this is sent.
check(
  "an event with no is_anonymous is refused, not sent",
  decideAuthEmail({
    user: { email: "crew@example.test" },
    email_data: event("magiclink").email_data,
  }).kind === "refuse",
);

// The signature --------------------------------------------------------------------------------

const KEY = Buffer.from("a-local-test-secret-of-enough-length");
const SECRET = `v1,whsec_${KEY.toString("base64")}`;
const NOW = 1_800_000_000;
const BODY = JSON.stringify(event("magiclink"));

function sign(id: string, ts: number | string, body: string, key = KEY) {
  return `v1,${createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64")}`;
}

const good = { id: "msg_1", timestamp: String(NOW), signature: sign("msg_1", NOW, BODY) };
check("a correctly signed request verifies", verifyHookSignature(SECRET, good, BODY, NOW));
check(
  "one good signature among several verifies (rotation)",
  verifyHookSignature(SECRET, { ...good, signature: `v1,bm90LWl0 ${good.signature}` }, BODY, NOW),
);
// Aimed at the HMAC comparison: with `.some(...)` replaced by `true`, these three and the v2 case go red.
check("a tampered body fails", !verifyHookSignature(SECRET, good, BODY + " ", NOW));
check(
  "another secret fails",
  !verifyHookSignature(
    SECRET,
    { ...good, signature: sign("msg_1", NOW, BODY, Buffer.from("other")) },
    BODY,
    NOW,
  ),
);
check("a different id fails", !verifyHookSignature(SECRET, { ...good, id: "msg_2" }, BODY, NOW));
// Aimed at the tolerance: with the window check deleted, both go red.
check("a request six minutes old fails", !verifyHookSignature(SECRET, good, BODY, NOW + 360));
check("a request six minutes early fails", !verifyHookSignature(SECRET, good, BODY, NOW - 360));
check("four minutes old still verifies", verifyHookSignature(SECRET, good, BODY, NOW + 240));
// Aimed at the digits-only test: with it deleted, `Number(" 1800000000")` is NOW, the signature
// is over the padded string as sent, and this verifies. Signing the unpadded one instead would fail
// on the HMAC with or without the test, which is what the first version of this case did.
check(
  "a padded timestamp fails",
  !verifyHookSignature(
    SECRET,
    { id: "msg_1", timestamp: ` ${NOW}`, signature: sign("msg_1", ` ${NOW}`, BODY) },
    BODY,
    NOW,
  ),
);
check(
  "a missing header fails",
  !verifyHookSignature(SECRET, { ...good, signature: null }, BODY, NOW),
);
check(
  "a secret without its prefix fails",
  !verifyHookSignature(KEY.toString("base64"), good, BODY, NOW),
);
check(
  "a v2 signature is not read as v1",
  !verifyHookSignature(
    SECRET,
    { ...good, signature: good.signature.replace(/^v1,/, "v2,") },
    BODY,
    NOW,
  ),
);

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
