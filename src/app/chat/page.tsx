import type { Metadata } from "next";
import Link from "next/link";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { dateRangeLabel, todayEverywhere } from "@/lib/tour/dates";
import { chosenTourId } from "@/lib/tour/chosen-tour";
import { tourToOpen } from "@/lib/tour/day-list";
import { canAdminTour } from "@/lib/tour/source";
import {
  THREAD_LIMIT,
  openQuestion,
  pendingCards,
  readThread,
  sortCardOf,
} from "@/lib/tour/thread";

import { TourHeader, TourNav } from "../tour-chrome";
import { QuestionBox } from "./question-box";
import { ScrollToEnd } from "./scroll-to-end";
import { SourceBox } from "./source-box";
import { BOX_ID, type ChipCard } from "./source-state";
import { ThreadCardView } from "./thread-card";

/**
 * Where an email or a photograph becomes a proposal (M2-07, M2-08) — the THREAD tab, and the front of
 * the pipeline ADR 0003 describes.
 *
 * **This is the screen that makes the rest of M2 reachable.** Every piece behind it has been built
 * and none of it had a door: `extractChangeset` had no caller in the product (M2-04),
 * `/changeset/[id]` was reachable by URL and by nothing else (M2-05), `apply_changeset` could
 * only be pressed on a Changeset a probe script had written (M2-06), and M2-02's bucket had nothing
 * that could put an object in it. One box joins them up.
 *
 * **It is also the first thing in this app that spends money**, which is worth knowing before
 * reading the rest: pressing the button makes one call to a model provider through the AI Gateway.
 * Since M3-08 the tokens are paid from the Max plan's $100 of monthly API credits, through a
 * bring-your-own-key Anthropic key the gateway holds for the whole Vercel team — measured with one
 * call over a development OIDC token as `credentialType: "byok"` at a gateway cost of `0`. Since
 * M3-10 the call is pinned to the `anthropic` provider (`EXTRACTION_ROUTING` in `extract.ts`), so
 * the gateway is told not to serve it on another provider, which would bypass that key — measured
 * with one call per credential, none from a production deployment. That is still a bound and not a
 * hard cap: Vercel's docs say a failed BYOK call is retried on the gateway's own keys and billed to
 * its credits, and the pin does not prevent that — measured as a `byok` attempt then a `system` one
 * (M2-71, #39), and left on by decision (M3-16, #54). Whether running out of plan credits counts as
 * such a failure is UNVERIFIED. AGENTS.md, "Extraction credentials", has the rest.
 *
 * **There is no artboard for this screen.** `design/Changeset.dc.html` draws the box, in the footer
 * of the Source pane on a screen that by definition already has a Source in it, and no approved
 * screen draws where the first one comes from. So the frame is the Tour view's, unchanged — the
 * same header, the same tab bar, the same band under it — and the box is the artboard's, and
 * nothing else was invented. What the drawing does not cover is written out in `source-box.tsx`.
 *
 * **Read entirely through RLS** (docs/adr/0002). The Tour query is the Tour view's own, so a reader
 * on no Tour reaches the same empty state by the same route, and the Thread is the reader's own by
 * `thread_message_select_own` before this screen scopes it to a Tour.
 *
 * **A Thread since M2-63** (docs/adr/0006): the cards for the Sources this reader dropped in, oldest
 * first, with the box under the newest. It replaced a list of the Tour's Changesets still to decide,
 * which was every admin's; another admin's open Changeset is now reached from `/sources`, linked at
 * the foot of the screen.
 */

export const metadata: Metadata = {
  title: "Thread · Mister Tour",
};

