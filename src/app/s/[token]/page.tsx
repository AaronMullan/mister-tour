import type { Metadata } from "next";

import { DayTypeChip } from "@/components/day-type-chip";
import { createShareLinkSupabaseClient } from "@/lib/supabase/share";
import {
  dayAndMonthLabel,
  fullDateLabel,
  parseCalendarDate,
  weekdayFullLabel,
  zoneAbbreviation,
} from "@/lib/tour/dates";
import { placeDetailOf, titleOf } from "@/lib/tour/day-list";
import { kindOf } from "@/lib/tour/kind";
import { joinParts, scheduleRows } from "@/lib/tour/day-sheet";
import {
  SHARE_SHEET_COLUMNS,
  type ShareDay,
  expiryLabel,
  shareContactsOf,
  updatedStampOf,
} from "@/lib/tour/share-link";

import { LockIcon } from "../../icons";
import { Schedule } from "../../day/[id]/schedule";
import { Contact, MapLink, Section, SectionHeading } from "../../day/[id]/sections";

/**
 * The Share Link view (M1c-08) — `design/ShareLink.dc.html`, and the only screen in the app read by
 * somebody with no account.
 *
 * **The query names no Day.** It selects from `day` with no `.eq("id", …)` at all, because
 * `day_select_share_link` (M1a-04) already restricts `anon` to the single Day the presented token
 * grants — so "the Day this link is for" is a question the policy has already answered and there is
 * nothing here to get wrong. Putting an id in the URL beside the token would create a second source
 * of truth and a mismatch to handle; leaving it out means the URL carries exactly one secret and the
 * database decides what it opens.
 *
 * **Expired, revoked, never-existed and mistyped are one answer, deliberately.** All four come back
 * as zero rows, because `private.share_link_day_id()` folds expiry and revocation into the same
 * lookup as the hash. So this screen cannot tell a promoter *why* their link is dead, and must not
 * try: distinguishing "expired" from "no such link" would confirm to anybody rattling the door that
 * a given token was once real. What it can do is say what to do next, which is ask for a new one.
 *
 * It is `anon` on the wire, through `createShareLinkSupabaseClient` rather than the server client —
 * so a promoter who happens to have a Mister Tour session in the same browser still gets exactly the
 * link's Day and not their own view of it. That file says why.
 *
 * **Not cached anywhere.** `src/proxy.ts` marks this route `no-store` and `public/sw.js` skips it,
 * both for the same reason: expiry and revocation are checked on every request, which is the whole
 * of M1a-04's argument for a token in a table rather than a signed JWT. A stored copy is a link that
 * cannot be revoked.
 */
export const metadata: Metadata = {
  title: "Shared day sheet · Mister Tour",
  /*
   * The URL is the credential. Nothing should be crawling one, and a page that carries one has no
   * business in an index either way — the same call the sign-in callback makes.
   */
  robots: { index: false, follow: false },
};

