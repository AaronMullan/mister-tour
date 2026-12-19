/**
 * What the grounding read returns for a member of the Tour who is not its admin (M2-67, #34).
 * Run with `npm run probe:grounding-rls` against the local stack. It costs nothing: no model call.
 *
 * Extraction had only ever run as a Tour admin, and `src/lib/tour/grounding.ts` filters nothing on
 * purpose (ADR 0002) — the context is whatever the policies hand over. Before a crew member can
 * make a model call (M2-68), that has to be measured rather than inferred: the context built for a
 * member must hold only what the member can already read. Concretely, for a `member` of the seeded
 * Tour, this builds `groundingRows` and `groundingContext` exactly as extraction does and asserts:
 *
 *   - a `staff` Travel and a `staff` Accommodation booking on the Tour's own Day are absent;
 *   - a `tour` Travel on the same Day is present (the positive control for the two above);
 *   - another Tour in the same organization cannot be grounded at all, and a Person who is only on
 *     that Tour is absent from the People;
 *   - another organization's Venue, Accommodation and Person are absent.
 *
 * Each is checked twice: on the rows by id, and on the context text by a marker string, because
 * the text is what is sent to the provider.
 *
 * **Every negative case is aimed, and the aim is checked on every run rather than once by hand.**
 * AGENTS.md's rule is that a negative case has to be shown to fail against the implementation it
 * forbids, and a fixture that no reader could see would pass here for the wrong reason. So each
 * "absent for the member" is paired with "present for a reader the policy does let in": the
 * staff-only rows against the Tour's admin, whose `can_admin_day` is the other half of
 * `travel_select_visible`, and the cross-Tour and cross-organization rows against the secret key,
 * which bypasses RLS — the read `grounding.ts` warns a caller off handing it. If the fixture
 * stopped reaching the policy it names, the paired case goes red. That proves the fixture
 * discriminates; it does not prove the probe catches a loosened policy, so the policies themselves
 * were mutated as well. Measured on the local stack with `alter policy`, one at a time, each put
 * back afterwards (the six `pg_policies` quals read back identical, and `supabase db diff` was
 * empty), 15 cases each time:
 *
 *   - `travel_select_visible` without its `visibility = 'tour'` clause: 13 passed, 2 failed — the
 *     staff-only Travel and its seat.
 *   - `accommodation_booking_select_visible` likewise: 14 and 1, the staff-only booking.
 *   - `person_select_colleague` plus `is_org_member(organization_id)`: 14 and 1, the Person only on
 *     the other Tour.
 *   - `venue_select_org_member` and `accommodation_select_org_member` as `true`: 13 and 2, the
 *     other organization's Venue and Accommodation.
 *   - `person_select_colleague` as `true`: 13 and 2, the other Tour's Person and the other
 *     organization's.
 *   - `tour_select_member` as `is_org_member(organization_id)`: 14 and 1, the other Tour grounded.
 *
 * So across these six mutations, every negative case failed under the one aimed at it and under none
 * of the others. That is all six measured, not every policy there is: `travel_person_select_readable`
 * was not loosened, and the seat case could not see it if it were, because grounding reaches a
 * seat only through its Travel — so the Travel's policy is the one that decides.
 * What none of them catches is a column: `grounding.ts` reads named columns, and a policy is per
 * row, so a staff-only column on a readable row would be a different question and a different probe.
 *
 * The member is a Person made here, put on the seeded Tour as `member`, and linked to a fresh
 * authentication account by `create_person_invite` and `claim_person_invite` — the invite is the
 * only thing that links an account to a Person (ADR 0005), so this does not write
 * `person.auth_user_id` by hand. `createUser` and `generateLink` send no mail. Everything made here
 * is deleted afterwards whether or not a case failed. The Tour admin is `signedInClient`'s account,
 * which has to be claimed; AGENTS.md, under "Running it locally", says how.
 */
import { createClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { groundingContext, groundingRows, type GroundingRows } from "@/lib/tour/grounding";

import { seededTourId, signedInClient, type ProbeClient } from "./probe-session";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;

const admin = createClient<Database>(SUPABASE_URL, process.env.SUPABASE_SECRET_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

let failed = 0;
let passed = 0;
function check(what: string, ok: boolean, answer: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what.padEnd(64)} -> ${answer}`);
  if (ok) passed++;
  else failed++;
}

function must<R extends { data: unknown; error: unknown }>(result: R): NonNullable<R["data"]> {
  if (result.error) throw result.error;
  return result.data as NonNullable<R["data"]>;
}

/** A string nothing else on the stack contains, so finding it in the context text means this row. */
const run = crypto.randomUUID().slice(0, 8);
const mark = (what: string) => `probe-rls-${what}-${run}`;

// `signedInClient` is called first because it refuses a remote stack, and this probe writes.
const tourAdmin = await signedInClient();
const tourId = await seededTourId(tourAdmin);

const { organization_id: orgId } = must(
  await admin.from("tour").select("organization_id").eq("id", tourId).single(),
);
const { id: dayId } = must(
  await admin.from("day").select("id").eq("tour_id", tourId).order("date").limit(1).single(),
);

const madeAccounts: string[] = [];
const madePeople: string[] = [];
const madeOrgs: string[] = [];
const madeTours: string[] = [];
const madeAccommodations: string[] = [];
const madeRows: { table: "travel" | "accommodation_booking"; id: string }[] = [];

/** A Person in `org`, inserted without `.select()` — `returning` is refused on `person` (AGENTS.md). */
async function person(org: string, name: string): Promise<string> {
  const id = crypto.randomUUID();
  must(await admin.from("person").insert({ id, organization_id: org, full_name: name }));
  madePeople.push(id);
  return id;
}

/** A session for a fresh account, claimed against `personId` through the invite functions. */
async function claimedMember(personId: string): Promise<ProbeClient> {
  const email = `${mark("member")}@example.test`;
  const created = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (created.error) throw created.error;
  madeAccounts.push(created.data.user.id);

  const [invite] = must(
    await admin.rpc("create_person_invite", { p_person_id: personId, p_email: email }),
  );

  const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (link.error) throw link.error;
  const session = createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  must(
    await session.auth.verifyOtp({
      type: "magiclink",
      token_hash: link.data.properties.hashed_token,
    }),
  );
  must(await session.rpc("claim_person_invite", { p_token: invite.invite_token }));
  return session;
}

/** Grounding as extraction builds it, or the error it threw. */
async function ground(
  reader: ProbeClient,
  tour: string,
): Promise<{ rows: GroundingRows; text: string } | { error: string }> {
  try {
    const rows = await groundingRows(reader, tour);
    return { rows, text: groundingContext(rows, new Date()).text };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

function grounded(result: Awaited<ReturnType<typeof ground>>): {
  rows: GroundingRows;
  text: string;
} {
  if ("error" in result) throw new Error(result.error);
  return result;
}

const travelIds = (rows: GroundingRows) =>
  new Set(rows.tour.day.flatMap((d) => d.travel.map((t) => t.id)));
const bookingIds = (rows: GroundingRows) =>
  new Set(rows.tour.day.flatMap((d) => d.accommodation_booking.map((b) => b.id)));
const has = (ids: { id: string }[], id: string) => ids.some((row) => row.id === id);

try {
  /* Fixtures ------------------------------------------------------------------------------------ */

  const memberId = await person(orgId, mark("member"));
  must(
    await admin.from("tour_person").insert({
      organization_id: orgId,
      tour_id: tourId,
      person_id: memberId,
      role: "crew",
      access: "member",
    }),
  );

  // Somebody the staff-only Travel carries, so the passenger list is part of what must not leak.
  const passengerId = await person(orgId, mark("passenger"));
  must(
    await admin.from("tour_person").insert({
      organization_id: orgId,
      tour_id: tourId,
      person_id: passengerId,
      role: "crew",
      access: "member",
    }),
  );

  const staffTravel = crypto.randomUUID();
  const tourTravel = crypto.randomUUID();
  must(
    await admin.from("travel").insert([
      {
        id: staffTravel,
        organization_id: orgId,
        day_id: dayId,
        mode: "flight",
        reference: mark("staff-travel"),
        visibility: "staff",
      },
      {
        id: tourTravel,
        organization_id: orgId,
        day_id: dayId,
        mode: "drive",
        reference: mark("tour-travel"),
        visibility: "tour",
      },
    ]),
  );
  madeRows.push({ table: "travel", id: staffTravel }, { table: "travel", id: tourTravel });
  must(
    await admin.from("travel_person").insert({
      organization_id: orgId,
      travel_id: staffTravel,
      person_id: passengerId,
      seat: mark("staff-seat"),
    }),
  );

  const accommodationId = crypto.randomUUID();
  must(
    await admin.from("accommodation").insert({
      id: accommodationId,
      organization_id: orgId,
      name: mark("hotel"),
    }),
  );
  madeAccommodations.push(accommodationId);
  const staffBooking = crypto.randomUUID();
  must(
    await admin.from("accommodation_booking").insert({
      id: staffBooking,
      organization_id: orgId,
      day_id: dayId,
      accommodation_id: accommodationId,
      confirmation_code: mark("staff-booking"),
      visibility: "staff",
    }),
  );
  madeRows.push({ table: "accommodation_booking", id: staffBooking });

  // Another Tour in the same organization, which the member is not on.
  const { act_id: actId } = must(
    await admin.from("tour").select("act_id").eq("id", tourId).single(),
  );
  const otherTour = crypto.randomUUID();
  must(
    await admin.from("tour").insert({
      id: otherTour,
      organization_id: orgId,
      act_id: actId,
      name: mark("other-tour"),
    }),
  );
  madeTours.push(otherTour);
  const otherTourPerson = await person(orgId, mark("other-tour-person"));
  must(
    await admin.from("tour_person").insert({
      organization_id: orgId,
      tour_id: otherTour,
      person_id: otherTourPerson,
      access: "admin",
    }),
  );

  // Another organization altogether.
  const otherOrg = crypto.randomUUID();
  must(await admin.from("organization").insert({ id: otherOrg, name: mark("other-org") }));
  madeOrgs.push(otherOrg);
  const otherVenue = crypto.randomUUID();
  must(
    await admin
      .from("venue")
      .insert({ id: otherVenue, organization_id: otherOrg, name: mark("other-venue") }),
  );
  const otherAccommodation = crypto.randomUUID();
  must(
    await admin.from("accommodation").insert({
      id: otherAccommodation,
      organization_id: otherOrg,
      name: mark("other-hotel"),
    }),
  );
  const otherOrgPerson = crypto.randomUUID();
  must(
    await admin.from("person").insert({
      id: otherOrgPerson,
      organization_id: otherOrg,
      full_name: mark("other-org-person"),
    }),
  );

  const member = await claimedMember(memberId);

  /* Readers ------------------------------------------------------------------------------------- */

  const asMember = grounded(await ground(member, tourId));
  const asTourAdmin = grounded(await ground(tourAdmin, tourId));
  const asSecret = grounded(await ground(admin, tourId));

  /* The member ---------------------------------------------------------------------------------- */

  check(
    "member: grounds the Tour and finds themself",
    has(asMember.rows.people, memberId) && asMember.text.includes(mark("member")),
    `${asMember.rows.people.length} people, ${asMember.text.length} chars`,
  );
  check(
    "member: the tour-visible Travel is there (control)",
    travelIds(asMember.rows).has(tourTravel) && asMember.text.includes(mark("tour-travel")),
    tourTravel,
  );
  check(
    "member: the staff-only Travel is absent",
    !travelIds(asMember.rows).has(staffTravel) && !asMember.text.includes(mark("staff-travel")),
    staffTravel,
  );
  check(
    "member: the staff-only Travel's seat is absent",
    !asMember.text.includes(mark("staff-seat")),
    mark("staff-seat"),
  );
  check(
    "member: the staff-only booking is absent",
    !bookingIds(asMember.rows).has(staffBooking) && !asMember.text.includes(mark("staff-booking")),
    staffBooking,
  );

  const otherAsMember = await ground(member, otherTour);
  check(
    "member: another Tour in the organization cannot be grounded",
    "error" in otherAsMember && otherAsMember.error.includes("no readable tour"),
    "error" in otherAsMember ? otherAsMember.error : "grounded it",
  );
  check(
    "member: a Person only on that other Tour is absent",
    !has(asMember.rows.people, otherTourPerson) &&
      !asMember.text.includes(mark("other-tour-person")),
    otherTourPerson,
  );
  check(
    "member: another organization's Venue is absent",
    !has(asMember.rows.venues, otherVenue) && !asMember.text.includes(mark("other-venue")),
    otherVenue,
  );
  check(
    "member: another organization's Accommodation is absent",
    !has(asMember.rows.accommodations, otherAccommodation) &&
      !asMember.text.includes(mark("other-hotel")),
    otherAccommodation,
  );
  check(
    "member: another organization's Person is absent",
    !has(asMember.rows.people, otherOrgPerson) && !asMember.text.includes(mark("other-org-person")),
    otherOrgPerson,
  );

  /* The aim: each fixture is visible to a reader the policy does let in ------------------------- */

  check(
    "aim: the Tour admin grounds the staff-only Travel and its seat",
    travelIds(asTourAdmin.rows).has(staffTravel) &&
      asTourAdmin.text.includes(mark("staff-travel")) &&
      asTourAdmin.text.includes(mark("staff-seat")),
    staffTravel,
  );
  check(
    "aim: the Tour admin grounds the staff-only booking",
    bookingIds(asTourAdmin.rows).has(staffBooking) &&
      asTourAdmin.text.includes(mark("staff-booking")),
    staffBooking,
  );
  const otherAsSecret = await ground(admin, otherTour);
  check(
    "aim: the secret key grounds the other Tour",
    !("error" in otherAsSecret),
    "error" in otherAsSecret ? otherAsSecret.error : otherTour,
  );
  check(
    "aim: the secret key reads the other Tour's Person",
    has(asSecret.rows.people, otherTourPerson) && asSecret.text.includes(mark("other-tour-person")),
    otherTourPerson,
  );
  check(
    "aim: the secret key reads the other organization's three rows",
    has(asSecret.rows.venues, otherVenue) &&
      has(asSecret.rows.accommodations, otherAccommodation) &&
      has(asSecret.rows.people, otherOrgPerson),
    `${otherVenue} ${otherAccommodation} ${otherOrgPerson}`,
  );
} finally {
  // People before accounts: `person.auth_user_id` refers to the account, and the first run of this
  // probe deleted in the other order and left the member's account behind.
  const left: string[] = [];
  const tidy = (what: string, result: { error: unknown }) => {
    if (result.error) left.push(`${what}: ${JSON.stringify(result.error)}`);
  };
  for (const row of madeRows)
    tidy(row.table, await admin.from(row.table).delete().eq("id", row.id));
  for (const id of madeAccommodations)
    tidy("accommodation", await admin.from("accommodation").delete().eq("id", id));
  for (const id of madeTours) tidy("tour", await admin.from("tour").delete().eq("id", id));
  for (const id of madeOrgs)
    tidy("organization", await admin.from("organization").delete().eq("id", id));
  for (const id of madePeople) tidy("person", await admin.from("person").delete().eq("id", id));
  for (const id of madeAccounts) tidy("account", await admin.auth.admin.deleteUser(id));
  if (left.length > 0) console.error(`cleanup left rows behind:\n${left.join("\n")}`);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
