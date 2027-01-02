/**
 * How the Day Sheet files a Travel leg under the people on it — asserted rather than claimed
 * (M2-41).
 *
 * **The rule that needs a check is the one that is cheapest to get wrong: a leg belongs to a SET of
 * people and therefore has exactly one home.** The obvious implementation files each leg under every
 * person on it, which is a two-line change from this one and prints the van twice on any Day two
 * people share it — the exact shape the request that raised M2-41 asked to avoid. Nothing about the
 * screen would look broken; there would simply be a second van. `everyLegDrawnOnce` below is that
 * property, and it is the reason this file exists at all.
 *
 * Three more rules ride along, each of which is a sentence in `day-sheet.ts` that would otherwise be
 * only a sentence. The housekeeping buckets sort last however early their legs depart. A bucket is
 * labelled unless it is the only group on the Day, so a Day with no assignments — most Days on the
 * real tour, a fortnight after M2-22 shipped the capability — keeps one bare group and grows no
 * heading it has no answer for. And a seat is prefixed with its owner's name only where the heading
 * names more than one person.
 *
 * **The block's TYPOGRAPHY changed on every Day and its STRUCTURE did not**, which is worth stating
 * because three places here and in `day-sheet.ts` claimed an unassigned Day rendered "exactly as it
 * did before". The re-weighting is the point of the task; what is preserved is that nothing sprouts
 * a heading.
 *
 * `npm run probe:travel`. Needs no database, no network and no model call: `travelGroups` is a pure
 * function of a `SheetDay`, and the fixtures below are real ones rather than a cast.
 */
import type { SheetDay, SheetTravel, TravelGroup } from "@/lib/tour/day-sheet";
import { travelGroups } from "@/lib/tour/day-sheet";

let failed = 0;
let ran = 0;

function check(label: string, actual: unknown, expected: unknown) {
  ran += 1;
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  const ok = a === b;

  if (!ok) {
    failed += 1;
  }

  console.log(`${ok ? "ok  " : "FAIL"} ${label.padEnd(52)} ${a}${ok ? "" : `   expected ${b}`}`);
}

/* Fixtures ------------------------------------------------------------------------------------ */

let nextId = 0;

/**
 * One Person id per name, held across fixtures.
 *
 * **The junction row's id is deliberately NOT the Person's here**, and that is the whole point of
 * this map: `travel_person.id` is a fresh uuid per assignment, so a probe that mints one id per
 * rider cannot tell the two apart and will pass against an implementation keyed on the wrong one.
 * That is exactly what happened — see the merge section below.
 */
const personIds = new Map<string, string>();

/*
 * A stable id for a name, whether or not that name has ever been a rider.
 *
 * `rider()` used to be the only thing that filled this map, so a roster member who never boarded a
 * leg got `undefined` for `person_id` — measured by PR #80's review against the checked-in
 * `withAct` fixture, whose roster read `["p-rae-okafor", "p-marisol-vance", null]`. Harmless for
 * what those cases assert, and not harmless in general: two such names collapse to one entry in the
 * `Set` that `Everyone` is measured against, in the fixture whose job is pinning exactly that.
 */
function personId(full_name: string): string {
  if (!personIds.has(full_name)) {
    personIds.set(full_name, `p-${full_name.toLowerCase().replace(/\W+/g, "-")}`);
  }

  return personIds.get(full_name)!;
}

/** A rider on a leg. `seat` is the free-text column — a seat number, `driver`, or nothing. */
function rider(full_name: string, seat: string | null = null) {
  nextId += 1;

  if (!personIds.has(full_name)) {
    personIds.set(full_name, `p-${full_name.toLowerCase().replace(/\W+/g, "-")}`);
  }

  return {
    // The junction row, unique per assignment — a different value on every leg.
    id: `r${nextId}`,
    person_id: personIds.get(full_name)!,
    seat,
    person: { id: personIds.get(full_name)!, full_name },
  };
}

