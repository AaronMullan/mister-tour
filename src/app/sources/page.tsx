import type { Metadata } from "next";
import Link from "next/link";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { dateRangeLabel, todayEverywhere } from "@/lib/tour/dates";
import { chosenTourId } from "@/lib/tour/chosen-tour";
import { tourToOpen } from "@/lib/tour/day-list";
import { canAdminTour } from "@/lib/tour/source";
import { SOURCE_INBOX_LIMIT, sourceInbox } from "@/lib/tour/source-list";

import { ChevronLeftIcon } from "../icons";
import { TourHeader, TourNav } from "../tour-chrome";
import { SourceRow } from "./source-row";

/**
 * Every email, image and PDF this Tour was built out of — the Sources inbox (M2-02).
 *
 * **This is where ADR 0003's last sentence becomes a screen**: "Sources therefore persist, in
 * private storage, admin-only, and individually deletable." The persistence and the storage are the
 * migration beside this task; admin-only is `source_select_admin` and is not re-derived here; and
 * individually deletable is the control on every row, which had no home until this screen.
 *
 * **`/chat` defers to it.** Since M2-63 that screen is the reader's own Thread, capped at the latest
 * twenty cards with a sentence linking here — this is where the rest are, along with every other
 * admin's Sources on the Tour. The two are not a duplication: one is a Person's exchange with the
 * app, this is the Tour's record.
 *
 * **Reached from the account menu on every screen with the Tour header, and from `/chat`** (M3-13).
 * Until then the only way in was a link at the foot of `/chat`. The menu offers it to everybody but a
 * member, for the reason `/chat` gives for its own link: to a member this page is a sentence saying
 * no.
 *
 * **It carries the tab bar with THREAD as its section**, marked `aria-current="true"` through
 * `TourNav`'s `within`, the way the Day Sheet sits in DAYS — this is the Thread's full record, and
 * reached from the menu on `/people` it would otherwise be a screen with one way out, a chevron to a
 * Thread the reader did not come from. The chevron stays, as the Day Sheet's does, and carries
 * `touch-target` now, which M2-20 gave the Changeset review's identical one and left off here. The
 * day editor and the Changeset review keep only their back link: they hold unsaved state, and a tab
 * bar is a way to leave it by accident (owner, 2026-12-29).
 *
 * **Read entirely through RLS** (docs/adr/0002). The Tour query is the Tour view's own, so a reader
 * on no Tour reaches the same empty state by the same route.
 */

export const metadata: Metadata = {
  title: "Sources · Mister Tour",
};

export default async function SourcesPage() {
  const supabase = await createServerSupabaseClient();

  const { data: tours, error } = await supabase
    .from("tour")
    .select("id, name, starts_on, ends_on")
    .is("archived_at", null)
    .order("starts_on", { ascending: true, nullsFirst: false })
    .order("id");

  if (error) {
    console.error("[sources] could not read the tour", error.code, error.message);

    return (
      <Screen>
        <TourHeader />
        <Empty title="Could not load the tour">
          <p className="text-dim text-15 text-pretty">
            Something went wrong reading it, and this is not about your access. Nothing has been
            deleted — reload and it will most likely be here.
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
            Nobody has put you on a tour yet, so there is nothing here to look at. Ask your tour
            manager, and it will be here once they have.
          </p>
        </Empty>
      </Screen>
    );
  }

  /*
   * Both at once, because neither depends on the other. The list is what the reader came for; the
   * admin answer decides what an *empty* list means — an admin with no Sources has an empty Tour,
   * and a member gets an empty list because the policy answered. Two different sentences.
   */
  const [mayAdd, inbox] = await Promise.all([
    canAdminTour(supabase, tour.id),
    sourceInbox(supabase, tour.id),
  ]);

  return (
    <Screen>
      <TourHeader />

      <div className="bg-panel border-blue px-gutter flex items-center gap-3 border-b-2 pt-4.5 pb-4">
        <Link
          href="/chat"
          aria-label="Back to the Thread"
          className="text-blue touch-target shrink-0"
        >
          <ChevronLeftIcon size={16} />
        </Link>
        <div className="min-w-0">
          <h1 className="font-label text-30 leading-none font-bold uppercase">Sources</h1>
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
      </div>

      <div className="px-gutter flex flex-col gap-6 py-6">
        {/*
          A Source is admin-only in full, read included (ADR 0003) — a member of the Tour reads every
          Day on it and none of the emails behind them. So the empty list they get from
          `source_select_admin` is explained rather than left to look like an empty tour.
        */}
        {mayAdd === "no" && (
          <p className="border-rule bg-panel text-ink-soft text-15 border p-4 text-pretty">
            Only a tour admin can read the emails this tour was built from. They carry the
            guarantee, the promoter&rsquo;s mobile and the deal memo, so they stay with whoever set
            the tour up.
          </p>
        )}

        {/*
          And the third answer, which says nothing about the reader: the check did not come back, so
          the list below is whatever RLS gave and no sentence is put on top of it.
        */}
        {mayAdd === "unknown" && (
          <p className="border-rule bg-panel text-ink-soft text-15 border p-4 text-pretty">
            Couldn&rsquo;t check whether this tour is yours. Anything below is what you can read
            either way — reload if it looks short.
          </p>
        )}

        {mayAdd === "yes" && inbox.sources.length === 0 && (
          <p className="border-rule bg-panel text-ink-soft text-15 border p-4 text-pretty">
            Nothing has been dropped into this tour yet.{" "}
            <Link href="/chat" className="text-blue underline">
              Paste an email or type a change
            </Link>{" "}
            and it will be here, along with whatever it proposes.
          </p>
        )}

        {inbox.sources.length > 0 && (
          <ul className="flex flex-col">
            {inbox.sources.map((source) => (
              <li key={source.id} className="border-rule border-t last:border-b">
                <SourceRow source={source} />
              </li>
            ))}
          </ul>
        )}

        {/*
          Said rather than dropped, the same as on `/chat` and for the same reason: this list is the
          one that screen defers to, so a silent cap here would mean the older Sources are reachable
          from nowhere at all.
        */}
        {inbox.older && (
          <p className="text-dim text-13 text-pretty">
            The {SOURCE_INBOX_LIMIT} most recent are shown. Older ones are still there, and still
            reachable through the records that came out of them.
          </p>
        )}
      </div>

      <TourNav current="chat" within />
    </Screen>
  );
}

/** The same frame the Tour view uses, so this is that screen with different contents. */
function Screen({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col">{children}</main>;
}

/** A screen with nothing on it and a reason why — `/chat`'s own, and no tab bar, for its reasons. */
function Empty({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="px-gutter flex flex-1 flex-col justify-center gap-5 py-12">
      <h1 className="font-label text-34 tracking-4 font-bold uppercase">{title}</h1>
      {children}
    </div>
  );
}
