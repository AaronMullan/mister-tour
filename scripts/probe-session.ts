/**
 * A Supabase client carrying a real session, so a probe reads and writes as `authenticated` through
 * RLS rather than as the service role.
 *
 * This is the trick a pure lib module needs to be measured against the real database, and it is
 * worth writing down: `createServerSupabaseClient` is `server-only` and reads `cookies()`, so
 * nothing outside a request can build one. Minting a magic link with the secret key and verifying
 * it on a publishable-key client produces the same thing — a session whose JWT the policies resolve
 * to a Person. The secret key is used to mint and for nothing else; every query afterwards goes
 * through the session client.
 *
 * `PROBE_EMAIL` must be an account that is already claimed against a Person on the Tour. Note that
 * `supabase/tests/rls.sql` owns five addresses and `auth.users` is unique on email, so do not point
 * this at one of them (AGENTS.md).
 */
import { createClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY!;
const EMAIL = process.env.PROBE_EMAIL ?? "m1c09@example.test";

export type ProbeClient = ReturnType<typeof createClient<Database>>;

/**
 * A probe runs against the local stack, and pointing one at production takes one careless command.
 *
 * The sequence is short enough to happen by accident: `vercel env pull` overwrites `.env.local`
 * with the deployed project's values, and from there `npm run probe:extract` mints a *production*
 * magic link, deletes production Sources by label (cascading their Changesets and clearing
 * provenance on anything already written), and writes a Changeset. `scripts/invite.mts` guards for
 * the same reason; these did not until PR #43's review.
 *
 * **`npm run probe:eval` is the second caller and is worse on both counts** (M2-10). It sweeps by
 * the label prefix `eval:` rather than by one exact label, and a full pass is twenty-four calls
 * instead of one — so pointed at production it would delete more and spend twenty-four times as
 * much. It inherits this guard by construction, because there is no way to a session client that
 * does not come through here, which is the reason the check lives in this function rather than in
 * each probe.
 *
 * `.env.example` used to send people to that command for gateway credentials and now steers them to
 * `vercel ai-gateway api-keys create` instead (PR #44), so the likeliest route in is narrower than
 * it was — which is a reason to keep the guard rather than to drop it, since the command still
 * exists and the damage is unchanged.
 *
 * `PROBE_ALLOW_REMOTE=1` is the deliberate way past, because there is a real use for it — replaying
 * M2-10's eval set against a real tour — and it should cost a sentence to type.
 */
function refuseARemoteStack(): void {
  const local = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(
    SUPABASE_URL.replace(/\/$/, ""),
  );

  if (!local && process.env.PROBE_ALLOW_REMOTE !== "1") {
    throw new Error(
      `refusing to probe ${SUPABASE_URL}: this writes and deletes rows, and .env.local is not ` +
        "pointing at the local stack. Check whether `vercel env pull` overwrote it. Set " +
        "PROBE_ALLOW_REMOTE=1 if you really mean this project.",
    );
  }
}

export async function signedInClient(): Promise<ProbeClient> {
  refuseARemoteStack();

  const admin = createClient<Database>(SUPABASE_URL, SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const link = await admin.auth.admin.generateLink({ type: "magiclink", email: EMAIL });
  if (link.error) throw link.error;

  const session = createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const verified = await session.auth.verifyOtp({
    type: "magiclink",
    token_hash: link.data.properties.hashed_token,
  });
  if (verified.error) throw verified.error;

  return session;
}

/** The one Tour this reader can see. Empty is an answer on a screen and is a broken probe here. */
export async function seededTourId(supabase: ProbeClient): Promise<string> {
  const { data, error } = await supabase.from("tour").select("id").limit(1).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("no readable tour — is the fixture loaded and the account claimed?");
  return data.id;
}