function leg(
  id: string,
  depart_at_local: string | null,
  people: SheetTravel["travel_person"],
  over: Partial<SheetTravel> = {},
): SheetTravel {
  return {
    id,
    mode: "flight",
    reference: "AS 1129",
    carrier: "Alaska",
    origin: "PDX",
    destination: "LAX",
    depart_at_local,
    depart_timezone: null,
    arrive_at_local: null,
    arrive_day_offset: 0,
    arrive_timezone: null,
    notes: null,
    visibility: "tour",
    updated_at: "2026-08-31T00:00:00Z",
    travel_person: people,
    ...over,
  };
}

/**
 * A real `SheetDay`, so the probe measures the checked-in function rather than a copy of it.
 *
 * `roster` is who is on the Tour, which is what `Everyone` is measured against. Empty by default,
 * because a Day Sheet whose `tour` embed did not come back must never claim to know the party.
 */
function dayWith(travel: SheetTravel[], roster: string[] = [], acts: string[] = []): SheetDay {
  return {
    id: "d1",
    date: "2026-08-31",
    day_type: "travel",
    leg: null,
    city: null,
    timezone: "America/Los_Angeles",
    updated_at: "2026-08-31T00:00:00Z",
    notes: null,
    venue: null,
    tour:
      roster.length > 0
        ? {
            id: "t1",
            kind: "touring",
            name: "Coast Road Solo 2026",
            tour_person: roster.map((full_name) => ({
              id: `tp-${full_name}`,
              person_id: personId(full_name),
              role: acts.includes(full_name) ? "artist" : null,
              access: "member",
              person: { id: personId(full_name), full_name, phone: null },
            })),
          }
        : null,
    event: [],
    travel,
    accommodation_booking: [],
  };
}

const headings = (groups: TravelGroup[]) => groups.map((group) => group.heading?.text ?? null);
const kinds = (groups: TravelGroup[]) => groups.map((group) => group.heading?.kind ?? null);
const legIds = (groups: TravelGroup[]) => groups.flatMap((g) => g.legs.map((l) => l.id));

/* Nothing assigned, which is most Days ---------------------------------------------------------- */

const bare = travelGroups(dayWith([leg("a", "08:00", []), leg("b", "11:40", [])]));

check("no assignments — one group", bare.length, 1);
check("no assignments — no heading", bare[0]?.heading, null);
check("no assignments — no heading kind", kinds(bare), [null]);
check("no assignments — legs in departure order", legIds(bare), ["a", "b"]);

/* The shape M2-41 was raised about ------------------------------------------------------------- */

const rae = "Rae Okafor";
const casey = "Casey Lindqvist";

const mixed = travelGroups(
  dayWith([
    // Departs first and nobody is on it — so it proves the bucket sorts last rather than earliest.
    leg("unassigned", "06:00", []),
    leg("raes", "08:00", [rider(rae, "12A")]),
    leg("caseys", "09:00", [rider(casey)]),
    leg("shared", "15:00", [rider(casey, "driver"), rider(rae, "4C")], { mode: "drive" }),
  ]),
);

check("grouped by set — group count", mixed.length, 4);
check("grouped by set — headings, bucket last", headings(mixed), [
  rae,
  casey,
  `${casey} · ${rae}`,
  "Not assigned",
]);

/**
 * The property the whole design turns on: four legs in, four legs out. Filing each leg under every
 * person on it passes every other check on this page and fails this one with five.
 */
const everyLegDrawnOnce = legIds(mixed);
check("every leg drawn exactly once", everyLegDrawnOnce.length, 4);
check("no leg lost or duplicated", [...everyLegDrawnOnce].sort(), [
  "caseys",
  "raes",
  "shared",
  "unassigned",
]);

/* The merge itself, which is what "grouped by set" MEANS ----------------------------------------- */

/**
 * **Every check above this line passes against an implementation that never merges anything**, and
 * that is not hypothetical — it is what shipped. `mixed` is four legs with four disjoint sets, so
 * `every leg drawn exactly once → 4` and `group count → 4` are satisfied by any one-leg-one-group
 * mapping, including one keyed on the junction row's id. The probe caught the wrong implementation
 * that was tried and was blind to the one that went out, which is AGENTS.md's PR #47 lesson landing
 * on the other side of the same file.
 *
 * So the property is asserted directly: **fewer groups than legs**. Two legs that share a passenger
 * set are one group; a person on two legs is one heading, which is the sentence the request that
 * raised M2-41 was written in — "Rae Okafor with my flights".
 */
