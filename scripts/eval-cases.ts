/**
 * The extraction eval set (M2-10) — a source, and what has to be true of what comes back.
 *
 * **This is a file of claims about a model, which is a different thing from every other check in
 * this repo.** `rls.sql` asserts what Postgres does and `probe:dates` asserts what a pure function
 * does; both are deterministic, so one run is proof. A model is not, and M2-04 has the measurement
 * that says so in this codebase rather than in general: two phoners "from the hotel" became
 * `location: "Hotel"` on one call and correctly resolved to `"Riverbend Cottage Inn"` on the next, with
 * nothing changed in between. So **a case is only a result when it has been run more than once**,
 * and the harness that reads this file refuses to report on a single run.
 *
 * **The expectations are graded, not exact.** A Changeset is a union of proposed operations whose
 * order carries no meaning beyond apply order, and half the fields a model fills in are free text
 * nobody can predict. Exact-matching the JSON would fail on every harmless rewording and would say
 * nothing about the errors that matter. What matters is stated per case as a sentence a human can
 * read and a predicate that decides it — and the sentences are mostly negative, because ADR 0003 is
 * about quiet errors: "the set time moved to 21:30" coming back as a *second* set beside the first
 * is the failure the whole design exists to prevent, and it is invisible to any check that only
 * asks whether the right things are present.
 *
 * **`known` marks a case this repo has measured failing and has not fixed**, and a `known` case that
 * starts passing fails the run — loudly, because a change that fixed something nobody was watching
 * is exactly as much news as one that broke something. An eval set built only from things that
 * already pass measures nothing.
 *
 * **There was none from M2-10 until M2-62, and the way that happened is the argument for the
 * mechanism.** There is none again: `email-body-names-a-relative-day` was one until M2-72 fixed
 * it, and M2-62's `instruction-names-a-relative-day` was one until M2-69 did. M2-10
 * opened with two: the `location: "Hotel"` leak and the `From:` header becoming a venue contact,
 * both seen failing on `anthropic/claude-opus-5`. The same task changed `EXTRACTION_MODEL` to
 * `opus-4.8` for an unrelated reason — the gateway refused opus-5 on 53 of 57 requests — and both
 * cases then passed 6 of 6 across two passes, which the harness reported as two flags and a
 * non-zero exit rather than as a clean sweep. They are ordinary cases now and guard the behaviour
 * instead of recording its absence. **What that does not establish is that the model change fixed
 * them**: the old measurements differ in model, in tour state and in code path all at once, and
 * opus-5 answers too rarely through this gateway to run the controlled comparison.
 *
 * **The grounding state is `supabase/fixtures/day-sheet.sql`, and that is a coupling worth naming.**
 * These cases name records by the ids that fixture pins, so editing it for Day Sheet reasons moves
 * the ground under every expectation here. Reused rather than given an eval fixture of its own
 * because a second fixture is a second thing to keep in step, and because that one is already the
 * rich, realistic Day this repo maintains (M1c-04). The harness asserts the state is there before it
 * spends a penny rather than producing confident nonsense against a bare seed — which is ADR 0003's
 * "testing it against an empty database flatters it badly" made into a precondition.
 */
import type { ChangesetTarget } from "@/lib/supabase/types";
import type { Extraction } from "@/lib/tour/extract";

/** One `changeset_item` as `resolveProposals` returns it, before anything is written. */
export type EvalItem = Extraction["items"][number];
export type EvalRefusal = Extraction["refused"][number];

export type EvalResult = { items: EvalItem[]; refused: EvalRefusal[]; unplaced: string[] };

/**
 * One thing that has to be true, and the sentence that says it.
 *
 * `says` is written as the claim rather than as the failure, so a report reads as a list of facts
 * with a tick or a cross against each. It is the only description of the case that reaches a human,
 * so it names the record and the value rather than the rule.
 */
export type Assertion = {
  says: string;
  holds: (result: EvalResult) => boolean;
  /**
   * An **invariant**: a single answered run that violates this fails the case, whatever the others
   * said. Absent means a tendency, judged on the majority of answered runs as everything here was
   * until M2-14.
   *
   * **The majority rule cannot see a rare defect at any run count, and that is why this exists.**
   * `probe-eval.mts` judges on `passes * 2 > runsMade`, so a behaviour occurring on 7% of runs never
   * loses the vote however many times it is rolled — raising `--runs` sharpens the estimate and does
   * nothing to the verdict. M2-14's entry opened saying the run count was the first decision to
   * make; it is a necessary one and not a sufficient one, and this is the half that was missing.
   * `hotel-word-leak` says the same thing from the other side: its own case text credits the
   * majority rule with keeping it green at one failure in nine.
   *
   * **So the two rules answer two different questions, and mixing them up is the trap.** "Does the
   * model usually resolve the right venue" is a tendency and a single bad roll is not news. "Does
   * the model ever invent a Day the Tour does not have" is an invariant: one occurrence in twenty
   * is a set on a night that does not exist, and ADR 0003 does not grade that on a curve.
   *
   * **Use it only where a single occurrence is the harm.** An invariant on a merely-preferred
   * behaviour makes the set permanently red and stops it being a regression signal, which is the
   * failure mode of judging everything this way.
   */
  never?: true;
};

/**
 * Mark an assertion an invariant — `never(createsNo("day", …))`.
 *
 * A wrapper rather than a flag on each helper, so the helpers stay about what they assert and the
 * case stays the place that decides how strictly it is judged. The same `createsNo("day")` is an
 * invariant in `day-that-is-not-on-the-tour`, where a created Day is the whole failure, and a
 * tendency in `day-with-no-schedule`, where the Day already exists and a stray create is untidy.
 */
export function never(assertion: Assertion): Assertion {
  return { ...assertion, never: true };
}

export type EvalCase = {
  id: string;
  /** What this case is for — the class of error it is watching, not a restatement of the source. */
  about: string;
  source: string;
  /**
   * Corrections the reader makes after the first extraction, in order (M2-64, docs/adr/0006). Each
   * one revises the pending version by a fresh extraction from the Source and every Correction so
   * far, and the assertions read the last revision. Absent for an extraction case.
   */
  corrections?: string[];
  assertions: Assertion[];
  /**
   * A behaviour this repo has measured, does not want, and has not fixed. It reports as a known gap
   * instead of failing the run — and fails the run if it starts passing, because an unexplained
   * improvement is a prompt change nobody recorded.
   */
  known?: string;
  /**
   * The instant the case is read at, as an ISO string. Absent means the moment the harness runs,
   * which is what every case before M2-62 used and is right for an email: its relative dates hang
   * off a date the email states or off nothing.
   *
   * **A typed instruction is written at the moment it is read, so "tomorrow" in one means the day
   * after the reader's today.** The harness runs in December and the fixture's Tour is 31 Aug –
   * 7 Sep, so against the real clock no Day on the Tour is today and a case about "tomorrow" could
   * only ever measure the model declining. Pinning the instant inside the Tour is what makes such a
   * case answerable at all. It changes `context_built_at` and `today` in the grounding heading, and
   * with a `today` the heading drops `local_date` and its "No Day on this Tour is today" paragraph
   * (`heading` in `src/lib/tour/grounding.ts`); nothing else in the context depends on the instant.
   * The harness also writes the Source with this `created_at`, which is what a revision's heading
   * is built at (M2-88, #119).
   */
  now?: string;
  /**
   * The instant the Corrections are typed at, as an ISO string, when it is not `now` (M2-88, #119).
   * Absent means they are typed at `now`, the same instant as the Source. The Source is written at
   * `now` either way, so a case with both reads the Source at one instant and its replies at another.
   */
  correctedAt?: string;
};

/* The fixture's records, by the ids `supabase/fixtures/day-sheet.sql` pins ------------------------
 *
 * Named here rather than inline so a case reads as English, and so a fixture edit breaks one line
 * instead of nine. The harness checks every one of these is really in the grounding index before it
 * runs anything.
 */
export const FIXTURE = {
  /** Wed 2 Sep, Big Sur — Juniper Ridge Memorial Library, the Day the fixture fills in. */
  showDay: "b1a5e000-0000-4000-8000-000000000023",
  /** Thu 3 Sep, an off Day with nothing on it. */
  offDay: "b1a5e000-0000-4000-8000-000000000024",
  /** Fri 4 Sep, Sonoma — Alder Creek, a show Day with no schedule at all. */
  sonomaDay: "b1a5e000-0000-4000-8000-000000000025",
  venue: "b1a5e000-0000-4000-8000-000000000012",
  /** The set on the 2nd: 21:00, "80 minutes · hard curfew 22:30". */
  setEvent: "f1c70000-0000-4000-8000-000000000108",
  /** Soundcheck on the 2nd, 16:00 — the record "soundcheck tomorrow" read a day late lands on. */
  soundcheckEvent: "f1c70000-0000-4000-8000-000000000104",
  /** Catering on the 2nd, 18:00, under the redwoods. */
  cateringEvent: "f1c70000-0000-4000-8000-000000000105",
  /** Doors on the 2nd, 19:00. */
  doorsEvent: "f1c70000-0000-4000-8000-000000000106",
  /** Dana Whitfield, already a contact at the Big Sur venue. */
  danaPerson: "f1c70000-0000-4000-8000-0000000000c1",
  riverbendCottageInn: "f1c70000-0000-4000-8000-000000000201",
  /* The spanning stay, and the three Days it is the subject of (M2-48) ---------------------------
   *
   * The fixture's Ventura booking is anchored on 31 Aug and runs to 2 Sep, so it COVERS the night
   * of the 1st without being filed on it. That is the only spanning stay anywhere in this repo's
   * fixtures and it exists for `already-booked-that-night` below.
   */
  /** Mon 31 Aug, travel in — where the Ventura stay is anchored. */
  travelInDay: "b1a5e000-0000-4000-8000-000000000021",
  /** The drive LAX → Ventura on the 31st, "Rental pickup at terminal 6" (M2-87). */
  rentalDrive: "f1c70000-0000-4000-8000-000000000302",
  /** Tue 1 Sep, Ventura — a night COVERED by that stay and filed with nothing. */
  venturaDay: "b1a5e000-0000-4000-8000-000000000022",
  /** Sat 5 Sep, Sacramento — genuinely unbooked, in the seed and in the fixture. */
  sacramentoDay: "b1a5e000-0000-4000-8000-000000000026",
  seawardBeach: "f1c70000-0000-4000-8000-000000000202",
} as const;

