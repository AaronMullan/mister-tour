/**
 * What the send-email hook does with each email Supabase Auth asks it to send (M3-09, #9; ADR 0007).
 *
 * Once the hook is on it replaces Supabase's mailer rather than filtering it, so every auth email
 * this project sends is decided here. The rule is an allow-list of one: **a sign-in link to an
 * account that is not anonymous.** That is the only email the app needs — `scripts/invite.mts` sends
 * its invite as a sign-in link too — and everything else is either refused or dropped:
 *
 * - **Anything for an anonymous account is refused** with a 403. The case that matters is an
 *   anonymous visitor calling `updateUser({ email })`, which would otherwise make us mail any
 *   address they type, as many times as they like (ADR 0007 measured six in fifteen seconds). The
 *   refusal itself says nothing about the address, but the auth server answers an address that has
 *   an account `422 email_exists` before it calls this hook, so the API as a whole does (PR #77's
 *   review, measured). That was true before the hook; ADR 0007 records why it is accepted.
 * - **An email change or a reauthentication code is refused** for every account. The app has no
 *   screen for either, both are asked for by a signed-in session about its own account, and an email
 *   change mails an address the session typed.
 * - **Everything else is dropped**: answered as sent, and nothing is sent. These are the actions a
 *   signed-out caller can ask for about an address it names — a password reset, a resent sign-up
 *   confirmation — and Supabase answers those the same whether or not the address has an account.
 *   Refusing here would answer differently for the ones that do, which is the enumeration oracle
 *   M1c-01 closed on the sign-in form.
 *
 * Pure, so `npm run probe:auth-email` runs it without a server.
 */

export type AuthEmail = {
  to: string;
  subject: string;
  html: string;
  text: string;
};

export type AuthEmailDecision =
  | { kind: "send"; email: AuthEmail; actionType: string }
  | { kind: "refuse"; httpCode: number; message: string; actionType: string }
  | { kind: "drop"; reason: string; actionType: string };

/** The fields of Supabase's send-email hook payload this reads. The rest are ignored. */
type SendEmailEvent = {
  user: { email: string; is_anonymous: boolean };
  email_data: { token_hash: string; redirect_to: string; email_action_type: string };
};

function isSendEmailEvent(value: unknown): value is SendEmailEvent {
  if (typeof value !== "object" || value === null) return false;
  const { user, email_data: data } = value as Record<string, unknown>;
  if (typeof user !== "object" || user === null) return false;
  if (typeof data !== "object" || data === null) return false;
  const u = user as Record<string, unknown>;
  const d = data as Record<string, unknown>;
  return (
    typeof u.email === "string" &&
    typeof u.is_anonymous === "boolean" &&
    typeof d.token_hash === "string" &&
    typeof d.redirect_to === "string" &&
    typeof d.email_action_type === "string"
  );
}

/**
 * The path `scripts/invite.mts` sends an invite to: the callback with the invite token as its one
 * segment. A sign-in link to that path is an invite and gets the invite's words; the link itself is
 * the same sign-in link either way.
 */
const INVITE_PATH = /^\/auth\/callback\/[^/]+$/;

export function decideAuthEmail(event: unknown): AuthEmailDecision {
  if (!isSendEmailEvent(event)) {
    return {
      kind: "refuse",
      httpCode: 400,
      message: "Unrecognised send-email event.",
      actionType: "unknown",
    };
  }

  const { user, email_data: data } = event;
  const actionType = data.email_action_type;

  // Before the action type, so no action can reach an anonymous account's typed address.
  if (user.is_anonymous) {
    return {
      kind: "refuse",
      httpCode: 403,
      message: "Email is not available to a visitor.",
      actionType,
    };
  }

  if (actionType === "email_change" || actionType === "reauthentication") {
    return {
      kind: "refuse",
      httpCode: 403,
      message: "Email changes are not available.",
      actionType,
    };
  }

  if (actionType !== "magiclink") {
    return { kind: "drop", reason: "not a sign-in link", actionType };
  }

  if (!user.email || !data.token_hash) {
    return { kind: "drop", reason: "no address or no token", actionType };
  }

  let link: URL;
  try {
    link = new URL(data.redirect_to);
  } catch {
    return { kind: "drop", reason: "redirect_to is not a URL", actionType };
  }
  if (link.protocol !== "https:" && link.protocol !== "http:") {
    return { kind: "drop", reason: "redirect_to is not http(s)", actionType };
  }

  const isInvite = INVITE_PATH.test(link.pathname);
  link.searchParams.set("token_hash", data.token_hash);
  link.searchParams.set("type", "magiclink");

  return {
    kind: "send",
    email: isInvite ? inviteEmail(user.email, link.href) : signInEmail(user.email, link.href),
    actionType,
  };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/*
 * The words below are the two templates in `supabase/templates/`, which Supabase rendered until the
 * hook took over and which stop applying once it does. The link goes to this app's callback
 * carrying `token_hash` rather than through the auth server's `/verify`, for the reason those files
 * give: a `token_hash` verifies from any browser, so a link asked for on a laptop opens on a phone.
 * Both expire in an hour (`otp_expiry` locally, `mailer_otp_exp` on production).
 */

function signInEmail(to: string, href: string): AuthEmail {
  const url = escapeHtml(href);
  return {
    to,
    subject: "Your Mister Tour sign-in link",
    html: [
      "<h2>Sign in to Mister Tour</h2>",
      `<p><a href="${url}">Sign in</a></p>`,
      "<p>Open it on whichever device you want to read the tour on. It expires in an hour.</p>",
      "<p>If you didn't ask for this, nothing has happened and you can ignore it.</p>",
    ].join("\n"),
    text: [
      "Sign in to Mister Tour:",
      "",
      href,
      "",
      "Open it on whichever device you want to read the tour on. It expires in an hour.",
      "If you didn't ask for this, nothing has happened and you can ignore it.",
    ].join("\n"),
  };
}

function inviteEmail(to: string, href: string): AuthEmail {
  const url = escapeHtml(href);
  const added =
    "You've been added to a tour on Mister Tour — day sheets, schedules, venues and where " +
    "everyone is sleeping, for the whole touring party.";
  const ignore =
    "If you didn't expect this, nothing has happened yet and you can ignore it — the link is " +
    "the only thing that would sign you in.";
  return {
    to,
    subject: "You're on the tour — Mister Tour",
    html: [
      "<h2>You're on the tour</h2>",
      `<p>${escapeHtml(added)}</p>`,
      `<p><a href="${url}">Open Mister Tour</a></p>`,
      "<p>Open it on whichever device you want to read the tour on. It expires in an hour.</p>",
      `<p>${escapeHtml(ignore)}</p>`,
    ].join("\n"),
    text: [
      added,
      "",
      href,
      "",
      "Open it on whichever device you want to read the tour on. It expires in an hour.",
      ignore,
    ].join("\n"),
  };
}
