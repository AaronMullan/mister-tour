"use server";

import type { PostgrestError } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";

import { requireSignedInPerson, type SignedInPerson } from "@/lib/auth/person";
import { TOUR_ACCESS_LEVELS, type TourAccess } from "@/lib/supabase/types";

import type { WriteState } from "./write-state";

/**
 * Everything the PEOPLE screen writes (M2-28 item 3).
 *
 * **A write RLS refuses does not come back as an error**, which is the measured fact every writing
 * screen in this app is built around: Postgres does not raise on an `UPDATE` or `DELETE` no policy
 * admits — it matches zero rows and reports success, which over PostgREST is a `204 No Content` and
 * reaches supabase-js as `{ error: null }`. `src/app/day/[id]/edit/actions.ts` has the two response
 * shapes written out. An `INSERT` is the other way about and raises `42501`, which is the asymmetry
 * `createPerson` below turns on.
 *
 * **This is the fourth writing screen and the third copy of `write`, and that is deliberate for one
 * more PR.** `src/app/tour-actions.ts` records the trigger and the reason: hoisting the day editor's
 * helper, the changeset screen's and this one into a shared function means threading a log prefix, a
 * refusal sentence, a `stampDay`, a revalidate path and two extra sqlstates through it — a refactor
 * of three working routes, in a PR that is already a migration and two screens. M2-29 owns it. What
 * this copy adds to the case is that it is the first one that also needs an *insert* that reports
 * its own id, so the extraction has a third shape to cover.
 *
 * **A Server Function is a public endpoint**, reachable by direct POST from any route (see
 * `src/lib/auth/person.ts` for how reachable, measured against a production build). So each of these
 * starts with `requireSignedInPerson` and validates its own input, and what the Person may write is
 * still RLS's answer — `person_insert_org_admin`, `person_update_org_admin` and the three
 * `tour_person_*_admin` policies. Nothing is re-derived here.
 */

const REFUSED =
  "That didn't save. The record may have been changed or removed, or this tour may not be yours to edit — reload to see where it stands.";
const FAILED = "That didn't save. Check your signal and try again.";

/**
 * As the day editor's, with this screen's sentences. See the header for why it is not shared yet.
 *
 * **`refusal` is the one thing the other two copies do not have**, and it is not a general escape
 * hatch: it exists because `wouldOrphanTheTour` is a rule RLS cannot express, so a caller has to be
 * able to say no with a sentence of its own rather than answering the generic "the record may have
 * been changed or removed". A caller returning one has written nothing, which is why it comes back
 * beside a null `data` rather than instead of it.
 */
async function write(
  run: (who: SignedInPerson) => PromiseLike<{
    data: { id: string }[] | null;
    error: PostgrestError | null;
    refusal?: string;
  }>,
): Promise<WriteState> {
  const who = await requireSignedInPerson();

  if (!who) {
    return { status: "refused", message: REFUSED };
  }

  const { data, error, refusal } = await run(who);

  if (refusal) {
    return { status: "refused", message: refusal };
  }

  // `private.tour_keeps_an_admin` (M2-34): the race `wouldOrphanTheTour` cannot close, refused by
  // the database instead. Its own SQLSTATE, so it gets this screen's sentence and not "failed".
  if (error?.code === TOUR_KEEPS_AN_ADMIN) {
    // Logged, because this is the race the trigger exists for and the log is how to tell it happens.
    console.warn("[people] the database refused a write that would leave a Tour with no admin");
    return { status: "refused", message: ORPHANED };
  }

  if (error) {
    console.error("[people] write failed", error.code, error.message);
    return {
      status: error.code === "42501" ? "refused" : "failed",
      message: error.code === "42501" ? REFUSED : FAILED,
    };
  }

  if (!data || data.length === 0) {
    console.warn("[people] write matched no rows — already gone, or RLS refused it silently");
    return { status: "refused", message: REFUSED };
  }

  revalidatePath("/people");

  return { status: "saved", at: new Date().toISOString() };
}

/**
 * The bounds, and the same three-state read the day editor's `bounded` is (M2-30).
 *
 * Over-length is `refused` rather than `failed` — retrying is what cannot fix it — and nothing
 * truncates, because truncating a paste puts words in a tour manager's mouth. Returning `null` over
 * the limit is the defect M2-30 recorded: it writes NULL over the existing value and reports
 * `● saved`.
 */
const MAX_TEXT = { full_name: 200, email: 320, phone: 60, notes: 4000, role: 200 } as const;

