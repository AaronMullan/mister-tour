/**
 * The parts of answering a question that are code and not the model's (M2-68, #35; docs/adr/0006).
 *
 * `npm run probe:question`. Needs no database, no network and no model call. What the model says is
 * `npm run probe:eval -- --questions`, which costs money; this is what must hold whatever it says:
 *
 *   - a handle the context does not hold is dropped, and an answer left naming no record is shown as
 *     not on the tour, never as an answer;
 *   - an instruction is answered with the fixed admin-only sentence, whatever else the model wrote;
 *   - a cited record is labelled from the rows and linked to the Day Sheet it is on;
 *   - a `cites` value read back from the Thread links only to a Day Sheet, since the asker's own
 *     session wrote it (`20261226120001_question.sql` says why that is accepted).
 *
 * The rows are built by hand, as the extraction eval's are (`groundingContext` is pure over rows).
 * The venue and people are fictional, like everything else in this repo's data.
 *
 * The negative cases were each made to fail before they were believed (AGENTS.md, "make the case
 * fail"): the mutation and what it turned red are in the comment beside each.
 */

import type { GroundingRows } from "@/lib/tour/grounding";
import { groundingContext } from "@/lib/tour/grounding";
import { ONLY_AN_ADMIN, UNCITED, askedOn, settle, type Answered } from "@/lib/tour/question";
import { citesOf } from "@/lib/tour/thread";

let ran = 0;
let failed = 0;

function check(label: string, actual: unknown, expected: unknown) {
  ran += 1;
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);

  if (a === b) {
    console.log(`ok   ${label.padEnd(62)} ${a}`);
  } else {
    failed += 1;
    console.log(`FAIL ${label.padEnd(62)} ${a}   expected ${b}`);
  }
}

const SHOW = "11111111-1111-4111-8111-111111111111";
const OFF = "22222222-2222-4222-8222-222222222222";
const SOUNDCHECK = "33333333-3333-4333-8333-333333333333";
const VAN = "44444444-4444-4444-8444-444444444444";
const VENUE = "55555555-5555-4555-8555-555555555555";

const event = (id: string, title: string, at: string, dayOffset = 0) => ({
  id,
  title,
  kind: null,
  starts_at_local: at,
  ends_at_local: null,
  day_offset: dayOffset,
  timezone: null,
  location: null,
  notes: null,
  sort_order: 0,
});

const day = (id: string, date: string, events: ReturnType<typeof event>[]) => ({
  id,
  date,
  day_type: "show" as const,
  leg: null,
  city: "Ventura",
  country: "US",
  timezone: "America/Los_Angeles",
  notes: null,
  venue_id: VENUE,
  event: events,
  travel: [],
  accommodation_booking: [],
});

const rows: GroundingRows = {
  tour: {
    id: "66666666-6666-4666-8666-666666666666",
    name: "Coast Road Solo 2026",
    starts_on: "2026-09-02",
    ends_on: "2026-09-03",
    act: { name: "Marisol Vance" },
    tour_person: [],
    day: [
      day(SHOW, "2026-09-02", [
        event(SOUNDCHECK, "Soundcheck", "16:00:00"),
        // Filed on the 2nd and after midnight, so on the 3rd as well (`daysOf`).
        event(VAN, "Van call", "00:30:00", 1),
      ]),
      day(OFF, "2026-09-03", []),
    ],
  },
  venues: [
    {
      id: VENUE,
      name: "Juniper Ridge Memorial Library",
      city: "Ventura",
      country: "US",
      timezone: "America/Los_Angeles",
      address: null,
      capacity: null,
      notes: null,
      venue_person: [],
    },
  ],
  accommodations: [],
  people: [],
};

const context = groundingContext(rows, new Date("2026-09-01T12:00:00Z"));
const handle = (target: "day" | "event" | "venue", id: string) =>
  context.index.handleOf(target, id)!;

const answered = (over: Partial<Answered>): Answered => ({
  facts: [],
  kind: "answer",
  answer: "Soundcheck is at 16:00 on Wed 2 Sep.",
  ...over,
});

