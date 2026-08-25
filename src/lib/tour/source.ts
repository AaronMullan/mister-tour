import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

/**
 * Creating a Source (M2-07) — and the one place in `src/` that inserts into `source`.
 *
 * **That is the constraint this file exists to be, rather than a convenience.** Ingestion is the
 * only surface anything would ever be gated on: no read path in this app — Day Sheet, Tour view,
 * Share Link, plain-text export — consults an organisation's plan or its usage, ever, because a
 * card declining on a Wednesday in Portland must not cost the crew that night's set time. So a
 * limit, if one is ever built, has exactly one place to live, and three routes creating a Source
 * would be three places to forget it. The backlog's Parked section argues the whole thing and says
 * where the gate belongs when it exists (on `source_insert_admin`, not here).
 *
 * The check is mechanical and belongs in this task's review triage: `grep -rn 'from("source")' src/`
 * should return this file and `extractChangeset`'s read, and nothing else. **M2-02, M2-08 and
 * M2-09 create the other two kinds and come through here**, adding the image and PDF path beside
 * `createTextSource` rather than a second insert of their own.
 *
 * **Nothing here re-derives who may write.** `source_insert_admin` is `private.is_tour_admin`, and
 * a caller who does not administer the Tour is refused by Postgres with `42501` (docs/adr/0002).
 * `public.can_admin_tour` exists so a screen can decide what to *draw*; it is not consulted here,
 * because a control that is merely absent from the HTML is not a control that cannot be invoked.
 *
 * **What a paste may be** — the ceiling and the trim — is `src/lib/tour/paste.ts`, which is not
 * `server-only` because the box in the browser counts against the same number.
 */

/**
 * `refused` is the database saying no — this Tour is not the caller's to add to, or the row broke a
 * constraint that pressing the button again will break identically. `failed` is a blip, where
 * trying again is the right advice. The day editor and the Changeset screen draw the same line for
 * the same measured reason (`src/app/day/[id]/edit/actions.ts`).
 */
export type SourceCreation =
  | { status: "created"; sourceId: string; tourId: string }
  | { status: "refused" }
  | { status: "failed" };

/**
 * Write one pasted email into `source`, and answer with the row.
 *
 * **`organization_id` is read off the Tour rather than taken from the caller**, which is the same
 * move `public.create_changeset` makes for the same reason: a caller who can name the organization
 * is a caller who can name the wrong one. The composite foreign key would refuse a mismatch
 * (M1a-09) — this means nobody has to have got it right.
 *
 * That read is itself under RLS, so a Tour the reader cannot see comes back as no row and this
 * answers `refused` without ever reaching the insert. It is **not** an authorization check and must
 * not be read as one: everyone on a Tour can read it, and only an admin may insert. The insert is
 * where the question is asked.
 *
 * **`created_by` is the Person the session resolved to, and never a value from the browser.**
 * `requireSignedInPerson` reads it from the JWT's `sub` through `person.auth_user_id`, so what
 * arrives here is something the server worked out rather than something a form posted — which is
 * what makes it worth storing at all. There is no column default doing this: a `default` expression
 * runs as the inserting role, and `private` grants that role no USAGE, so
 * `private.current_person_id()` in a default would fail exactly as a `security invoker` function
 * body does (AGENTS.md). The composite foreign key `(created_by, organization_id)` keeps it inside
 * the Source's organization whatever is passed.
 *
 * **`label` is left null, and that is a decision.** The column is "the filename it arrived as, or a
 * subject line — never the content" (M2-01), and a paste has neither: taking the first line would
 * be the content by another name, and an optional "what is this?" field on a paste box is a field
 * people leave blank. The review screen already renders a null label as "Pasted text". M2-08 and
 * M2-09 are where the column starts earning its keep, because a dropped file has a name.
 *
 * **There is no de-duplication.** Pasting the same email twice makes two Sources and two model
 * calls, and the second is a real charge. A unique index on the content hash was the alternative
 * and is wrong: re-extracting the same Source is a thing this schema deliberately allows (M2-01
 * refused `unique (source_id)` on `changeset` to keep it), and a second paste of a corrected
 * forward is the ordinary case, not a mistake.
 */