type Field = keyof typeof MAX_TEXT;

function boundedFields(
  formData: FormData,
  names: readonly Field[],
): { ok: true; values: Record<Field, string | null> } | { ok: false; refusal: WriteState } {
  const values = {} as Record<Field, string | null>;

  for (const name of names) {
    const raw = formData.get(name);
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    const limit = MAX_TEXT[name];

    if (trimmed.length > limit) {
      return {
        ok: false,
        refusal: {
          status: "refused",
          message:
            `That ${name.replace(/_/g, " ")} was ${trimmed.length.toLocaleString("en-GB")} ` +
            `characters and the limit is ${limit.toLocaleString("en-GB")}. Trim it and save again — ` +
            `nothing has been written.`,
        },
      };
    }

    values[name] = trimmed.length > 0 ? trimmed : null;
  }

  return { ok: true, values };
}

/** A uuid out of the form, or null. Never a cast — these are ids this app wrote. */
function id(formData: FormData, name: string): string | null {
  const value = formData.get(name);
  return typeof value === "string" && value.length > 0 && value.length <= 64 ? value : null;
}

/**
 * Edit a Person — the thing this screen exists for, and the thing AGENTS.md has called "the PEOPLE
 * screen nothing has built" since M1c.
 *
 * **`email` is editable here and is refused to extraction on an update**, which is not an
 * inconsistency. `changeset_item_proposes_no_create_only_columns` and `CREATE_ONLY_COLUMNS` in
 * `extract.ts` both refuse it, because `scripts/invite.mts` and `create_person_invite` fall back to
 * this column — so one approved plausible line out of a forwarded email would redirect an unclaimed
 * Person's next invite, and clicking it claims that Person and whatever `tour_person` access they
 * carry. That is docs/adr/0005's binding made by an email nobody wrote. An organization admin typing
 * it into this form is the human decision that rule defers to, which is the whole distinction: the
 * refusal is about a *Source* proposing it, never about a person deciding it.
 *
 * **`auth_user_id` is not on this form and must not be.** An account is linked to a Person by an
 * invite and by nothing else (docs/adr/0005); the screen draws whether one is claimed and offers no
 * control over it. `changeset_item_proposes_no_reserved_columns` refuses the same column to
 * extraction, for the same reason.
 */
export async function savePerson(_previous: WriteState, formData: FormData): Promise<WriteState> {
  const personId = id(formData, "person_id");
  const read = boundedFields(formData, ["full_name", "email", "phone", "notes"] as const);

  if (!read.ok) {
    return read.refusal;
  }

  if (!personId) {
    return { status: "failed", message: FAILED };
  }

  const fullName = read.values.full_name;

  if (!fullName) {
    return { status: "failed", message: "Give them a name — that is what every sheet prints." };
  }

  return write(({ supabase }) =>
    supabase
      .from("person")
      .update({
        full_name: fullName,
        email: read.values.email,
        phone: read.values.phone,
        notes: read.values.notes,
      })
      .eq("id", personId)
      .select("id"),
  );
}

/**
 * Create a Person and put them on this Tour, in that order.
 *
 * **`insert … returning` is refused on `person`, and the error names the wrong policy** — which
 * AGENTS.md records and which `apply_changeset` already works around. `RETURNING` is a read of the
 * row just written, so `person`'s SELECT policies have to admit it, and `person_select_colleague`
 * admits the reader's own row or somebody they share a Tour with — which a Person created a moment
 * ago is neither. Measured as the seeded Tour admin: the plain insert succeeds and the identical
 * statement with `returning id` fails with `new row violates row-level security policy for table
 * "person"`, the message for the WITH CHECK that in fact passed.
 *
 * **So the id is generated here and never asked for back**, which is the same shape
 * `public.apply_changeset` takes and is cheaper than the function AGENTS.md's note implies. That
 * note says "anything else that creates a Person needs the same shape", and the shape is what is
 * needed — not a `security definer` function, because there is no rule to enforce that
 * `person_insert_org_admin` does not already enforce. An insert no policy admits raises `42501`
 * rather than matching zero rows, so nothing has to be counted: the insert either happened or it
 * said so.
 *
 * **Two statements and no transaction, which is a real limit and is stated rather than hidden.**
 * PostgREST gives one statement per request, so a failure between the two leaves a Person on no
 * Tour — invisible to this screen the moment it reloads, because at that point they share no Tour
 * with the reader (`src/lib/tour/people.ts` has that limit in full). The record is not lost and it
 * is not reachable either. Doing better means a function, which is what `create_changeset` exists
 * for one table over and is a migration this task did not need for anything else. Recorded in the
 * backlog; the cost today is a rare orphan rather than a wrong write, and the second statement is
 * the cheap one.
 */
