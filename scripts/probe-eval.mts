/**
 * Run the extraction eval set (M2-10) and report what the model does — repeatedly, because once is
 * not a measurement.
 *
 *   npm run probe:eval              # every case, five runs each
 *   npm run probe:eval -- --runs 1  # one run each; reports, and refuses to call it a result
 *   npm run probe:eval -- set-time-moves hotel-word-leak
 *   npm run probe:eval -- --sort    # the sorter's labelled cases instead (M2-81), pennies
 *   npm run probe:eval -- --questions  # answering a question, as crew (M2-68)
 *
 * **Run one pass at a time against a stack, even from separate worktrees.** Every pass signs in as
 * the same account (`signedInClient`, `scripts/probe-session.ts`), and on 2026-12-20 (M2-80) one of
 * two parallel passes failed with `AuthApiError otp_expired`; run one after the other they worked.
 * **So a different `PROBE_EMAIL` per worktree is not a way round it**: each extraction pass also
 * begins by deleting every Source labelled `eval:` (see `LABEL`), another pass's included. That
 * second collision is read off the code, not observed.
 *
 * **This costs money, which is why it is a probe and not part of `npm run db:test` or of CI.**
 * Eighteen cases at five runs is ninety calls, about **$2.25** — scaled from the $0.025 a call
 * below, not billed; it was eight at three, twenty-four
 * calls, until M2-14 added a case and raised the default, M2-17 added a tenth, M2-48 a twelfth and
 * M2-62 six more.
 * Keep this figure and the one in `requireFixture`'s error message in step — they disagreed once
 * already and PR #65's review is what found it.
 *
 * **$0.025 a call is the figure to size a pass with.** Measured across M2-17's 102 calls off the
 * key's own `quota.currentSpend` before and after — $2.5456, which is arithmetic on a billed total
 * rather than a token estimate, and the one to use when the budget is what decides the run count.
 * **That method no longer works as written**: since M3-08 the gateway serves these calls on a
 * team-wide bring-your-own-key Anthropic key, so the API key's `currentSpend` stays near zero and
 * the spend appears in the Claude Console's usage page for the organization that key belongs to —
 * read the promotional-credit balance there before and after instead. And a pass now spends the
 * same monthly plan credits production extraction runs on, so the $2.25 above comes out of that.
 *
 * **It does not reconcile with the figure below, and PR #65's review was right that the two were
 * left standing side by side.** The old pass was measured at 185,697 input and 3,386 output tokens
 * — **$1.01 before M2-12 and about $0.53 after it**, because a pass keeps one cache entry warm end
 * to end and reads it on every call. But $0.53 over 45 calls is $0.0118 a call, half of what M2-17
 * billed and less than half AGENTS.md's "a warm call is about $0.028", while the "$0.022 a call"
 * this paragraph used to draw from it is in fact $1.01 ÷ 45 — the *pre*-cache number, quoted as
 * though it were the post-cache one. **UNVERIFIED: which of $0.53 and $2.5456/102 is wrong.** The
 * $0.53 is a token-total conversion nobody has re-derived and the $0.025 is a billed difference, so
 * the billed one is what this file now sizes with; the older claim is kept rather than overwritten
 * because it may be measuring a cheaper prompt rather than being wrong. A cold single call is
 * nearer four cents than two. CI has no gateway credential by design
 * (production authenticates by OIDC and the API key is the laptop's — AGENTS.md), and a check that
 * spends on every pull request is a check somebody turns off.
 *
 * It is **not** the only thing here that costs money, which an earlier version of this sentence
 * claimed: `scripts/probe-extract.mts` says "Costs a model call." in its second line and has since
 * M2-04. It is the only one that costs dozens.
 *
 * **What it exists to make possible is comparing two prompts**, which is the thing M2-04 could not
 * do and said so: its two observations disagreed with each other across a single pair of runs, and
 * "a single call is not evidence about prompt behaviour at all" is the sentence this file is the
 * answer to. So the report is shaped for a before-and-after — pass counts per case out of N, and
 * the token totals beside them, because M2-11 exists precisely so "that prompt change made
 * extraction worse" can be told from "that prompt change made extraction more expensive".
 *
 * **A pass is not a result until you have read what the model proposed and what was refused.** A
 * case scores the items that reached the Changeset, and `resolveProposals` (`extract.ts`) stands
 * between the model and those items: whatever it refuses lands in `changeset.refused`, not in
 * `items`, so a case asserting "nothing wrong was proposed" passes when the model proposed the
 * wrong thing and the resolver threw it away. That is how `email-body-names-a-relative-day` read
 * 20 of 20 on `main` before M2-72 (#41): with the raw proposals logged (PR #108, on `3fb3c81`) it
 * passed 8 of 10, and 7 of those 8 were a placeholder update naming no record that the resolver
 * refused, leaving the case an empty Changeset to pass on. So before
 * believing a pass that turns on absence, set `EXTRACT_LOG_PROPOSALS=1` to print every call's raw
 * proposals to stderr, and read the refusals the run wrote — this report does not print them, and
 * the next pass deletes the `eval:` Sources they hang off, so read them before running again:
 * `select c.refused from changeset c join source s on s.id = c.source_id where s.label like
 * 'eval:%'` through the `docker exec … psql` line in AGENTS.md (run on 2026-12-22; it answered).
 * `refusesNothing` in `eval-cases.ts` is the way to make that check part of the case.
 *
 * **It reads `model_call` back rather than trusting the return value.** `extractChangeset` hands
 * back `usage`, and the row is what M2-11 built to be the record; reading the row is also the only
 * way to see `cache_read_tokens`, which is not on the returned shape and is the number the very
 * next task turns on.
 */
import { NoObjectGeneratedError, NoOutputGeneratedError } from "ai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { extractChangeset, reviseChangeset, type ServedBy } from "@/lib/tour/extract";
import { type GroundingDay, groundingRows } from "@/lib/tour/grounding";
import { bookingsForNight } from "@/lib/tour/nights";

import { CASES, FIXTURE, type EvalCase, type EvalResult } from "./eval-cases";
import { evalQuestions } from "./eval-question";
import { evalSort } from "./eval-sort";
import { seededTourId, signedInClient } from "./probe-session";

/**
 * Every Source this writes wears it, and every earlier run's Sources are swept by it first.
 *
 * Deleting a Source cascades its Changesets and clears `source_id` on anything already written
 * (M2-01) — which is what a repeatable probe wants, and is the delete policy being exercised on the
 * way past. Nothing here approves anything, so nothing is ever written to the tour: an eval that
 * mutated the state it grounds against would give a different answer every run, which is the whole
 * failure it exists to detect.
 */
const LABEL = "eval:";

