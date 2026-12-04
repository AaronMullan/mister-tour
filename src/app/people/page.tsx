import type { Metadata } from "next";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { dateRangeLabel, todayEverywhere } from "@/lib/tour/dates";
import { chosenTourId } from "@/lib/tour/chosen-tour";
import { tourToOpen } from "@/lib/tour/day-list";
import { tourMembers, visibleDirectory } from "@/lib/tour/people";
import { canAdminTour } from "@/lib/tour/source";

import { TourHeader, TourNav } from "../tour-chrome";
import { PeopleList } from "./people-list";

/**
 * The PEOPLE screen (M2-28 item 3) — the tab `design/TourView.dc.html` has drawn since M1c-03 with
 * nothing behind it.
 *
 * **`tour-chrome.tsx` has been saying this screen does not exist for four milestones**, in a comment
 * and in the markup: the tab was a `<span>` rather than a `<Link>`, dim, "so nothing claims to be
 * pressable that is not". This is the screen, and that tab is a link now.
 *
 * **What it is for, which is narrower than "manage people".** M1a-04's venue contacts have had a
 * table since M1c-07 and no way to type a number into it. M2-22 needs a Person to put on a flight
 * and a room, and the two assignment pickers offer the Tour's own People — so a Tour with nobody on
 * it has an empty picker and no way to fill it. Both of those are answered by one list with an
 * editor on each row.
 *
 * **Read entirely through RLS** (docs/adr/0002). The Tour query is the Tour view's own, so a reader
 * on no Tour reaches the same empty state by the same route; `tour_person_select_member` decides who
 * is on the list and `person_select_colleague` decides who can be named on it. There is no filter
 * written here and no service-role path.
 *
 * **A member sees the list and cannot change it**, which is not a screen this task invented: who is
 * on a Tour is readable to the Tour ("a day sheet with a tour manager's number on it is the normal
 * case, not a leak" — `20260820232338_rls_policies_touring.sql`), and changing it is an admin act.
 * So `canAdminTour` decides what is *drawn*, and every write asks Postgres again.
 *
 * **The third answer says nothing about the reader**, exactly as `/chat` handles it: `unknown` is a
 * round trip that did not come back, so the controls are withheld and the sentence beside them does
 * not claim anything about access.
 */

export const metadata: Metadata = {
  title: "People · Mister Tour",
};

export default async function PeoplePage() {
  const supabase = await createServerSupabaseClient();

  const { data: tours, error } = await supabase
    .from("tour")
    .select("id, name, starts_on, ends_on, act(name)")
    .is("archived_at", null)
    .order("starts_on", { ascending: true, nullsFirst: false })
    .order("id");

  if (error) {
    console.error("[people] could not read the tour", error.code, error.message);

    return (
      <Screen>
        <TourHeader />
        <Empty title="Could not load the tour">
          <p className="text-dim text-15 text-pretty">
            Something went wrong reading it, and this is not about your access. Reload and it will
            most likely be here.
          </p>
        </Empty>
      </Screen>
    );
  }

  const tour = tourToOpen(tours, await chosenTourId(), todayEverywhere(new Date()));

  if (!tour) {
    return (
      <Screen>
        <TourHeader />
        <Empty title="Not on a tour yet">
          <p className="text-dim text-15 text-pretty">
            Nobody has put you on a tour yet, so there is nobody here to show you. Ask your tour
            manager, and the crew will be here once they have.
          </p>
        </Empty>
      </Screen>
    );
  }

  const [members, directory, mayEdit] = await Promise.all([
    tourMembers(supabase, tour.id),
    visibleDirectory(supabase),
    canAdminTour(supabase, tour.id),
  ]);

  /*
   * Everybody visible who is not already on this Tour. Subtracted here rather than in the query,
   * because "not on this Tour" is not a filter PostgREST can express against an embed it did not
   * make — and doing it in SQL would mean a second idea of who is on the Tour beside `tourMembers`.
   */
  const onTour = new Set(members.map((member) => member.person?.id).filter(Boolean));
  const available = directory.filter((person) => !onTour.has(person.id));

  return (
    <Screen>
      <TourHeader />

      <div className="bg-panel border-blue px-gutter border-b-2 pt-4.5 pb-4">
        <h1 className="font-label text-30 leading-none font-bold uppercase">People</h1>
        <p className="text-dim text-14 mt-1.5">
          {tour.name}
          {dateRangeLabel(tour.starts_on, tour.ends_on) !== null && (
            <>
              {" · "}
              <span className="text-13 font-mono">
                {dateRangeLabel(tour.starts_on, tour.ends_on)}
              </span>
            </>
          )}
        </p>
      </div>

      <div className="px-gutter flex flex-col gap-6 py-6">
        {mayEdit === "no" && (
          <p className="border-rule bg-panel text-ink-soft text-15 border p-4 text-pretty">
            Only a tour admin can change who is on this tour or what is on their record. Everything
            below is readable to everyone on it.
          </p>
        )}

        {mayEdit === "unknown" && (
          <p className="border-rule bg-panel text-ink-soft text-15 border p-4 text-pretty">
            Couldn&rsquo;t check whether this tour is yours to edit, so the controls are withheld.
            Nothing is wrong with the list below — reload and try again.
          </p>
        )}

        {/*
          The directory goes only to a reader who is offered it. `PeopleList` draws it behind
          `mayEdit`, but a prop on a client component is serialized into the RSC payload whether or
          not it is rendered — so a member was being sent every colleague's email and phone to draw
          nothing with. Found by PR #73's triage. Not an RLS breach: those rows came back through
          `person_select_colleague` and the member may read them. Surface nobody chose to hand over.
        */}
        <PeopleList
          tourId={tour.id}
          members={members}
          directory={mayEdit === "yes" ? available : []}
          mayEdit={mayEdit === "yes"}
        />
      </div>

      <TourNav current="people" />
    </Screen>
  );
}

/** The same frame the Tour view and `/chat` use, so the three tabs are one screen with three insides. */
function Screen({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col">{children}</main>;
}

/**
 * A screen with nothing on it and a reason why — and **no tab bar**, which is the Tour view's rule
 * for its empty states and `/chat`'s: the tabs are navigation and there is nowhere to navigate. A
 * Person on no Tour who tapped DAYS would land on `/`'s empty state, find no tab bar, and have no
 * way back except the browser.
 */
function Empty({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="px-gutter flex flex-1 flex-col justify-center gap-5 py-12">
      <h1 className="font-label text-34 tracking-4 font-bold uppercase">{title}</h1>
      {children}
    </div>
  );
}
