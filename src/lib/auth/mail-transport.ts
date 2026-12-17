import "server-only";

import type { AuthEmail } from "./auth-email";

/**
 * Where the send-email hook's mail goes (M3-09, #9).
 *
 * **Resend on Vercel's Production environment, and nowhere else.** The choice is made on
 * `VERCEL_ENV`, not on whether `RESEND_API_KEY` happens to be set, because a developer's
 * `.env.local` can hold that key and a local stack's accounts are fixtures at `example.test`
 * addresses. Off production the hook delivers to Mailpit, the local stack's mail catcher, through
 * its send API, so `npm run invite` still lands at http://127.0.0.1:54324. With neither, nothing is
 * sent and the caller is told so.
 *
 * Returns rather than throws: the hook answers a failed send the same way as a sent one, and
 * decides that in one place (the route).
 */

const FROM_ADDRESS = "noreply@mistertour.app";
const FROM_NAME = "Mister Tour";

export type DeliveryResult = { ok: true; via: string } | { ok: false; reason: string };

export async function deliverAuthEmail(email: AuthEmail): Promise<DeliveryResult> {
  if (process.env.VERCEL_ENV === "production") {
    return sendThroughResend(email);
  }
  const mailpit = process.env.MAILPIT_URL;
  if (mailpit && !process.env.VERCEL_ENV) {
    return sendThroughMailpit(mailpit, email);
  }
  return { ok: false, reason: "no mail transport in this environment" };
}

async function sendThroughResend(email: AuthEmail): Promise<DeliveryResult> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, reason: "RESEND_API_KEY is not set" };

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: `${FROM_NAME} <${FROM_ADDRESS}>`,
        to: [email.to],
        subject: email.subject,
        html: email.html,
        text: email.text,
      }),
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return { ok: false, reason: `Resend answered ${response.status}` };
    return { ok: true, via: "resend" };
  } catch (error) {
    return { ok: false, reason: `Resend unreachable: ${(error as Error).name}` };
  }
}

async function sendThroughMailpit(base: string, email: AuthEmail): Promise<DeliveryResult> {
  try {
    const response = await fetch(new URL("/api/v1/send", base), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        From: { Email: FROM_ADDRESS, Name: FROM_NAME },
        To: [{ Email: email.to }],
        Subject: email.subject,
        HTML: email.html,
        Text: email.text,
      }),
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return { ok: false, reason: `Mailpit answered ${response.status}` };
    return { ok: true, via: "mailpit" };
  } catch (error) {
    return { ok: false, reason: `Mailpit unreachable: ${(error as Error).name}` };
  }
}
