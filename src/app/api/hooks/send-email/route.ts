import { decideAuthEmail } from "@/lib/auth/auth-email";
import { hookHeadersOf, verifyHookSignature } from "@/lib/auth/hook-signature";
import { deliverAuthEmail } from "@/lib/auth/mail-transport";

/**
 * Supabase Auth's send-email hook (M3-09, #9; ADR 0007). Once the hook is on, every auth email this
 * project sends is sent from here and Supabase's own mailer sends nothing.
 *
 * **Routable on purpose, and the signature is the gate.** Supabase Auth calls this over the public
 * internet, so it cannot sit behind a schedule trigger like the cron routes; `src/proxy.ts` lists it
 * so a signed-out POST reaches it, and a request without a valid Standard Webhooks signature made
 * with `SEND_EMAIL_HOOK_SECRET` is refused before its body is parsed. The secret is the one the hook's
 * configuration holds: `supabase/config.toml` locally, Authentication → Hooks on production.
 *
 * **A failed send answers exactly like a sent one.** The sign-in form says "could not be sent" for
 * any auth error but three, and an address with no account never reaches this hook — Supabase
 * answers it `otp_disabled` first. So if a Resend failure came back as an error, only addresses that
 * have accounts would see it, and the form would tell a signed-out page which addresses work for
 * the tour: the enumeration oracle M1c-01 closed, reopened (ADR 0007). The price is that a Resend
 * outage reads as "check your email" to everybody, so it is logged as an error here, without the
 * address, and that log is the only place it shows.
 *
 * Refusals are answered as errors, which is safe because of what is refused: an anonymous account,
 * or an email change or reauthentication — each asked for by a session about its own account, so
 * the answer says nothing about an address somebody typed. `src/lib/auth/auth-email.ts` has the
 * rules.
 */
export async function POST(request: Request): Promise<Response> {
  const secret = process.env.SEND_EMAIL_HOOK_SECRET;
  const body = await request.text();

  if (!secret) {
    console.error("[send-email hook] SEND_EMAIL_HOOK_SECRET is not set");
    return hookError(500, "The email hook is not configured.");
  }

  if (!verifyHookSignature(secret, hookHeadersOf(request.headers), body)) {
    return hookError(401, "Invalid signature.");
  }

  let event: unknown;
  try {
    event = JSON.parse(body);
  } catch {
    return hookError(400, "Unrecognised send-email event.");
  }

  const decision = decideAuthEmail(event);

  if (decision.kind === "refuse") {
    console.warn(`[send-email hook] refused ${decision.actionType}`);
    return hookError(decision.httpCode, decision.message);
  }

  if (decision.kind === "drop") {
    console.warn(`[send-email hook] dropped ${decision.actionType}: ${decision.reason}`);
    return Response.json({});
  }

  const result = await deliverAuthEmail(decision.email);
  if (result.ok) {
    console.log(`[send-email hook] sent ${decision.actionType} via ${result.via}`);
  } else {
    console.error(`[send-email hook] NOT SENT ${decision.actionType}: ${result.reason}`);
  }
  return Response.json({});
}

/**
 * The error shape Supabase Auth reads from a hook, ON A 200. The auth server reads the body only
 * from a success status: measured on the local stack (ADR 0007, "As built"), the same body on a 403
 * reached the caller as `500 Unexpected status code returned from hook: 403`.
 */
function hookError(httpCode: number, message: string): Response {
  return Response.json({ error: { http_code: httpCode, message } }, { status: 200 });
}
