"use server";

import { revalidatePath } from "next/cache";

import { requireSignedInPerson } from "@/lib/auth/person";
import { requestOrigin } from "@/lib/site-origin";
import { createServerSupabaseClient } from "@/lib/supabase/server";

import { type MintState, type RevokeState } from "./share-state";

/**
 * Minting and withdrawing a Share Link (M1c-08).
 *
 * **Both are public endpoints**, like every Server Function in this app — reachable by direct POST
 * through any `/auth/*` route, which `src/lib/auth/person.ts` measured and which no proxy matcher
 * can change. So both start with `requireSignedInPerson`, and both then let Postgres decide whether
 * this Person may actually do it. The check here is "is anybody there"; the rule is in the database.
 *
 * **Who may mint is `create_share_link`'s business and is not re-asked here.** That function is
 * `security definer`, it reads the Day as its owner so a Day is found whether or not the caller can
 * see it, and it raises `insufficient_privilege` unless `private.is_tour_admin` says yes (M1a-04).
 * Putting a `can_admin_day` check in front of it would be a second copy of that rule in a second
 * language — the exact drift the editor's own gate was built to avoid — and the RPC's answer is the
 * one that counts either way. A non-admin who posts this action directly gets a refusal from
 * Postgres, not from TypeScript.
 */

const MINT_REFUSED =
  "That link was not created. This day may not be yours to share — reload to see where it stands.";
const MINT_FAILED = "The link could not be created. Check your signal and try again.";

const REVOKE_REFUSED =
  "That link was not withdrawn. It may already have been withdrawn, or this day may not be yours to share — reload to see where it stands.";
const REVOKE_FAILED = "The link could not be withdrawn. Check your signal and try again.";

export async function mintShareLink(_previous: MintState, formData: FormData): Promise<MintState> {
  const who = await requireSignedInPerson();

  if (!who) {
    return { status: "refused", message: MINT_REFUSED };
  }

  const dayId = uuid(formData.get("dayId"));

  if (!dayId) {
    return { status: "refused", message: MINT_REFUSED };
  }

  const label = text(formData.get("label"), 200);

  const supabase = await createServerSupabaseClient();

  /*
   * `p_label` is `text default null` in SQL and the generated `Args` types it as `string |
   * undefined` — a default is an argument you may omit, not one you may pass null for. So an absent
   * label is omitted rather than nulled, which is the same row either way and is what the typecheck
   * is pointing at rather than a cast to silence.
   */
  const { data, error } = await supabase.rpc("create_share_link", {
    p_day_id: dayId,
    ...(label === null ? {} : { p_label: label }),
  });

  if (error) {
    /*
     * Three of `create_share_link`'s own raises land here and **all three are classified as
     * refusals**, which the first version of this comment opened by denying before describing the
     * opposite two sentences later. They are `insufficient_privilege` (not an admin of this Tour),
     * `no_data_found` (no such Day) and `invalid_parameter_value` (an expiry in the past, which this
     * caller cannot ask for because it does not pass one).
     *
     * Refused rather than failed is the right classification for all of them, and the reason is the
     * recovery rather than the cause: none succeeds on a second press, which is the only distinction
     * the reader can act on (`save-state.tsx` sets that rule out). So they get one sentence — but the
     * code is logged, because "no such Day" arriving from the editor's own hidden field would be a
     * bug in this app rather than a limit on somebody's permissions.
     */
    console.error("[share-admin] mint failed", error.code, error.message);

    const refused = error.code === "42501" || error.code === "P0002" || error.code === "22023";

    return {
      status: refused ? "refused" : "failed",
      message: refused ? MINT_REFUSED : MINT_FAILED,
    };
  }

  /*
   * `returns table (…)`, so PostgREST answers with an array — of exactly one row, because the
   * function's single `return query` selects one. Zero would mean the function returned without
   * inserting, which it has no path to do, and the honest answer to an impossible shape is to say
   * nothing was created rather than to render `undefined` as a link.
   */
  const minted = Array.isArray(data) ? data[0] : null;

  if (!minted?.share_token) {
    console.error("[share-admin] mint returned no token");
    return { status: "failed", message: MINT_FAILED };
  }

  revalidatePath(`/day/${dayId}/edit`);

  return { status: "minted", url: `${await requestOrigin()}/s/${minted.share_token}` };
}

export async function revokeShareLink(
  _previous: RevokeState,
  formData: FormData,
): Promise<RevokeState> {
  const who = await requireSignedInPerson();

  if (!who) {
    return { status: "refused", message: REVOKE_REFUSED };
  }

  const dayId = uuid(formData.get("dayId"));
  const linkId = uuid(formData.get("linkId"));

  if (!dayId || !linkId) {
    return { status: "refused", message: REVOKE_REFUSED };
  }

  const supabase = await createServerSupabaseClient();

  /*
   * **`.select("id")` is not decoration and this is the whole reason the day editor grew a `write`
   * helper (M1c-07).** Postgres does not raise on an `UPDATE` that no policy admits — it matches
   * zero rows and reports success, which over PostgREST is a bare `204` that supabase-js hands back
   * as `{ error: null }`. So `if (error)` would tell somebody their link was withdrawn when it was
   * not, for exactly the caller who was not allowed to withdraw it. Ask for the rows back and count
   * them.
   *
   * **Keyed on `day_id` as well as `id`**, which is the same correction M1c-07's review earned on
   * the event writes. RLS already stops a cross-Day write, but a mismatched pair would revalidate
   * the wrong Day's editor — and here it would also report success about a link on a Day the caller
   * was not looking at.
   *
   * **`revoked_at is null` in the filter**, so re-pressing revoke on an already-withdrawn link
   * matches nothing and says so, rather than silently moving the withdrawal timestamp forward. The
   * row is the record of when a link was taken away and there is no delete policy on this table for
   * the same reason (M1a-04).
   */
  const { data, error } = await supabase
    .from("share_link")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", linkId)
    .eq("day_id", dayId)
    .is("revoked_at", null)
    .select("id");

  if (error) {
    console.error("[share-admin] revoke failed", error.code, error.message);
    return {
      status: error.code === "42501" ? "refused" : "failed",
      message: error.code === "42501" ? REVOKE_REFUSED : REVOKE_FAILED,
    };
  }

  if (!data || data.length === 0) {
    console.warn("[share-admin] revoke matched no rows — already withdrawn, or RLS refused it");
    return { status: "refused", message: REVOKE_REFUSED };
  }

  revalidatePath(`/day/${dayId}/edit`);

  return { status: "revoked" };
}

/**
 * A uuid out of a caller-supplied form, or null.
 *
 * Validated here rather than left to Postgres, because a non-uuid reaches it as `22P02 invalid input
 * syntax for type uuid` — which this file would classify as `failed` and tell a tour manager to
 * check their signal about. The ids in question come from hidden fields this app rendered, so
 * anything else arriving is a hand-built POST and gets the refusal it earned.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuid(value: FormDataEntryValue | null): string | null {
  return typeof value === "string" && UUID.test(value) ? value : null;
}

/**
 * The optional label, trimmed and bounded — the same treatment `actions.ts` gives free text, and for
 * the reason recorded there: nothing in the schema bounds a `text` column, and a direct POST once
 * wrote a 20,000-character Event title that rendered on three screens.
 *
 * Over the limit becomes null rather than a truncation, so the link is still created and the label
 * is simply absent. A label is an admin's note to themselves about who they sent it to; losing an
 * absurd one is better than refusing the share it was attached to.
 */
function text(value: FormDataEntryValue | null, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : null;
}
