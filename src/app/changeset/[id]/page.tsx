import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { PastedAt } from "@/components/pasted-at";
import { StaffOnlyBadge } from "@/components/staff-only-badge";
import type { TourKind } from "@/lib/supabase/types";
import { kindOf } from "@/lib/tour/kind";
import { UnresolvedChip } from "@/components/unresolved-chip";
import { cn } from "@/lib/cn";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { pendingCards, readThread } from "@/lib/tour/thread";
import { sourceFilePath } from "@/lib/tour/upload";
import {
  CHANGESET_REVIEW_COLUMNS,
  type ItemDescription,
  type LookReason,
  type ReviewChangeset,
  type ReviewItem,
  type ReviewRefusal,
  type ReviewSource,
  TARGET_NOUN,
  type TargetRow,
  type TargetRows,
  type VersionComparison,
  type VersionMark,
  changedDayIds,
  compareVersions,
  countDecisions,
  dayHref,
  describeItem,
  inApplyOrder,
  labelOfRow,
  lookReason,
  readTargets,
  refusalsOf,
  rejectedSortOrders,
  setApproval,
  writtenRecords,
} from "@/lib/tour/changeset-review";

import { ArrowRightIcon, ChevronLeftIcon, ImageIcon, MailIcon, WarningIcon } from "../../icons";
import { ApplyChangeset, ItemDecision, RejectRemaining } from "./decision";

/**
 * The Changeset review screen (M2-05) — `design/Changeset.dc.html`, and the screen ADR 0003 is
 * about. Everything upstream of it proposes; this is the only place a human decides.
 *
 * **Two writes, and they are different acts.** A decision moves `changeset_item.status` and touches
 * nothing else. WRITE N CHANGES calls `public.apply_changeset`, which writes every approved item
 * across up to eight tables in one transaction and closes the Changeset (M2-06);
 * `changeset_item_applied_only_when_approved` is the database holding the order of the two. M2-05
 * shipped this screen with the button as a sentence rather than a control, on the grounds that an
 * affordance which does nothing is worse than an absent one — the same call M1c-03 made on two dead
 * tabs and M1c-07 on ADD DAY. The button is drawn now, and only in the state where pressing it
 * writes something.
 *
 * **Read entirely through RLS, like every other screen** (docs/adr/0002). There is no tour filter
 * written here: `changeset_select_admin` resolves the Changeset to its Source to its Tour and
 * answers for a Tour admin only. Asserted rather than claimed — `supabase/tests/rls.sql`'s
 * expectations table has the admin reading one `changeset` and the crew member, the stranger, the
 * outsider and all three Share Link populations reading zero.
 * Which means a Changeset that does not exist and one on somebody else's Tour are the same 404 —
 * M1c-04's rule, and it matters here for the same reason it matters on a Day: a distinguishable 403
 * would tell anyone with a URL bar which Changesets exist.
 *
 * **How anybody gets here is a card in `/chat`'s Thread** (M2-63), which links here for its
 * Source's newest Changeset, and `/sources` for every Source on the Tour. Until M2-63 reading a
 * Source redirected here and `/chat` listed the Tour's Changesets still to decide (M2-07); the card
 * keeps that list's reason, which is that a Changeset can be left undecided and an approver who
 * leaves halfway needs a way back. Neither is chrome on an approved screen — this file was untouched
 * by that task, which is the shape M2-05 wanted.
 *
 * **Approved as a set since M2-65** (ADR 0006). Items where an error is quiet — times, dates, time
 * zones, confirmation, flight, phone, room and seat numbers, any edit to an existing record — are
 * marked and need their own APPROVE or REJECT, as are items with a value the screen flags, items
 * naming a rejected item, and items the extraction was unsure of or could not quote from a text
 * Source (slice 2 of #32); that press is the look. Every other item goes with the set, and
 * WRITE approves it as it writes. `lookReason` in `src/lib/tour/changeset-review.ts` is the list.
 *
 * **The entity-resolution choice is shown and not offered**, which is a decision worth stating
 * because ADR 0003's sentence about it reads as a control. Today nothing can produce an ambiguous
 * item: `resolveProposals` either resolves a handle to a record or refuses the item outright, so
 * every row here already either edits a named record or creates a new one, and the card says which
 * in as many words. What the artboard draws — two radios and "pick one before this can be approved"
 * — would need either a pipeline that emits an unresolved item or a picker over every Venue the
 * organization holds, which is the screen M1c-07 declined to invent. Recorded against M2-06 in the
 * backlog, next to the case that actually motivates it.
 */

export const metadata: Metadata = {
  title: "Proposed changes · Mister Tour",
};