const samePersonTwice = travelGroups(
  dayWith([
    leg("first", "05:07", [rider(rae, "14C")]),
    leg("second", "07:31", [rider(rae, "15C")]),
  ]),
);

check("one person, two legs — one group", samePersonTwice.length, 1);
check("one person, two legs — one heading", headings(samePersonTwice), [rae]);
check("one person, two legs — both legs kept", legIds(samePersonTwice), ["first", "second"]);

const samePairTwice = travelGroups(
  dayWith([
    leg("morning", "05:07", [rider(rae, "14C"), rider(casey, "14D")]),
    leg("evening", "19:00", [rider(casey), rider(rae)]),
  ]),
);

check("same pair, two legs — one group", samePairTwice.length, 1);
check("same pair, two legs — one heading", headings(samePairTwice), [`${casey} · ${rae}`]);
/* The property in general, not the two fixtures above it: no arrangement of legs may produce as
   many groups as legs once any two share a set. */
check(
  "fewer groups than legs",
  [samePersonTwice, samePairTwice].every((groups) => groups.length < 2),
  true,
);

/* Everyone -------------------------------------------------------------------------------------- */

/**
 * `Everyone` rather than three names, when the leg carries the whole touring party — asked for from
 * use, and the roster is `day.tour.tour_person`, which the sheet already reads because CONTACTS
 * renders it.
 *
 * **Set equality, not a count match**, and **never for a group of one**: on a solo tour the single
 * Person is technically the whole roster, and their name is strictly more useful than the word.
 */
const roster = travelGroups(
  dayWith([leg("van", "10:00", [rider(rae, "driver"), rider(casey)])], [rae, casey]),
);
check("whole roster — Everyone", headings(roster), ["Everyone"]);

const partial = travelGroups(
  dayWith([leg("van", "10:00", [rider(rae), rider(casey)])], [rae, casey, "Nina Sokolov"]),
);
check("two of three — the names", headings(partial), [`${casey} · ${rae}`]);

const soloTour = travelGroups(dayWith([leg("a", "08:00", [rider(rae)])], [rae]));
check("solo tour — the name, not Everyone", headings(soloTour), [rae]);

const strangerAboard = travelGroups(
  dayWith([leg("a", "08:00", [rider(rae), rider("Not On This Tour")])], [rae, casey]),
);
check("same size, different set — the names", headings(strangerAboard), [
  `Not On This Tour · ${rae}`,
]);

const noRoster = travelGroups(dayWith([leg("a", "08:00", [rider(rae), rider(casey)])]));
check("no readable roster — the names", headings(noRoster), [`${casey} · ${rae}`]);

/* A rider the reader cannot resolve ------------------------------------------------------------- */

/**
 * **`person` is null when `person_select_colleague` does not admit the rider**, which is reachable
 * rather than theoretical: `travel_person_insert_admin` requires only `can_admin_day` on the parent
 * and does not require the Person be on the Tour, and `/chat` can propose both a `person` and a
 * `travel_person`. So an orphaned rider resolves for nobody, the admin who created them included.
 *
 * **Round two of PR #77 gave these legs a headingless bucket of their own and made things worse.**
 * It was emitted straight after the last named group with no separator — no `h3`, and in the export
 * no separator at all — so the legs read as belonging to the person named above them. That is a
 * stronger false claim than the `Not assigned` it was fixing, not a weaker one. Both buckets carry a
 * label now, and neither label is a claim about people: `Not assigned` says the rows are not there,
 * `Nobody named` says they are there and cannot be read.
 *
 * **A leg is filed under its passenger set only if EVERY rider on it resolves**, which is the other
 * half. One unreadable rider among three meant the heading named a strict subset — a set that is
 * wrong rather than partial — and merged that leg with a genuinely different one.
 */
const ghost = (seat: string | null = null): SheetTravel["travel_person"][number] => ({
  id: `r${++nextId}`,
  person_id: "p-ghost",
  seat,
  /* The embed answers null when `person_select_colleague` does not admit the rider. */
  person: null,
});

const withGhosts = travelGroups(
  dayWith([
    leg("named", "05:00", [rider(rae, "1A")]),
    leg("all-ghosts", "06:00", [ghost("2B")]),
    leg("no-riders", "07:00", []),
    leg("part-ghost", "08:00", [rider(rae, "3C"), ghost()]),
  ]),
);

