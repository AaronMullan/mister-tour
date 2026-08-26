import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { PastedAt } from "@/components/pasted-at";
import { cn } from "@/lib/cn";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { sourceFilePath } from "@/lib/tour/upload";
import {
  CHANGESET_REVIEW_COLUMNS,
  type ItemDescription,
  type ReviewChangeset,
  type ReviewItem,
  type ReviewRefusal,
  type ReviewSource,
  TARGET_NOUN,
  countDecisions,
  describeItem,
  inApplyOrder,
  readTargets,
  refusalsOf,
} from "@/lib/tour/changeset-review";

import { ArrowRightIcon, ImageIcon, MailIcon, WarningIcon } from "../../icons";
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
 * **M2-07 answered how anybody gets here, and it is two routes rather than one.** Pasting an email
 * at `/chat` redirects here the moment the extraction returns, which is the ordinary way in. The
 * other is `/chat`'s own list of Changesets still to decide, which exists because this screen is
 * decided item by item over minutes: an approver who leaves halfway has written some decisions and
 * finished nothing, and applying needs every item decided (M2-06). Neither is chrome on an approved
 * screen — this file was untouched by that task, which is the shape M2-05 wanted.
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

  /*
   * One request per target table that any item points at, after the items are known — so a
   * Changeset touching only Events reads only Events and their Days. `describeItem` below takes
   * what came back and asks for nothing further, which is what keeps the render pure.
   */
  const targets = await readTargets(supabase, items);
  const itemsBySortOrder = new Map(items.map((item) => [item.sort_order, item]));

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <SourcePane source={changeset.source} />

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="border-blue bg-panel flex flex-wrap items-center gap-x-4 gap-y-2 border-b-2 px-6 py-4">
          <h1 className="font-label text-22 tracking-6 font-bold uppercase">Proposed changes</h1>
          <p className="text-dim text-13 font-mono">
            {counts.total === 1 ? "1 item" : `${counts.total} items`} ·{" "}
            {changeset.status === "applied"
              ? "written to the tour"
              : changeset.status === "discarded"
                ? "discarded"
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
        {changeset.status === "discarded" && (
          <p className="text-unresolved border-rule-soft text-14 border-b px-6 py-4 text-pretty">
            This changeset was discarded and will never be applied. It is kept as a record of what
            was proposed; the source can be extracted again.
          </p>
        )}

        {items.length === 0 ? (
          <p className="text-dim text-15 px-6 py-12 text-pretty">
            Nothing was proposed from this source.
            {refused.length > 0 && " Everything the model returned was refused — see below."}
          </p>
        ) : (
          <ul className="flex flex-col gap-3.5 px-6 py-4.5">
            {items.map((item) => (
              <li key={item.id}>
                <ItemCard
                  changesetId={changeset.id}
                  item={item}
                  description={describeItem(item, targets, itemsBySortOrder)}
                  decidable={changeset.status === "proposed"}
                />
              </li>
            ))}
          </ul>
        )}

        <Refusals refused={refused} />

        <div className="flex-1" />

        <footer className="border-rule bg-panel flex flex-wrap items-center gap-x-4 gap-y-2 border-t px-6 py-4">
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
              approved={counts.approved}
              undecided={counts.undecided}
            />
          ) : changeset.status === "applied" ? (
            /*
              This said "each one keeps a reference back to the source it came from" until PR #49's
              review, which is true of a create and false of an edit: `apply_changeset` deliberately
              does not touch `source_id` on an update, and this PR's own assertion in
              `constraints.sql` proves it. A changeset of pure edits drew that sentence with none of
              its items carrying a source reference.
            */
            <p className="text-green text-13 max-w-150 text-pretty">
              Written to the tour. Every approved item above is a record now; the ones that created
              something keep a reference back to the source it came from.
            </p>
          ) : null}
        </footer>
      </main>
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
 * guarantees exactly that — and a PDF is the third case, which has an object this screen cannot draw
 * and offers in a tab instead until M2-09.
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
    <aside className="border-rule bg-card flex shrink-0 flex-col border-b lg:w-112 lg:border-r lg:border-b-0">
      <div className="border-rule flex items-center gap-2.5 border-b px-5 py-4">
        <h2 className="font-label text-blue text-13 tracking-22 font-bold uppercase">Source</h2>
        <div className="flex-1" />
        <PastedAt at={source.created_at} />
      </div>

      <div className="flex flex-col gap-3.5 px-5 py-4.5">
        <div className="flex items-center gap-2">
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
            — showing it in here is not built yet (M2-09).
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
}: {
  changesetId: string;
  item: ReviewItem;
  description: ItemDescription;
  decidable: boolean;
}) {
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
        <div className="flex-1" />
        <ItemDecision
          changesetId={changesetId}
          itemId={item.id}
          status={item.status}
          decidable={decidable}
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
            <span className="font-label text-dim text-12 tracking-14 w-34 shrink-0 uppercase">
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
            <span
              className={cn(
                "text-ink text-15 font-semibold",
                field.after.mono && "font-mono",
                field.after.unresolved && "text-unresolved font-normal",
              )}
            >
              {field.after.text}
            </span>
          </div>
        ))}

        {description.fields.length === 0 && (
          <p className="text-dim text-14">This proposes no fields.</p>
        )}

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

/** `starts_at_local` → `starts at`. See the note at the call site for why this is not a table. */
function columnLabel(column: string): string {
  return column
    .replace(/_local$/, "")
    .replace(/_id$/, "")
    .replaceAll("_", " ");
}