export default async function ChangesetPage({ params }: PageProps<"/changeset/[id]">) {
  const { id } = await params;
  const supabase = await createServerSupabaseClient();

  const { data, error } = await supabase
    .from("changeset")
    .select(CHANGESET_REVIEW_COLUMNS)
    .eq("id", id)
    .maybeSingle();

  if (error) {
    /*
     * Rendered rather than thrown, and rather than `notFound()`. A read that failed is not a
     * Changeset that is missing — sending somebody who hit a database blip to a page saying this
     * proposal does not exist would have them go looking for an email they had just pasted. The
     * day editor made the same correction for the same reason.
     */
    console.error("[changeset] could not read the changeset", error.code, error.message);

    return (
      <main className="px-gutter flex flex-1 flex-col justify-center gap-5 py-12 md:px-14">
        <h1 className="font-label text-34 tracking-4 font-bold uppercase">
          Could not load these changes
        </h1>
        <p className="text-dim text-15 max-w-125 text-pretty">
          Something went wrong reading them. This is not about your access, and nothing has been
          approved or written — reload and they will most likely be here.
        </p>
        <Link href="/" className="text-14">
          Back to the tour
        </Link>
      </main>
    );
  }

  if (!data) {
    notFound();
  }

  const changeset = data as unknown as ReviewChangeset;
  const items = inApplyOrder(changeset.changeset_item ?? []);
  const refused = refusalsOf(changeset.refused);
  const counts = countDecisions(items);
  const approval = setApproval(items);
  const rejected = rejectedSortOrders(items);

  /*
   * One request per target table that any item points at, after the items are known — so a
   * Changeset touching only Events reads only Events and their Days. `describeItem` below takes
   * what came back and asks for nothing further, which is what keeps the render pure. A revision's
   * replaced version is read first, so its items' records come back in the same requests.
   */
  const [previous, current] = await Promise.all([
    previousVersion(supabase, changeset),
    currentVersion(supabase, changeset),
  ]);
  const previousItems = previous === "unread" || previous === null ? [] : previous;
  const targets = await readTargets(supabase, [
    ...items,
    ...previousItems,
    ...writtenRecords(items),
  ]);
  const written = changeset.status === "applied";
  const [changedDays, next] = written
    ? await Promise.all([
        readDays(supabase, changedDayIds(items, targets)),
        nextToDecide(supabase, changeset),
      ])
    : [[], null];
  const itemsBySortOrder = new Map(items.map((item) => [item.sort_order, item]));
  const previousBySortOrder = new Map(previousItems.map((item) => [item.sort_order, item]));
  const comparison =
    previous === "unread" || previous === null ? null : compareVersions(previous, items);

  return (
    /*
      **The shell is the viewport's height on a desktop, and each column scrolls inside it.**
      `design/Changeset.dc.html` is a 1280×960 box with `overflow: hidden`, a 450px left column and
      a right column that is `overflow: hidden` too — so the drawing has always said this, and
      `min-h-dvh` said something else: the page grew to whatever the taller column needed. Reported
      from real use, and a pasted Gmail thread is what makes it bite. That Source pane ran thousands
      of pixels down, which took the queue's footer — and the button that writes the changes — with
      it, because the footer sits at the bottom of the *page*.

      **Only from `lg` up**, which is where the two columns exist at all. Below it they stack, the
      page scrolls once, and a phone with two independently scrolling panes is worse than a long
      page — the same boundary the pane's own comment already draws.

      **`print:h-auto print:overflow-visible` because `lg:` reaches print too.** Tailwind compiles it
      to `@media (width >= 64rem)` with no media type, so a landscape A4 page box (~1123px) crosses
      the threshold and would clip this screen to a single page. Nothing here offers printing — only
      the Day Sheet does — so this is a guard against a paper trap rather than a fix for a reported
      one, and it costs two classes.

      **What it does NOT do is survive a sibling above it, and that is measured.** `body` is
      `flex min-h-full flex-col` and `OfflineCache` renders the offline banner as this element's
      *previous sibling*, so `h-dvh` still asks for the whole viewport and the pair is taller than
      one. Measured on a production build at 819px by putting a 36px bar in the live region: idle,
      the document is 819 and the footer's bottom edge is exactly 819; with the bar, the document is
      855 and the footer sits 36px below the fold. That is 36px of page scroll where the bug this
      change fixes was ten thousand — and closing it properly means giving `body` a definite height,
      which is every screen's scroll model rather than this one's. Raised by review, recorded as
      M2-21.
    */
    <div className="flex min-h-dvh flex-col lg:h-dvh lg:min-h-0 lg:flex-row lg:overflow-hidden print:h-auto print:overflow-visible">
      <SourcePane source={changeset.source} />

      <main className="flex min-w-0 flex-1 flex-col lg:min-h-0">
        <header className="border-blue bg-panel flex flex-wrap items-center gap-x-4 gap-y-2 border-b-2 px-6 py-4 lg:shrink-0">
          {/*
            **The back link this screen was documented as having and did not have.**
            `src/app/sources/page.tsx` explains the navigation convention in as many words — "`/` and
            `/chat` are the two screens that render `TourNav`; the day editor and the Changeset
            review both sit off the tab bar with a back link" — and the Changeset review had no such
            link on any path but the error one. Reported from real use, by somebody who approved a
            queue and found no way off the screen.

            The convention itself is kept rather than replaced with a tab bar. The objection first
            given — the tabs would have to mark one `aria-current="page"` on a page that is neither
            `/` nor `/chat` — went away when M3-13 gave `TourNav` a `within` mode for the Day Sheet.
            The reason that stands is the one M3-13 wrote there: this screen is a task with
            decisions half made, and a tab bar is a way off it that loses them.

            `/chat` rather than `/sources`, because `/chat` is where a Source is dropped and where
            the queue of undecided Changesets lives — the screen a reader most often came from and
            the one with the next thing to do on it. `/sources` is one link off it.
          */}
          <Link
            href="/chat"
            aria-label="Back to the Thread"
            className="text-blue touch-target shrink-0"
          >
            <ChevronLeftIcon size={16} />
          </Link>
          {/*
            Written, the heading says so (M2-76): "Proposed changes" over a Changeset that is on the
            tour now read as though nothing had happened, with the fact in small type beside it.
          */}
          <h1 className="font-label text-22 tracking-6 font-bold uppercase">
            {written ? "Written to the tour" : "Proposed changes"}
          </h1>
          <p className="text-dim text-13 font-mono">
            {counts.total === 1 ? "1 item" : `${counts.total} items`} ·{" "}
            {written
              ? `${counts.approved} written`
              : changeset.status === "discarded"
                ? "discarded"
                : changeset.status === "superseded"
                  ? "replaced"
                  : changeset.status === "undone"
                    ? "undone"
                    : "nothing written yet"}
          </p>
          <div className="flex-1" />
          {changeset.status === "proposed" && (
            <RejectRemaining changesetId={changeset.id} undecided={counts.undecided} />
          )}
        </header>

        {/*
          The sentence here used to name the failure that made this state reachable: extraction
          wrote the Changeset, could not write its items, and marked the empty one discarded. M2-06
          moved both writes into `public.create_changeset` and one transaction, so nothing in the
          app produces a discarded Changeset any more — this says what the state means rather than
          how a row got into it.
        */}
        {/*
          Everything between the header and the footer scrolls, and only from `lg` — the two fixed
          rows are what the artboard pins, and the queue is what moves under them.

          **`contents` below `lg`, so this element is not in the layout at all there.** A wrapper
          that merely had no overflow would still be a flex item between `main` and its children, and
          the narrow layout would be a *new* tree that happens to look the same. `display: contents`
          makes the children direct participants in `main`'s column exactly as they were before this
          existed.

          **Measured at 500px rather than argued for**, which took a second attempt: browser
          automation could not resize this window below 1295px, and `window.open(url, name,
          "width=500")` gives a real narrow viewport where resizing does not (AGENTS.md). There,
          `lg` does not match, this element computes to `display: contents` and returns **zero**
          client rects, the Source pane's `overflow-y` is `visible`, and the shell is 10,094px with
          the page scrolling — the behaviour before this change, exactly. Every other class here is
          `lg:`-prefixed for the same reason, checked against the diff rather than by eye after a
          review found one that was not.
        */}
        <div
          /*
            **A scroll container has to be reachable by keyboard, and neither of these was.** Raised
            by review, which measured the Source pane holding 10,393px in a 761px box with no
            focusable descendant at all — on `main` that content scrolled with the page, so Space and
            PageDown reached it, and making it its own scroller took that away. Chrome gives a
            scroller keyboard focus on its own, but that is Chrome's behaviour rather than the
            platform's, so the region is named and put in the tab order explicitly. This one holds
            buttons while a Changeset is `proposed` and none once it is applied — which is exactly
            when a reader is doing nothing but reading it.
          */
          tabIndex={0}
          role="region"
          aria-label="Proposed changes"
          className="contents lg:flex lg:min-h-0 lg:flex-1 lg:flex-col lg:overflow-y-auto"
        >
          {changeset.status === "discarded" && (
            <p className="text-unresolved border-rule-soft text-14 border-b px-6 py-4 text-pretty">
              This changeset was discarded and will never be applied. It is kept as a record of what
              was proposed; the source can be extracted again.
            </p>
          )}

          {/*
            An older version of a card, kept so a Correction can be undone (M2-64). Nothing on it can
            be decided or written, and the way on is the version that is live now.
          */}
          {(changeset.status === "superseded" || changeset.status === "undone") && (
            <p className="text-unresolved border-rule-soft text-14 border-b px-6 py-4 text-pretty">
              {changeset.status === "superseded"
                ? "A correction replaced this version. It is kept so the correction can be undone."
                : "This revision was undone, and the version before it is back."}{" "}
              {current !== null && (
                <Link href={`/changeset/${current}`} className="text-blue">
                  Open the current version
                </Link>
              )}
            </p>
          )}

          {changeset.revises_id !== null && (
            <RevisionBand
              changesetId={changeset.revises_id}
              correction={changeset.correction}
              comparison={comparison}
            />
          )}

          {items.length === 0 ? (
            <p className="text-dim text-15 px-6 py-12 text-pretty">
              Nothing was proposed from this source.
              {changeset.unplaced.length > 0 &&
                " It names a change without saying which Day it is on — see below."}
              {refused.length > 0 && " Everything the model returned was refused — see below."}
            </p>
          ) : (
            <ul className="flex flex-col gap-3.5 px-6 py-4.5">
              {items.map((item) => {
                const mark = comparison?.marks.get(item.id) ?? null;

                return (
                  <li key={item.id}>
                    <ItemCard
                      changesetId={changeset.id}
                      item={item}
                      description={describeItem(item, targets, itemsBySortOrder)}
                      decidable={changeset.status === "proposed"}
                      look={lookReason(item, rejected)}
                      sourceKind={changeset.source?.kind ?? null}
                      tourKind={kindOf(changeset.source?.tour)}
                      mark={mark}
                      before={
                        mark?.kind === "changed"
                          ? beforeTheCorrection(mark, targets, previousBySortOrder)
                          : []
                      }
                    />
                  </li>
                );
              })}
            </ul>
          )}

          {comparison !== null && comparison.removed.length > 0 && (
            <Dropped
              items={comparison.removed.map((item) =>
                describeItem(item, targets, previousBySortOrder),
              )}
            />
          )}

          <Unplaced unplaced={changeset.unplaced} />

          <Refusals refused={refused} />

          <div className="flex-1" />
        </div>

        <footer className="border-rule bg-panel flex flex-wrap items-center gap-x-4 gap-y-2 border-t px-6 py-4 lg:shrink-0">
          <p className="text-dim text-13 font-mono">
            {counts.approved} approved · {counts.rejected} rejected · {counts.undecided} undecided
          </p>
          <div className="flex-1" />
          {/*
            The artboard's `WRITE 3 CHANGES`, which M2-05 left as a sentence because nothing in the
            repo could write an approved item. `public.apply_changeset` is what changed that, and
            `ApplyChangeset` draws the button only in the state where pressing it writes something —
            the other states get the sentence that says what is in the way.

            Orange, which is one of that colour's three uses in this system: set time, van call,
            primary action (M1b). This is the primary action of the whole pipeline.
          */}
          {changeset.status === "proposed" ? (
            /*
              Keyed on the counts so a refusal does not outlive the thing it was about. The apply
              button holds its own `useActionState`, which survives the re-render a decision causes
              — so "item 5 depends on item 4, which was rejected" stayed under the button after the
              reader had gone back and approved item 4, describing a queue that no longer existed.
              A changed count is exactly the event that makes a previous refusal stale, and
              remounting is what clears it. Found by driving the screen, not by reading it.
            */
            <ApplyChangeset
              key={`${counts.approved}-${counts.undecided}`}
              changesetId={changeset.id}
              approval={approval}
            />
          ) : written ? (
            /*
              This said "each one keeps a reference back to the source it came from" until PR #49's
              review, which is true of a create and false of an edit: `apply_changeset` deliberately
              does not touch `source_id` on an update, and this PR's own assertion in
              `constraints.sql` proves it. A changeset of pure edits drew that sentence with none of
              its items carrying a source reference.
            */
            /*
              **The sentence, and then somewhere to go.** This state is the end of the pipeline —
              the items are written and nothing on the screen is pressable any more — so it is the
              one place a reader is most likely to be stuck, and it was: reported by somebody who
              approved a queue and found the screen had no exit.

              **Where to go is the Days it changed and the next Changeset waiting** (M2-76). A
              single "See the tour" link to `/` made a reader who had just written a Soundcheck on
              Fri 4 Sep find Fri 4 Sep again, and the four Changesets still to decide were reachable
              only by going back to `/chat` and picking one. `/` stays for a Changeset that changed
              no Day — a Person, a Venue — where there is no sheet to open.
            */
            <WhereNext days={changedDays} next={next} />
          ) : null}
        </footer>
      </main>
    </div>
  );
}

