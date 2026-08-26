"use server";

import { revalidatePath } from "next/cache";

import { requireSignedInPerson } from "@/lib/auth/person";
import { deleteSource } from "@/lib/tour/source";

import type { DeleteState } from "./delete-state";

/**
 * Deleting a Source (M2-02) — ADR 0003's "individually deletable", as a button.
 *
 * **A Server Function is a public endpoint**, reachable by direct POST from any route in the app
 * including the signed-out ones (`src/lib/auth/person.ts` has the measurement against a production
 * build). So this starts with `requireSignedInPerson` and then lets Postgres decide: `source_delete_admin`
 * is `private.is_tour_admin(tour_id)` and is the only thing that stops a Source going. Nothing here
 * re-derives it, and `canAdminTour` — which the screen asks to decide what to draw — is not consulted.
 *
 * **This is the most destructive control in the app and there is no undo.** The Changesets proposed
 * from the Source cascade, and every record ever written out of it keeps standing with its
 * `source_id` cleared (M2-01). `deleteSource` says what that means and in which order it happens;
 * the confirmation is in the browser, in `source-row.tsx`, and is two presses rather than a dialog.
 */

const REFUSED =
  "That source wasn't deleted. It may already be gone, or this tour may not be yours to change — " +
  "reload to see where it stands.";

const FAILED = "The source could not be deleted. Check your signal and try again.";

export async function removeSource(
  _previous: DeleteState,
  formData: FormData,
): Promise<DeleteState> {
  const who = await requireSignedInPerson();

  if (!who) {
    return { status: "refused", message: REFUSED };
  }

  const sourceId = uuid(formData.get("sourceId"));

  if (!sourceId) {
    return { status: "refused", message: REFUSED };
  }

  const deleted = await deleteSource(who.supabase, sourceId);

  if (deleted.status !== "deleted") {
    return {
      status: deleted.status,
      message: deleted.status === "refused" ? REFUSED : FAILED,
    };
  }

  /*
   * Both screens, because both of them were showing this Source a moment ago: the inbox listed it,
   * and `/chat`'s still-to-decide list carried its Changesets, which the delete cascaded away.
   * Leaving `/chat` stale would put a link there to a Changeset that no longer exists.
   */
  revalidatePath("/sources");
  revalidatePath("/chat");

  return { status: "idle" };
}

/**
 * A uuid out of a caller-supplied form, or null — the same guard `share-actions.ts` carries and for
 * the reason written there: a non-uuid reaches Postgres as `22P02 invalid input syntax for type
 * uuid`, which this file would classify as `failed` and tell a tour manager to check their signal
 * about. The id comes from a hidden field this app rendered, so anything else is a hand-built POST.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuid(value: FormDataEntryValue | null): string | null {
  return typeof value === "string" && UUID.test(value) ? value : null;
}