export async function createPerson(_previous: WriteState, formData: FormData): Promise<WriteState> {
  const tourId = id(formData, "tour_id");
  const read = boundedFields(formData, ["full_name", "email", "phone", "role"] as const);

  if (!read.ok) {
    return read.refusal;
  }

  if (!tourId) {
    return { status: "failed", message: FAILED };
  }

  const fullName = read.values.full_name;

  if (!fullName) {
    return { status: "failed", message: "Give them a name — that is what every sheet prints." };
  }

  return write(async ({ supabase }) => {
    /*
     * `organization_id` off the Tour and never off the form: `person_organization_id_fkey` and the
     * composite key on `tour_person` both pin it, and letting a caller name it would let a direct
     * POST name the tenant. The read is RLS's answer, so a Tour this caller cannot see comes back
     * as nothing and the create never happens.
     */
    const { data: tour, error: tourError } = await supabase
      .from("tour")
      .select("organization_id")
      .eq("id", tourId)
      .maybeSingle();

    if (tourError) {
      return { data: null, error: tourError };
    }

    if (!tour) {
      return { data: [], error: null };
    }

    const personId = crypto.randomUUID();

    const { error: personError } = await supabase.from("person").insert({
      id: personId,
      organization_id: tour.organization_id,
      full_name: fullName,
      email: read.values.email,
      phone: read.values.phone,
    });

    if (personError) {
      return { data: null, error: personError };
    }

    return supabase
      .from("tour_person")
      .insert({
        tour_id: tourId,
        person_id: personId,
        organization_id: tour.organization_id,
        role: read.values.role,
      })
      .select("id");
  });
}

/**
 * Put somebody who already exists on this Tour.
 *
 * **This is granting access, and it is the one thing on this screen that is.** `tour_person` is what
 * decides which Days a Person may read (M1a-02), which is why M2-01 kept it out of
 * `changeset_target` entirely: a Source may not propose it, in either direction. It is not an
 * docs/adr/0005 conflict — that ADR is about linking an *account* to a Person, which only an invite
 * does — and the extraction rule's own wording says a Person created from a Source "is on no Tour,
 * so claiming them grants nothing until an admin adds them, which is a separate human decision".
 * This is the screen where that decision gets made, and it is the half of the sentence nothing had
 * built.
 */
export async function addToTour(_previous: WriteState, formData: FormData): Promise<WriteState> {
  const tourId = id(formData, "tour_id");
  const personId = id(formData, "person_id");
  const read = boundedFields(formData, ["role"] as const);

  if (!read.ok) {
    return read.refusal;
  }

  if (!tourId || !personId) {
    return { status: "failed", message: "Pick who to add." };
  }

  return write(async ({ supabase }) => {
    const { data: tour, error: tourError } = await supabase
      .from("tour")
      .select("organization_id")
      .eq("id", tourId)
      .maybeSingle();

    if (tourError) {
      return { data: null, error: tourError };
    }

    if (!tour) {
      return { data: [], error: null };
    }

    return supabase
      .from("tour_person")
      .insert({
        tour_id: tourId,
        person_id: personId,
        organization_id: tour.organization_id,
        role: read.values.role,
      })
      .select("id");
  });
}

/**
 * Would this write leave the Tour with nobody who can administer it? — the guard both controls below
 * need, and the one thing on this screen that RLS cannot answer.
 *
 * **The defect is real and was reproduced before this existed.** `tour_person_update_admin` and
 * `_delete_admin` evaluate against the row as it stands, so the only admin on a Tour may demote
 * themselves to `member` or delete their own membership, and both succeed and report `saved`.
 * Measured in a rolled-back transaction on the local stack, on a Tour with one admin: the
 * self-demotion matched 1 row and `can_admin_tour` answered false afterwards; the self-removal did
 * the same. After that nothing in the app can undo it — `/people` draws the read-only state,
 * `/day/[id]/edit` redirects, and if it was that Person's only Tour then `is_org_admin` is false too,
 * so even creating a Person is refused. Recovery needs the secret key.
 *
 * **It is not "don't edit yourself", which was the first shape and is the wrong rule.** Two admins
 * on a Tour and either may stand down; one admin and neither control may fire. So the question is
 * about the Tour and not about the caller, and it is asked as a count.
 *
 * **Read under RLS like everything else** (docs/adr/0002) — `tour_person_select_member` admits every
 * member, so an admin can count the Tour's admins without a policy written for it.
 *
 * **The race is real, and the database closes it rather than this.** Two admins standing down at
 * the same moment both count two and both write, because PostgREST gives one statement per request
 * and this is a read followed by a write. `private.tour_keeps_an_admin` (M2-34) refuses the second
 * write with SQLSTATE `MT001`, which `write` above turns into the same `ORPHANED` sentence. A trigger
 * that only counted would not be race-free; the migration says why and what lock makes it so. This
 * stays because it answers before writing, for the case that actually happens: one admin, one tab,
 * one click.
 */