export default async function ChatPage() {
  const supabase = await createServerSupabaseClient();

  const { data: tours, error } = await supabase
    .from("tour")
    .select("id, name, starts_on, ends_on, act(name)")
    .is("archived_at", null)
    .order("starts_on", { ascending: true, nullsFirst: false })
    .order("id");

  if (error) {
    console.error("[chat] could not read the tour", error.code, error.message);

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
            Nobody has put you on a tour yet, so there is nothing to add a source to. Ask your tour
            manager, and it will be here once they have.
          </p>
        </Empty>
      </Screen>
    );
  }

  /*
   * Both questions about this Tour at once: may this reader add to it, and what is already waiting.
   * Neither depends on the other, and the second is a round trip nobody should watch happen after
   * the first.
   */
  const [mayAdd, thread] = await Promise.all([
    canAdminTour(supabase, tour.id),
    readThread(supabase, tour.id, new Date()),
  ]);

  /*
   * The cards a Correction could revise, for the chip above the box (M2-64). Only the reader's own,
   * because the Thread is (owner, #31); another admin's pending Changeset is on `/sources`.
   */
  const pending = thread === null ? [] : pendingCards(thread.cards);
  /** The clarifying question a typed message answers, whose card says so (PR #97's review). */
  const open = thread === null ? null : openQuestion(thread.cards);
  const chip: ChipCard[] = pending.map((card) => ({
    id: card.id,
    summary: card.changeset.status === "proposed" ? card.changeset.summary : "",
    name: card.source?.label ?? card.source?.preview ?? "Pasted text",
  }));

  return (
    <Screen>
      <TourHeader />

      <div className="bg-panel border-blue px-gutter border-b-2 pt-4.5 pb-4">
        {/*
          The screen's one name, the tab's and `CONTEXT.md`'s (M3-15). It was ADD A SOURCE under a
          CHAT tab over a READ THIS button; the box under it now takes a Source, a Correction or a
          question, so naming one of them was naming a third of it. The route stays `/chat`.
        */}
        <h1 className="font-label text-30 leading-none font-bold uppercase">Thread</h1>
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

      <div className="px-gutter flex flex-col gap-8 py-6">
        {/*
          Said rather than dropped, as the list this replaced did: the oldest cards are the ones off
          the top, and `/sources` has every one of them.
        */}
        {thread?.older && (
          <p className="text-dim text-13 text-pretty">
            Only the latest {THREAD_LIMIT} are shown here.
            {/* Not for a member: `/sources` is admin-only in full, so the link would say no. */}
            {mayAdd !== "no" && (
              <>
                {" "}
                Every source is on{" "}
                <Link href="/sources" className="text-blue">
                  the sources list
                </Link>
                .
              </>
            )}
          </p>
        )}

        {thread !== null && thread.cards.length > 0 && (
          <ol aria-label="Your thread" className="flex flex-col gap-3">
            {thread.cards.map((card) => {
              const about =
                card.kind === "clarification"
                  ? pending.find((each) => each.id === card.aboutId)
                  : undefined;

              return (
                <ThreadCardView
                  key={card.id}
                  card={card}
                  about={about ? sortCardOf(about) : null}
                  boxId={mayAdd === "yes" ? BOX_ID : null}
                  open={card.id === open?.id}
                />
              );
            })}
          </ol>
        )}

        {/*
          A failed read says so, rather than drawing an empty Thread over a reader who has cards.
          The box is still drawn under it: sending does not depend on reading.
        */}
        {thread === null && (
          <p className="border-rule bg-panel text-ink-soft text-15 border p-4 text-pretty">
            Couldn&rsquo;t load your thread. Reload and it will most likely be here.
          </p>
        )}

        {mayAdd === "yes" && <SourceBox tourId={tour.id} pending={chip} />}

        {/* A chat opens at its newest message, which is the bottom of the Thread. */}
        {thread !== null && thread.cards.length > 0 && <ScrollToEnd />}

        {/*
          A member of the tour reads every Day on it and may add to none of them — Sources are
          admin-only in full, read included (ADR 0003). What they can do here is ask about the tour
          (M2-68, ADR 0006), so they get that box instead of a sentence saying no. `can_admin_tour`
          is the same question `source_insert_admin` asks; an instruction typed here is answered
          "only a tour admin can change the tour" (`src/lib/tour/question.ts`).
        */}
        {mayAdd === "no" && <QuestionBox tourId={tour.id} />}

        {/*
          And the third answer, which says nothing about the reader. The check did not come back, so
          the box is withheld the same way — but a sentence naming their access would be a confident
          claim made out of a failed round trip.
        */}
        {mayAdd === "unknown" && (
          <p className="border-rule bg-panel text-ink-soft text-15 border p-4 text-pretty">
            Couldn&rsquo;t check whether this tour is yours to add to. Nothing is wrong with what
            you were about to send — reload and try again.
          </p>
        )}

        {/*
          The way to the Sources inbox (M2-02), withheld from a member and NOT from `unknown` — which
          is the opposite of what the box beside it does, and the difference is worth the sentence.
          A Source is admin-only in full (ADR 0003), so a member following this link would arrive at
          a screen whose whole content is a sentence saying no, and that is an affordance that does
          nothing. `unknown` is not that reader: the check did not come back, so they may well be an
          admin, and `/sources` answers all three states honestly for itself. Withholding a
          *navigation* on "we don't know" is the same overclaim as asserting access on it — the box
          is withheld because it is a write that would be refused, and a link is not.

          The first version drew it on `yes` alone under a comment saying the inbox was "linked below
          whether or not this line appears", which a review caught: an admin whose RPC blipped still
          saw the list of open Changesets this screen had then, because `changeset_select_admin` had
          answered, and had no way from there to the rest. Since M2-63 this link is also the way to
          another admin's open Changeset, which the Thread does not show.
        */}
        {mayAdd !== "no" && (
          <Link href="/sources" className="text-blue text-14">
            Every source on this tour
          </Link>
        )}
      </div>

      <TourNav current="chat" />
    </Screen>
  );
}

/** The same frame the Tour view uses, so the two tabs are the same screen with different contents. */
function Screen({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col">{children}</main>;
}

/**
 * A screen with nothing on it and a reason why — and **no tab bar**, which is the Tour view's own
 * rule for its empty states: the tabs are navigation, and there is nowhere to navigate. Drawing one
 * here would have been worse than inconsistent. A Person on no Tour would tap DAYS, land on `/`'s
 * empty state, find no tab bar there, and have no way back except the browser. Raised by review.
 */
function Empty({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="px-gutter flex flex-1 flex-col justify-center gap-5 py-12">
      <h1 className="font-label text-34 tracking-4 font-bold uppercase">{title}</h1>
      {children}
    </div>
  );
}
