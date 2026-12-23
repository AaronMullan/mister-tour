import { type ReactNode, useId } from "react";

import { SectionRule } from "@/components/section-rule";
import type { SheetContact } from "@/lib/tour/day-sheet";

/**
 * The blocks under the schedule — venue, travel, hotel (M1c-04).
 *
 * A section renders only when it has something in it, and that is the whole of the visibility
 * story on this screen. A staff-only booking a member may not read does not arrive at all
 * (docs/adr/0002), so the reader gets a sheet with no HOTEL section rather than a HOTEL section
 * saying "hidden" — which is the point of enforcing visibility on whole records: there is no
 * redacted middle state to draw, and nothing here has to know how to draw one.
 *
 * The consequence to be honest about: absent and unbooked look identical. That is intended. A
 * placeholder distinguishing them would tell a promoter that a hotel exists and they may not see
 * it, which is most of what they wanted to know.
 */

export function Section({
  label,
  badge,
  children,
}: {
  label: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  const headingId = useId();

  return (
    <section aria-labelledby={headingId}>
      <SectionHeading id={headingId} label={label} badge={badge} />
      <div className="px-gutter flex flex-col gap-1.5 pt-1 pb-3">{children}</div>
    </section>
  );
}

/**
 * The heading on its own, for the schedule — whose rows are full-bleed. The artboard stripes
 * alternate rows edge to edge and bands the set time the same way, so they cannot sit inside the
 * gutter padding every other section's body carries.
 *
 * `role="heading"` because `SectionRule` is a `div` and a `span`, which is loose text in reading
 * order and invisible to heading navigation. The Day Sheet is the longest screen in the app and
 * has exactly one real heading — the date — so without this there is no way to move between
 * SCHEDULE, VENUE, CONTACTS, TRAVEL and HOTEL at all. `src/app/page.tsx` does the same thing to
 * its leg headings for the same reason; this screen needed it more and had it less.
 *
 * The badge is deliberately outside the heading: STAFF ONLY is a property of the section's
 * contents, and folding it into the accessible name makes the heading read "Hotel staff only".
 */
export function SectionHeading({
  id,
  label,
  badge,
}: {
  id?: string;
  label: string;
  badge?: ReactNode;
}) {
  return (
    <div className="px-gutter pt-5 pb-2">
      <SectionRule label={label} headingId={id}>
        {badge}
      </SectionRule>
    </div>
  );
}

/**
 * The blue UPDATED chip: this row moved since the reader last opened the Day (M1c-09).
 *
 * The same outline shape as `UnresolvedChip` and a different role, which is the distinction the
 * palette is built on: amber means a human still has to decide something, blue means the app is
 * telling you where to look. Beside the row's own words rather than as a colour on the row,
 * because two of the three schedule rows are already banded orange and a fourth background would
 * be a hue the system does not have.
 *
 * The `sr-only` prefix is the whole sentence for a reader who cannot see it sitting under a band
 * that already said it once: "Updated" alone, announced mid-row, is a word with no subject.
 *
 * Hidden in print for the same reason the band is (M1c-06) — a printed sheet has no reader for
 * "since you last looked" to be about.
 */
export function ChangedChip() {
  return (
    <span className="font-label text-blue border-blue text-11 tracking-14 border px-1.25 uppercase print:hidden">
      <span className="sr-only">Changed since you last read this — </span>
      Updated
    </span>
  );
}

/**
 * `PRODUCTION  Dana Whitfield · +1 831 555 0147` — a labelled line under the venue.
 *
 * The label column is the artboard's 78px, and a longer label wraps inside it rather than pushing
 * the value out of alignment: "TOUR MANAGER" is a real role and four characters wider than the
 * longest label the artboard drew.
 */
export function LabelledLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-2.5">
      <span className="font-label text-dim text-13 tracking-14 w-19.5 shrink-0 uppercase">
        {label}
      </span>
      <span className="text-15 min-w-0 text-pretty">{children}</span>
    </div>
  );
}

/**
 * A contact, with the number as a `tel:` link — the artboard draws it as one, and the reader is
 * holding a phone in a car park.
 *
 * `person.phone` is free text somebody typed, so the visible text is left exactly as they typed it
 * and only the `href` is normalised.
 */
export function Contact({ contact }: { contact: SheetContact }) {
  return (
    <LabelledLine label={contact.label}>
      {contact.name}
      {contact.phone && (
        <>
          {" · "}
          <a href={`tel:${telHref(contact.phone)}`} className="whitespace-nowrap">
            {contact.phone}
          </a>
        </>
      )}
    </LabelledLine>
  );
}

/**
 * An address as a link to a map (M3-15) — at a load-in it is the most useful link on the page, and
 * it sat beside `tel:` numbers as plain text.
 *
 * **`maps.apple.com`, because it is the one URL that opens on every device without asking which.**
 * On an iPhone or a Mac it opens Maps; anywhere else Apple serves its web map. Measured with curl on
 * 2026-12-22: an Android Chrome and a Windows Chrome user agent were each answered `301` to
 * `maps.apple.com/search?query=…`, a page titled "Search - Apple Maps". `geo:` was the other
 * candidate and is the neutral one on paper, but it is an Android scheme and Safari has no handler
 * for it (UNVERIFIED: not driven on a device). What this costs: an Android reader gets Apple's web
 * map rather than the Google Maps app (UNVERIFIED as well). Swapping provider is this one line.
 *
 * No class of its own, like `Contact`'s `tel:` link: both take the blue every `a` gets in
 * `globals.css` (read on `next dev`: `rgb(127, 163, 192)` on each, over `ink` body text). The visible
 * text is left as typed, as the phone number is.
 */
export function MapLink({ address }: { address: string }) {
  return <a href={`https://maps.apple.com/?q=${encodeURIComponent(address)}`}>{address}</a>;
}

/**
 * The dialable part of a typed-in phone number.
 *
 * **An extension is cut off rather than folded in**, which is the whole reason this is not one
 * `replace`. Stripping every non-digit turns "(831) 555-0147 x2" into `tel:83155501472` — an
 * eleven-digit number that dials nothing, from a link whose visible text is perfectly correct. So
 * the string is cut at the first extension marker and the main number is what gets dialled; the
 * extension stays on screen for the human to key in, which is what they would have to do anyway.
 *
 * `;ext=` is the RFC 3966 way to carry it and is not used here: support across diallers is uneven,
 * and a number that silently fails to connect is worse than one that connects and waits.
 */
function telHref(phone: string) {
  const [dialable] = phone.split(/\s*(?:x|ext\.?|extension|,|;)\s*\d/i);
  const digits = dialable.replace(/\D/g, "");

  return dialable.trimStart().startsWith("+") ? `+${digits}` : digits;
}
