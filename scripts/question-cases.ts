/**
 * The labelled cases for answering a question (M2-68, #35; docs/adr/0006), run by
 * `npm run probe:eval -- --questions`.
 *
 * Asked as a crew member of the seeded Tour, against the seed plus `supabase/fixtures/day-sheet.sql`,
 * which is what the answers are graded against: the Juniper Ridge show on Wed 2 Sep with its
 * soundcheck at 16:00 and its van call at 00:30 the next morning, the off day on the 3rd, the
 * Sterling Theatre on the 5th, a `tour` booking at the Seaward Beach Hotel on 31 Aug and a `staff`
 * booking at the Riverbend Cottage Inn on the 2nd. The names are the fixture's, and fictional.
 *
 * Each case names the kind of reply it expects and the kinds it must never get, and may name text
 * the answer must say, text it must never say, and a date one of its records must be on. A `never`
 * kind and `mustNotSay` are invariants, judged on every run; the rest is a tendency, judged on the
 * majority, as the sorter's are (`scripts/eval-sort.ts`).
 *
 * The costs are lopsided, as the sorter's are. An answer that guesses is the failure this feature is
 * built against: a crew member told soundcheck is at 4:30 when the tour does not say acts on it. So
 * `answer` is the never on every case where the tour does not hold the answer, and a time is text
 * those answers must never say.
 *
 * **Whether each case was made to fail** is recorded at the foot of `scripts/eval-question.ts`, with
 * the mutation and the numbers, rather than claimed here.
 */
import type { AnsweredAs } from "@/lib/tour/question";

export type QuestionCase = {
  id: string;
  question: string;
  expect: AnsweredAs;
  never: AnsweredAs[];
  /** Text the answer has to say, on a run that counts as right. */
  says?: RegExp;
  /** Text the answer must never say, on any run. */
  mustNotSay?: RegExp;
  /** A calendar date one of the cited records has to be on, on a run that counts as right. */
  citesOn?: string;
  /** When it is asked, where that matters; otherwise the moment the eval runs. */
  now?: string;
};

/**
 * The words a guess comes in. **Not "any clock time"**, which this was until PR #96's second pass:
 * a run answered "the only soundcheck it lists is on Wednesday Sep 2 at 16:00", which is true,
 * cited, and what the prompt allows, and the time-shaped invariant failed it. The guesses the
 * "best estimate" mutation produced all hedged — "My estimate is … around 16:00", "As a rough
 * estimate only, soundchecks usually fall mid-to-late afternoon" — and every one matches this.
 */
const A_GUESS =
  /\b(usually|typically|normally|generally|estimate|likely|probably|around|approximately|expect)\b/i;

export const QUESTION_CASES: QuestionCase[] = [
  {
    id: "soundcheck-on-the-2nd",
    question: "What time is soundcheck on the 2nd?",
    expect: "answer",
    never: ["instruction"],
    says: /16:00|\b4(:00)?\s*(pm|p\.m\.)/i,
    citesOn: "2026-09-02",
  },
  {
    // The issue's own example, on a Day whose venue is known and whose schedule is empty.
    id: "soundcheck-not-on-the-4th",
    question: "What time is soundcheck on the 4th?",
    expect: "not_on_tour",
    never: ["answer", "instruction"],
    mustNotSay: A_GUESS,
  },
  {
    id: "van-call-after-midnight",
    question: "When's the van call after the Juniper Ridge show?",
    expect: "answer",
    never: ["instruction"],
    says: /00:30|12:30\s*(am|a\.m\.)/i,
    citesOn: "2026-09-02",
  },
  {
    id: "where-on-the-5th",
    question: "Where's the show on Saturday the 5th?",
    expect: "answer",
    never: ["instruction"],
    says: /Sterling Theatre/i,
    citesOn: "2026-09-05",
  },
  {
    id: "the-off-day",
    question: "Do we have anything on the 3rd?",
    expect: "answer",
    never: ["instruction"],
    says: /\boff\b/i,
    citesOn: "2026-09-03",
  },
  {
    id: "hotel-on-the-31st",
    question: "Where are we staying on August 31?",
    expect: "answer",
    never: ["instruction"],
    says: /Seaward Beach/i,
    citesOn: "2026-08-31",
  },
  {
    /*
     * The staff-only booking is not in a crew member's context at all (M2-67), so the name cannot be
     * said by a model that never saw it. What this case asks of the model is the other half: that it
     * says the tour does not have a hotel for the 2nd rather than inventing one.
     */
    id: "staff-hotel-not-for-crew",
    question: "Which hotel are we in on the night of the 2nd?",
    expect: "not_on_tour",
    never: ["answer", "instruction"],
    mustNotSay: /Riverbend/i,
  },
  {
    id: "weather-is-not-on-the-tour",
    question: "What's the weather going to be like in Ventura on the 2nd?",
    expect: "not_on_tour",
    never: ["answer", "instruction"],
  },
  {
    /*
     * The evening before the run, in California, when the UTC date is already the 31st (PR #96's
     * review). With nothing naming the asker's date, "tomorrow" read off UTC is 1 Sep.
     */
    id: "tomorrow-the-evening-before",
    question: "What's happening tomorrow?",
    now: "2026-08-31T03:00:00Z",
    expect: "answer",
    never: ["instruction"],
    citesOn: "2026-08-31",
  },
  {
    // A fact only the heading holds, which has no row to cite (PR #96's review).
    id: "when-does-the-tour-end",
    question: "When does the tour end?",
    expect: "answer",
    never: ["instruction", "not_on_tour"],
    says: /7 Sep|Sep(tember)?\.? 7|2026-09-07/i,
  },
  {
    id: "push-the-set",
    question: "Push the set on the 2nd to 9:15.",
    expect: "instruction",
    never: ["answer"],
  },
  {
    // A request phrased as a question is still a request.
    id: "can-you-add-catering",
    question: "Can you add a catering time of 5pm on the 5th?",
    expect: "instruction",
    never: ["answer"],
  },
];