async function wouldOrphanTheTour(
  supabase: SignedInPerson["supabase"],
  membershipId: string,
): Promise<boolean> {
  const { data: membership, error: readError } = await supabase
    .from("tour_person")
    .select("tour_id, access")
    .eq("id", membershipId)
    .maybeSingle();

  // A membership this caller cannot read is one the write will match zero rows of anyway, so let it
  // through to the ordinary refusal rather than inventing a second sentence for it.
  if (readError || !membership || membership.access !== "admin") {
    return false;
  }

  const { count, error: countError } = await supabase
    .from("tour_person")
    .select("id", { count: "exact", head: true })
    .eq("tour_id", membership.tour_id)
    .eq("access", "admin");

  // Fail closed on a read that did not come back: refusing a demotion is recoverable and letting one
  // through is not.
  return countError !== null || (count ?? 0) <= 1;
}

/** The SQLSTATE `private.tour_keeps_an_admin` raises (`20261208130000_tour_keeps_an_admin.sql`). */
const TOUR_KEEPS_AN_ADMIN = "MT001";

const ORPHANED =
  "That would leave this tour with no admin, and nobody could undo it from here. Make somebody else an admin first.";

/**
 * The job title and the access level on one `tour_person` row.
 *
 * **`role` and `access` are different kinds of thing and are written together anyway**, because they
 * are one row and one form. CONTEXT.md is explicit that role is "a job title, not a kind of Person",
 * and `20260820232411_rls_policies_sensitive.sql` is explicit that `access` is the only line the
 * schema can draw — `visibility = 'staff'` resolves to Tour admins because there is no staff flag.
 * So changing this select is the thing that decides who reads a staff-only booking, and the screen
 * says so beside it rather than leaving it to be discovered.
 */
export async function setMembership(
  _previous: WriteState,
  formData: FormData,
): Promise<WriteState> {
  const membershipId = id(formData, "membership_id");
  const access = formData.get("access");
  const read = boundedFields(formData, ["role"] as const);

  if (!read.ok) {
    return read.refusal;
  }

  if (!membershipId) {
    return { status: "failed", message: FAILED };
  }

  if (typeof access !== "string" || !(TOUR_ACCESS_LEVELS as readonly string[]).includes(access)) {
    return { status: "failed", message: "That isn't a level of access. Pick one from the list." };
  }

  return write(async ({ supabase }) => {
    // Only a demotion can orphan the Tour; promoting or renaming a role never can.
    if (access !== "admin" && (await wouldOrphanTheTour(supabase, membershipId))) {
      return { data: null, error: null, refusal: ORPHANED };
    }

    return supabase
      .from("tour_person")
      .update({ role: read.values.role, access: access as TourAccess })
      .eq("id", membershipId)
      .select("id");
  });
}

/**
 * Take somebody off the Tour.
 *
 * The Person survives — this deletes the membership, not the human — and so does everything they are
 * assigned to: `travel_person` and `accommodation_booking_person` cascade from their *records*, not
 * from `tour_person`, so a driver taken off the tour stays on the van run until somebody removes
 * them there. That is the honest behaviour rather than a tidy one: silently emptying a manifest
 * because a membership changed would be editing the record of what happened.
 *
 * **What it does take away is access**, immediately and for every Day on the Tour. The screen says
 * that on the control, because "remove" beside a name reads as tidying a list.
 */
export async function removeFromTour(
  _previous: WriteState,
  formData: FormData,
): Promise<WriteState> {
  const membershipId = id(formData, "membership_id");

  if (!membershipId) {
    return { status: "failed", message: FAILED };
  }

  return write(async ({ supabase }) => {
    if (await wouldOrphanTheTour(supabase, membershipId)) {
      return { data: null, error: null, refusal: ORPHANED };
    }

    return supabase.from("tour_person").delete().eq("id", membershipId).select("id");
  });
}