export default async function ShareLinkPage({ params }: PageProps<"/s/[token]">) {
  const { token } = await params;
  const supabase = createShareLinkSupabaseClient(token);

  /*
   * Two round trips rather than one, and the second is not an embed because it cannot be: `anon`
   * has no select on `share_link` and must never have one — the lookup lives inside a `security
   * definer` function precisely so a holder cannot read the table and enumerate tokens (M1a-04).
   * So the expiry arrives as an RPC. It is fetched alongside rather than after, because neither
   * answer depends on the other and a promoter on a venue's wifi pays for every serial request.
   */
  const [sheet, expiry] = await Promise.all([
    supabase.from("day").select(SHARE_SHEET_COLUMNS).maybeSingle(),
    supabase.rpc("share_link_expires_at"),
  ]);

  if (sheet.error || !sheet.data) {
    /*
     * An error here is not the same as no rows, and both land on the same screen. A dead token is
     * zero rows; an error is a transport or schema fault — including the one this migration makes
     * possible, a column asked for that `anon` was not granted, which arrives as
     * `42501 permission denied for table day`. That is a developer's bug and it is logged loudly,
     * but there is nothing useful to say to the promoter about either, and saying "something went
     * wrong" where the honest advice is "ask for a fresh link" would send them the wrong way.
     */
    if (sheet.error) {
      console.error("[share link] could not read the day", sheet.error.code, sheet.error.message);
    }

    return <LinkNotLive />;
  }

  const day: ShareDay = sheet.data;

  const date = parseCalendarDate(day.date);
  const zone = date ? zoneAbbreviation(day.timezone, date) : null;
  const rows = scheduleRows(day);
  const contacts = shareContactsOf(day);
  /*
   * `Juniper Ridge Memorial Library, Big Sur · PDT`, which is the artboard's own punctuation — a
   * comma between the room and the town because they are one address, and the app's ` · ` before the
   * zone because that is a different kind of fact. The signed-in sheet splits the same three parts
   * across two lines (a bold venue over a dim city); this artboard puts them on one, under the Act's
   * name, so they are joined here instead of stacked.
   */
  const placeLine = joinParts([joinParts([titleOf(day), placeDetailOf(day)], ", "), zone]);
  const address = day.venue?.address?.trim() || null;
  const kind = kindOf(day.tour);
  /*
   * The line under the date names who the day is for. On a tour that is the Act. A trip has no Act
   * (ADR 0009), so it names the trip instead, which is what a house-sitter sent this link needs in
   * order to know which family's week they are looking at (M3-23).
   */
  const forWhom = (kind === "trip" ? day.tour?.name?.trim() : day.tour?.act?.name?.trim()) || null;
  const updated = updatedStampOf(day);
  /*
   * In the Day's zone through the same helper the admin's list uses, which is a correction: this
   * formatted in UTC and the editor formatted in the reader's browser zone, so one link's expiry
   * read as two different dates depending on which end of it you were standing at.
   *
   * A failed RPC is logged rather than swallowed. It cannot take the sheet down — the schedule is
   * why anybody opened this — but an expiry that silently stops rendering is a change nobody would
   * notice, and this is the one call on the page whose failure mode is invisible.
   */
  if (expiry.error) {
    console.error(
      "[share link] could not read the expiry",
      expiry.error.code,
      expiry.error.message,
    );
  }

  const expires = typeof expiry.data === "string" ? expiryLabel(day.timezone, expiry.data) : null;

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col">
      {/*
        The bar the artboard puts above everything: what this page is, and when it stops being it.
        Both halves are load-bearing for a reader with no account — they did not sign in, they were
        sent a URL, and the first question is what they are looking at.
      */}
      <div className="bg-selected border-rule px-gutter flex items-center gap-2.5 border-b py-2.5">
        <LockIcon size={16} className="text-green shrink-0" />
        <p className="text-ink-soft text-13">
          Shared day sheet
          {expires && (
            <>
              {" · "}
              <span>expires {expires}</span>
            </>
          )}
        </p>
      </div>

      <header className="bg-panel border-blue px-gutter border-b-2 pt-4.5 pb-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <span className="font-label text-dim text-13 tracking-20 uppercase">
              {date ? weekdayFullLabel(date) : ""}
            </span>
            {/*
             * The whole date for anything reading the page aloud, because "2 SEP" beside a weekday
             * is a fragment — the same call `src/app/day/[id]/page.tsx` and `src/app/day-row.tsx`
             * both make, and made the same way rather than left to `dateTime`.
             */}
            <h1 className="font-label text-40 leading-flush font-bold uppercase">
              <span className="sr-only">{date ? fullDateLabel(date) : day.date}</span>
              <span aria-hidden>{date ? dayAndMonthLabel(date) : day.date}</span>
            </h1>
          </div>
          <DayTypeChip dayType={day.day_type} kind={kind} />
        </div>

        <div className="mt-3 flex flex-col gap-0.75">
          {/*
           * The Act's name is the headline here where the signed-in sheet leads with the venue, and
           * that is the artboard's own order: a promoter opening this already knows which room they
           * work in and wants to know who is playing it. `titleOf` then names the place on the line
           * below, so the two screens still agree about what this Day is called.
           */}
          {forWhom && <p className="text-17 font-semibold">{forWhom}</p>}
          {placeLine && <p className="text-dim text-14">{placeLine}</p>}
        </div>
      </header>

      <section aria-labelledby="schedule-heading" className="flex flex-col">
        <SectionHeading id="schedule-heading" label="Schedule" />
        {rows.length === 0 ? (
          /*
           * A share of a Day with no schedule is a real thing to send — an admin confirming a hold,
           * or a sheet built ahead of the advance. The empty state says whose move it is rather than
           * leaving a promoter to wonder whether the page is broken, which is the same call the
           * signed-in sheet makes with a different audience in mind.
           */
          <p className="text-dim px-gutter text-15 pt-1 pb-4 text-pretty">
            No times on this day yet. They will appear here as{" "}
            {kind === "trip" ? "plans come" : "the advance comes"} together — this page shows
            whatever is current each time you open it.
          </p>
        ) : (
          /*
           * `viewedAt={null}`, so no row is ever marked UPDATED here, and that is a statement
           * rather than a default. Changed-since-last-viewed is per Person (M1c-09) and a Share
           * Link holder is not one — the whole point of the token is that it carries no identity
           * (M1a-04). There is nothing to compare against, and the footer's `updated` stamp is the
           * freshness signal this page has instead.
           */
          <Schedule viewedAt={null} rows={rows} />
        )}
      </section>

      {/*
        VENUE holds the address and, where there is one, the contact — which is where
        `design/ShareLink.dc.html` draws it, and the opposite of the call M1c-04 made for the
        signed-in sheet. The difference is what else is in the block. On the Day Sheet, VENUE holds
        the venue's *own* people (M1c-07), so a tour manager filed beside them reads as venue staff;
        here there are none — `venue_person` has no `anon` grant and this task decided it should not,
        because this artboard draws no PRODUCTION line — so the only thing under the heading is the
        room's address and the number to ring about the show in it.

        With no venue at all, which is three of the eight Days on the seeded tour, that argument
        stops applying and the contact gets its own heading below. A VENUE rule over nothing but a
        phone number would be the misread M1c-04 was guarding against, arriving by a different door.
      */}
      {address ? (
        <Section label="Venue">
          <p className="text-15 text-pretty">
            <MapLink address={address} />
          </p>
          {contacts.map((contact) => (
            <Contact key={contact.id} contact={contact} />
          ))}
        </Section>
      ) : (
        contacts.length > 0 && (
          <Section label="Contact">
            {contacts.map((contact) => (
              <Contact key={contact.id} contact={contact} />
            ))}
          </Section>
        )
      )}

      {/*
        The footer, and `updated` is the most load-bearing word on the page — see `updatedStampOf`.
        `mt-auto` puts it at the bottom of a short sheet the way the artboard's flex spacer does; it
        is not sticky, unlike the signed-in sheet's action bar, because there is nothing here to
        press and a bar that follows a promoter down a schedule is just less schedule.
      */}
      <footer className="border-rule bg-panel px-gutter mt-auto flex items-center gap-2.5 border-t py-3.5">
        <span className="font-label text-blue text-12 tracking-22 font-bold uppercase">
          Mister Tour
        </span>
        <span className="grow" />
        {updated && <span className="text-dim text-12 font-mono">updated {updated}</span>}
      </footer>
    </main>
  );
}