export async function createTextSource(
  supabase: SupabaseClient<Database>,
  { tourId, text, createdBy }: { tourId: string; text: string; createdBy: string },
): Promise<SourceCreation> {
  const tour = await supabase
    .from("tour")
    .select("id, organization_id")
    .eq("id", tourId)
    .maybeSingle();

  if (tour.error) {
    console.error("[source] could not read the tour", tour.error.code, tour.error.message);
    return { status: "failed" };
  }

  if (!tour.data) {
    return { status: "refused" };
  }

  const { data, error } = await supabase
    .from("source")
    .insert({
      organization_id: tour.data.organization_id,
      tour_id: tour.data.id,
      kind: "text",
      content: text,
      created_by: createdBy,
    })
    .select("id")
    .single();

  if (error) {
    console.error("[source] could not write the source", error.code, error.message);

    /*
     * `42501` is RLS refusing the insert — the reader is on this Tour and does not administer it.
     * `23514` is `source_content_matches_kind`, which `checkPaste` is meant to have answered first;
     * both mean pressing the button again fails identically, which is what separates the two words.
     *
     * Note this is a real `insert … returning` and works, unlike the same shape on `person`
     * (AGENTS.md): `RETURNING` is a read, and `source_select_admin` admits the writer to the row
     * they just wrote because both ask `private.is_tour_admin(tour_id)`. `person` is the exception
     * because its SELECT policy is about sharing a Tour, which a Person created a second ago does
     * not yet do.
     */
    const refused = error.code === "42501" || error.code === "23514";
    return { status: refused ? "refused" : "failed" };
  }

  return { status: "created", sourceId: data.id, tourId: tour.data.id };
}

/**
 * May this reader drop a Source into this Tour? Three answers, not two.
 *
 * Asked of the database rather than worked out here, exactly as `canAdminDay` is and for the
 * reason written out there: `tour_person` is readable to anyone on the Tour, so the app *could*
 * re-derive the rule and would then own a second copy of it in a second language.
 * `public.can_admin_tour` is a `security definer` wrapper over the same `private.is_tour_admin`
 * that `source_insert_admin` calls, so the screen and the policy cannot disagree.
 *
 * Used to decide what to draw, never what to allow. The insert is still RLS's answer.
 *
 * **`unknown` is a third state, and the first version of this did not have one.** It answered
 * `false` on any failure, on `canAdminDay`'s fail-closed reasoning — and a review pointed out that
 * the two screens are not in the same position. `canAdminDay` false sends a reader to the Day Sheet,
 * where "not permitted" and "not there" are one 404 and nothing is asserted about them (M1c-04).
 * This screen *renders*, and what it renders on a false is the sentence "only a tour admin can add
 * an email to this tour" — so one RPC blip tells a tour admin something untrue about their own
 * access, confidently, which is the failure this whole repo is organised around. Fail-closed is
 * still the right direction and is what `unknown` does: no box either way, and a sentence that says
 * the check did not come back rather than one that says who you are.
 */
export type TourAdminAnswer = "yes" | "no" | "unknown";

export async function canAdminTour(
  supabase: SupabaseClient<Database>,
  tourId: string,
): Promise<TourAdminAnswer> {
  const { data, error } = await supabase.rpc("can_admin_tour", { p_tour_id: tourId });

  if (error) {
    console.error("[source] can_admin_tour failed", error.code, error.message);
    return "unknown";
  }

  // A Tour that is not there answers `false` rather than raising, so "no such Tour" and "not yours"
  // arrive here as one answer — which is the same collapse `can_admin_day` makes, and right for the
  // same reason: a distinguishable refusal is an oracle for which Tours exist.
  return data === true ? "yes" : "no";
}