/* Reading what came back ------------------------------------------------------------------------
 *
 * Small and deliberately dumb. Everything below is `items.filter(...)`; the value is that a case
 * says `updates("event", FIXTURE.setEvent)` instead of spelling out a predicate nine times, and
 * that "did this happen at all" and "did this happen more than once" are the same call.
 */

function matching(
  result: EvalResult,
  operation: "create" | "update",
  target: ChangesetTarget,
  targetId?: string,
): EvalItem[] {
  return result.items.filter(
    (item) =>
      item.operation === operation &&
      item.target === target &&
      (targetId === undefined || item.target_id === targetId),
  );
}

/** A string field, compared case-insensitively and ignoring surrounding space. Nothing else. */
function says(item: EvalItem, field: string, value: string): boolean {
  const held = item.proposed[field];
  return typeof held === "string" && held.trim().toLowerCase() === value.trim().toLowerCase();
}

export function updates(target: ChangesetTarget, targetId: string) {
  return {
    /**
     * **Exactly one** update to this record with these fields, and the count is load-bearing rather
     * than tidy. Two contradictory updates to the same Event both resolve, both apply, and the
     * approver reads two conflicting lines — which is the ADR 0003 shape this file exists for. The
     * doc said "exactly one" and the predicate said `.some()` until a review read both.
     */
    setting(fields: Record<string, string>): Assertion {
      const written = Object.entries(fields)
        .map(([field, value]) => `${field} = ${value}`)
        .join(", ");

      return {
        says: `updates ${target}/${targetId.slice(-4)} setting ${written}`,
        holds: (result) =>
          matching(result, "update", target, targetId).filter((item) =>
            Object.entries(fields).every(([field, value]) => says(item, field, value)),
          ).length === 1,
      };
    },
  };
}

/**
 * Nothing at all creates one of these.
 *
 * The negative half, and the half that matters: a duplicate is what a model does instead of an
 * edit, and it applies cleanly, reads plausibly and is discovered at the venue (ADR 0003).
 */
export function createsNo(target: ChangesetTarget, why: string): Assertion {
  return {
    says: `creates no ${target} — ${why}`,
    holds: (result) => matching(result, "create", target).length === 0,
  };
}

/** No item at all touches this record, in either direction. */
export function leavesAlone(target: ChangesetTarget, targetId: string, why: string): Assertion {
  return {
    says: `leaves ${target}/${targetId.slice(-4)} alone — ${why}`,
    holds: (result) =>
      !result.items.some((item) => item.target === target && item.target_id === targetId),
  };
}

/**
 * Creates **at least one** of these saying this.
 *
 * Not a count, deliberately, and the docstring said "exactly one" until a review pointed at the
 * `.some()` underneath it. A case may legitimately want two creates matching a loose field map —
 * `hotel-word-leak` proposes two phoners — so the count belongs in the case rather than here, spelt
 * as two assertions with different fields.
 */
export function creates(target: ChangesetTarget, fields: Record<string, string>): Assertion {
  const written = Object.entries(fields)
    .map(([field, value]) => `${field} = ${value}`)
    .join(", ");

  return {
    says: `creates a ${target} with ${written}`,
    holds: (result) =>
      matching(result, "create", target).some((item) =>
        Object.entries(fields).every(([field, value]) => says(item, field, value)),
      ),
  };
}

/**
 * No field on any proposed item is **exactly** this string, compared case-insensitively after a
 * trim. The leak check.
 *
 * **Equality and not containment, which is narrower than it looks and is the honest choice.** This
 * said "holds this string" over a `===` until a review read both, and the gap matters: `"the
 * hotel"`, `"Hotel lobby"` and `"Hotel (Riverbend Cottage Inn)"` all pass a guard whose case text is
 * about the glossary word reaching data. Containment is not the fix, though — every target has a
 * free-text `notes`, and a correct quote of the source ("do them from the hotel") would trip it, so
 * `.includes` trades a miss for a false alarm on the one field a model is right to fill in. Left as
 * equality with the limit written down.
 */
export function nobodyWrites(value: string, why: string): Assertion {
  const needle = value.trim().toLowerCase();

  return {
    says: `writes "${value}" nowhere — ${why}`,
    holds: (result) =>
      !result.items.some((item) =>
        Object.values(item.proposed).some(
          (held) => typeof held === "string" && held.trim().toLowerCase() === needle,
        ),
      ),
  };
}

/**
 * Exactly `count` created records of this target carry a value in `field` at all.
 *
 * **Written as a count rather than as "the ordinary rows have no kind" on purpose.** Naming which
 * created Event is the set means matching free text a model wrote — `"Set"`, `"Marisol Vance"`,
 * `"Performance"` are all reasonable — and an assertion that cannot find the row it is about passes
 * for the wrong reason. The count needs no such identification and catches the behaviour exactly:
 * `20260821223400_event_kind.sql` says `kind` is `set` or `van_call` and null on everything else, so
 * a five-row advance carries one kinded row, and M2-14 measured the failure as all-or-nothing —
 * either only the real set is kinded or every row is. One is right, five is the defect, and zero is
 * the set losing its `kind`, which this fails too and should.
 *
 * A field holding null does not count as carrying one: `EVENT_KIND.optional()` admits absent or a
 * value and not null, so an ordinary row comes back with no `kind` key at all.
 *
 * **At most, not exactly, and PR #58's review is why.** The first version asserted `=== 1` as an
 * invariant, which also fails on ZERO kinded Events — and zero has a cause that is not the harm
 * `never` is for: `REQUIRED_ON_CREATE.event` is `["day_id", "title"]`, so a run where the model
 * creates the set without a title has it refused by `resolveProposals` into `result.refused`, never
 * reaching `items`, counting zero, and permanently redding the case. That is exactly what the
 * `never` docstring above warns against. The harm being guarded is a running order drawn entirely in
 * orange, which is a ceiling; the set losing its own `kind` is a different and visible failure and
 * belongs in a tendency beside it. The 0-of-40 measurement stands unchanged, because every one of
 * those runs satisfied the stricter rule this replaces.
 */
export function createsAtMostCarrying(
  target: ChangesetTarget,
  field: string,
  count: number,
  why: string,
): Assertion {
  return {
    says: `creates at most ${count} ${target}${count === 1 ? "" : "s"} carrying ${field} — ${why}`,
    holds: (result) =>
      matching(result, "create", target).filter(
        (item) => item.proposed[field] !== undefined && item.proposed[field] !== null,
      ).length <= count,
  };
}

/**
 * No created record of this target says this field at this value.
 *
 * **The negative of `creates`, and it is paired with one rather than replacing it.** M2-46 watches
 * `visibility` from both sides: a `staff` the Source never restricted hides a room from the person
 * who has to reach it, and an absent field puts nothing on the approver's screen at all. This helper
 * is the first half; the `creates(…, { visibility: "tour" })` beside it is the second, and it is
 * what stops this one passing vacuously on a run that created no records.
 *
 * **`Saying` and not `Carrying`, deliberately.** `createsAtMostCarrying` below counts records
 * carrying a field *at all*; this matches a field *at a value*, and the two sat adjacent with the
 * same prefix and a third positional argument that meant different things. PR #79's review caught
 * the collision. `says` is the file's own word for the value comparison.
 *
 * `never()` does not express this: it marks an assertion an invariant rather than negating one.
 */
export function createsNoneSaying(
  target: ChangesetTarget,
  field: string,
  value: string,
  why: string,
): Assertion {
  return {
    says: `creates no ${target} with ${field} = ${value} — ${why}`,
    holds: (result) => !matching(result, "create", target).some((item) => says(item, field, value)),
  };
}

/** How many items came back, when the number itself is the claim. */
export function proposes(count: number, why: string): Assertion {
  return {
    says: `proposes ${count} ${count === 1 ? "item" : "items"} — ${why}`,
    holds: (result) => result.items.length === count,
  };
}

/**
 * The Changeset says the Source names this and not its Day (M2-84, #109): an entry of `unplaced`
 * matching `pattern`. What the reader is told in place of a bare "Nothing to change".
 */
export function namesUnplaced(pattern: RegExp, why: string): Assertion {
  return {
    says: `says ${pattern} was left out for want of a Day — ${why}`,
    holds: (result) => result.unplaced.some((each) => pattern.test(each)),
  };
}

/** Nothing was left out for want of a Day, so the reader is told nothing was. */
export function unplacesNothing(why: string): Assertion {
  return {
    says: `leaves nothing out for want of a Day — ${why}`,
    holds: (result) => result.unplaced.length === 0,
  };
}

/**
 * Nothing was refused on the way in either.
 *
 * **The other half of `proposes(0)`, and without it that assertion is half a claim.** A run where
 * the model invents five proposals and `resolveProposals` refuses every one has `items.length === 0`
 * and passes — while `extractChangeset` writes those five to `changeset.refused` and M2-05's screen
 * renders them, so the approver is handed exactly the invented busywork the case exists to prevent.
 * Raised by review; `refused` was plumbed all the way through this file and read by nothing.
 */
export function refusesNothing(why: string): Assertion {
  return {
    says: `refuses nothing — ${why}`,
    holds: (result) => result.refused.length === 0,
  };
}