check("every bucket is labelled beside a name", headings(withGhosts), [
  rae,
  "Not assigned",
  "Nobody named",
]);
check("labels are labels and names are names", kinds(withGhosts), ["people", "label", "label"]);
check("a leg with any ghost is not filed under a name", legIds(withGhosts), [
  "named",
  "no-riders",
  "all-ghosts",
  "part-ghost",
]);
check(
  "a partly-read set never becomes a heading",
  headings(withGhosts).includes(`${rae}`) && withGhosts[0]?.legs.length,
  1,
);

/*
 * **The seat drop is asserted, not described.** A leg the app will not attribute loses its readable
 * riders' seats along with their names — `Rae 3C` renders nowhere, on screen or in the export. That
 * is a policy and a real cost, and until PR #77's third review it lived only in a backlog sentence.
 * M2-43 owns whether it is the right policy; this pins what the code does today.
 */
check("a leg it will not name shows no seats either", withGhosts[2]?.legs[1]?.details, []);

/*
 * Two bucket combinations the cases above do not reach, both named by the third review: no named
 * group with both buckets present, and a named group with `unnamed` but no `""`.
 */
check(
  "both buckets, nothing named — both labelled",
  headings(travelGroups(dayWith([leg("a", "08:00", []), leg("b", "09:00", [ghost()])]))),
  ["Not assigned", "Nobody named"],
);
check(
  "named plus ghosts, no empty bucket",
  headings(travelGroups(dayWith([leg("a", "08:00", [rider(rae)]), leg("b", "09:00", [ghost()])]))),
  [rae, "Nobody named"],
);

/* A name nobody typed ---------------------------------------------------------------------------- */

/**
 * **`person.full_name` is `text not null` with no non-empty CHECK, and `extract.ts` validates it as
 * `z.string().optional()`** — so a model-proposed Person can carry `""`. Every consumer before M2-41
 * went through `joinParts`, which drops a blank, so it was invisible; this task promotes the string
 * to a structural heading, where a blank draws an empty `<h3>` over a hairline rule and a blank in a
 * pair leads with the separator. AGENTS.md's widening rule, landing on the third review.
 *
 * A rider the app cannot name is handled the way a rider it cannot read already is — one rule, not
 * two.
 */
const blank = travelGroups(dayWith([leg("a", "08:00", [rider("   ", "1A"), rider(rae, "1B")])]));
check("a blank name does not become a heading", headings(blank), [null]);

/** The only group on the Day is bare, whichever bucket it is — the common Day keeps its shape. */
check(
  "ghosts alone — no heading",
  headings(travelGroups(dayWith([leg("a", "08:00", [ghost()])]))),
  [null],
);

/* Two people, one name --------------------------------------------------------------------------- */

/**
 * **Sorting ties on the JUNCTION row's id, which differs per leg, so the key differed per leg** —
 * the same confusion the key itself shipped with, surviving in the tiebreak. Two `John Smith`s on
 * two legs came out as two groups both headed `John Smith · John Smith`, which is the exact symptom
 * round two was written to remove. The key sorts ids now, so it cannot depend on the display order.
 */
const twin = (personId: string, seat: string): SheetTravel["travel_person"][number] => ({
  id: `r${++nextId}`,
  person_id: personId,
  seat,
  person: { id: personId, full_name: "John Smith" },
});

const twins = travelGroups(
  dayWith([
    leg("one", "08:00", [twin("p-a", "1A"), twin("p-b", "1B")]),
    leg("two", "09:00", [twin("p-b", "2B"), twin("p-a", "2A")]),
  ]),
);

check("same names, same set — one group", twins.length, 1);
check("…keyed independently of display order", twins[0]?.key, "p-a,p-b");

/* Details, which is where the group's size changes the answer ------------------------------------ */

check("one person — seat carries no name", mixed[0]?.legs[0]?.details, [
  { name: null, detail: "12A" },
]);
check("one person, no seat — nothing to say", mixed[1]?.legs[0]?.details, []);
check("several people — each seat named", mixed[2]?.legs[0]?.details, [
  { name: casey, detail: "driver" },
  { name: rae, detail: "4C" },
]);
check("nobody assigned — nothing to say", mixed[3]?.legs[0]?.details, []);

