import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import type { TourAccess } from "@/lib/supabase/types";

/**
 * What the PEOPLE screen reads (M2-28 item 3) — the screen AGENTS.md has called "the PEOPLE screen
 * nothing has built" since M1c, and which M1a-04's contacts have been waiting on since.
 *
 * **Read entirely through RLS, which decides more here than on any other screen** (docs/adr/0002).
 * `person_select_colleague` is `id = current_person_id() or shares_tour_with_person(id)`, plus
 * `person_select_venue_contact` for the contacts at Venues this reader can see. So there is no
 * organization-wide directory to read and this file does not pretend there is one: what
 * `visibleDirectory` returns is the reader's colleagues across every Tour they are on, and the venue
 * contacts — which is the same population `src/lib/tour/grounding.ts` documents at length, and for
 * the same reason.
 *
 * **The consequence is a real limit and the screen says so rather than hiding it.** A Person an
 * admin created and has not yet put on any Tour is invisible to them the moment they leave the
 * screen that created them, because at that point they share no Tour. So "add somebody who already
 * exists" reaches only people already visible, and the answer for anybody else is to create them.
 * Widening it means an organization-scoped select on `person`, which is docs/adr/0002's decision to
 * make and not this file's — it is recorded as its own backlog entry, exactly as `grounding.ts`
 * records the same limit against M2-05.
 */

/**
 * Everything the screen draws about one Person. `email` and `phone` are on it because this is the
 * screen for them: `venue_person` has had somewhere to keep a production manager's number since
 * M1c-07 and nothing could type one in.
 */
export const PERSON_COLUMNS = "id, full_name, email, phone, notes, auth_user_id";

export type DirectoryPerson = {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  notes: string | null;
  /**
   * Whether an account has been claimed against this Person — drawn as a state and never as
   * something the screen can change. An account is linked to a Person by an invite and by nothing
   * else (docs/adr/0005), and `changeset_item_proposes_no_reserved_columns` refuses the column to
   * extraction for the same reason. The screen shows it so an admin can tell "invited and never
   * signed in" from "on the tour and reading it", which is the question they actually have.
   *
   * **A boolean and not the id, which is what it was until PR #73's triage.** The screen renders a
   * badge, so the id answers nothing the badge needs — and a client component prop is serialized
   * into the RSC payload, so sending it put every colleague's `auth.users` id into the page source
   * to draw two words. Not an RLS breach, since `person_select_colleague` handed the column over
   * quite legitimately; avoidable surface, which is the whole of M1c-08's argument about `anon`
   * one population over.
   */
  claimed: boolean;
};

/** The row as PostgREST returns it, before `claimed` replaces the id. Never leaves this file. */
type PersonRow = Omit<DirectoryPerson, "claimed"> & { auth_user_id: string | null };

function withoutTheAccountId({ auth_user_id, ...person }: PersonRow): DirectoryPerson {
  return { ...person, claimed: auth_user_id !== null };
}

export type TourMember = {
  /** The `tour_person` row, which is what the role and access controls write. */
  id: string;
  role: string | null;
  access: TourAccess;
  person: DirectoryPerson | null;
};

export const TOUR_MEMBER_COLUMNS = `id, role, access, person(${PERSON_COLUMNS})`;

/**
 * Who is on this Tour, with the Person on each row.
 *
 * Ordered by name here rather than by whatever the embed returned, for the reason `inScheduleOrder`
 * exists: PostgREST hands rows back in heap order, which moves when a row is updated, so a screen
 * that does not sort reshuffles itself under the person typing into it.
 *
 * A row whose Person did not resolve is kept rather than dropped, for the reason the assignment
 * *editor* keeps its own: the row is a thing an admin can act on, and an admin looking at "somebody
 * is on this Tour and I cannot read them" is looking at something they need to know about. (The Day
 * Sheet drops such a row instead, because there is nothing to do about it from a sheet — that split
 * is written out in `day-editor.ts`.) It cannot arise today —
 * `person_select_colleague` admits everyone who shares a Tour with the reader, and being on this
 * Tour is that — so this is a shape the type has, not a state the app produces.
 */
export async function tourMembers(
  supabase: SupabaseClient<Database>,
  tourId: string,
): Promise<TourMember[]> {
  const { data, error } = await supabase
    .from("tour_person")
    .select(TOUR_MEMBER_COLUMNS)
    .eq("tour_id", tourId);

  if (error) {
    console.error("[people] could not read the tour's people", error.code, error.message);
    return [];
  }

  const members = (
    (data ?? []) as unknown as (Omit<TourMember, "person"> & {
      person: PersonRow | null;
    })[]
  ).map((member) => ({
    ...member,
    person: member.person ? withoutTheAccountId(member.person) : null,
  }));

  return byName(members, (member) => member.person?.full_name);
}

/**
 * Every Person this reader can see at all — the pool "add somebody who already exists" draws from.
 *
 * No filter is written here and none is needed: the policies decide, which is the whole of
 * docs/adr/0002. The caller subtracts the ones already on the Tour.
 */
export async function visibleDirectory(
  supabase: SupabaseClient<Database>,
): Promise<DirectoryPerson[]> {
  const { data, error } = await supabase.from("person").select(PERSON_COLUMNS);

  if (error) {
    console.error("[people] could not read the directory", error.code, error.message);
    return [];
  }

  return byName(
    ((data ?? []) as PersonRow[]).map(withoutTheAccountId),
    (person) => person.full_name,
  );
}

/**
 * A total order by name, then by id.
 *
 * The id tiebreak is not tidiness — two crew called Chris is ordinary, and without it the pair
 * swaps places between renders, which on a list with a REMOVE button beside each row is how the
 * wrong one gets removed.
 */
function byName<T extends { id: string }>(rows: T[], name: (row: T) => string | null | undefined) {
  return [...rows].sort((a, b) => {
    const left = (name(a) ?? "").toLocaleLowerCase();
    const right = (name(b) ?? "").toLocaleLowerCase();
    return left.localeCompare(right) || a.id.localeCompare(b.id);
  });
}