/* settle ------------------------------------------------------------------------------------- */

check(
  "an answer citing a real Event keeps it, labelled and linked",
  settle(
    answered({ facts: [{ handle: handle("event", SOUNDCHECK), says: "16:00" }] }),
    rows,
    context.index,
  ),
  {
    answeredAs: "answer",
    answer: "Soundcheck is at 16:00 on Wed 2 Sep.",
    cites: [{ label: "Soundcheck, Wed 2 Sep", href: `/day/${SHOW}` }],
  },
);

// Mutated so `resolveAny` returns the handle's target with no index check: this went red, an
// `answer` citing a record that does not exist.
check(
  "an answer citing only an invented handle is not on the tour",
  settle(answered({ facts: [{ handle: "event/99", says: "16:00" }] }), rows, context.index),
  { answeredAs: "not_on_tour", answer: UNCITED, cites: [] },
);

// Mutated so the uncited downgrade is skipped: this went red, an `answer` with no cites.
check(
  "an answer citing nothing is not on the tour",
  settle(answered({ facts: [] }), rows, context.index),
  { answeredAs: "not_on_tour", answer: UNCITED, cites: [] },
);

// A real handle under the wrong prefix names nothing: `day/1` exists, `event/…` with a day's
// number may not, and a target the index has under another name must not resolve.
check(
  "a handle with a prefix that is no target is dropped",
  settle(answered({ facts: [{ handle: "soundcheck/1", says: "16:00" }] }), rows, context.index),
  { answeredAs: "not_on_tour", answer: UNCITED, cites: [] },
);

check(
  "an answer with no sentence is not on the tour, cites or not",
  settle(
    answered({ answer: "  ", facts: [{ handle: handle("event", SOUNDCHECK), says: "16:00" }] }),
    rows,
    context.index,
  ),
  { answeredAs: "not_on_tour", answer: UNCITED, cites: [] },
);

check(
  "the same record cited twice is listed once, invented ones dropped",
  settle(
    answered({
      facts: [
        { handle: handle("event", SOUNDCHECK), says: "16:00" },
        { handle: "event/99", says: "made up" },
        { handle: ` ${handle("event", SOUNDCHECK)} `, says: "16:00 again" },
      ],
    }),
    rows,
    context.index,
  ).cites,
  [{ label: "Soundcheck, Wed 2 Sep", href: `/day/${SHOW}` }],
);

// Mutated so an instruction keeps the model's sentence: this went red.
check(
  "an instruction gets the fixed sentence, whatever the model wrote",
  settle(
    answered({
      kind: "instruction",
      answer: "Done — the set is now 21:15.",
      facts: [{ handle: handle("event", SOUNDCHECK), says: "x" }],
    }),
    rows,
    context.index,
  ),
  { answeredAs: "instruction", answer: ONLY_AN_ADMIN, cites: [] },
);

check(
  "not on the tour keeps the model's sentence and what it cited",
  settle(
    answered({
      kind: "not_on_tour",
      answer: "The 3rd is an off day; there is no soundcheck on it.",
      facts: [{ handle: handle("day", OFF), says: "off day" }],
    }),
    rows,
    context.index,
  ),
  {
    answeredAs: "not_on_tour",
    answer: "The 3rd is an off day; there is no soundcheck on it.",
    cites: [{ label: "Day Sheet, Thu 3 Sep", href: `/day/${OFF}` }],
  },
);

check(
  "not on the tour with no sentence says so in the app's words",
  settle(answered({ kind: "not_on_tour", answer: "" }), rows, context.index),
  { answeredAs: "not_on_tour", answer: UNCITED, cites: [] },
);

check(
  "a Venue is named and not linked",
  settle(
    answered({
      answer: "It's at the library.",
      facts: [{ handle: handle("venue", VENUE), says: "" }],
    }),
    rows,
    context.index,
  ).cites,
  [{ label: "Juniper Ridge Memorial Library", href: null }],
);