/** Every link in the written footer looks alike; which one is which is said in its words. */
const NEXT_LINK =
  "font-label text-blue text-12 tracking-16 h-touch flex items-center font-medium uppercase underline";

/**
 * The end of a written Changeset: what changed, and where to go from it (M2-76). One tap to each
 * Day it changed, one to the next Changeset waiting on the Tour if there is one, and one back to the
 * chat, which the header's chevron also is — said here as well because this is where the reader is
 * looking when the write lands.
 */
function WhereNext({ days, next }: { days: ChangedDay[]; next: NextChangeset | null }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-green text-13 max-w-150 text-pretty">
        Written to the tour. Every approved item above is a record now; the ones that created
        something keep a reference back to the source it came from.
      </p>

      {days.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4">
          <span className="font-label text-dim text-12 tracking-14 uppercase">
            {days.length === 1 ? "Day changed" : "Days changed"}
          </span>
          {days.map((day) => (
            <Link
              key={day.id}
              href={dayHref(day.id)}
              className="text-blue text-14 h-touch flex items-center underline"
            >
              {day.label}
            </Link>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-5">
        {days.length === 0 && (
          <Link href="/" className={NEXT_LINK}>
            See the tour
          </Link>
        )}
        {next !== null && (
          <Link href={`/changeset/${next.id}`} className={NEXT_LINK}>
            Next to decide{next.waiting > 1 && ` · ${next.waiting} waiting`}
          </Link>
        )}
        <Link href="/chat" className={NEXT_LINK}>
          Back to the Thread
        </Link>
      </div>
    </div>
  );
}

/**
 * The Source, down the left — the email, or the photograph, the proposals came out of.
 *
 * **Kept verbatim, and shown as what it is.** `source.content` is somebody else's writing arriving
 * through a forward, and the whole reason the pane exists is that an approver can check a proposal
 * against it (ADR 0003: "any field can be traced back to the email or image behind it").
 * `whitespace-pre-wrap` keeps the line breaks a pasted email carries, which are frequently the only
 * structure it has; an image Source is drawn as the image, which is M2-08 and is the sentence the
 * ADR has been carrying since it was written.
 *
 * **The three kinds are three branches and not a fallback**, which is worth stating because the
 * first version was a ternary on `content` and would have drawn a PDF as an image. A text Source has
 * content and no object, an image has an object and no content — `source_content_matches_kind`
 * guarantees exactly that — and a PDF is the third case, which has an object this screen offers in a
 * tab rather than drawing. The argument for that is on the branch itself (M2-09).
 *
 * **The artboard highlights the phrases each proposal came from and this does not.** That would
 * need character offsets from the extraction call back into the Source, and the model returns
 * none — `changeset_item.proposed` carries values, not spans. Inventing the highlight by searching
 * the text for the proposed value would mark the wrong `20:00` on an email that says it twice,
 * which is worse than no highlight on a screen whose job is checking. Not built rather than
 * approximated.
 *
 * Below `lg` it stacks above the queue rather than disappearing: the artboard is the 1280×960
 * desktop state, and the same call was made for the day editor's rail and the auth layout's two
 * columns.
 */
function SourcePane({ source }: { source: ReviewSource | null }) {
  if (!source) {
    /*
     * Not reachable through the schema — `changeset.source_id` is `not null` and the foreign key
     * cascades — but reachable through RLS, which is a different question. `source_select_admin`
     * and `changeset_select_admin` both resolve to the same Tour admin check today, so in practice
     * a reader who can see one can see the other; this says something true rather than rendering
     * an empty panel if that ever stops being so.
     */
    return (
      <aside className="border-rule bg-card shrink-0 border-b px-5 py-4 lg:w-112 lg:border-r lg:border-b-0">
        <p className="text-dim text-14 text-pretty">
          The source behind these changes could not be read.
        </p>
      </aside>
    );
  }

  return (
    <aside className="border-rule bg-card flex shrink-0 flex-col border-b lg:h-full lg:w-112 lg:border-r lg:border-b-0">
      {/*
        The heading stays put and the Source scrolls under it, which is what the artboard draws: it
        gives this column a header row and then a body, inside a box that does not grow. `shrink-0`
        on the header and `overflow-y-auto` on the body below are the whole of it.
      */}
      <div className="border-rule flex items-center gap-2.5 border-b px-5 py-4 lg:shrink-0">
        <h2
          id="source-pane-heading"
          className="font-label text-blue text-13 tracking-22 font-bold uppercase"
        >
          Source
        </h2>
        <div className="flex-1" />
        {/*
          "added" for every kind since M2-62, the same call the inbox makes. A photograph of an
          itinerary was not pasted, nor was an advance, and a typed instruction was not either.
          This screen kept the default through M2-08 and said "pasted" over a filename; M2-09
          noticed it while driving a PDF through the same pane.
        */}
        <PastedAt at={source.created_at} verb="added" />
      </div>

      <div
        /*
          Focusable and named for the reason written on the queue's own scroller. A text Source has
          no link or button anywhere in it, so without this there is nothing here to Tab to and
          nothing to give a keyboard a handle on ten thousand pixels of somebody else's email.
        */
        tabIndex={0}
        role="region"
        aria-labelledby="source-pane-heading"
        className="flex flex-col gap-3.5 px-5 py-4.5 lg:min-h-0 lg:overflow-y-auto"
      >
        <div className="flex items-center gap-2">
          {/*
            A PDF takes `MailIcon`, which is the mark `design/Changeset.dc.html` puts against a
            Source and not a claim that it is an email (M2-09). `src/app/icons.tsx` is traced from
            the artboards and no artboard draws a document, so the alternative was inventing a glyph
            for one kind of Source — the same call `src/app/sources/source-row.tsx` made for the
            inbox. The kind is said in words directly below, in the box that offers the file.
          */}
          <span className="text-dim">
            {source.kind === "image" ? <ImageIcon size={15} /> : <MailIcon size={15} />}
          </span>
          <p className="text-ink-soft text-14">{source.label ?? "Pasted text"}</p>
        </div>

        {source.content && (
          <div className="bg-ground border-rule-soft text-ink-soft text-14 border px-4.5 py-4 leading-relaxed whitespace-pre-wrap">
            {source.content}
          </div>
        )}

        {/*
          **The picture, which until M2-08 was a sentence saying it was not built.** ADR 0003's last
          promise is that any field traces back to "the email or image behind it", and an approver
          deciding a set time read off a photograph of a running order cannot do that against a
          filename. So it is drawn, at whatever height the pane leaves it, with a link to the full
          thing for the line somebody needs to squint at.

          `/sources/<id>/file` and not a signed URL: it is served under the reader's own session, so
          it neither expires while this screen is open — an approval queue is a screen somebody sits
          on — nor puts a bearer token for an admin-only object into the HTML. The route is where the
          rest of that argument is written.

          `<img>` rather than `next/image`, and that is a decision. The optimizer's whole job is
          serving a resized copy from a cache, and this is a private object whose bytes are the
          evidence: a re-encoded, cached copy of somebody's Source is the wrong thing to check a
          proposal against, and it would be cached by a layer that never asked `source_select_admin`
          anything.
        */}
        {source.kind === "image" && (
          <a
            href={sourceFilePath(source.id)}
            target="_blank"
            rel="noopener noreferrer"
            className="bg-ground border-rule-soft focus-visible:border-blue block border p-2"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={sourceFilePath(source.id)}
              alt={source.label ?? "The image these changes were read from"}
              className="max-h-140 w-full object-contain"
            />
          </a>
        )}

        {/*
          **A PDF opens in a tab rather than being drawn in this pane, and M2-09 decided that rather
          than deferring it.** An `<object>` or an `<iframe>` here is the obvious alternative and it
          costs more than it looks: `next.config.ts` sets `frame-ancestors 'none'` on every path
          since M1c-07, for a clickjacking reason that has nothing to do with Sources, so embedding
          one means relaxing that for the route serving somebody else's bytes. And the defence that
          would sit under such a frame turns out not to exist — measured in Chrome 149, the CSP
          `sandbox` directive on this route is honoured for an HTML document and **not applied to a
          PDF at all**, so an embedded viewer would run with the app's own origin around it.

          What a reader loses is the side-by-side: an approver checking a set time against a
          photograph sees both at once, and against a PDF they see one and then the other. That is
          the trade, and a tab is where a document is legible anyway — twenty pages do not fit in a
          448-pixel rail. `target="_blank"` keeps this screen and its undecided queue where they are.
        */}
        {source.kind === "pdf" && (
          <p className="text-dim border-rule-soft text-14 border px-4.5 py-4 text-pretty">
            This source is a PDF, held in private storage.{" "}
            <a
              href={sourceFilePath(source.id)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue underline"
            >
              Open it in a tab
            </a>{" "}
            to read it beside these changes.
          </p>
        )}

        <div className="border-rule-soft flex items-center gap-2 border px-3.5 py-2.5">
          <span className="text-blue">
            <MailIcon size={15} />
          </span>
          <p className="text-dim text-13 text-pretty">
            Every record created from here keeps a reference back to this source.
          </p>
        </div>
      </div>
    </aside>
  );
}

/**
 * One proposed operation, with its decision.
 *
 * The header names the record rather than the row: `Edit · Set · Wed 2 Sep`, never a uuid. What it
 * takes to get there is in `src/lib/tour/changeset-review.ts` — the point is that this component
 * receives a description and renders it, so what a proposal *means* is answerable without a
 * database and is not tangled up with how it looks.
 */
function ItemCard({
  changesetId,
  item,
  description,
  decidable,
  look,
  sourceKind,
  tourKind,
  mark,
  before,
}: {
  changesetId: string;
  item: ReviewItem;
  description: ItemDescription;
  decidable: boolean;
  /** Why this item needs its own decision before the set is written; null when it does not. */
  look: LookReason | null;
  /** What the Source is, which decides whether its quote was checked (`groundQuotes`). */
  sourceKind: ReviewSource["kind"] | null;
  /** The Tour's kind, for the visibility badge's words (M3-23). */
  tourKind: TourKind;
  /** How this item stands against the version a Correction replaced; null on an extraction. */
  mark: VersionMark | null;
  /** For a `changed` item, what each changed column said before the Correction. */
  before: BeforeValue[];
}) {
  /*
   * The marking is drawn only while the item is waiting on that decision. Once it is approved or
   * rejected the look has happened, and on a closed version there is nothing left to decide.
   */
  const waiting = look !== null && decidable && item.status === "proposed";
  const lookAt = new Set(waiting ? [...look.columns, ...look.flagged] : []);

  return (
    <article
      className={cn(
        "border-rule bg-card border",
        // Rejected items stay in place and recede. Removing one would renumber nothing — sort
        // order is stored — but it would take away the only way back from a mis-press.
        item.status === "rejected" && "opacity-60",
      )}
    >
      <div className="border-rule-soft flex flex-wrap items-center gap-x-2.5 gap-y-2 border-b px-4 py-3">
        <span className="font-label bg-blue text-ground text-12 tracking-16 px-1.75 py-0.75 font-bold uppercase">
          {description.noun}
        </span>
        <h3 className="text-15">
          <span className="text-dim">{description.verb} · </span>
          <span className="font-semibold">{description.headline}</span>
        </h3>
        {mark !== null && <MarkLabel mark={mark} />}
        {waiting && <UnresolvedChip label={lookLabel(look)} />}
        <div className="flex-1" />
        <ItemDecision
          changesetId={changesetId}
          itemId={item.id}
          status={item.status}
          decidable={decidable}
          needsLook={look !== null}
        />
      </div>

      <div className="flex flex-col gap-2.5 px-4 py-3">
        {description.fields.map((field) => (
          <div key={field.column} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            {/*
              The column name, spaced out rather than translated. `changeset_item.proposed` is
              "column values for `target`" (M2-01), and a lookup table from sixty column names to
              sixty labels is the "that is a list, not a rule" hazard AGENTS.md names — a newly
              proposable column would render with no label at all, silently. Mechanical is uglier
              on `starts_at_local` and correct on every column that has not been written yet.
            */}
            {/*
              A must-look column's label takes the unresolved colour while the item waits on a
              decision, so the eye goes to the value that needs checking. The chip in the header
              says why; this says where.
            */}
            <span
              className={cn(
                "font-label text-12 tracking-14 w-34 shrink-0 uppercase",
                lookAt.has(field.column) ? "text-unresolved" : "text-dim",
              )}
            >
              {columnLabel(field.column)}
            </span>

            {field.before && (
              <>
                <span
                  className={cn(
                    "text-dim text-15 line-through",
                    field.before.mono && "font-mono",
                    field.before.unresolved && "text-faint",
                  )}
                >
                  {field.before.text}
                </span>
                <span aria-hidden className="text-dim">
                  <ArrowRightIcon size={15} />
                </span>
              </>
            )}

            {/*
              The proposed value is weight, not colour. The artboard prints it in orange — correct
              on that card, where the value *is* a set time, and not generalisable: orange has three
              uses in this system and "changed" is not one of them (M1b). Semibold reads as the new
              value against the struck-through old one without spending a palette role.
            */}
            {/*
              `visibility` is drawn as the badge the Day Sheet uses for the same fact, so what the
              approver checks here is what the sheet will show once they approve it (M2-24). Only
              `staff` gets it: a badge on both values is decoration, and the value that has to be
              noticed is the one that reads as ordinary.
            */}
            {field.after.visibility === "staff" ? (
              <StaffOnlyBadge kind={tourKind} />
            ) : (
              <span
                className={cn(
                  "text-ink text-15 font-semibold",
                  field.after.mono && "font-mono",
                  field.after.unresolved && "text-unresolved font-normal",
                )}
              >
                {/*
                  A Day opens its sheet (M2-76), before writing as well as after: checking a new
                  Soundcheck against what else is on that night is part of deciding it. The text is
                  the same either way, so the link is the underline and nothing else.
                */}
                {field.after.href ? (
                  <Link href={field.after.href} className="underline">
                    {field.after.text}
                  </Link>
                ) : (
                  field.after.text
                )}
              </span>
            )}
          </div>
        ))}

        {description.fields.length === 0 && (
          <p className="text-dim text-14">This proposes no fields.</p>
        )}

        {/*
          What the Correction changed on this item, beside what it is now. Not the strikethrough
          above, which is the live record against the proposal: that pair answers "what will this
          write", and this answers "what did my correction do", which is a different question about
          a different old value. Drawn as its own strip so the two never share a line.
        */}
        {before.length > 0 && (
          <div className="border-rule-soft flex flex-col gap-1.5 border-t pt-2.5">
            <p className="font-label text-dim text-12 tracking-14 uppercase">
              Before the correction
            </p>
            {before.map((value) => (
              <p key={value.column} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-label text-dim text-12 tracking-14 w-34 shrink-0 uppercase">
                  {columnLabel(value.column)}
                </span>
                <span
                  className={cn(
                    "text-dim text-14",
                    value.mono && "font-mono",
                    value.text === null && "italic",
                  )}
                >
                  {value.text ?? "not proposed"}
                </span>
              </p>
            ))}
          </div>
        )}

        {look !== null && <SourceQuote quote={item.source_quote} look={look} kind={sourceKind} />}

        {description.caveats.map((caveat) => (
          <div key={caveat} className="flex items-start gap-2 pt-0.5">
            <span className="text-unresolved shrink-0 pt-0.5">
              <WarningIcon size={14} />
            </span>
            <p className="text-unresolved text-13 text-pretty">{caveat}</p>
          </div>
        ))}
      </div>

      {/*
        The two ends of ADR 0003's central sentence, on the card where it applies. An approved item
        that has not been written yet says so, because approving is a note about a proposal; once
        `apply_changeset` has run, `applied_at` is set and the same strip says the record exists.
        `changeset_item_applied_only_when_approved` is the pair of them as a constraint.
      */}
      {item.status === "approved" && (
        <p
          className={cn(
            "border-rule-soft text-13 border-t px-4 py-2.5",
            item.applied_at === null ? "text-dim" : "text-green",
          )}
        >
          {item.applied_at === null
            ? "Approved, not written — nothing has changed on the tour."
            : "Written to the tour."}
        </p>
      )}
    </article>
  );
}

/**
 * The chip on an item that needs a look, naming the reason a reader could not see from the values.
 * A value in a must-look column needs no words: its label is amber. One reason is named, the first
 * that applies, in order of what the reader has to do about it.
 */
function lookLabel(look: LookReason): string {
  if (look.dependsOnRejected) return "Needs a look · depends on a rejected item";
  if (look.flagged.length > 0) return "Needs a look · a value looks wrong";
  if (look.unsure) return "Needs a look · the reading was unsure";
  if (look.edit) return "Needs a look · edits a record";
  return "Needs a look";
}

/**
 * The Source's own words beside a must-look item, so its values are checked against them rather
 * than against the reader's memory of the email (M2-65, slice 2 of #32). Not a link into the Source
 * pane: the owner asked for the words here, where the value is.
 *
 * **What the quote is worth depends on the Source.** From a text Source it was found in the Source,
 * in one piece and case and all, before it was stored (`groundQuotes`), so it is the Source's words
 * up to spacing and quote marks. From a picture or a PDF it is the model's reading of them and
 * nothing checked it, so it says so. A text Source's item with no quote either had none or quoted
 * words that are not there, and both were marked unsure, so the reader is told to go to the Source
 * instead.
 */
function SourceQuote({
  quote,
  look,
  kind,
}: {
  quote: string | null;
  look: LookReason;
  kind: ReviewSource["kind"] | null;
}) {
  if (quote === null) {
    if (kind !== "text" || !look.unsure) return null;

    return (
      <p className="border-rule-soft text-dim text-13 border-t pt-2.5 text-pretty">
        No words in the source were found for this. Check it against the source.
      </p>
    );
  }

  const label =
    kind === "image"
      ? "As read from the picture"
      : kind === "pdf"
        ? "As read from the PDF"
        : "From the source";

  return (
    <figure className="border-rule-soft flex flex-col gap-1.5 border-t pt-2.5">
      <figcaption className="font-label text-dim text-12 tracking-14 uppercase">{label}</figcaption>
      <blockquote className="border-rule text-ink-soft text-14 border-l-2 pl-3 text-pretty whitespace-pre-line">
        {quote}
      </blockquote>
    </figure>
  );
}

/**
 * What the Source names on a Day nobody can tell, so nothing was proposed for it (M2-84, #109).
 *
 * An email that says "soundcheck tomorrow" and states no date of its own could have been sent on
 * any day, so the extraction leaves it out rather than guess the night (M2-72). Without this the
 * screen said only "Nothing was proposed", which reads as "already on file", and the soundcheck
 * was never added. No controls, as with refusals: there is no item to approve, only a Day a human
 * has to supply, which they do by sending the change again with its date.
 */
function Unplaced({ unplaced }: { unplaced: string[] }) {
  if (unplaced.length === 0) {
    return null;
  }

  return (
    <section className="border-rule-soft border-t px-6 py-4.5">
      <h2 className="font-label text-unresolved text-12 tracking-20 font-semibold uppercase">
        No Day given · {unplaced.length}
      </h2>
      <p className="text-dim text-13 mt-2 text-pretty">
        The source names these but not which Day they are on, so nothing was proposed for them. To
        add one, send it again with its date.
      </p>
      <ul className="mt-3 flex flex-col gap-2.5">
        {unplaced.map((entry) => (
          <li key={entry} className="text-ink-soft text-14 text-pretty">
            {entry}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * What the model proposed and resolution would not write.
 *
 * **This block is the reason `changeset.refused` exists.** A proposal that silently disappears is
 * the same failure as a grounding context that quietly stops mentioning records: the approver reads
 * nine items, believes the email held nine things, and never learns that the tenth named a Venue
 * nobody has heard of (M2-04). There is nothing to decide here — these are not proposals a human
 * can approve — so it carries no controls, only the reasons.
 *
 * The `index` is the model's own 1-based numbering and is **not** the position of any item above
 * it: those are `sort_order`, which is assigned only to items that survived, and the two diverge
 * the moment anything is refused. So this says "the model's 4th" rather than "item 4", which would
 * point at a card that is a different proposal entirely. An entry with no usable index renders
 * without one rather than as "the model's 0".
 */
function Refusals({ refused }: { refused: ReviewRefusal[] }) {
  if (refused.length === 0) {
    return null;
  }

  return (
    <section className="border-rule-soft border-t px-6 py-4.5">
      <h2 className="font-label text-dim text-12 tracking-20 font-semibold uppercase">
        Not proposed · {refused.length}
      </h2>
      <ul className="mt-3 flex flex-col gap-2.5">
        {refused.map((entry) => (
          <li
            key={`${entry.index}-${entry.reason}`}
            className="flex flex-wrap items-baseline gap-2"
          >
            {/*
              Unnumbered rather than numbered `0` when the stored entry carries no usable index —
              see `refusalsOf`. `TARGET_NOUN` is indexed by a value checked against
              `changeset_target` rather than cast to it, so there is nothing here for
              `.toLowerCase()` to be called on that is not a string.
            */}
            {entry.index !== null && (
              <span className="text-faint text-12 shrink-0 font-mono">
                the model&rsquo;s {entry.index}
              </span>
            )}
            <span className="font-label text-dim text-12 tracking-14 shrink-0 uppercase">
              {entry.operation} {TARGET_NOUN[entry.target].toLowerCase()}
            </span>
            <span className="text-ink-soft text-14 text-pretty">{entry.reason}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * What made this version, and what it did to the one before it (M2-64).
 *
 * The Correction is quoted because it is the reader's own words and the reason every mark below
 * exists; the counts are the same marks, summed, so the band and the cards cannot disagree. When
 * the old version could not be read, this says so rather than drawing a revision with no marks,
 * which would read as "nothing changed".
 */
function RevisionBand({
  changesetId,
  correction,
  comparison,
}: {
  changesetId: string;
  correction: { content: string } | null;
  comparison: VersionComparison | null;
}) {
  const marks = comparison === null ? [] : [...comparison.marks.values()];
  const tally = [
    [marks.filter((mark) => mark.kind === "changed").length, "changed"],
    [marks.filter((mark) => mark.kind === "new").length, "new"],
    [comparison?.removed.length ?? 0, "dropped"],
    [marks.filter((mark) => mark.kind === "unchanged").length, "unchanged"],
  ] as const;

  return (
    <section className="border-rule-soft flex flex-col gap-2 border-b px-6 py-4">
      <h2 className="font-label text-blue text-12 tracking-20 font-semibold uppercase">
        Revised by a correction
      </h2>
      {correction !== null && (
        <blockquote className="text-ink text-15 border-blue border-l-2 pl-3 text-pretty whitespace-pre-wrap">
          {correction.content}
        </blockquote>
      )}
      {comparison === null ? (
        <p className="text-unresolved text-14 text-pretty">
          The version it replaced could not be read, so what the correction changed is not shown
          here.
        </p>
      ) : (
        <p className="text-dim text-13 font-mono">
          {tally
            .filter(([count]) => count > 0)
            .map(([count, word]) => `${count} ${word}`)
            .join(" · ")}
        </p>
      )}
      {/*
        Changed items come back undecided, and only an exact match keeps what was decided on it
        (owner, #31) — except an item naming another item, which `revise_changeset` never carries. Said once here rather than on every card, because the decision buttons on
        each card already show which is which.
      */}
      <p className="text-dim text-13 text-pretty">
        Only an item that is exactly the same keeps the decision made on it, and never one that
        points at another proposed item, since what it points at may have changed.{" "}
        <Link href={`/changeset/${changesetId}`} className="text-blue">
          Open the version it replaced
        </Link>
      </p>
    </section>
  );
}

/** The word beside a revised item's headline. Nothing for an unchanged one: it is the quiet case. */
function MarkLabel({ mark }: { mark: VersionMark }) {
  if (mark.kind === "unchanged") {
    return <span className="text-dim text-12 font-label tracking-14 uppercase">Unchanged</span>;
  }

  return (
    <span className="font-label text-blue text-12 tracking-14 font-semibold uppercase">
      {mark.kind === "changed" ? "Changed" : "New"}
    </span>
  );
}

/**
 * What the version before proposed and this one does not. Nothing to decide — these are not in
 * this version — so like `Refusals` it carries no controls, only what went.
 */
function Dropped({ items }: { items: ItemDescription[] }) {
  return (
    <section className="border-rule-soft border-t px-6 py-4.5">
      <h2 className="font-label text-dim text-12 tracking-20 font-semibold uppercase">
        Dropped by the correction · {items.length}
      </h2>
      <ul className="mt-3 flex flex-col gap-2.5">
        {items.map((item, index) => (
          <li key={index} className="flex flex-wrap items-baseline gap-2">
            <span className="font-label text-dim text-12 tracking-14 shrink-0 uppercase">
              {item.noun}
            </span>
            <span className="text-ink-soft text-14 text-pretty line-through">
              {item.verb} · {item.headline}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

type BeforeValue = { column: string; text: string | null; mono: boolean };

/**
 * A changed item's old values, rendered the way the card renders its current ones — through
 * `describeItem` on the old item, so a reference reads as a name and a time as a time. A column the
 * old item did not propose is `text: null`, drawn as "not proposed".
 */
function beforeTheCorrection(
  mark: Extract<VersionMark, { kind: "changed" }>,
  targets: TargetRows,
  previousBySortOrder: Map<number, ReviewItem>,
): BeforeValue[] {
  const fields = new Map(
    describeItem(mark.previous, targets, previousBySortOrder).fields.map((field) => [
      field.column,
      field,
    ]),
  );

  return mark.columns.map((column) => {
    const field = fields.get(column);

    return field === undefined
      ? { column, text: null, mono: false }
      : { column, text: field.after.text, mono: field.after.mono };
  });
}

/** `starts_at_local` → `starts at`. See the note at the call site for why this is not a table. */
function columnLabel(column: string): string {
  return column
    .replace(/_local$/, "")
    .replace(/_id$/, "")
    .replaceAll("_", " ");
}

/**
 * One step towards the version that is live now, for an older one (M2-64): the revision that
 * replaced a superseded version, or the version an undone revision put back. Either may since have
 * been revised again, and its own page takes the next step. Null for a live version, and for a read
 * that failed, where the banner simply has no link.
 */
async function currentVersion(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  changeset: ReviewChangeset,
): Promise<string | null> {
  if (changeset.status === "undone") return changeset.revises_id;
  if (changeset.status !== "superseded") return null;

  const { data, error } = await supabase
    .from("changeset")
    .select("id")
    .eq("revises_id", changeset.id)
    .neq("status", "undone")
    .maybeSingle();

  if (error) {
    console.error("[changeset] could not find the current version", error.code, error.message);
  }

  return data?.id ?? null;
}

/**
 * The items of the version a revision replaced, for `compareVersions`. Null for an extraction,
 * which replaced nothing; `"unread"` when the read failed, so the band can say it could not compare
 * rather than drawing every item as new.
 */
async function previousVersion(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  changeset: ReviewChangeset,
): Promise<ReviewItem[] | null | "unread"> {
  if (changeset.revises_id === null) return null;

  const { data, error } = await supabase
    .from("changeset_item")
    .select(
      "id, sort_order, operation, target, target_id, proposed, status, applied_at, applied_id",
    )
    .eq("changeset_id", changeset.revises_id);

  if (error) {
    console.error("[changeset] could not read the replaced version", error.code, error.message);
    return "unread";
  }

  return data as ReviewItem[];
}

type ChangedDay = { id: string; label: string };

/**
 * The Days a written Changeset changed, named and in calendar order — the order the tour is read
 * in, rather than the order the items happened to be written. A Day the reader cannot read back is
 * left out rather than drawn as a link to a 404; a failed read draws none, and the footer falls back
 * to the tour.
 */
async function readDays(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  ids: string[],
): Promise<ChangedDay[]> {
  if (ids.length === 0) return [];

  const { data, error } = await supabase
    .from("day")
    .select("id, date, venue(name)")
    .in("id", ids)
    .order("date");

  if (error) {
    console.error("[changeset] could not read the changed days", error.code, error.message);
    return [];
  }

  return data.map((row) => ({
    id: row.id,
    label: labelOfRow("day", row as unknown as TargetRow) ?? "A day",
  }));
}

type NextChangeset = { id: string; waiting: number };

/**
 * The first card still to decide in the reader's own Thread, and how many there are — `readThread`
 * and `pendingCards`, so this offers exactly what `/chat` draws and nothing else. Not a query over
 * the Tour's `proposed` Changesets, which is what this was first and what PR #93's review caught:
 * the Thread is the reader's own (`thread_message_select_own`), shows the newest `THREAD_LIMIT`
 * Sources, and a card shows its Source's newest Changeset — so another admin's Changeset, one
 * scrolled out of the window, and an older extraction of the same Source were all offered with no
 * card to come back to. Null when nothing is pending, and when the read failed, where "Back to the
 * chat" is the way on.
 */
async function nextToDecide(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  changeset: ReviewChangeset,
): Promise<NextChangeset | null> {
  const tourId = changeset.source?.tour?.id;
  if (tourId === undefined) return null;

  const thread = await readThread(supabase, tourId, new Date());
  if (thread === null) return null;

  const pending = pendingCards(thread.cards).flatMap((card) =>
    card.changeset.status === "proposed" && card.changeset.id !== changeset.id
      ? [card.changeset.id]
      : [],
  );

  return pending[0] === undefined ? null : { id: pending[0], waiting: pending.length };
}