/**
 * **A pass is ninety calls and the cap is thirty (M2-66), so on the local stack this takes its calls
 * back off the cap as it goes.** After each extraction it sets `person_id` to null on that Source's
 * `model_call` rows, with the secret key. The rows and their token counts stay, so the report still
 * reads them. Only the attribution goes, and the cap counts rows that carry a Person.
 *
 * **Local only, by the URL and not by a flag.** On any other stack this is null and nothing is
 * detached, so a replay with `PROBE_ALLOW_REMOTE=1` stops at the cap and says so, rather than
 * rewriting the meter of a deployed project. Chosen by the owner on 2026-12-16 over a per-Person
 * override, which would be new schema, and over letting a pass stop at 30.
 */
const capReleaser: SupabaseClient<Database> | null =
  /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/.test(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
  )
    ? createClient<Database>(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SECRET_KEY!,
        { auth: { autoRefreshToken: false, persistSession: false } },
      )
    : null;

async function releaseTheCap(sourceId: string): Promise<void> {
  if (!capReleaser) return;

  const { error } = await capReleaser
    .from("model_call")
    .update({ person_id: null })
    .eq("source_id", sourceId);

  // Loud, because the symptom of this failing is the thirty-first call refused, which reads as the
  // model rather than as this.
  if (error) console.error("[eval] could not take a call back off the cap", error.message);
}

/**
 * **Five, up from three, and the number is the smaller half of what M2-14 changed here.**
 *
 * Three was chosen so a majority needs two, which is the least that can be a majority at all. It is
 * enough to tell a stable behaviour from a coin flip and it is not enough to say anything about a
 * rare one: three clean runs bound an invariant's rate below 63%, which the footer prints and which
 * is the honest reading of a clean report at that default.
 *
 * Five costs about a dollar for the whole set against three's fifty cents and bounds a clean
 * invariant at 45%. **Neither is a measurement of a rare defect**, and no affordable default is:
 * M2-14 measured `kind` at 2 of 20 before fixing it, and taking a clean result on that to 95%
 * confidence took forty runs, which is what it ran. That is what `--runs 20` and `--runs 40` on the
 * two or three cases in question are for, and the footer prints the bound a given report earned — so
 * the default is a routine regression sweep that states its own limits rather than a number
 * pretending to be enough.
 */
const DEFAULT_RUNS = 5;

/**
 * A gap between calls, because a full pass is two dozen of them back to back.
 *
 * Measured rather than guessed at, and it is not a guess about the limit either: two consecutive
 * calls during this file's own falsification run both came back
 * `GatewayRateLimitError: No access to this model at this time` after the SDK's two retries, on a
 * gateway that had answered a single call fine a minute earlier. M2-07 hit the same thing from the
 * paste box. So the failure mode is real and this is insurance rather than a cure — the SDK already
 * backs off inside a call, and nothing here retries a case, because a harness that retries until it
 * likes the answer is not measuring anything.
 */
const BETWEEN_CALLS_MS = 2_000;

/**
 * The one provider whose BYOK key the plan's credits pay for (M3-08, M3-11).
 *
 * **Written out, and NOT read off `EXTRACTION_ROUTING`**, which the first version did. That made the
 * check agree with whatever the pin said: with the pin moved to `bedrock`, measured on 2026-12-08,
 * it expected `bedrock` and failed only because the credential read `system`. The question is who
 * pays, and that does not change when the pin does.
 */
const PAID_BY_THE_PLAN = "anthropic";

/**
 * How many times one run may be *attempted* when the call never answered.
 *
 * **This is not retrying until the answer is liked, and the difference is the whole point.** A run
 * that answered is kept whatever it says — a failing assertion is a result and re-rolling it would
 * make this harness a machine for manufacturing green. What is retried is a call that produced no
 * answer at all, which is not a measurement of anything and is the distinction `runOnce` already
 * draws between `broke` and `passed`.
 *
 * It is here because the gateway made it necessary rather than because it seemed prudent. Measured
 * while building this file, against `anthropic/claude-opus-5`, which `EXTRACTION_MODEL` named at the
 * time: **4 answers in 57 probes over 19 minutes**, never two in a row, so a poll before starting
 * said nothing about the call after next. (AGENTS.md quotes 3 in 42 over 14 minutes — the same run,
 * read at the moment it was written up rather than when it was stopped. Nested windows, not two
 * measurements.) **M2-10 changed the model to `opus-4.8` for
 * exactly that reason and this stayed**, because the retry is not a workaround for one bad model —
 * a run that produced no answer is not a measurement whatever refused it, and a harness that
 * reported it as a failing case would blame a prompt for an afternoon on somebody's network. The
 * SDK's own retries sit inside each attempt — **two of them, so three requests**, per `maxRetries`
 * defaulting to 2 in `node_modules/ai/dist/index.d.ts`. This said "three retries", and a reader
 * sizing `ATTEMPTS_PER_RUN` against it would compute twelve gateway requests per run where there
 * are nine.
 */
const ATTEMPTS_PER_RUN = 3;

/** Backoff between attempts at the same run. Longer than `BETWEEN_CALLS_MS`, which is only pacing. */
const RETRY_MS = 15_000;

/**
 * A deadline on one call, for the reason `src/app/chat/actions.ts` has one: a gateway that accepts a
 * request and never answers hangs the caller, and nothing rejects, so no retry ever fires. On a
 * screen that costs somebody eight seconds of staring; here it strands an unattended two-dozen-call
 * pass with most of a dollar already spent. It was set longer than the Server Function's sixty
 * seconds because nobody is watching this one; M2-79 raised the Server Function's to the same 120,
 * so an eval case and a reader now get the same time. `extractChangeset` takes the signal for exactly
 * these two callers. Raised by review.
 */
const CALL_TIMEOUT_MS = 120_000;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Args = { runs: number; only: string[] };

function readArgs(argv: string[]): Args {
  const only: string[] = [];
  let runs = DEFAULT_RUNS;

  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--runs") {
      const given = Number(argv[i + 1]);
      if (!Number.isInteger(given) || given < 1) {
        throw new Error(`--runs takes a whole number of runs, got ${argv[i + 1]}`);
      }
      runs = given;
      i += 1;
      continue;
    }
    only.push(argv[i]);
  }

  return { runs, only };
}

/**
 * Is this Day covered by no booking anywhere on the Tour?
 *
 * **Asked as coverage and never as `day.accommodation_booking`**, which is the embed and answers
 * which bookings are FILED on the Day. PR #91's second review demonstrated the difference by
 * anchoring a 4→6 Sep stay on the Sonoma Day: the 5th was genuinely covered and an anchoring check
 * still reported it unbooked, so the case would have failed a model that correctly declined to
 * book it twice — with the harness green. That is the same mistake M2-48 exists to fix, made in
 * the guard for M2-48's own case.
 */
function uncovered(days: GroundingDay[], dayId: string): boolean {
  const day = days.find((each) => each.id === dayId);
  const all = days.flatMap((each) => each.accommodation_booking ?? []);

  return !!day && bookingsForNight(all, day).length === 0;
}