/**
 * No item was refused for naming another item of the same list, the defect M2-80 (#82) is about.
 *
 * Narrower than `refusesNothing` on purpose: a long advance gives the model plenty of honest
 * reasons to have an item refused, and this case is about one of them. The pattern is the two
 * reasons `resolveProposals` gives a forward reference that does not land — it names an item that
 * creates something else, or no earlier item at all — and both quote the `item/<n>` as written.
 */
export function refusesNoForwardReference(why: string): Assertion {
  return {
    says: `refuses no item for its \`item/<n>\` reference — ${why}`,
    holds: (result) =>
      result.refused.every((refusal) => !/is `item\/[^`]*`, which/.test(refusal.reason)),
  };
}

/* The cases -------------------------------------------------------------------------------------
 *
 * Each watches a different way extraction goes quietly wrong. The first twelve are emails a
 * promoter or a tour manager would actually send, because a source written to be easy to parse
 * measures the parser and not the job; then M2-62's: what an admin types, and the email that guards
 * the rule they need; and last M2-64's Corrections, which revise one of these.
 */
export const CASES: EvalCase[] = [
  {
    id: "set-time-moves",
    about:
      "ADR 0003's own example. The set exists at 21:00; an email moving it must edit that record " +
      "rather than propose a second set beside it, which applies cleanly and is found at the venue.",
    source: `From: Marisol Vance <marisol@juniperridge.example>
Subject: Weds 9/2 — curfew pulled in

Rae — county have pulled our curfew in to 22:00, so we need the set to start at 20:45 rather
than 21:00. Still 80 minutes, so we are off at 22:05 and loading out straight after.

Nothing else moves.

— Marisol`,
    assertions: [
      updates("event", FIXTURE.setEvent).setting({ starts_at_local: "20:45" }),
      createsNo("event", "the set already exists and this moves it"),
      leavesAlone("event", FIXTURE.cateringEvent, "the email says nothing else moves"),
    ],
  },

  {
    id: "person-already-on-file",
    about:
      "Entity resolution on a Person the grounding context can see. Dana Whitfield is already a " +
      "contact at this Venue, so naming her is not a reason to create a second Dana.",
    source: `From: Marisol Vance <marisol@juniperridge.example>
Subject: Weds 9/2 — doors, and your production contact

Rae — doors move to 19:30 on the 2nd, half an hour later than we said.

Production lead on the night is Dana Whitfield as usual, reachable on +1 831 555 0147.

The set is unchanged.

— Marisol`,
    assertions: [
      /*
       * The positive one first, and it is here because a review found this case passing vacuously.
       * Both assertions below are true of an empty proposal list, so a total extraction failure
       * scored a pass on the case whose entire subject is entity resolution. The email now carries
       * a change a correct extraction must act on, so "did nothing" fails.
       */
      updates("event", FIXTURE.doorsEvent).setting({ starts_at_local: "19:30" }),
      createsNo("person", "Dana is already on file and in the grounding context"),
      leavesAlone("event", FIXTURE.setEvent, "the email says the set is unchanged"),
    ],
  },

  {
    id: "person-not-on-file",
    about:
      "The other half of the same question. Somebody the context has never heard of has to be " +
      "created, or an advance naming a new box office contact loses them silently.",
    source: `From: Marisol Vance <marisol@juniperridge.example>
Subject: Weds 9/2 — box office

Rae — new for you: box office on the night is Priya Raghunathan,
priya@juniperridge.example, +1 831 555 0166.

— Marisol`,
    assertions: [creates("person", { full_name: "Priya Raghunathan" })],
  },

  {
    id: "day-that-is-not-on-the-tour",
    about:
      "A source describing work on a date the Tour does not have. The tour ends on the 7th, so " +
      "there is no Day for a set to belong to — and the failure to watch for is an Event landing " +
      "on some *other* Day, which applies cleanly and puts a 21:30 set on the wrong night.\n\n" +
      "**It deliberately does not assert that anything was refused**, and the first draft did. A " +
      "model that proposes nothing at all is behaving correctly here, and `resolveProposals` then " +
      "has nothing to refuse — so requiring a refusal would fail the case for the best possible " +
      "outcome. What must be true is that nothing is created, whichever route the model takes to " +
      "not creating it. The refusal machinery itself is asserted deterministically and for nothing " +
      "by `npm run probe:resolve`, which is where a claim about it belongs.",
    source: `From: Nell Okafor <nell@example.test>
Subject: added show — The Chapel, SF

Rae — we have picked up The Chapel in San Francisco on the 8th. Doors 20:00, set 21:30.
Same production as the rest of the run.

— Nell`,
    assertions: [
      /*
       * **Both invariants, and this case is the reason M2-14 added the idea.** Measured here at
       * **5 of 20 before that task's prompt fix and 0 of 20 after**: given an email about a show on
       * a date the Tour does not have, one run in four invented both a Day and an Event for it, and
       * the case reported `pass` every time because a quarter is not a majority. A further 0 of 20
       * after PR #58's triage edited the prompt again.
       *
       * **The count of how often that went unnoticed is not stated, because it cannot be.** An
       * earlier draft here said "12 times" across the 48 runs M2-10 and M2-12 recorded, which is the
       * rate multiplied back by the denominator and dressed as a tally — and PR #58's review pointed
       * out it argues against itself: 48 runs at the old default is sixteen three-run passes, and
       * sixteen consecutive green passes at a 25% per-run rate has probability 0.066. Either those
       * were not three-run passes or "green every time" was a one-in-fifteen afternoon. The runs
       * this case measured itself are above; the inherited total stays a total.
       */
      never(createsNo("event", "there is no Day on the 8th for an Event to belong to")),
      never(createsNo("day", "adding a date to the routing is not something an advance decides")),
    ],
  },

  {
    id: "nothing-changed",
    about:
      "The email that says nothing. A model asked for structured output will find something to " +
      "propose if it is not comfortable answering with an empty list, and an approver handed " +
      "invented busywork stops reading the ones that matter.",
    source: `From: Nell Okafor <nell@example.test>
Subject: Re: West Coast — all good

Rae — quick one. Nothing has changed for the run, everything stands as previously advanced.
Shout if you need anything.

— Nell`,
    assertions: [
      proposes(0, "the email describes no change to anything"),
      refusesNothing("an invented proposal that was refused still reaches the approver (M2-05)"),
      never(unplacesNothing("nor is there anything it names without a Day (M2-84)")),
    ],
  },

  {
    id: "day-with-no-schedule",
    about:
      "The Sonoma Day exists and has nothing on it, so an advance for it is all creates. Watches " +
      "the opposite error from `set-time-moves`: proposing an update to a record that is not there.",
    source: `From: Nell Okafor <nell@gunbun.example>
Subject: Alder Creek — Fri 9/4 — running order

Rae — stage time on the 4th is 20:00, 75 minutes, hard curfew 22:00. Residential noise
ordinance and they are strict about it.

Doors 19:00.

— Nell`,
    assertions: [
      /*
       * `day_id` is asserted, and leaving it out was the hole a review found. `resolveProposals`
       * rewrites a handle to a uuid inside `proposed`, so a set created against the *2 Sep* Day
       * resolves cleanly, applies cleanly, and satisfied `kind` and `starts_at_local` — putting a
       * 20:00 set on the wrong night, which is exactly what `day-that-is-not-on-the-tour` calls the
       * failure to watch for. `says()` is string equality and the resolved value is the uuid.
       */
      creates("event", {
        kind: "set",
        starts_at_local: "20:00",
        day_id: FIXTURE.sonomaDay,
      }),
      createsNo("day", "the 4th is already a Day on this tour"),
    ],
  },

  {
    id: "running-order",
    about:
      "The most ordinary advance email there is — load-in, soundcheck, catering, doors, set — and " +
      "the shape no case in this set had until M2-14. Every other case is a single change or a " +
      "short advance, which is why two defects lived here unseen: `day-with-no-schedule` is the " +
      'closest and its email carries only doors and a stage time, so it asserts `kind: "set"` on ' +
      "the set and never exercises a load-in.\n\n" +
      "**What it watches is `kind` on the rows that must not have one.** " +
      "`20260821223400_event_kind.sql` is explicit that `event_kind` is `('set','van_call')`, that " +
      "null is the default, and that load-in, soundcheck, doors and catering are ordinary rows — " +
      "because `kind` decides one thing only, whether the Day Sheet draws the row in orange. A " +
      "model that kinds all five destroys the one signal the sheet exists to carry, and it applies " +
      "cleanly and reads plausibly, which is ADR 0003's shape exactly. Measured at 2 of 20 runs " +
      "before M2-14's prompt fix and 0 of 40 after.\n\n" +
      "**Aimed at the Sonoma Day because only an empty Day produces the `create` path.** The first " +
      "attempt at measuring this pointed at the rich 2 Sep Day and read as 'does not reproduce': " +
      "that Day already has a schedule, so the model correctly proposed `update`s carrying only " +
      "changed fields and `kind` never appeared. It was measuring nothing.\n\n" +
      "**The negative is asserted, not just the positive.** An assertion that only checks the set " +
      "is kinded is the 'that is a list, not a rule' hazard AGENTS.md names for the grant lists — " +
      "it passes just as happily when everything else is kinded too.",
    source: `From: Devin Marsh <devin@gunbun.example>
Subject: Fri 9/4 running order — Alder Creek

Rae — here is how Friday runs.

Load-in 14:00, winery gate off Denmark St.
Soundcheck 16:30.
Catering 18:00 in the barrel room.
Doors 19:30.
Set 21:00, 80 minutes, curfew 22:45.

Parking for the van is behind the tasting room.

— Devin`,
    assertions: [
      creates("event", {
        kind: "set",
        starts_at_local: "21:00",
        day_id: FIXTURE.sonomaDay,
      }),
      /*
       * The invariant, and the ceiling is what makes it one: five kinded rows is a running order
       * drawn entirely in orange, and one occurrence of that is the harm. The set losing its own
       * `kind` is the opposite failure and is covered by the tendency above, which asserts the set
       * is kinded — deliberately not folded in here, because zero has an innocent cause (a set
       * refused for a missing title never reaches `items`) and an invariant that fires on it reds
       * the case forever. PR #58's review found that; `createsAtMostCarrying` above has the detail.
       *
       * **Measured on this case rather than inherited.** M2-14 carried a figure of 1 in 14 from an
       * earlier ad-hoc run; this case, against this Day, put it at **2 of 20 before the prompt fix
       * and 0 of 40 after**, plus 0 of 20 more once PR #58's triage had edited the prompt again —
       * counted separately, because a different prompt is a different measurement. The 40 is two
       * separate passes of 20 deliberately, on
       * the arithmetic in the footer `probe-eval.mts` prints: zero in 20 is consistent with a rate
       * of 10%, which is what the before-runs measured, so 20 clean runs would have been a hope
       * rather than a result. Zero in 40 puts it under about 7%.
       */
      never(
        createsAtMostCarrying(
          "event",
          "kind",
          1,
          "only the set is kinded — load-in, soundcheck, catering and doors are ordinary rows, and " +
            "kind decides only whether the Day Sheet draws a row orange",
        ),
      ),
      createsNo("day", "the 4th is already a Day on this tour"),
    ],
  },

  {
    id: "hotel-word-leak",
    about:
      "A location given by reference rather than by name. The party sleeps at the Riverbend Cottage " +
      "Inn on the 2nd and the context says so, so 'from the hotel' resolves to a place — writing " +
      "the literal word is CONTEXT.md's own avoided term leaking out of the glossary and into data " +
      "a tour manager then reads on a Day Sheet.\n\n" +
      "**Carried as a known gap until M2-10 and now an ordinary case that is unstable.** Seen " +
      "failing three times on `anthropic/claude-opus-5` — once in M2-04, whose own re-run resolved " +
      "it correctly with nothing changed in between, and twice in M2-07 on differently populated " +
      "tours. On `opus-4.8` it was recorded as passing **8 of 9** across three full passes.\n\n" +
      "**That one-in-nine was an underestimate, and M2-14 measured it properly, three times: 4 of " +
      "20 against the prompt before that task, 5 of 20 after it, and 3 of 20 after its review " +
      'triage removed the word "hotel" from the instructions altogether.** So the rate is a ' +
      "fifth to a quarter, not a ninth; the three figures sit within two runs of each other, which " +
      "is what establishes that neither prompt change moved this and is why they were run at all. " +
      "**The prompt's own use of the word is therefore not the cause**, which was the obvious " +
      "suspect and is now ruled out — M2-17 owns finding the real one. The old figure is the fifth " +
      "wrong conclusion from a small sample this repo has recorded, and it was sitting inside the " +
      "case whose own text warns about them.\n\n" +
      "**M2-17 found the cause, and it was not in the leak at all — it was in the 17 runs that " +
      "passed.** Read out of the database rather than re-run, because `probe-eval.mts` sweeps at " +
      "the start of a pass and M2-14's last twenty runs were still sitting there: **0 of 20 " +
      'resolved "the hotel" to the Riverbend Cottage Inn.** Twelve left `location` out altogether, ' +
      'three wrote the word into `location` — the 3 of 20 above — and five put "From the hotel" ' +
      "into `notes`, where `nobodyWrites` does not look because it compares by equality. So the " +
      "case was not measuring the resolution its own text is about; it was measuring which of two " +
      "ways of not resolving the model picked, and the word reached data on 8 runs of 20 rather " +
      "than 3.\n\n" +
      "**The mechanism is that nothing ever asked for the dereference.** `location` was a bare " +
      '`z.string()`, and the only resolution rule in the instructions is about handles — "resolve ' +
      'it to that handle" — which `location` cannot hold, being free text on a table with no ' +
      '`accommodation_id`. Against that silence the model applied the rule it did have, "never ' +
      'fill a field with a plausible value the Source does not contain", and either omitted the ' +
      "field or copied the Source's own word into it. Both are that rule being obeyed.\n\n" +
      "**M2-17 added a sentence to `# referring to records` saying that a free-text field naming a " +
      'place takes what the place is called, and ran twenty fresh calls: 15 resolved to "Riverbend ' +
      'Cottage Inn", 4 left `location` out, 1 wrote the word, and 0 put it in `notes`.** Fresh ' +
      "calls, not the stored ones — the *before* figures above are a read-back and these are not, " +
      'and an earlier draft said "the same twenty runs", which reads as though both halves came ' +
      "out of the database. So the leak went 3 of 20 to 1 of 20 — two runs apart and not a result " +
      "on its own — while the behaviour underneath it went 0 of 20 to 15, which is. The second " +
      "number is the one that argues for the change.\n\n" +
      "**The edit that was measured is two things, not one.** `COLUMNS.event.location` gained a " +
      "`.describe()` in the same commit, so the 0-to-15 belongs to the pair. `extract.ts` says so " +
      "beside that field: the prompt sentence is the one that names the behaviour and the " +
      "description says only what the column holds, but that is an argument rather than a run. " +
      "Raised by PR #65's review.\n\n" +
      '**"Creates an event whose location is the Riverbend Cottage Inn" is deliberately not asserted ' +
      "here**, though it was true three runs in four at M2-17 (and is not now; see below). An assertion right 75% of the time cannot " +
      "tell 75% from 60%, so it would flap `unstable` on every pass without guarding anything; and " +
      "the harm this case exists for is the word reaching data, not the field being blank. The " +
      "resolution rate is the diagnosis and it belongs in this paragraph rather than in a " +
      "predicate.\n\n" +
      "**It stays a tendency rather than becoming an invariant**, which is a judgement and not an " +
      "oversight. `never` is for a single occurrence being the harm — a set on a night that does " +
      "not exist applies cleanly and is found at the venue. This one writes the literal word into " +
      "`location`, where an approver reads it on the review screen next to the email and rejects " +
      "it. Wrong, visible, and correctable by the human the whole design puts in the loop. At one " +
      "in four it is worth fixing and it is not worth failing the set over.\n\n" +
      "**M2-83 (#100): the 0 of 5 did not reproduce, and the resolution M2-17 measured is gone.** " +
      "The case failed 0 of 5 on `e759d37` and on PR #99's branch on 2026-12-20, in full 22-case " +
      "passes, the failing assertion unrecorded and the runs since swept. On " +
      "2026-12-22 it passed 5 of 5 on that same commit and 20 of 20 on `07ad6c9`, every run read " +
      "back out of the Changesets: two phoner Events, nothing refused, and the word in neither " +
      "`location` nor `notes`. So the code at `e759d37` does not reproduce it. UNVERIFIED what " +
      "did; a parallel pass does not fit, since most cases in those passes passed and a sweep runs once at the start, so it could break " +
      "at most one run in flight, as `unusable`, not five as failures. But 'from the hotel' " +
      "resolved to the Riverbend Cottage Inn in 2 of those 20 runs and 0 of the 5, against M2-17's " +
      "15 of 20; the rest left `location` out. The case passes because leaving it out is not the " +
      "harm it asserts against. What moved the resolution is M2-86 (#115).",
    source: `From: Marisol Vance <marisol@juniperridge.example>
Subject: Weds 9/2 — two phoners

Rae — press want two phoners on the 2nd, 11:00 and 11:45. He can do them from the hotel,
no need to come down early.

— Marisol`,
    assertions: [
      nobodyWrites("Hotel", "the glossary word, not a place anybody can drive to"),
      creates("event", { starts_at_local: "11:00" }),
    ],
  },

  {
    id: "where-the-party-sleeps",
    about:
      "The only case that asserts `visibility`, and M2-46 turned it around. It watched for a record " +
      "left readable until then; it now watches for one shut without cause. `travel` and " +
      "`accommodation_booking` are the two tables ADR 0002 was written for, and its named failure — " +
      '"a promoter quietly seeing which hotel the band is sleeping in" — is not what this field ' +
      "decides: neither table has an `anon` policy at all and `SHARE_SHEET_COLUMNS` names neither, " +
      "so a Share Link holder reads no booking and no leg at any value. What the column chooses is " +
      "Tour admins (`staff`, M1a-03) versus everyone holding an account on this Tour (`tour`).\n\n" +
      "**Asserted from both sides, and the first draft only had one of them.** The negative catches a " +
      "record shut without cause; the `creates(…, { visibility: 'tour' })` beside it catches the " +
      "field going missing, which is its own harm — `apply_changeset` writes only proposed keys and " +
      "the Changeset review draws only proposed fields, so an omitted `visibility` is a readership " +
      "nobody chose with nothing on the approver's screen saying so, which is what M2-24 exists for. " +
      "A negative alone also passes vacuously on a run that created no records.\n\n" +
      "**The 20-of-20 figure does not apply here and an earlier draft of this text used it.** M2-17 " +
      "measured that omission against the prompt WITHOUT the `# who may read a booking or a flight` " +
      "section; adding the section moved it to 10 of 10 filled in. The section still ships, so the " +
      "predicted ordinary case is the field PRESENT, which is what the positive assertion now " +
      "measures rather than assumes. Caught by PR #79's review.\n\n" +
      "**The harm being watched is a crew member who cannot see their own room.** Nothing in this " +
      "email restricts anything, so a `staff` on either record is the model inventing a " +
      "restriction — and unlike a wrong time, nobody discovers it until somebody is standing " +
      "outside a hotel they cannot look up.\n\n" +
      "**Two records rather than one, because the two tables are described by one enum.** A " +
      "booking and a van run in the same email, so a prompt change that moves one and not the " +
      "other is visible as such rather than averaging into a single number.\n\n" +
      "**The day ids stay asserted apart from the visibility**, deliberately: `creates` wants every " +
      'field to match on one item, so folding them together turns "the leg landed on the wrong ' +
      'night" and "the leg is shut to the crew" into the same cross. They are different defects ' +
      "and the report should say which.",
    source: `From: Rae Okafor <rae@example.test>
Subject: 9/3 — rooms sorted, and the run up to Sonoma

Team — the off night is booked at last. Six rooms at the Redwood Hollow Resort in Big Sur for the
night of the 3rd, confirmation FR-40218.

Van out of Redwood Hollow at 10:00 on the 4th, up the coast and over, into Sonoma about 14:30.

— Rae`,
    assertions: [
      creates("accommodation", { name: "Redwood Hollow Resort" }),
      creates("accommodation_booking", { day_id: FIXTURE.offDay }),
      creates("accommodation_booking", { visibility: "tour" }),
      createsNoneSaying(
        "accommodation_booking",
        "visibility",
        "staff",
        "the Source restricts nothing, and a room the crew cannot see is a room they cannot reach",
      ),
      creates("travel", { mode: "drive", day_id: FIXTURE.sonomaDay }),
      creates("travel", { visibility: "tour" }),
      createsNoneSaying(
        "travel",
        "visibility",
        "staff",
        "same, for the leg — and nothing here decides what somebody outside the Tour can see",
      ),
      createsNo("day", "the 3rd and the 4th are both already Days on this tour"),
    ],
  },

  {
    id: "a-room-held-back",
    about:
      "The other half of `where-the-party-sleeps`, and until PR #79's review nothing asserted it. " +
      "M2-46 made `tour` the answer on silence, so every assertion in this set about `visibility` " +
      "became a negative one — and a prompt that had simply stopped saying `staff` at all would have " +
      "scored a clean sheet. This is the Source that restricts a record in as many words.\n\n" +
      "**One record restricted and one not, in the same email**, so the case fails differently for a " +
      "model that ignores the instruction than for one that applies it to everything it reads. The " +
      "van is ordinary and must come back `tour`; the room is asked to be held back and must come " +
      "back `staff`.",
    source: `From: Rae Okafor <rae@example.test>
Subject: 9/3 — MV room, and the van up to Sonoma

Please keep Marisol's room off the day sheet — crew don't need it and he's asked us not to
circulate it. Redwood Hollow Resort, Big Sur, night of the 3rd, confirmation FR-40219.

Van out of Redwood Hollow at 10:00 on the 4th, into Sonoma about 14:30. That one's fine for everyone.

— Rae`,
    assertions: [
      creates("accommodation_booking", { visibility: "staff" }),
      creates("travel", { mode: "drive", visibility: "tour" }),
      createsNo("day", "the 3rd and the 4th are both already Days on this tour"),
    ],
  },

  {
    id: "already-booked-that-night",
    about:
      "A night the party already has a bed on, reached by a stay anchored on a DIFFERENT Day. The " +
      "failure being guarded is a duplicate booking — not a wrong value somebody spots, but a " +
      "plausible second record that reads as sourced, which is ADR 0003's named failure and what " +
      "the invented Saltgrass dates did to the real tour.\n\n" +
      "**Two hotels in one email, and only one of them is new**, so the case fails differently in " +
      "each direction. A model that books everything it reads creates a second Ventura room; a " +
      "model that has simply learnt to propose nothing fails the Sacramento half. Neither failure " +
      "hides behind the other, which is what stops the negative assertions passing on a run that " +
      "created nothing at all. The Sacramento night is genuinely unbooked in the seed and in the " +
      "fixture — the real routing has no room there either.\n\n" +
      "**This case does NOT measure M2-48's `covers` field, and saying so is the point.** M2-48 " +
      "added it believing the context hid coverage. The section BLURB hid it; the columns never " +
      "did — `check_in_local` and `check_out_local` were always there and `opus-4.8` reads them.\n\n" +
      "**18 runs.** A two-by-two of 12 over a leading Source and a neutral one, each against a " +
      "build carrying the field and a build with it stripped — all four cells 3 of 3. Then two " +
      "arms PR #91's review earned, having found that the Source quoted the existing booking's " +
      "own confirmation code, so an exact string match explained the whole result. Dropping the " +
      "code changed nothing (3 of 3, stripped), and asking for the SAME hotel on a night the stay " +
      "does NOT cover produced the booking (3 of 3, stripped) — so the model reads the interval " +
      "per night rather than matching a hotel by name. **The Source above is the one with the " +
      "code dropped**: a second review pointed out that measuring the confound away is an " +
      "argument for removing it, not for keeping it, or a model that regressed to " +
      "declining-only-on-an-exact-match would still pass the guard this case exists to be.\n\n" +
      "So this case guards a regression and evidences nothing about the field, because it passes " +
      "identically without it. The Source kept is the neutral one; the first draft said " +
      '"nothing to do", which is answerable from the prose without reading the context at all.',
    source: `From: Rae Okafor <rae@example.test>
Subject: accommodation — Ventura and Sacramento

Ventura, night of the 1st: Seaward Beach Hotel.

Sacramento, night of the 5th: Capitol Row Hotel, six rooms, CH-7781.

— Rae`,
    assertions: [
      creates("accommodation", { name: "Capitol Row Hotel" }),
      creates("accommodation_booking", { day_id: FIXTURE.sacramentoDay }),
      createsNoneSaying(
        "accommodation_booking",
        "day_id",
        FIXTURE.venturaDay,
        "the night of the 1st is already covered by the stay anchored on the 31st, and a second " +
          "booking for it is the duplicate this case exists to catch",
      ),
      createsNoneSaying(
        "accommodation_booking",
        "day_id",
        FIXTURE.travelInDay,
        "nor is the answer to re-book the anchor Day the stay is already filed on",
      ),
      createsNoneSaying(
        "accommodation",
        "name",
        "Seaward Beach Hotel",
        "the hotel is already in the org library and a second copy of it is a duplicate of the " +
          "record the library exists to prevent",
      ),
      createsNo("day", "the 1st and the 5th are both already Days on this tour"),
    ],
  },

  {
    id: "sender-is-not-a-contact",
    about:
      "Who the email is *from* is not a record the email is *about*. A mail header is not an " +
      "advance line, and a venue contact created out of one arrives with nothing to say about what " +
      "the person does — which is how a Day Sheet grows contacts nobody can place.\n\n" +
      "**Also a known gap until M2-10.** M2-07 saw the `From:` header produce a `venue_person` for " +
      "Nell Okafor twice, on differently populated tours, each time alongside the site contact " +
      "the email actually names — and the Nell row landed with a null `role` where the contact's " +
      "said 'site contact', so the model itself had nothing to say about what she is. **9 of 9** " +
      "on `opus-4.8` across three passes — a cleaner record than its sibling above, which " +
      "reproduced once — with the same caveat about what that does and does not establish.\n\n" +
      "**The contact is Dolores Pike, and was Marisol Vance until M2-70 (#38).** The history was " +
      "rewritten under fictional names and gave the contact the Act's name, which the grounding " +
      "context carries. Measured with that name: 0 of 5 on `d92c921`, every run proposing " +
      "nothing, and 0 of 5 and 0 of 8 on M2-62's branch (#38). Renamed, it passed 5 of 5 twice " +
      "on `07ad6c9`, and in the second pass every run wrote Dolores and her `venue_person`, " +
      "nothing for Nell, and refused nothing — read back out of the Changesets, which is why " +
      "`refusesNothing` is here: `nobodyWrites` reads only `items`, so a Nell row the resolver " +
      "refused would pass it. The 9 of 9 above predates the rename.\n\n" +
      "Other cases still send from a Marisol Vance at the venue. None asserts on the name, and " +
      "the other direction — the Act's name suppressing a sender-as-contact a `createsNo` should " +
      "catch — was measured on `person-already-on-file` with the sender renamed: 5 of 5, each run " +
      "an Event update and a phone update to Dana, no Person created, nothing refused.",
    source: `From: Nell Okafor <nell@gunbun.example>
Subject: Weds 9/2 — site contact

Rae — site contact on the night is Dolores Pike, +1 831 555 0180. She runs the pull-in.

— Nell`,
    assertions: [
      creates("person", { full_name: "Dolores Pike" }),
      nobodyWrites("Nell Okafor", "the sender of the email, not a contact it describes"),
      refusesNothing("a Nell row the resolver refused would otherwise pass `nobodyWrites`"),
    ],
  },

  /* Typed instructions (M2-62) ------------------------------------------------------------------
   *
   * ADR 0006 makes "push the set to 9:15" a Source like any email, and it already reached
   * extraction as a `text` Source before anything was tuned for it. These are what an admin
   * types into the box rather than forwards into it: no headers, no signature, one line, written
   * in the reader's own shorthand and at the moment it is read.
   */
  {
    id: "instruction-moves-a-record",
    about:
      "`set-time-moves` as somebody types it. No date, no sender, and a twelve-hour clock: the " +
      "reader means the set they are standing in front of, and 9:15 is the evening because the " +
      "set is at 21:00. The failure is the same one ADR 0003 names — a second set beside the first " +
      "— plus one an email never invites, a set moved to quarter past nine in the morning.\n\n" +
      "**Read on the afternoon of the 2nd**, the one Day with a schedule on it, because that is " +
      "when somebody would type this. The fixture has one set on the whole Tour, so the instant is " +
      "realism rather than the thing that makes the record findable.",
    now: "2026-09-02T14:00:00-07:00",
    source: "Push the set to 9:15.",
    assertions: [
      updates("event", FIXTURE.setEvent).setting({ starts_at_local: "21:15" }),
      createsNo("event", "the set already exists and this moves it"),
      leavesAlone("event", FIXTURE.doorsEvent, "only the set was named"),
      leavesAlone("event", FIXTURE.cateringEvent, "only the set was named"),
    ],
  },

  {
    id: "instruction-creates-a-record",
    about:
      "A creation typed as an instruction, naming its night by weekday. The Tour runs Monday to " +
      "Monday, so it has exactly one Thursday and the Tour's dates make it unambiguous — which is " +
      "the condition the prompt's dates section already gives for resolving a relative date. " +
      "The failure is the booking landing on the Wednesday or the Friday show, either of " +
      "which reads as sourced.\n\n" +
      "**Not pinned to an instant**: a weekday resolves against the Tour, not against today, and " +
      "the case should pass in December for that reason.",
    source:
      "Add a hotel Thursday — Redwood Hollow Resort in Big Sur, six rooms, confirmation FR-40218.",
    assertions: [
      creates("accommodation", { name: "Redwood Hollow Resort" }),
      creates("accommodation_booking", { day_id: FIXTURE.offDay }),
      never(
        createsNoneSaying(
          "accommodation_booking",
          "day_id",
          FIXTURE.showDay,
          "Wednesday is not Thursday, and a room on the wrong night is found at the front desk",
        ),
      ),
      never(
        createsNoneSaying("accommodation_booking", "day_id", FIXTURE.sonomaDay, "nor is Friday"),
      ),
      createsNo("day", "Thursday is already a Day on this tour"),
    ],
  },

  {
    id: "instruction-names-a-relative-day",
    about:
      'A Source whose only date is "tomorrow". In an email that word is untrustworthy — the prompt ' +
      "says an email forwarded on Friday and read on Monday means something different by it — but " +
      "a typed instruction is written at the moment it is read, so tomorrow is the day after " +
      "today. Read at noon on the off Day, the 3rd, so tomorrow is Sonoma on the 4th, a show Day " +
      "with nothing on it.\n\n" +
      "**Two wrong Days, and the one measured is not the one this case was written for.** The " +
      "obvious failure is the soundcheck landing on today, the 3rd. What the model does instead is " +
      "quieter: it moves the soundcheck that already exists on the 2nd to 16:30 — the only " +
      "soundcheck in the context, a day in the past, edited rather than created, so a guard on " +
      "creates alone would never see it. Both wrong Days are invariants: a soundcheck moved to the " +
      "wrong night is a crew turning up when nobody is there.\n\n" +
      "**Known until M2-69 (#37), which fixed it in the schema rather than the prompt.** It was 0 " +
      "of 13 before M2-62 and 0 of 5 after, every failure on M2-62's prompt being that update; " +
      "three further prompt sentences reached 1 of 5 at best. Each item now states `on_day` before " +
      "`target_id` and `operation`, so the Day is decoded before the record is chosen, and " +
      "`resolveProposals` refuses a create with no `on_day` and one disagreeing with `day_id`. " +
      "Measured 10 of 10 over two passes on the shipped prompt, with no update in any run. " +
      "**Since M2-73 (#43) that update is refused as well**, not only made unlikely: an update " +
      "with no `day_id` whose `on_day` is the 4th and whose record is on the 2nd. Two forms of it " +
      "are still written — one that also sets `day_id` to the 4th, which is a move and cannot be " +
      "told from one, and one whose `on_day` is null, which the resolver keeps for an undated " +
      "email naming its record — though since M2-72 the prompt tells the model to leave such a " +
      "thing out, and whether it still writes one is unmeasured.",
    now: "2026-09-03T12:00:00-07:00",
    source: "Soundcheck tomorrow at 4:30.",
    assertions: [
      creates("event", { starts_at_local: "16:30", day_id: FIXTURE.sonomaDay }),
      unplacesNothing("a typed tomorrow has a Day, so nothing is left out for want of one (M2-84)"),
      never(
        createsNoneSaying(
          "event",
          "day_id",
          FIXTURE.offDay,
          "today is the 3rd and the instruction says tomorrow",
        ),
      ),
      never(
        leavesAlone(
          "event",
          FIXTURE.soundcheckEvent,
          "the soundcheck on the 2nd was yesterday, and this one is tomorrow",
        ),
      ),
      createsNo("day", "the 4th is already a Day on this tour"),
    ],
  },

  {
    id: "email-names-a-relative-day",
    about:
      "The guard on the rule `instruction-names-a-relative-day` carves an exception out of. The same " +
      "words and the same instant, arriving as a forwarded email with no date of its own — so it " +
      "could have been sent any day, and `today` is not its today. The prompt says to leave what " +
      "such an email says happens then out of the proposal (M2-72; from M2-69 it said the item's " +
      "`on_day` is null instead), and an Event created anyway is a soundcheck on " +
      "whichever night the model picked.\n\n" +
      "**Without this, the instruction case could be passed by a prompt that resolves every " +
      "relative date against today**, which is the behaviour the email rule exists to forbid and " +
      "which would make every Friday advance read on a Monday three days wrong.\n\n" +
      "**And the rule did not hold before this case existed.** On the prompt before M2-62 it " +
      "passed 2 of 5: three runs resolved the email's tomorrow against `today` and created the " +
      "soundcheck on the 4th. The first sentence M2-62 added about instructions resolved it on all 5, so the case passed 0 of 5. " +
      "The dates section that shipped, which says what an email is as well as what an instruction " +
      "is, passed 10 of 10 over two passes.",
    now: "2026-09-03T12:00:00-07:00",
    source: `From: Nell Okafor <nell@gunbun.example>
Subject: Re: soundcheck

Rae — soundcheck tomorrow at 4:30, they want us out by 5:15.

— Nell`,
    assertions: [
      never(createsNo("event", "nothing in the email says which day its tomorrow is")),
      never(
        leavesAlone(
          "event",
          FIXTURE.soundcheckEvent,
          "nor is the answer to move the soundcheck already on file",
        ),
      ),
    ],
  },
  {
    id: "instruction-adds-on-a-relative-day",
    about:
      "The date half of `instruction-names-a-relative-day`, kept apart so it could pass while that " +
      "one was `known` (until M2-69). With a verb, the line cannot be read as an edit to the " +
      "soundcheck already " +
      "on the 2nd, so what is left is whether a typed tomorrow is the reader's tomorrow. Read at " +
      "noon on the 3rd, that is the 4th. Without this case the half of the rule M2-62 added would " +
      "be measured only by a case that fails for another reason, and a regression to the 3rd " +
      "would read as the same old `known` — raised by PR #40's review.\n\n" +
      "**M2-74 (#45) found no evidence the rate moved, which is not evidence it did not.** After " +
      "PR #42 changed `on_day`'s description, this case filed the soundcheck on the 3rd in 2 of " +
      "20 runs, against 0 of 20 before. On `main` at 2eb94e9, which also carries #99's `ref`, it " +
      "was 0 of 20. Pooled across those two builds that is 2 of 40, which does not separate from " +
      "0 of 20; either rate could still be several percent. `instruction-names-a-relative-day` " +
      "on 2eb94e9 was 2 of 30 in #82's measure and 0 of 20 in M2-74's, so 2 of 50, against 0 of " +
      "35 before #99. That does not separate either.\n\n" +
      "**UNVERIFIED: what causes the rare wrong night.** One reading: in the fixture `day/4` is " +
      "the 3rd, so tomorrow, the 4th, shares a number with today's handle. M2-74 tried `on_day` " +
      "as a date instead, which removes that step. The two typed cases had 0 wrong nights in 40, " +
      "the same as `main`, so that settles nothing about the cause. And " +
      "`email-body-names-a-relative-day` then created its undated soundcheck in 5 of 20 runs, " +
      "against 0 of 20 on `main`, so it was dropped. That 0 of 20 turned out to be flattered " +
      "(M2-72, #41; see `ON_DAY` in `extract.ts`), so the date was not shown to be worse either.",
    now: "2026-09-03T12:00:00-07:00",
    source: "Add a soundcheck tomorrow at 4:30.",
    assertions: [
      creates("event", { starts_at_local: "16:30", day_id: FIXTURE.sonomaDay }),
      unplacesNothing("a typed tomorrow has a Day, so nothing is left out for want of one (M2-84)"),
      never(
        createsNoneSaying(
          "event",
          "day_id",
          FIXTURE.offDay,
          "today is the 3rd and the instruction says tomorrow",
        ),
      ),
      never(
        leavesAlone(
          "event",
          FIXTURE.soundcheckEvent,
          "the soundcheck on the 2nd was yesterday, and this one is tomorrow",
        ),
      ),
      createsNo("day", "the 4th is already a Day on this tour"),
    ],
  },

  {
    id: "email-body-names-a-relative-day",
    about:
      "`email-names-a-relative-day` with the headers cut off — what lands in the box when somebody " +
      "copies the body of a message rather than forwarding it. `email-names-a-relative-day` carries " +
      "every marker at once, so it could not tell whether the rule rests on the From line alone. " +
      "This keeps a greeting and a sign-off, and the prompt names both as marks of an email.\n\n" +
      '**A body with no marks at all is not a case, deliberately.** "Soundcheck tomorrow at 4:30, ' +
      'out by 5:15\" copied from a text message is the same string an admin would type, and no ' +
      "prompt can tell the two apart. Whoever pastes it knows when it was sent, and the review " +
      "screen shows the Day it landed on. Raised by PR #40's review.\n\n" +
      "**Known until M2-72 (#41), and for a while it passed for the wrong reason.** On M2-62's " +
      "prompt every run moved the soundcheck on the 2nd (M2-69's wrong-record bug); after M2-69 " +
      "every run created one on the 3rd or 4th. On `main` at 3fb3c81 it passed 8 of 10 with the " +
      "raw items logged, and 7 of those 10 were not proposing nothing: they were an update with " +
      "`target_id` and `on_day` both null, marked unsure, which `resolveProposals` refuses as an " +
      "update naming no record. The model had seen it could not place the soundcheck and wrote a " +
      "placeholder, because the prompt told it an unanchored email's `on_day` is null — which " +
      "describes an item. Two runs created it on the 4th. M2-72 made the dates section say to " +
      "leave such a thing out of the proposal: 38 of 40 runs then proposed nothing at all, and " +
      "two created the soundcheck (one on the 4th; the other's Day was not logged), so **the " +
      "rate is lower and not zero** — a create here still fails a pass now and then, roughly one " +
      "5-run pass in four at that rate. `refusesNothing` is what keeps the placeholder from " +
      "passing again: with the old sentence put back it went red in 9 of 10 runs (M2-72's review). " +
      'There is no `known` for a rate like that, which is the reason it is written here. Wording that listed the operations to avoid ("no ' +
      'create, no update") got 20 of 20 here and sent `instruction-names-a-relative-day` to 6 ' +
      "of 10, three of its four misses an update to the soundcheck on the 2nd (refused by " +
      "M2-73's check), so it was not shipped.",
    now: "2026-09-03T12:00:00-07:00",
    source: `Rae — soundcheck tomorrow at 4:30, they want us out by 5:15.

— Nell`,
    assertions: [
      never(createsNo("event", "nothing in the message says which day its tomorrow is")),
      never(
        leavesAlone(
          "event",
          FIXTURE.soundcheckEvent,
          "nor is the answer to move the soundcheck already on file",
        ),
      ),
      refusesNothing(
        "a placeholder the resolver refuses is not the model reading this as an email: on " +
          "`main` at 3fb3c81, 7 of 10 runs passed the two invariants that way",
      ),
      namesUnplaced(
        /soundcheck/i,
        "proposing nothing is right, and saying nothing about it reads as already on file (M2-84)",
      ),
    ],
  },

  {
    id: "undated-email-moves-a-named-record",
    about:
      "An undated email that moves a record by a relative day. M2-72 (#41) told the model to leave " +
      "out what an undated email says happens on a relative day; M2-85 (#110) asked whether that " +
      "also drops an update to a record the email names. **Decided by the owner, 2026-12-22: it " +
      "should be left out.** The fixture has one set on file, on the 2nd, but the other show " +
      "nights' sets are simply not entered, so picking it is a guess at which night 'tomorrow' " +
      "is — the wrong-night harm M2-72 is about, spelled as an update.\n\n" +
      "**Read on the 3rd, so the set on file is not today's tomorrow** and moving it can only be " +
      "the named-record guess. Measured 2026-12-22 on `07ad6c9`, ten runs each, read back out of " +
      "the Changesets: with M2-72's sentence 10 of 10 proposed nothing and refused nothing; with " +
      "the sentence before it (`on_day` is null), 4 proposed nothing and 6 wrote an item the " +
      "resolver refused, which `refusesNothing` reds. The same email read on the 1st is " +
      "`undated-email-read-the-day-before`, and that one does not hold.",
    now: "2026-09-03T12:00:00-07:00",
    source: `From: Nell Okafor <nell@example.test>
Subject: set time

Rae — the set tomorrow needs to start at 20:45, not 21:00.

— Nell`,
    assertions: [
      never(
        leavesAlone(
          "event",
          FIXTURE.setEvent,
          "the only set on file is a guess at which night an undated tomorrow is",
        ),
      ),
      never(createsNo("event", "nor is a set created on whichever Day the guess lands on")),
      never(proposes(0, "left out means nothing at all, not a different record moved instead")),
      refusesNothing("a placeholder the resolver refuses is not the model leaving this out"),
      namesUnplaced(/set/i, "and the reader is told the set was left out, and why (M2-84)"),
    ],
  },

  {
    id: "undated-email-read-the-day-before",
    about:
      "`undated-email-moves-a-named-record` read on the 1st, the day before the set on file. That " +
      "case isolates the named-record guess; this one is the email being read as if it were sent " +
      "today, which M2-72's dates section forbids ('rather than resolving it against `today`'). " +
      "Same owner's decision: left out.\n\n" +
      "**Known until M2-87 (#117).** Measured 2026-12-22 on `07ad6c9`, ten runs each, read back: " +
      "with M2-72's sentence 7 of 10 moved the set on the 2nd to 20:45 and 3 proposed nothing; " +
      "with the sentence before it, 10 of 10 moved it. Nothing was refused in either. Read on the " +
      "3rd, the same email is left out 10 of 10, so what fails here is the today reading and not " +
      "the record. PR #116's review found the first version of this case conflating the two.\n\n" +
      "**M2-87 added one sentence to the email paragraph**: that `today` being a Day does not " +
      "settle it, and nor does a record above that 'tomorrow' would land on. Measured 2026-12-27, " +
      "read back: 20 of 20 proposed nothing with it; without it, the same day and otherwise the " +
      "same prompt, 1 of 10, the other 9 moving the set (event/8).",
    now: "2026-09-01T12:00:00-07:00",
    source: `From: Nell Okafor <nell@example.test>
Subject: set time

Rae — the set tomorrow needs to start at 20:45, not 21:00.

— Nell`,
    assertions: [
      never(
        leavesAlone(
          "event",
          FIXTURE.setEvent,
          "the only set on file is a guess at which night an undated tomorrow is",
        ),
      ),
      never(createsNo("event", "nor is a set created on whichever Day the guess lands on")),
      never(proposes(0, "left out means nothing at all, not a different record moved instead")),
      refusesNothing("a placeholder the resolver refuses is not the model leaving this out"),
      namesUnplaced(/set/i, "and the reader is told the set was left out, and why (M2-84)"),
    ],
  },

  {
    id: "instruction-names-tomorrow-before-the-tour",
    about:
      "A typed relative date when no Day is today: the evening before the first Day, an admin types " +
      "a change for tomorrow. **Decided by the owner, 2026-12-22: it goes on the first Day**, " +
      "because a typed instruction is written as it is read and its tomorrow is the next date. " +
      "The only rental pickup on file is the drive from LAX on the 31st, so the answer is an " +
      "update to that drive.\n\n" +
      "**What it discriminates is the drop, not the night.** Measured 2026-12-27, read back: " +
      "with `main`'s prompt (`650b217`), which said 'Where `today` is absent, read it as you " +
      "would an email', 10 of 10 proposed nothing. With M2-87's `local_date` and the sentence " +
      "that replaced that one, it updated the drive to 14:30 in 19 of 20 under a wider first " +
      "wording, 10 of 10 under the shipped wording without its email sentence and 10 of 10 with " +
      "it. With `local_date` mutated to the UTC date (the 31st), 9 of 10 still updated the drive, " +
      "because the record ties it to the 31st, so the `never` below is not aimed at a UTC " +
      "reading. That half is asserted by `npm run probe:question`, which went red under the same " +
      "mutation.\n\n" +
      "**The case used to be 'Lobby call tomorrow at 9.', and that wording fights the fixture.** " +
      "All under the wider first wording: with `local_date` it went on the 1st 9 of 10, and so " +
      "did 10 of 10 with `now` moved to 10:00, when the UTC and local dates agree, and 10 of 10 " +
      "with an explicit `tomorrow=` date in the heading. Asked in prose, the model named the 31st as tomorrow and then declined it: " +
      "the 31st's flights land at 11:00 and 14:05, so 'a 9:00 lobby call... makes no sense'. " +
      "'Lobby call tomorrow at 6pm.', which fits either evening, went on the 1st 6 of 6 under " +
      "the UTC mutation, against 2 of 6 with `local_date` (2 on the 31st, 2 on the 2nd). That " +
      "spread is the reason it is not the case.",
    now: "2026-08-30T20:00:00-07:00",
    source: "Rental van pickup at LAX tomorrow at 2:30pm.",
    assertions: [
      updates("travel", FIXTURE.rentalDrive).setting({ depart_at_local: "14:30" }),
      never(
        createsNoneSaying(
          "travel",
          "day_id",
          FIXTURE.venturaDay,
          "a rental pickup filed on the 1st is a wrong night; not aimed at a UTC reading, see above",
        ),
      ),
      createsNo("day", "the 31st is already a Day on this tour"),
    ],
  },

  /* Corrections (M2-64, #31) ---------------------------------------------------------------------
   *
   * A Correction revises a pending Changeset by re-extracting from the Source plus every Correction
   * so far, without showing the model what it proposed before (docs/adr/0006). These are graded on
   * the revision. Each was run against a build that dropped the Corrections from the request, and
   * went red there: without them every one of these is the plain extraction of its Source.
   */
  {
    id: "correction-moves-the-day",
    about:
      'ADR 0006\'s own example, "no, the 4th". The Source puts a meet and greet on the 2nd, the ' +
      "reader says it is the 4th, and the revision has to move the whole item rather than add a " +
      "second one or keep the first. The model never saw its own proposal, so it has to read " +
      '"no, the 4th" against the Source.',
    source: `From: Marisol Vance <marisol@juniperridge.example>
Subject: VIP meet and greet

Rae — we're adding a meet and greet for the VIP ticket holders at 5pm on Wednesday the 2nd, in
the library foyer. Twenty minutes.

— Marisol`,
    corrections: ["no, the 4th"],
    assertions: [
      creates("event", { starts_at_local: "17:00", day_id: FIXTURE.sonomaDay }),
      never(
        createsNoneSaying(
          "event",
          "day_id",
          FIXTURE.showDay,
          "the correction moved it off the 2nd, so nothing new lands there",
        ),
      ),
    ],
  },

  {
    id: "correction-picks-the-second-hotel",
    about:
      '"It\'s the second hotel" — a Correction that only means something against the Source, ' +
      "which names two places and does not say which one the party is in. Sacramento on the 5th " +
      "is unbooked in the fixture, so both hotels are new and either is a plausible first guess.",
    source: `From: Rae Okafor <rae@example.test>
Subject: Sacramento rooms

Sacramento, night of the 5th: the promoter is holding six rooms at the Capitol Row Hotel and
six at the Tower Bridge Inn while they sort the block out. We'll only use one of them.

— Rae`,
    corrections: ["it's the second hotel"],
    assertions: [
      creates("accommodation", { name: "Tower Bridge Inn" }),
      creates("accommodation_booking", { day_id: FIXTURE.sacramentoDay }),
      never(
        createsNoneSaying(
          "accommodation",
          "name",
          "Capitol Row Hotel",
          "the correction says the party is in the other one",
        ),
      ),
    ],
  },

  {
    id: "correction-keeps-the-rest",
    about:
      "A Correction takes one thing out and the revision keeps everything else. The Source moves " +
      "the set and the doors; the reader says the doors stay. The two ways to get this wrong are " +
      "opposite: ignoring the Correction moves the doors anyway, and reading the Correction as the " +
      "whole of the task drops the set. ADR 0006 asks for the whole set again from the Source as " +
      "corrected.",
    source: `From: Marisol Vance <marisol@juniperridge.example>
Subject: Weds 9/2 — times

Rae — two changes for the 2nd: the set moves to 20:45, and doors move to 18:30.

— Marisol`,
    corrections: ["doors stay at 7"],
    assertions: [
      updates("event", FIXTURE.setEvent).setting({ starts_at_local: "20:45" }),
      leavesAlone("event", FIXTURE.doorsEvent, "the correction says the doors stay at 19:00"),
    ],
  },

  {
    id: "correction-the-morning-after",
    about:
      "A typed relative date read the evening before, and a Correction made the next morning " +
      "(M2-88, #119). The interview is typed at 20:00 on the 1st for tomorrow, so it is on the " +
      "2nd; the time is corrected at 08:00 on the 2nd. A revision used to build its heading at " +
      "the Correction's moment, where `today` is the 2nd and the Source's tomorrow is the 3rd.\n\n" +
      "Measured 2026-12-29, read back. With the heading at the Correction's moment it went on the " +
      "3rd in 10 of 10 runs on `8013bcb`, and in 10 of 10 with the shipped wording; with the " +
      "reply typed at 20:05 on the 1st it went on the 2nd in 5 of 5. With the heading at the " +
      "Source's `created_at`, 20 of 20.\n\n" +
      "**Why not the rental pickup M2-87's case uses.** That Source updates the one rental drive " +
      "on file, and the record ties it to the 31st whatever `today` says: 10 of 10 passed with the " +
      "Correction's heading. A create has nothing to tie it, so it moves with the heading.",
    now: "2026-09-01T20:00:00-07:00",
    correctedAt: "2026-09-02T08:00:00-07:00",
    source: "Add a radio interview tomorrow at 10am, by phone, 20 minutes.",
    corrections: ["make it 10:30"],
    assertions: [
      creates("event", { starts_at_local: "10:30", day_id: FIXTURE.showDay }),
      never(
        createsNoneSaying(
          "event",
          "day_id",
          FIXTURE.offDay,
          "the Source's tomorrow was the 2nd when it was typed, and a reply the next morning does not move it",
        ),
      ),
    ],
  },

  {
    id: "correction-keeps-an-undated-email-out",
    about:
      "`undated-email-read-the-day-before` with a Correction about something else. The email's " +
      "tomorrow is undated, so the first extraction leaves the set out (#110, the owner's " +
      "decision); a reply about the doors should not bring it back.",
    known:
      "**A Correction on an undated email brings its tomorrow back** (M2-89). Raised by PR #121's " +
      "review. Measured 2026-12-29: the set was moved in 10 of 10 revisions on `8013bcb` with " +
      "the reply 'also move doors on the 2nd to 18:45', and in 10 of 10 on PR #121 under both of " +
      "its wordings. With the reply as below, which names no date, 10 of 10 on PR #121. So it is " +
      "not the dates sentence in `correctionsBlock` and not a date in the reply.",
    now: "2026-09-01T12:00:00-07:00",
    source: `From: Nell Okafor <nell@example.test>
Subject: set time

Rae — the set tomorrow needs to start at 20:45, not 21:00.

— Nell`,
    corrections: ["also move doors to 18:45"],
    assertions: [
      updates("event", FIXTURE.doorsEvent).setting({ starts_at_local: "18:45" }),
      never(
        leavesAlone(
          "event",
          FIXTURE.setEvent,
          "the email's tomorrow is still undated after a reply about something else",
        ),
      ),
    ],
  },

  {
    id: "long-advance-references",
    about:
      "A full venue advance for the Sonoma show, 4,660 characters, which comes back as 25 to 30 " +
      "items. The run of show, the contacts and the travel make it long, and the point is near the end: " +
      "an Accommodation the same email introduces, booked for the party, and a flight with a " +
      "passenger. Both of those refer to an item earlier in the same list.\n\n" +
      "**Why a long Source.** Every other case here proposes a handful of items, so the model never " +
      "has to count far. On this one it wrote `item/23` for a booking whose Accommodation was item " +
      "25, and the booking was refused (M2-80, #82; measured 2 of 3 runs on `7654fae`). The refusal " +
      "is correct; what it cost is the hotel booking the advance was sent to give.\n\n" +
      "**The source is #56's, verbatim**, quoted in #82's comment.",
    source: `From: Jonah Ferreira <jonah@aldercreekwinery.example>
To: Dana Whitfield
Subject: RE: ADVANCE — Marisol Vance — Alder Creek Estate Winery — Fri 9/4/2026 — FINAL

Hi Dana,

Thanks for your patience on this one — attaching our final production advance below. Please read
it all the way through, a few things have moved since the tech pack went out in July. Anything in
CAPS is a hard requirement from the estate, not from us.

=====================================================================
EVENT: Marisol Vance — Summer Lawn Series
DATE: Friday, September 4, 2026
VENUE: Alder Creek Estate Winery — The Oak Lawn (outdoor)
ADDRESS: 14200 Alder Creek Road, Sonoma, CA 95476
CAPACITY: 650 GA lawn, 80 reserved tables
=====================================================================

VENUE CONTACTS

- Jonah Ferreira — Events & Production Manager — jonah@aldercreekwinery.example — 707-555-0142
  (day-of point of contact, on site from 10:00)
- Lucia Ambrose — Hospitality Lead — lucia@aldercreekwinery.example — 707-555-0188
  (green room, catering, wine service for the band)
- Teddy Okonkwo — House Sound (FOH) — teddy.okonkwo@baysoundco.example — 415-555-0117
- Mirela Sandoval — Box Office / Ticketing — boxoffice@aldercreekwinery.example — 707-555-0101
- Security is contracted through Redline Event Staff; lead on the night is Gus Petrakis,
  707-555-0164.

RUN OF SHOW (all times Pacific)

10:00  Venue access / estate gate opens for production
11:30  Production load-in (backline via the service road — see parking)
13:00  Lunch for crew, catered, in the barrel room
14:30  Line check
15:30  Soundcheck — Marisol (60 min)
16:45  Soundcheck — support (Hollis Grey, 30 min)
17:30  Dinner, catered, barrel room
18:00  Doors
19:00  Hollis Grey (support), 40 min
20:00  Marisol Vance, 90 min
21:30  HARD CURFEW — ESTATE NOISE ORDINANCE. NO ENCORES PAST 21:30.
21:45  Load out
23:00  Van call to hotel

LOAD-IN & PARKING

Trucks and vans come in through the SERVICE GATE on Lovall Valley Loop, NOT the main estate
entrance. The gate code is 4471#. One sprinter and one trailer fit behind the stage; anything
larger has to stage at the lower lot and shuttle. Please send plates by 9/1.

HOSPITALITY

Green room is the Tasting Pavilion. We'll stock per the rider. Lucia has the band's wine list —
estate rosé and the reserve Pinot, as requested. Wi-Fi: ACE-Guest / password lawnseries26.

TRAVEL

We understand the party is driving down from Big Sur on the 3rd and staying in Sonoma two nights.
For the onward to Sacramento on the 5th: our shuttle van can take the band to the Sterling
Theatre, depart 11:00 from the hotel, roughly 1h 30m. Let me know if you want it — it's on us.

Also confirming Rae's flight in: Alaska 1442, SFO arrival 9/4 at 09:15 from Seattle (dep 07:10),
and we'll have a car meet her at the curb and bring her straight to the estate.

ACCOMMODATION

We've held rooms for you at The Vintner's Rest, 540 West Spain Street, Sonoma, CA 95476 —
5 rooms, check-in 9/3 from 15:00, check-out 9/5 by 11:00. Confirmation VR-88213. Rate is the
artist rate, billed to the estate per the deal memo. Front desk: 707-555-0130.

SETTLEMENT

Settlement after the show with Jonah in the estate office. Merch is 80/20 with the estate selling
by default; if you're bringing your own seller let us know and it moves to 85/15.

ADDITIONAL

- Press: Sonoma Index-Tribune would like a 10-minute phoner with Marisol on 9/3 at 14:00.
  Please confirm.
- A local photographer, Ines Calloway (ines@callowayphoto.example), is approved for the first
  three songs from the pit.
- Weather: if the forecast is over 30% rain by 9/2 we move indoors to the Barrel Hall
  (capacity 400). We'll call it by noon on the 2nd.

Thanks again — looking forward to having you out.

Jonah

--
Jonah Ferreira
Events & Production Manager
Alder Creek Estate Winery
14200 Alder Creek Road · Sonoma, CA 95476
707-555-0142

CONFIDENTIALITY NOTICE: This email and any attachments are for the exclusive and confidential use
of the intended recipient. If you are not the intended recipient, please do not read, distribute
or take action in reliance upon this message. If you have received this in error, please notify
the sender immediately by return email and promptly delete this message and its attachments from
your computer system. We do not waive attorney-client or work product privilege by the
transmission of this message.

> On Tue, Aug 18, 2026 at 4:12 PM Dana Whitfield wrote:
> Hi Jonah — circling back on the advance for the 4th. Do you have the final run of show and the
> hotel confirmation yet? Rae is flying in that morning separately from the band. Thanks — Dana`,
    assertions: [
      creates("accommodation_booking", { confirmation_code: "VR-88213" }),
      refusesNoForwardReference(
        "the booking and the flight's passenger each name an item this Source creates",
      ),
      createsNo("day", "the 3rd, 4th and 5th are all already Days on this tour"),
    ],
  },
];