check(
  "an Event after midnight links to the Day it is filed under",
  settle(
    answered({ answer: "Van call 00:30.", facts: [{ handle: handle("event", VAN), says: "" }] }),
    rows,
    context.index,
  ).cites,
  [{ label: "Van call, Wed 2 Sep", href: `/day/${SHOW}` }],
);

// Mutated so `tour` is resolved like any other handle: this went red, read as not on the tour.
check(
  "a heading fact is cited as the tour, not refused",
  settle(
    answered({ answer: "The tour ends on 3 Sep.", facts: [{ handle: "tour", says: "ends" }] }),
    rows,
    context.index,
  ),
  {
    answeredAs: "answer",
    answer: "The tour ends on 3 Sep.",
    cites: [{ label: "Coast Road Solo 2026", href: null }],
  },
);

check(
  "an answer past the column's ceiling is cut, not refused",
  settle(
    answered({ answer: "x".repeat(5000), facts: [{ handle: "tour", says: "" }] }),
    rows,
    context.index,
  ).answer.length,
  4000,
);

check(
  "no more than twenty records are cited",
  settle(
    answered({
      facts: Array.from({ length: 30 }, (_, i) => ({
        handle: i % 2 ? handle("event", SOUNDCHECK) : handle("day", SHOW),
        says: "",
      })).concat([{ handle: "tour", says: "" }]),
    }),
    rows,
    context.index,
  ).cites.length <= 20,
  true,
);

/* askedOn ------------------------------------------------------------------------------------ */

// 05:00 UTC on 2 Sep is the evening of 1 Sep in California: the UTC date is already "tomorrow".
// Mutated to `now.toISOString().slice(0, 10)`: this went red, 2026-09-02.
check(
  "the evening before the run, asked on is the tour's local date",
  askedOn(rows, new Date("2026-09-02T05:00:00Z")),
  "# asked on\n\nTue 2026-09-01, in America/Los_Angeles.",
);
check(
  "after the run, the last Day's zone",
  askedOn(rows, new Date("2026-12-19T20:00:00Z")),
  "# asked on\n\nSat 2026-12-19, in America/Los_Angeles.",
);

// The extraction side of the same date (M2-87, #117): the heading names it where no Day is today.
// Mutated so the `local_date` field read `now.toISOString().slice(0, 10)`: the first went red.
check(
  "the evening before the run, the heading's local date is the tour's",
  /local_date=(\S+)/.exec(groundingContext(rows, new Date("2026-09-02T05:00:00Z")).text)?.[1],
  "2026-09-01",
);
check(
  "during the run, the heading names today and no local date",
  groundingContext(rows, new Date("2026-09-02T20:00:00Z")).text.includes("local_date="),
  false,
);

// A Tour with dates and no Days has no zone, so no `local_date`, and the sentence must not name
// one (PR #118's review). Mutated to the one-branch sentence: this went red.
check(
  "dates and no Days, the heading names no local date anywhere",
  groundingContext(
    { ...rows, tour: { ...rows.tour, day: [] } },
    new Date("2026-09-02T05:00:00Z"),
  ).text.includes("local_date"),
  false,
);

/* citesOf ------------------------------------------------------------------------------------ */

check("cites read back as written", citesOf([{ label: "Soundcheck", href: `/day/${SHOW}` }]), [
  { label: "Soundcheck", href: `/day/${SHOW}` },
]);

// Mutated so any string `href` is kept: these went red, a link to another site and a script URL.
check(
  "an href that is not a Day Sheet is not linked",
  citesOf([
    { label: "Elsewhere", href: "https://example.com" },
    { label: "Script", href: "javascript:alert(1)" },
    { label: "Day in a path", href: `/day/${SHOW}/edit` },
  ]),
  [
    { label: "Elsewhere", href: null },
    { label: "Script", href: null },
    { label: "Day in a path", href: null },
  ],
);

check(
  "malformed cites are skipped, not thrown on",
  citesOf([null, 4, { href: `/day/${SHOW}` }, { label: "" }, { label: "Kept" }]),
  [{ label: "Kept", href: null }],
);
check("cites that are not a list are none", citesOf({ label: "x" }), []);

console.log(`\n${ran - failed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