/**
 * Refuse to run against a database the cases do not describe.
 *
 * ADR 0003: "testing it against an empty database flatters it badly". Every expectation in
 * `eval-cases.ts` names a record `supabase/fixtures/day-sheet.sql` pins, so against a bare seed the
 * set Event does not exist, `set-time-moves` cannot pass however well the model behaves, and the
 * report is confident nonsense that costs about $2.25 to produce. This asks the grounding index the same
 * question the cases will and stops before spending anything.
 *
 * The figure the error message quotes is $2.25 for a default pass, not the "about a dollar" an
 * earlier draft of this paragraph carried — see the cost note at the top of the file, which PR
 * #65's review found disagreeing with a message three lines of code away from it, and which PR
 * #91's second review found stale again at ten cases when the set had reached twelve. M2-62 took
 * it to eighteen.
 *
 * It checks the index the model is actually shown rather than querying the tables directly, so a
 * record present in the database but missing from the context — which is the failure M2-03 is about
 * — is caught here too.
 */
async function requireFixture(
  supabase: SupabaseClient<Database>,
  tourId: string,
): Promise<{ days: number; events: number }> {
  const rows = await groundingRows(supabase, tourId);

  // Days hang off the Tour, and every Event, Travel leg and booking hangs off a Day — the shape
  // four queries return, not four top-level lists.
  const days = rows.tour.day ?? [];
  const events = days.flatMap((day) => day.event ?? []);

  const setEvent = events.find((event) => event.id === FIXTURE.setEvent);
  const sonoma = days.find((day) => day.id === FIXTURE.sonomaDay);
  const off = days.find((day) => day.id === FIXTURE.offDay);

  /*
   * **What the cases assume, not merely what exists**, and the difference cost a pass to find.
   *
   * This asked six existence questions until M2-17 and every one of them still answered yes on a
   * tour two cases could no longer be run against. Somebody approved the Changeset that
   * `scripts/probe-extract.mts` produces — an ordinary thing to do, and exactly what M2-06 is for —
   * and `public.apply_changeset` wrote four rows into the fixture's own records: the set moved from
   * 21:00 to 20:45, and Priya Raghunathan arrived as a Person with a venue contact beside her.
   *
   * Both are the ground `eval-cases.ts` stands on. `set-time-moves` sends an email asking for the
   * set at 20:45, which was then already true, so the model correctly proposed nothing and the case
   * failed 5 of 5. `person-not-on-file` asserts that somebody the context has never heard of gets
   * created, and the context had by then heard of her — so it asserted the opposite of correct
   * behaviour and failed for it. Neither is a fact about a prompt, and a report that says
   * `set-time-moves 0/5` under a prompt change is a revert waiting to happen.
   *
   * So the questions below are about values. That is the "prefer an assertion to a claim" rule
   * (AGENTS.md) pointed at the one claim this file was making implicitly and loudest: that the
   * fixture is still the fixture. The list is per case rather than exhaustive — a value no case
   * depends on is not asserted here, and the cost of that is the same as the grant lists AGENTS.md
   * warns about, so a new case that leans on a new value adds a line.
   */
  const wanted: [string, boolean][] = [
    ["the 2 Sep show Day", days.some((day) => day.id === FIXTURE.showDay)],
    ["the 3 Sep off Day", off !== undefined],
    ["the 4 Sep Sonoma Day", sonoma !== undefined],
    ["the set Event on the 2nd", setEvent !== undefined],
    ["catering on the 2nd", events.some((event) => event.id === FIXTURE.cateringEvent)],
    ["doors on the 2nd", events.some((event) => event.id === FIXTURE.doorsEvent)],
    /*
     * M2-62's relative-day cases. Without the soundcheck their `leavesAlone` invariants pass having
     * tested nothing; with anything already on the 4th, creating a soundcheck there stops being the
     * right answer; and with a Redwood Hollow Resort in the library, reusing it is right and
     * `creates("accommodation", …)` fails a correct model. Raised by PR #40's review.
     */
    [
      "the soundcheck on the 2nd still at 16:00",
      events.some(
        (event) =>
          event.id === FIXTURE.soundcheckEvent && event.starts_at_local?.startsWith("16:00"),
      ),
    ],
    ["nothing yet scheduled on the 4th", (sonoma?.event ?? []).length === 0],
    [
      "the Redwood Hollow Resort still absent from the org library",
      !rows.accommodations.some((where) => /redwood hollow/i.test(where.name)),
    ],
    [
      "the Riverbend Cottage Inn",
      rows.accommodations.some((where) => where.id === FIXTURE.riverbendCottageInn),
    ],
    [
      "Dana Whitfield at the Big Sur venue",
      rows.venues.some(
        (venue) =>
          venue.id === FIXTURE.venue &&
          (venue.venue_person ?? []).some((c) => c.person?.id === FIXTURE.danaPerson),
      ),
    ],
    // `set-time-moves` sends an email moving it to 20:45. Already there, and the email is a no-op.
    ["the set on the 2nd still at 21:00", setEvent?.starts_at_local?.startsWith("21:00") === true],
    // `person-not-on-file` is the whole point of her absence; `person-already-on-file` needs Dana.
    [
      "Priya Raghunathan still absent",
      !rows.people.some((who) => who.full_name.trim().toLowerCase() === "priya raghunathan"),
    ],
    /*
     * `day-with-no-schedule` and `running-order` are all creates, which only an empty Day produces
     * — and `where-the-party-sleeps` puts its drive on this Day, so the Travel has to be bare too.
     * The first version asked only about Events, which PR #65's review pointed out is not the
     * question the case in the same commit asks. A drive already on the 4th makes the model
     * correctly propose an `update`, the case fails 5 of 5, and this stays green.
     */
    [
      "the Sonoma Day still bare",
      (sonoma?.event ?? []).length === 0 && (sonoma?.travel ?? []).length === 0,
    ],
    /*
     * `where-the-party-sleeps` books the off Day. **Events, not only bookings and Travel**, and the
     * omission was not hypothetical: `scripts/probe-extract.mts` — the Source behind the drift that
     * prompted this whole hunk — ends "we've added a press day on the 3rd — two phoners from the
     * hotel, 11:00 and 11:45". The 3rd is this Day, and the prompt forbids creating a Day, so those
     * Events land here. The likeliest next drift was the one this check's own label claimed to
     * cover and did not. Raised by PR #65's review.
     */
    [
      "the off Day still with nothing on it",
      (off?.event ?? []).length === 0 &&
        (off?.accommodation_booking ?? []).length === 0 &&
        (off?.travel ?? []).length === 0,
    ],
    /*
     * `hotel-word-leak` resolves "the hotel" only because a booking at the Riverbend Cottage Inn sits on
     * the 2 Sep Day. The Accommodation itself being in the org library says nothing about that —
     * it is the booking that names which building the party is in that night, and M2-17 made the
     * dereference load-bearing by teaching the model to perform it. Raised by PR #65's review.
     */
    [
      "the 2 Sep booking still at the Riverbend Cottage Inn",
      (days.find((day) => day.id === FIXTURE.showDay)?.accommodation_booking ?? []).some(
        (booking) => booking.accommodation_id === FIXTURE.riverbendCottageInn,
      ),
    ],
    /*
     * `already-booked-that-night` asks whether the model declines to re-book a night something
     * already covers, so a fixture where nothing spans makes it a case about nothing: the 1st would
     * genuinely have no bed, booking it would be correct, and the assertion would fail the model for
     * being right. Asserted as COVERAGE rather than as two timestamps, because coverage is what the
     * case depends on and `coversNight` is what decides it — a check_out moved back by a day would
     * leave both columns populated and the case silently vacuous.
     */
    /*
     * The other two values `already-booked-that-night` leans on, and the block above says why a
     * lean needs a line: its positive half requires the model to CREATE both of these, so a tour
     * where somebody has already booked the 5th, or where a Capitol Row Hotel exists, fails the case
     * for a model behaving correctly. Raised by PR #91's review, which found the case leaning on
     * three values against one assertion.
     */
    ["the 5 Sep Sacramento Day still uncovered", uncovered(days, FIXTURE.sacramentoDay)],
    /*
     * The 3 Sep off Day, which nothing asserted until PR #91's SECOND review demonstrated the gap:
     * moving the Ventura stay's `check_out` to 4 Sep covers the 3rd and every precondition still
     * held, so `where-the-party-sleeps` and `a-room-held-back` would both run against an
     * already-booked night and a pass would buy a confident wrong report. M2-48's entry states that
     * the fixture stay is "deliberately not the 3rd"; this is that sentence made executable. The
     * hazard is new — before M2-48 no fixture booking carried dates, so nothing could span.
     */
    ["the 3 Sep off Day still uncovered by any stay", uncovered(days, FIXTURE.offDay)],
    [
      "the Capitol Row Hotel still absent from the org library",
      !rows.accommodations.some((where) => /capitol row/i.test(where.name)),
    ],
    [
      "the Ventura stay still spanning onto the 1 Sep Day",
      (() => {
        const ventura = days.find((day) => day.id === FIXTURE.venturaDay);
        const anchored =
          days.find((day) => day.id === FIXTURE.travelInDay)?.accommodation_booking ?? [];

        return (
          !!ventura &&
          bookingsForNight(anchored, ventura).some(
            (booking) => booking.accommodation_id === FIXTURE.seawardBeach,
          )
        );
      })(),
    ],
  ];

  const missing = wanted.filter(([, there]) => !there).map(([what]) => what);

  if (missing.length > 0) {
    throw new Error(
      `[eval] the grounding context is not what these cases are written against: ` +
        `${missing.join(", ")}.\n\n` +
        `Two ways that happens. A bare seed, where the fixture was never loaded — against that, ` +
        `the set Event does not exist and \`set-time-moves\` cannot pass however well the model ` +
        `behaves. Or an approved Changeset wrote into the tour, which is what M2-06 is for and ` +
        `which moves the ground under the expectations here. Either way the report would be ` +
        `confident nonsense costing about $2.25.\n\n` +
        `  supabase db reset\n` +
        `  docker exec -i supabase_db_mister-tour psql -U postgres -d postgres ` +
        `-v ON_ERROR_STOP=1 -f - < supabase/fixtures/day-sheet.sql\n\n` +
        `then re-run the invite, because a reset takes the account with it (AGENTS.md).`,
    );
  }

  return { days: days.length, events: events.length };
}