/* Ordering inside a heading --------------------------------------------------------------------- */

const embedOrder = travelGroups(
  dayWith([leg("x", "08:00", [rider(rae, "1A"), rider(casey, "1B")])]),
);
const reversed = travelGroups(dayWith([leg("x", "08:00", [rider(casey, "1B"), rider(rae, "1A")])]));

check("names sort by name, not by embed order", headings(embedOrder), [`${casey} · ${rae}`]);
check("…and the reversed embed agrees", headings(reversed), headings(embedOrder));
/* Against a literal, not against the other read — two optional chains both landing on `undefined`
   compare equal and assert nothing, which is what this line did until PR #77's review. */
check("…so do the details", reversed[0]?.legs[0]?.details, [
  { name: casey, detail: "1B" },
  { name: rae, detail: "1A" },
]);

/* The bucket is labelled only when something else is --------------------------------------------- */

const onlyUnassigned = travelGroups(dayWith([leg("a", "08:00", [])]));
check("bucket alone is unlabelled", headings(onlyUnassigned), [null]);
check("bucket beside a name is labelled", headings(mixed).at(-1), "Not assigned");

/* Ordering, which groups change the meaning of -------------------------------------------------- */

/**
 * **Grouping by who reorders the sheet, and that is the trade rather than a side effect.** A group
 * takes the position of its earliest leg, so a person's day is contiguous and their late leg draws
 * above somebody else's early one. `day-sheet.ts` says so in prose; it says it here because a
 * sentence in a comment is what this repo keeps finding to be wrong.
 *
 * Asserted rather than derived, which is the point: PR #77's fourth review reasoned this out by
 * reading and its report said it had been measured, then retracted that. The behaviour is right and
 * the provenance was not, so it stops being prose.
 */
const acrossGroups = travelGroups(
  dayWith([
    leg("rae-early", "04:00", [rider(rae)]),
    leg("casey", "05:07", [rider(casey)]),
    leg("rae-late", "20:00", [rider(rae)]),
  ]),
);

check("a person's day is contiguous", legIds(acrossGroups), ["rae-early", "rae-late", "casey"]);
check("…so a late leg outranks another's early one", headings(acrossGroups), [rae, casey]);

/* A leg with only one end ------------------------------------------------------------------------ */

/**
 * **An arrival with no departure renders as if it were a departure**, which is pre-existing —
 * `joinParts` drops the missing half and leaves one bare time — and which M2-41 promoted to the
 * block's brightest ink by pulling `times` out of `meta`. Pinned here so the sentence in M2-43 is a
 * fact rather than a reading, and so whoever fixes it has a failing check to turn green.
 */
const arrivalOnly = travelGroups(
  dayWith([leg("a", null, [], { arrive_at_local: "11:00", destination: "LAX" })]),
);
check("an arrival alone is indistinguishable", arrivalOnly[0]?.legs[0]?.times, "11:00");

/* The time came out of `meta` -------------------------------------------------------------------- */

const timed = travelGroups(
  dayWith([leg("a", "11:40", [], { arrive_at_local: "14:05", destination: "LAX" })]),
);

check("times is its own field", timed[0]?.legs[0]?.times, "11:40 – 14:05");
check("meta no longer carries the time", timed[0]?.legs[0]?.meta, "Flight · Alaska AS 1129");
check("headline is still the route", timed[0]?.legs[0]?.headline, "PDX → LAX");

/* The Act goes to the top (M2-47) ---------------------------------------------------------------- */

/**
 * **A group carrying the Act is drawn above one that does not, whatever the clock says.** M2-41
 * ordered every named group by its earliest leg, which on the real tour's 31 Aug put the tour
 * manager's 05:07 and 07:31 above the Act's 08:49 — the screen opening with the one person it is not
 * opened for.
 *
 * The shape below is that Day: two flights for the manager, one for the Act, and the van they share.
 * Both Act-carrying groups float, so the shared van lands above the earlier flights too — stated on
 * `travelGroups` as the cost of the trade and pinned here so it is a fact rather than a reading.
 */