/**
 * Expired, revoked, mistyped or never real — one screen for all four, on purpose. See the note on
 * the page above for why it does not say which.
 *
 * It is a 200 rather than a `notFound()`, and that is a deliberate departure from how `/day/[id]`
 * answers the same shape of question. That route serves people who have an account and a Tour, and
 * a 404 is the right answer to a Day that is not theirs. This one serves somebody who was sent a
 * URL by a tour manager: the useful response is what to do next, in the app's own type, rather than
 * a not-found page that reads as a broken product. Nothing here is crawlable either way — the
 * metadata above says so for every render of this route.
 */
function LinkNotLive() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col">
      <div className="bg-selected border-rule px-gutter flex items-center gap-2.5 border-b py-2.5">
        <LockIcon size={16} className="text-dim shrink-0" />
        <p className="text-ink-soft text-13">Shared day sheet</p>
      </div>

      <div className="px-gutter flex flex-1 flex-col justify-center gap-5 py-12">
        <h1 className="font-label text-34 tracking-4 font-bold uppercase">
          This link is no longer live
        </h1>
        <p className="text-dim text-15 text-pretty">
          Shared day sheets expire, and whoever sent this one can also withdraw it. Ask them for a
          fresh link and it will open here.
        </p>
      </div>
    </main>
  );
}