type RunOutcome = {
  /** Which assertions held, in the order the case declares them. */
  held: boolean[];
  passed: boolean;
  usage: { input: number | null; output: number | null; cacheRead: number | null };
  /** Who served the call, or null where nothing answered or the gateway did not say (M3-11). */
  served: ServedBy | null;
  /**
   * What `groundQuotes` found on the last version (M2-65, #32): items written, the ones the model
   * marked unsure, and the quotes dropped as not in the Source. Null where nothing was written.
   */
  quotes: { items: number; unsure: number; notFound: string[] } | null;
  ms: number;
  /**
   * The call never answered — a gateway 429, a dropped connection. Not a result about a prompt, and
   * the only thing worth attempting again.
   */
  broke: string | null;
  /**
   * The model answered and the answer was unusable — it did not match the schema, or it ran past
   * `maxOutputTokens` and stopped mid-sentence.
   *
   * **This used to be counted as `broke` and retried, which was wrong**, and the baseline run is
   * what showed it: `person-already-on-file` produced two `AI_TypeValidationError`s in a row and the
   * harness quietly tried again until one worked, so a model that returns garbage one time in ten
   * would have reported a clean sweep. A schema violation is the model failing at the job — it is a
   * measurement, it counts as a run, and it fails the case, because a proposal nobody can parse is
   * one an approver never sees. Only unreachability is retried.
   *
   * **One class of schema violation stopped arriving here in M2-15**, and the sentence above is why
   * it is worth saying rather than leaving to be noticed. A model that double-encodes its envelope —
   * `{"items": "{\"items\": [ … ]}"}`, whose content is correct — is unwrapped inside
   * `extractChangeset`, so the run succeeds, the case is graded on the proposals and this bucket
   * never sees it. That is not this file going soft: the proposals reaching the approver is exactly
   * what "a proposal nobody can parse" was measuring the absence of. The rate itself is still
   * countable, on `model_call.status = 'repaired'`, which is where it moved to.
   */
  unusable: string | null;
};

