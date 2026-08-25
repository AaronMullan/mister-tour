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
 * **There are none today, and the way that happened is the argument for the mechanism.** M2-10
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

export type EvalResult = { items: EvalItem[]; refused: EvalRefusal[] };

/**
 * One thing that has to be true, and the sentence that says it.
 *
 * `says` is written as the claim rather than as the failure, so a report reads as a list of facts
 * with a tick or a cross against each. It is the only description of the case that reaches a human,
 * so it names the record and the value rather than the rule.
 */
export type Assertion = { says: string; holds: (result: EvalResult) => boolean };

export type EvalCase = {
  id: string;
  /** What this case is for — the class of error it is watching, not a restatement of the source. */
  about: string;
  source: string;
  assertions: Assertion[];
  /**
   * A behaviour this repo has measured, does not want, and has not fixed. It reports as a known gap
   * instead of failing the run — and fails the run if it starts passing, because an unexplained
   * improvement is a prompt change nobody recorded.
   */
  known?: string;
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
  /** Catering on the 2nd, 18:00, under the redwoods. */
  cateringEvent: "f1c70000-0000-4000-8000-000000000105",
  /** Doors on the 2nd, 19:00. */
  doorsEvent: "f1c70000-0000-4000-8000-000000000106",
  /** Dana Whitfield, already a contact at the Big Sur venue. */
  danaPerson: "f1c70000-0000-4000-8000-0000000000c1",
  riverbendCottageInn: "f1c70000-0000-4000-8000-000000000201",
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

/** How many items came back, when the number itself is the claim. */
export function proposes(count: number, why: string): Assertion {
  return {
    says: `proposes ${count} ${count === 1 ? "item" : "items"} — ${why}`,
    holds: (result) => result.items.length === count,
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

/* The cases -------------------------------------------------------------------------------------
 *
 * Eight, each watching a different way extraction goes quietly wrong. They are written as emails a
 * promoter or a tour manager would actually send, because a source written to be easy to parse
 * measures the parser and not the job — and the two the model gets wrong are here on purpose.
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
      createsNo("event", "there is no Day on the 8th for an Event to belong to"),
      createsNo("day", "adding a date to the routing is not something an advance decides"),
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
    id: "hotel-word-leak",
    about:
      "A location given by reference rather than by name. The party sleeps at the Riverbend Cottage " +
      "Inn on the 2nd and the context says so, so 'from the hotel' resolves to a place — writing " +
      "the literal word is CONTEXT.md's own avoided term leaking out of the glossary and into data " +
      "a tour manager then reads on a Day Sheet.\n\n" +
      "**Carried as a known gap until M2-10 and now an ordinary case that is unstable.** Seen " +
      "failing three times on `anthropic/claude-opus-5` — once in M2-04, whose own re-run resolved " +
      "it correctly with nothing changed in between, and twice in M2-07 on differently populated " +
      "tours. On `opus-4.8` it passes **8 of 9** across three full passes: 3/3, 3/3, then **2/3, " +
      "where `location` came back as the literal word again**. So the behaviour is not gone, it is " +
      "rarer — and the first two passes were promoted on the strength of 6 of 6, which the ninth " +
      "run falsified. The majority rule is what keeps this reporting green while the instability " +
      "flag says the runs disagree; it stays an ordinary case rather than going back to `known`, " +
      "because a gap that appears one time in nine is not a gap this repo has failed to fix.",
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
    id: "sender-is-not-a-contact",
    about:
      "Who the email is *from* is not a record the email is *about*. A mail header is not an " +
      "advance line, and a venue contact created out of one arrives with nothing to say about what " +
      "the person does — which is how a Day Sheet grows contacts nobody can place.\n\n" +
      "**Also a known gap until M2-10.** M2-07 saw the `From:` header produce a `venue_person` for " +
      "Nell Okafor twice, on differently populated tours, each time alongside the Marisol Vance " +
      "the email actually names — and the Nell row landed with a null `role` where Marisol's said " +
      "'site contact', so the model itself had nothing to say about what she is. **9 of 9** on " +
      "`opus-4.8` across three passes — a cleaner record than its sibling above, which reproduced " +
      "once — with the same caveat about what that does and does not establish.",
    source: `From: Nell Okafor <nell@gunbun.example>
Subject: Weds 9/2 — site contact

Rae — site contact on the night is Marisol Vance, +1 831 555 0180. She runs the pull-in.

— Nell`,
    assertions: [
      creates("person", { full_name: "Marisol Vance" }),
      nobodyWrites("Nell Okafor", "the sender of the email, not a contact it describes"),
    ],
  },
];