const tm = "Rae Okafor";
const act = "Marisol Vance";
const soundEngineer = "Jo Berger";

const withAct = travelGroups(
  dayWith(
    [
      leg("tm-early", "05:07", [rider(tm)]),
      leg("tm-second", "07:31", [rider(tm)]),
      leg("act-flight", "08:49", [rider(act)]),
      leg("shared-van", "10:00", [rider(tm), rider(act)]),
    ],
    [tm, act, soundEngineer],
    [act],
  ),
);

check("the Act's group is first", headings(withAct)[0], act);
check("…and its shared leg outranks an earlier one it is not on", legIds(withAct), [
  "act-flight",
  "shared-van",
  "tm-early",
  "tm-second",
]);

/**
 * **Chronology still orders the groups inside each band**, which is the half the float must not
 * take with it: two Act groups sort by their earliest leg exactly as before.
 */
const twoActLegs = travelGroups(
  dayWith(
    [
      leg("act-late", "18:00", [rider(act)]),
      leg("crew", "06:00", [rider(soundEngineer)]),
      leg("act-early", "07:00", [rider(act), rider(soundEngineer)]),
    ],
    [tm, act, soundEngineer],
    [act],
  ),
);

check("Act groups keep departure order among themselves", legIds(twoActLegs), [
  "act-early",
  "act-late",
  "crew",
]);

/**
 * **No Act on the roster changes nothing**, which is the regression guard: every Day on this tour
 * that carries no `artist` Role must draw exactly as M2-41 left it.
 */
const noAct = travelGroups(
  dayWith(
    [leg("early", "05:07", [rider(tm)]), leg("later", "08:49", [rider(soundEngineer)])],
    [tm, soundEngineer],
  ),
);

check("with no Act the order is untouched", legIds(noAct), ["early", "later"]);

/**
 * **`artist manager` is not the Act**, which is why the match is equality and not containment. This
 * is the case a `.includes("artist")` fails, and it fails it silently by floating the one person on
 * the Day least likely to be on the Act's flights.
 *
 * **The manager holds the LATER leg, and that is the whole of what makes this case mean anything.**
 * The first version of it put the `artist manager` Role on the person whose leg was already first,
 * so floating that group was a no-op and the assertion held under equality and under containment
 * alike — a case that passed against the exact implementation it exists to rule out, under a comment
 * claiming it failed. Measured by PR #80's review, and re-measured here: with the leg order below, a
 * `.includes("artist")` build reports `["later","early"]` and fails, and the shipped equality build
 * reports `["early","later"]` and passes.
 */
const managerNotAct: SheetDay = dayWith(
  [leg("early", "05:07", [rider(soundEngineer)]), leg("later", "08:49", [rider(tm)])],
  [soundEngineer, tm],
);
managerNotAct.tour!.tour_person[1]!.role = "artist manager";

/**
 * **"Everything the Act is on, first" is true of groups this function can NAME, and not of every
 * leg.** A leg the Act is on whose riders do not all resolve is filed under `unnamed` — the app will
 * not attribute a leg it cannot fully read (M2-43) — so it lands in the housekeeping bucket at the
 * bottom, below a group the Act is not on at all.
 *
 * Pinned rather than described because the PR body and the comment on `travelGroups` both stated the
 * absolute twice, and PR #80's review measured the exception. The bucket rule predates M2-47 and is
 * not changed by it; what M2-47 added was a sentence that overclaimed against it.
 */
const actWithGhost = travelGroups(
  dayWith(
    [
      leg("act-unreadable", "01:00", [rider(act), ghost("2B")]),
      leg("crew-only", "09:00", [rider(soundEngineer)]),
    ],
    [act, soundEngineer],
    [act],
  ),
);

check("an Act leg with an unresolved rider does not float", legIds(actWithGhost), [
  "crew-only",
  "act-unreadable",
]);
check("…because it is not a named group at all", headings(actWithGhost), [
  soundEngineer,
  "Nobody named",
]);

check("an `artist manager` does not float", legIds(travelGroups(managerNotAct)), [
  "early",
  "later",
]);

console.log(`\n${ran - failed} passed, ${failed} failed`);

if (failed > 0) {
  process.exitCode = 1;
}