async function runOnce(
  supabase: SupabaseClient<Database>,
  tourId: string,
  organizationId: string,
  personId: string,
  probe: EvalCase,
): Promise<RunOutcome> {
  const blank = { input: null, output: null, cacheRead: null };

  const source = await supabase
    .from("source")
    .insert({
      organization_id: organizationId,
      tour_id: tourId,
      kind: "text",
      label: `${LABEL} ${probe.id}`,
      content: probe.source,
      /*
       * Only a case with Corrections puts its Source in the probe account's Thread, because a
       * Correction is refused on a Source that is not in its writer's own Thread (M2-64,
       * `correction_insert_own_thread`), and the card is written by the trigger on `source` only
       * when `created_by` is the writer. The sweep by label takes the cards with the Sources.
       */
      created_by: probe.corrections ? personId : null,
      /*
       * A case read at a pinned instant was typed at it, so its Source is written then too. A
       * revision reads the Source's relative words against `created_at` (M2-88, #119), and
       * against the real clock that would be December, a long way off the Tour.
       */
      ...(probe.now ? { created_at: new Date(probe.now).toISOString() } : {}),
    })
    .select("id")
    .single();

  if (source.error) {
    return {
      held: [],
      passed: false,
      usage: blank,
      served: null,
      quotes: null,
      ms: 0,
      broke: source.error.message,
      unusable: null,
    };
  }

  const started = Date.now();
  let result: EvalResult;
  let served: ServedBy | null;
  let quotes: RunOutcome["quotes"] = null;
  /*
   * Whether a model has answered in this run yet. In a Correction case (M2-64) a later step can
   * fail after the first extraction was paid for, and retrying the run would pay for it again —
   * the money-spending retry the block below was written to stop. Raised by PR #87's review.
   */
  let answered = false;

  try {
    const extraction = await extractChangeset(supabase, {
      sourceId: source.data.id,
      now: probe.now ? new Date(probe.now) : new Date(),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    answered = true;
    let current = extraction;
    /*
     * Every call's server, not only the last one's: a Correction case whose extraction was served on
     * the gateway's own key and whose revision was not would otherwise pass the BYOK check below.
     */
    const servers: (ServedBy | null)[] = [extraction.servedBy];

    /*
     * A Correction case (M2-64) is graded on the last revision, made the way `/chat` makes one: the
     * Correction is written, then the pending version is revised from it. One extraction plus one
     * call per Correction, and only the last is what the assertions read.
     */
    for (const content of probe.corrections ?? []) {
      const written = await supabase
        .from("correction")
        .insert({
          organization_id: organizationId,
          tour_id: tourId,
          source_id: source.data.id,
          content,
          created_by: personId,
        })
        .select("id")
        .single();

      if (written.error) {
        throw new Error(`[eval] could not write the correction: ${written.error.message}`);
      }

      current = await reviseChangeset(supabase, {
        changesetId: current.changesetId,
        correctionId: written.data.id,
        now: new Date(probe.correctedAt ?? probe.now ?? Date.now()),
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
      servers.push(current.servedBy);
    }

    result = { items: current.items, refused: current.refused, unplaced: current.unplaced };
    quotes = {
      items: current.items.length,
      unsure: current.quotes.unsure,
      notFound: current.quotes.notFound,
    };
    served =
      servers.find(
        (each) =>
          each !== null && (each.provider !== PAID_BY_THE_PLAN || each.credentialType !== "byok"),
      ) ??
      servers.findLast((each) => each !== null) ??
      null;
  } catch (thrown) {
    /*
     * Three outcomes wearing one exception, and telling them apart is most of what this block is
     * for. A call that did not answer says nothing about a prompt and is retried; a model that
     * answered unusably says a great deal and is not.
     *
     * `extractChangeset` wraps both model-quality failures with `{ cause }`, so the SDK's own
     * classes decide this rather than a match on message text — `NoObjectGeneratedError` for output
     * that missed the schema, `NoOutputGeneratedError` for a call that stopped on `length` before
     * it finished. Both are read off `cause`, and `extract.ts` is the only thing that sets it.
     */
    const cause = thrown instanceof Error ? thrown.cause : undefined;
    const badOutput =
      NoObjectGeneratedError.isInstance(cause) || NoOutputGeneratedError.isInstance(cause);
    const said = thrown instanceof Error ? thrown.message : String(thrown);

    /*
     * **A failure after the model answered must not be retried, and this bucket was retrying it.**
     * `extractChangeset` writes the Changeset once the call has returned, and re-throws a database
     * failure there raw — so a transient PostgREST blip landed in `broke`, cost two more billed
     * calls, and then reported `NO ANSWER` about a model that had answered three times. That is the
     * refused/failed collapse this file congratulates itself on fixing, running the other way, and
     * this one spends money.
     *
     * Matched on the message `writeChangeset` throws rather than on a class, which is the weaker
     * mechanism and is chosen deliberately: the alternative is a typed error in `extract.ts`, and
     * widening that module's contract to suit a probe is a bigger change than the defect. If a
     * second caller ever needs to tell these apart, that is the moment to do it properly.
     */
    const afterTheAnswer = answered || said.startsWith("[extract] could not write changeset");

    return {
      held: [],
      passed: false,
      usage: blank,
      served: null,
      quotes: null,
      ms: Date.now() - started,
      broke: badOutput || afterTheAnswer ? null : said,
      unusable: badOutput || afterTheAnswer ? said : null,
    };
  } finally {
    await releaseTheCap(source.data.id);
  }

  const ms = Date.now() - started;

  // The row rather than the return value: `cache_read_tokens` is only here, and it is the number
  // the prompt-cache change is argued from (M2-11 handed that to this task).
  /*
   * `model_call_select_org_admin` gates reading this on ORGANIZATION admin while
   * `begin_model_call` gates writing it on TOUR admin (M2-66; until then the insert policy did, and
   * the two sit apart on purpose). So a `PROBE_EMAIL` who administers the Tour and not the
   * organization writes the meter and cannot read it back — `maybeSingle()` answers `{data: null, error: null}` and every token
   * figure below silently becomes zero. The seeded Person is both, so this is latent; it is said out
   * loud because the symptom is a report full of zeroes rather than an error. Raised by review.
   */
  /*
   * Every row for this run's Source, summed: a Correction case (M2-64) is an extraction plus a call
   * per Correction, and the newest row alone reported about half of what it cost (PR #87's review).
   * Each run writes its own Source, so every row here is this run's. A figure is null when no row
   * reported it, so a summed zero still means the gateway said zero.
   */
  const calls = await supabase
    .from("model_call")
    .select("input_tokens, output_tokens, cache_read_tokens")
    .eq("source_id", source.data.id);

  if (calls.error) {
    console.error(
      "[eval] could not read the model_call rows",
      calls.error.code,
      calls.error.message,
    );
  }

  const total = (column: "input_tokens" | "output_tokens" | "cache_read_tokens") =>
    (calls.data ?? []).reduce<number | null>(
      (sum, row) => (row[column] === null ? sum : (sum ?? 0) + row[column]),
      null,
    );

  const held = probe.assertions.map((assertion) => assertion.holds(result));

  return {
    held,
    passed: held.every(Boolean),
    usage: {
      input: total("input_tokens"),
      output: total("output_tokens"),
      cacheRead: total("cache_read_tokens"),
    },
    served,
    quotes,
    ms,
    broke: null,
    unusable: null,
  };
}

const TICK = "  ok  ";
const CROSS = "  --  ";

async function main(): Promise<void> {
  const argv = process.argv.slice(2);

  // The sorter's labelled cases (M2-81, #84) are their own set, run apart from extraction's: a
  // different call, a different model and a different verdict. `scripts/eval-sort.ts`.
  if (argv.includes("--sort")) {
    const { runs, only } = readArgs(argv.filter((arg) => arg !== "--sort"));
    await evalSort(runs, only);
    return;
  }

  // Answering a question (M2-68, #35): another call, model and verdict. `scripts/eval-question.ts`.
  if (argv.includes("--questions")) {
    const { runs, only } = readArgs(argv.filter((arg) => arg !== "--questions"));
    await evalQuestions(runs, only);
    return;
  }

  const { runs, only } = readArgs(argv);

  // Every named id has to exist, not merely one of them. `filter` alone only complains when
  // *nothing* matched, so `-- set-time-moves hotel-word-leek` ran one case and reported green about
  // a case that never ran. Raised by review.
  const unknown = only.filter((id) => !CASES.some((probe) => probe.id === id));

  if (unknown.length > 0) {
    throw new Error(
      `no case named ${unknown.join(", ")} — the ids are ${CASES.map((c) => c.id).join(", ")}`,
    );
  }

  const chosen = only.length === 0 ? CASES : CASES.filter((probe) => only.includes(probe.id));

  const supabase = await signedInClient();
  const tourId = await seededTourId(supabase);

  const tour = await supabase.from("tour").select("organization_id").eq("id", tourId).single();
  if (tour.error) throw tour.error;

  const ground = await requireFixture(supabase, tourId);

  // Whose Thread a Correction case's Source goes in: the probe account's own Person (M2-64).
  const claims = await supabase.auth.getClaims();
  const me = await supabase
    .from("person")
    .select("id")
    .eq("auth_user_id", String(claims.data?.claims?.sub ?? ""))
    .eq("organization_id", tour.data.organization_id)
    .single();
  if (me.error) throw me.error;
  const personId = me.data.id;

  const swept = await supabase.from("source").delete().like("label", `${LABEL}%`).select("id");
  if (swept.error) throw swept.error;

  // A Correction case is one call for the Source and one per Correction (M2-64).
  const perRun = chosen.reduce((sum, probe) => sum + 1 + (probe.corrections?.length ?? 0), 0);

  console.log(
    `${chosen.length} case(s) × ${runs} run(s) = ${perRun * runs} model calls, ` +
      `against ${ground.days} days and ${ground.events} events` +
      (swept.data.length > 0 ? `, after sweeping ${swept.data.length} earlier eval source(s)` : ""),
  );
  console.log("");

  let calls = 0;
  let unusable = 0;
  let inputTotal = 0;
  let outputTotal = 0;
  let cacheReadTotal = 0;
  /*
   * Counted, because `?? 0` cannot tell a measured zero from a row that was not read — and
   * `finishModelCall`'s own comment is explicit that it leaves a count unset rather than `?? 0` for
   * exactly this reason: "a zero written where the gateway said nothing is a figure somebody would
   * later have to explain". The cache figure is the headline the prompt-cache change will be argued
   * against, so "0 across 48 calls" has to mean 48 calls each said zero. Raised by review.
   */
  let cacheReadKnown = 0;
  let runsAnswered = 0;
  let broken = 0;
  /** Answered runs the gateway said who served, and the ones it said the wrong thing about. */
  let servedKnown = 0;
  const wronglyServed: string[] = [];
  /** `groundQuotes` across every answered run (M2-65): how often a look comes from the model. */
  let quotedItems = 0;
  let unsureItems = 0;
  const quotesNotFound: string[] = [];

  const summary: {
    probe: EvalCase;
    passes: number;
    runsMade: number;
    /** Runs whose assertions were checked — `runsMade` minus the unusable ones. */
    graded: number;
    /** How many graded runs violated each assertion, indexed alongside `probe.assertions`. */
    violations: number[];
  }[] = [];

  for (const probe of chosen) {
    console.log(`${probe.id}${probe.known ? "   [known gap]" : ""}`);

    let passes = 0;
    let runsMade = 0;
    /*
     * **Runs whose assertions were actually checked**, which is not `runsMade` and is the
     * denominator every invariant figure below wants. `runsMade` counts a run that answered; an
     * *unusable* answer — schema violation, truncation — increments it and then `continue`s past the
     * grading, so it is in the denominator having been in no numerator. This repo has recorded
     * schema-violation rates of 20–38% on some sources, so that is not a rounding error: five runs
     * with three unusable would report "1 of 5" for something seen on 1 of 2. Raised by PR #58's
     * review, which found the same off-by-a-denominator in both places it is printed.
     */
    let graded = 0;
    const violations = probe.assertions.map(() => 0);

    for (let run = 0; run < runs; run += 1) {
      let outcome: RunOutcome | null = null;

      for (let attempt = 0; attempt < ATTEMPTS_PER_RUN; attempt += 1) {
        if (calls > 0) await pause(attempt === 0 ? BETWEEN_CALLS_MS : RETRY_MS);
        calls += 1;

        outcome = await runOnce(supabase, tourId, tour.data.organization_id, personId, probe);

        // Answered — kept, whatever it says. Only a call that produced nothing is attempted again.
        if (!outcome.broke) break;

        console.log(
          `  run ${run + 1}  attempt ${attempt + 1} never answered — ${outcome.broke.slice(0, 80)}`,
        );
      }

      if (!outcome) throw new Error("unreachable: ATTEMPTS_PER_RUN must be at least 1");

      if (outcome.broke) {
        broken += 1;
        console.log(`  run ${run + 1}  NO ANSWER after ${ATTEMPTS_PER_RUN} attempts`);
        continue;
      }

      runsMade += 1;

      if (outcome.unusable) {
        unusable += 1;
        console.log(
          `  run ${run + 1}  UNUSABLE  ${outcome.ms}ms  ${outcome.unusable.slice(0, 90)}`,
        );
        continue;
      }
      if (outcome.passed) passes += 1;

      inputTotal += outcome.usage.input ?? 0;
      outputTotal += outcome.usage.output ?? 0;
      runsAnswered += 1;
      if (outcome.served !== null) {
        servedKnown += 1;
        const { provider, credentialType } = outcome.served;
        if (provider !== PAID_BY_THE_PLAN || credentialType !== "byok") {
          wronglyServed.push(`${probe.id} run ${run + 1}: ${provider} on ${credentialType}`);
        }
      }
      if (outcome.usage.cacheRead !== null) {
        cacheReadTotal += outcome.usage.cacheRead;
        cacheReadKnown += 1;
      }
      if (outcome.quotes !== null) {
        quotedItems += outcome.quotes.items;
        unsureItems += outcome.quotes.unsure;
        for (const quote of outcome.quotes.notFound) {
          quotesNotFound.push(`${probe.id} run ${run + 1}: ${JSON.stringify(quote)}`);
        }
      }

      graded += 1;
      probe.assertions.forEach((_, index) => {
        if (!outcome.held[index]) violations[index] += 1;
      });

      const failed = probe.assertions
        .map((assertion, index) =>
          outcome.held[index] ? null : `${assertion.never ? "NEVER: " : ""}${assertion.says}`,
        )
        .filter((says): says is string => says !== null);

      console.log(
        `  run ${run + 1}  ${outcome.passed ? "pass" : "FAIL"}  ${outcome.ms}ms  ` +
          `${outcome.usage.input ?? "?"} in / ${outcome.usage.output ?? "?"} out`,
      );
      for (const says of failed) {
        console.log(`          did not: ${says}`);
      }
    }

    summary.push({ probe, passes, runsMade, graded, violations });
    console.log("");
  }

  /*
   * The verdict, and the three ways it can be wrong on purpose.
   *
   * A **tendency** is judged on the majority of the runs that answered, not on any single one — that
   * is the whole reason for running more than once, and without it a 1-in-3 flake reads as a
   * regression. `--runs 1` therefore reports and refuses to conclude: it prints the same lines and
   * exits 0 whatever they say, because one call cannot distinguish the two.
   *
   * **An invariant is judged on every run, and M2-14 added it because the majority rule is blind in
   * exactly the place ADR 0003 cares about.** `passes * 2 > runsMade` cannot be lost by a behaviour
   * occurring on 7% of runs at ANY run count — so `--runs 50` reports the `kind` defect green just
   * as `--runs 3` does, and the entry that opened this task calling the run count "the first
   * decision" was naming a necessary change and not a sufficient one. An assertion marked `never` in
   * `eval-cases.ts` fails the case on a single violation, because one invented Day is a set on a
   * night that does not exist.
   *
   * **A clean invariant is a bound and not a proof, which the footer states rather than implying.**
   * Zero violations in N runs is consistent with any rate under `1 - 0.05^(1/N)` at 95% — five runs
   * bound a rate below 45% and prove nothing about a defect at 7%. Saying so is the difference
   * between "the fix worked" and "the fix was not measured", and both M2-10 and M2-12 ended with a
   * wrong conclusion drawn from a small sample; M2-14 found two more, one of them in this file's own
   * footer arithmetic.
   */
  console.log("─".repeat(72));

  let regressions = 0;
  let surprises = 0;
  let unanswered = 0;
  /** Cases with a violated invariant, which fail the run even under `--runs 1`. See below. */
  let invariantsViolated = 0;

  for (const { probe, passes, runsMade, graded, violations } of summary) {
    /*
     * **A case no run answered is not a case that failed**, and the first version of this loop said
     * it was — `passes * 2 > runsMade` is false for 0/0, so a case whose every call was refused by
     * the gateway was reported as "1 case(s) failing" beside the line saying two calls never
     * answered. Found by running it: the falsification run for this file hit a 429 on both calls.
     *
     * The per-run handling already drew this distinction and the verdict threw it away, which is
     * the same collapse `applyChangeset` made between refused and failed (M2-06's triage). A model
     * that could not be reached says nothing about a prompt, and reporting it as a regression is
     * how somebody reverts a good change on a bad afternoon.
     */
    if (runsMade === 0) {
      unanswered += 1;
      console.log(`  ??  ${probe.id.padEnd(26)} no result — every call failed`);
      continue;
    }

    const majority = passes * 2 > runsMade;
    const stable = passes === 0 || passes === runsMade;

    /*
     * A violated invariant is the case's verdict on its own, so `held` is what a *passing* case
     * needs on both counts. Reported with its rate rather than as a bare cross, because "1 of 20"
     * and "20 of 20" are the same word here and are not the same news: the first is the rare defect
     * this rule exists to surface and the second is something categorically broken.
     */
    /*
     * Not `broken`, which is the outer counter for runs that never answered. This file is careful
     * everywhere else that `broke` means "no answer" — `RunOutcome.broke`, `ATTEMPTS_PER_RUN`'s
     * note about the distinction `runOnce` draws — and a block-scoped shadow of exactly that word
     * inside the verdict loop is one edit away from reading the wrong one. Raised by PR #58.
     */
    const violated = probe.assertions
      .map((assertion, index) => ({ assertion, seen: violations[index] }))
      .filter(({ assertion, seen }) => assertion.never === true && seen > 0);

    const held = majority && violated.length === 0;
    const shape = probe.known ? (held ? "FIXED?" : "known") : held ? "pass" : "FAIL";

    console.log(
      `${shape === "pass" || shape === "known" ? TICK : CROSS}${probe.id.padEnd(26)} ` +
        `${passes}/${runsMade}${stable ? "" : "  (unstable — the runs disagree)"}`,
    );

    for (const { assertion, seen } of violated) {
      console.log(`        NEVER, and it did on ${seen} of ${graded}: ${assertion.says}`);
    }

    /*
     * Not for a `known` case, whose violated invariant is the gap it records. Counting it made every
     * `--runs 1` pass exit 1 from the day M2-62 added the first `known` case carrying a `never` —
     * raised by PR #40's review, read in the branch below rather than run.
     */
    if (violated.length > 0 && !probe.known) invariantsViolated += 1;

    if (probe.known && held) {
      surprises += 1;
      console.log(`        this was a known gap and it just passed. Why? ${probe.known}`);
    }
    if (!probe.known && !held) {
      regressions += 1;
    }
  }

  /*
   * What a clean run of this length could and could not have seen. Printed unconditionally because
   * the number it corrects is the one a reader supplies themselves: a page of ticks reads as "the
   * model does not do this", and at the default it means "not more than about half the time".
   *
   * **The exact bound, not the rule of three, and the first version printed the rule of three while
   * every sentence describing it quoted the exact one.** `3/n` is a large-`n` approximation: at the
   * default of five runs it says 60% where the real 95% upper bound for zero in five is 45%, so the
   * harness overclaimed by fifteen points in the one place written to stop it overclaiming. The
   * closed form for "no occurrences in n draws" is `1 - 0.05^(1/n)` and is exact at every n, which
   * matters most at the small ones this default lives in. Found by PR #58's review, which caught it
   * by running the formula against the prose.
   *
   * **The denominator is the smallest graded count among the cases that carry an invariant**, which
   * is three corrections in one line. Not `runsMade`, which counts an unusable answer it never
   * graded. Not `Math.max`, which reports the luckiest case's depth as though it were everyone's.
   * And not every case, because a case with no invariant contributes no evidence about one — under
   * `--runs 20 running-order nothing-changed` with eight of `running-order`'s calls refused, the
   * first version claimed a twenty-run bound for an invariant graded twelve times.
   */
  const withInvariants = summary.filter(({ probe }) =>
    probe.assertions.some((assertion) => assertion.never === true),
  );

  const invariants = withInvariants.reduce(
    (count, { probe }) => count + probe.assertions.filter((a) => a.never === true).length,
    0,
  );

  if (invariants > 0) {
    const shallowest = Math.min(...withInvariants.map(({ graded }) => graded));
    const bound = shallowest > 0 ? (1 - 0.05 ** (1 / shallowest)) * 100 : 100;
    console.log("");
    console.log(
      `  ${invariants} invariant assertion(s), the least-graded of them over ${shallowest} run(s). ` +
        `A clean one there bounds its rate below about ${bound.toFixed(0)}% at 95% confidence and ` +
        `says nothing under that. Halving a bound costs roughly double the runs.`,
    );
  }

  console.log("");
  console.log(
    `${inputTotal.toLocaleString("en-GB")} input + ${outputTotal.toLocaleString("en-GB")} output ` +
      `tokens, ${cacheReadTotal.toLocaleString("en-GB")} of the input read from cache ` +
      `(reported by ${cacheReadKnown} of ${runsAnswered} answered run(s))`,
  );
  console.log(
    `served on ${PAID_BY_THE_PLAN} with a BYOK key: ${servedKnown - wronglyServed.length} of ` +
      `${servedKnown} run(s) the gateway reported on (${runsAnswered} answered)`,
  );
  console.log(
    `of ${quotedItems} item(s) written: ${unsureItems} marked unsure by the model, ` +
      `${quotesNotFound.length} with a quote not found in the Source — each one a look (M2-65)`,
  );
  for (const line of quotesNotFound) console.log(`  quote not found  ${line}`);
  if (broken > 0) {
    console.log(
      `${broken} run(s) gave up after ${ATTEMPTS_PER_RUN} attempts each and are counted in nothing ` +
        `above — up to ${broken * ATTEMPTS_PER_RUN} refused calls, not ${broken}`,
    );
  }
  if (unusable > 0) {
    console.log(
      `${unusable} run(s) answered with output that did not match the schema — counted as runs, ` +
        `and as failures of the case, because a proposal nobody can parse is one nobody sees`,
    );
  }

  /*
   * **The cache is asserted here rather than printed, because a printed number is a claim.**
   *
   * `providerOptions` is typed `Record<string, JSONObject>` all the way down — there is no
   * `@ai-sdk/anthropic` installed to narrow against, deliberately, because the gateway is the
   * provider. So misspelling `anthropic` or `cacheControl` in `extract.ts` compiles, lints, builds,
   * and silently reverts every call to uncached, doubling the bill with nothing red anywhere. So can
   * a prompt edit that moves content across the breakpoint, or a model that is not an Anthropic one.
   *
   * This file already had every number needed to catch that and only printed them, which is the
   * "prefer an assertion to a claim" case in AGENTS.md with the evidence already in hand. Raised by
   * review.
   *
   * **More than one answered run**, because the first call of a cold pass writes the entry and reads
   * nothing — zero reads across a single run is correct rather than broken. It is deliberately not a
   * threshold on how *much* was read: that number moves with the schema and the tour, and a check
   * that guesses at a figure fails on a good day. Any read at all proves the breakpoint survived.
   */
  if (runsAnswered > 1 && cacheReadTotal === 0) {
    console.log("");
    console.log(
      `THE PROMPT CACHE IS NOT WORKING. ${runsAnswered} runs answered and not one token was read ` +
        `from cache — M2-12 put a breakpoint on the system message and this is what says it is ` +
        `still there. Check providerOptions in extract.ts, whether EXTRACTION_MODEL is still an ` +
        `Anthropic model, and whether a prompt edit moved something across the breakpoint.`,
    );
    process.exitCode = 1;
  }

  /*
   * **Who served each call is asserted for the reason the cache is (M3-11).** `EXTRACTION_ROUTING`
   * is type-checked, which proves it is spelt right and nothing about whether the gateway honours
   * it. A call served anywhere but `anthropic` on the BYOK key is billed to the gateway's credits
   * instead of the plan's, and nothing on a screen says so.
   *
   * **Decided before `--runs 1` returns**, because like an invariant it is a fact about one call:
   * a single run on the wrong key is the thing being guarded against, not a tendency.
   *
   * **No reading on any answered run is a failure too**, rather than a pass with nothing checked —
   * the gateway's metadata is untyped (see `servedBy`), so a rename there would otherwise turn this
   * check off without a word. A repaired run (M2-15) carries no metadata, so one missing reading
   * among several is allowed and all of them missing is not. The cost is a false failure on a
   * pass whose every answered run was repaired, which is rare and fails closed. A run that ended
   * unusable is not checked: its error carries no provider metadata to read.
   *
   * **Measured by mutation, one case (`set-time-moves --runs 1`), 2026-12-08:** the shipped pin
   * read `anthropic` on `byok` and exited 0; `EXTRACTION_ROUTING` pinned to `bedrock` read
   * `bedrock` on `system` and exited 1. That one run fails both halves together, so neither half
   * has been shown red alone. **Removing the pin is not that mutation** — the M3-10 readings on
   * issue #18 show an unpinned call served on `anthropic` on the BYOK key, so it passes this
   * check, correctly. The no-reading branch was shown red by handing `servedBy` metadata without
   * `routing` (no model call): it returns null, which is the case the condition below counts.
   */
  if (wronglyServed.length > 0 || (runsAnswered > 0 && servedKnown === 0)) {
    console.log("");
    console.log(
      wronglyServed.length > 0
        ? `EXTRACTION WAS NOT SERVED ON THE ANTHROPIC BYOK KEY, so it was billed to the gateway's ` +
            `credits rather than the plan's: ${wronglyServed.join("; ")}. Check EXTRACTION_ROUTING ` +
            `in extract.ts and the team's Bring Your Own Key settings.`
        : `NOT ONE of ${runsAnswered} answered run(s) said who served it. Either every run was ` +
            `repaired (M2-15), which carries no metadata, or the gateway renamed something ` +
            `servedBy in extract.ts reads — providerMetadata.gateway.routing is not typed.`,
    );
    process.exitCode = 1;
  }

  /*
   * **`--runs 1` refuses to conclude about a tendency and still fails on a violated invariant**, and
   * the first version of this exempted both. The rationale for the refusal is entirely about
   * non-determinism — "a model is not deterministic, so one call cannot tell a flake from a
   * regression" — which is an argument about the majority rule and about nothing else. An invariant
   * is the assertion class defined as decidable from a single run: `never` means one occurrence is
   * the harm, so a run that invents a Day has produced the evidence, and printing `NEVER, and it did
   * on 1 of 1` above a zero exit is the harness disagreeing with itself in eight lines. Raised by PR
   * #58's review, which found the exemption landing on exactly the assertions built to survive it.
   */
  if (runs === 1) {
    console.log("");
    console.log(
      "--runs 1: reported, not concluded. A model is not deterministic and this repo has the " +
        "measurement to prove it (M2-04) — so no tendency above is a result, whatever it says. " +
        (invariantsViolated > 0
          ? `But ${invariantsViolated} invariant(s) were violated, and one occurrence is what an ` +
            "invariant means. Failing on those."
          : // A check above (the cache, who served it) may already have failed the run, and
            // "Exiting 0." printed over an exit code of 1 until M3-11's mutation run showed it.
            process.exitCode
            ? "No tendency failed, but a check above did."
            : "Exiting 0."),
    );

    if (invariantsViolated > 0) {
      process.exitCode = 1;
    }

    return;
  }

  if (regressions > 0 || surprises > 0 || unanswered > 0) {
    console.log("");
    console.log(
      `${regressions} case(s) failing, ${surprises} known gap(s) unexpectedly passing, ` +
        `${unanswered} case(s) with no result.`,
    );
    // Non-zero for all three, and they are three different things. A case with no result did not
    // fail — but a run that could not measure what it was asked to measure has not succeeded
    // either, and exiting 0 on it would let an afternoon of 429s read as a clean pass.
    process.exitCode = 1;
  }
}

await main();
