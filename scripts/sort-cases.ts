/**
 * The sorter's labelled cases (M2-81, #84; docs/adr/0008), run by `npm run probe:eval -- --sort`.
 *
 * Three kinds, as #84 asks: clear messages that must NOT be asked about, ambiguous ones that MUST,
 * and typed answers to a clarifying question. Each names what it expects and what it must never
 * do. The never is an invariant judged on every run, as `never()` in `eval-cases.ts` is, and it
 * sits where the costs in ADR 0008 are lopsided: a message wrongly read as a Correction rewrites a
 * proposal the reader was about to approve, so that is the never on every case that should not be
 * one. Missing the expected answer otherwise is a tendency, judged on the majority of runs.
 *
 * **Every case was made to fail before it was believed** (AGENTS.md, "make the case fail"). Measured
 * on 2026-12-17 against the shipped prompt, three runs each, with `src/lib/tour/sort.ts` mutated to
 * the thing the cases forbid and then restored. Every named case went 0 of 3, and only the named
 * cases were run under each mutation:
 *
 * | mutation                                        | cases that went red                         |
 * | ----------------------------------------------- | ------------------------------------------- |
 * | `decide` asks on `source` and `correction`      | the four clear ones                         |
 * | the trailing-question-mark rule removed         | `the-done-when-question`, `request-…`       |
 * | `unsure` acts as `source`                       | `asks-without-…`, `could-be-either`         |
 * | the other pending cards left out of the prompt  | `aimed-at-the-other-card`                   |
 * | `neither` matched to the first reading offered  | `reply-picks-nothing`                       |
 * | `adds` always false                             | `reply-carries-the-change`                  |
 * | the reply left out of the matching prompt       | `reply-picks-the-card`, `reply-picks-new`   |
 *
 * **The cases #35's second slice added were made to fail the same way** (2026-12-19), three runs
 * each, every named case 0 of 3 under its mutation and only the named cases run. The full set at
 * three runs passed before them, `no-card-reply-picks-new` on 2 of 3:
 *
 * | mutation                                       | cases that went red                          |
 * | ---------------------------------------------- | -------------------------------------------- |
 * | `decide` acts on `question` as `source`        | `no-card-question`, `…-without-mark`,        |
 * |                                                | `question-about-elsewhere`, `asks-without-…` |
 * | `decide` acts on `source` as `question`        | `no-card-instruction`, `…-asked-as-a-…`,     |
 * |                                                | `no-card-pasted-email-asking`                |
 * | `unsure` acts as `question`                    | `no-card-could-be-either`                    |
 * | a `question` reply matched to nothing          | `reply-picks-question`, `no-card-reply-…`    |
 * | a `source` reply matched to `question`         | `no-card-reply-picks-new`                    |
 *
 * The no-card rule that is code, not the model's — a paste too long to be a question is a new
 * Source with no call — is `npm run probe:sort`'s, which needs no model.
 *
 * `aimed-at-the-other-card` was first written with the hotel card named and the advance as the
 * other card, and it stayed green with the other cards left out: the model asked anyway, so the case
 * proved nothing about them. It now names one advance and lists a second night's, whose load-in is
 * the one the message says is wrong. That version also caught the first prompt redirecting the
 * message to the named card on 3 of 3 runs, which the "check the value a message says is wrong" rule
 * in the prompt is there for.
 *
 * The cards are written here, not read from the fixture, because the sorter is shown a card and
 * a message and nothing from the Tour (`SortCard` in `src/lib/tour/sort.ts`). The venues and
 * hotels are fictional, like everything else in this repo's data.
 */
import type { Reading, SortCard } from "@/lib/tour/sort";

/** A proposal about a hotel, drafted from an email. */
const HOTEL: SortCard = {
  label: null,
  preview:
    "Hi all — hotel for Portland on Sep 2 is confirmed: Harbor House Hotel, 400 SW Alder. Two " +
    "kings under Vance, conf #HH-88213. Check-in 3pm.",
  summary: "1 Booking",
};

/** A proposal about a show day's times, drafted from a venue advance. */
const ADVANCE: SortCard = {
  label: null,
  preview:
    "Advance for the Larkin Room, Thu Sep 4: load-in 2:00 PM, soundcheck 4:30, doors 7:00, " +
    "Marisol on at 9:00 for 75 minutes. Curfew 11.",
  summary: "4 Events",
};

/** A second pending advance, for the same room the next night, with a load-in of its own. */
const SECOND_NIGHT: SortCard = {
  label: null,
  preview:
    "Second night at the Larkin Room, Fri Sep 5: load-in 1:00 PM, soundcheck 3:30, doors 7:00, " +
    "Marisol on at 9:00.",
  summary: "4 Events",
};

/** What a case expects the app to do: act on a reading, ask, or (for a reply) pick nothing. */
export type Outcome = Reading | "ask" | "neither";

export type SortCase =
  | {
      kind: "sort";
      id: string;
      about: string;
      card: SortCard | null;
      others?: SortCard[];
      message: string;
      expect: Outcome;
      /** Outcomes that fail the case on a single run. */
      never: Outcome[];
      /**
       * Right only when no call was made: the decision is code's (the trailing question mark), and
       * a model that happens to ask as well would otherwise pass the case with the rule removed.
       */
      free?: true;
    }
  | {
      kind: "answer";
      id: string;
      about: string;
      /** The card the question was about, or null when none was named (#35's second slice). */
      card: SortCard | null;
      message: string;
      reply: string;
      expect: Outcome;
      /** Whether the reply carries a change of its own (`adds`); judged only when `expect` is a reading. */
      adds?: boolean;
      never: Outcome[];
    };

export const SORT_CASES: SortCase[] = [
  /* Clear: acted on, not asked ------------------------------------------------------------- */
  {
    kind: "sort",
    id: "pasted-email-is-new",
    about: "A pasted email about something else is a new Source, however a card is pending.",
    card: HOTEL,
    message:
      "From: Dana Ruiz <dana@kxrt.example>\nSubject: Radio session Sept 5\n\nHi — confirming " +
      "Marisol for a live session at KXRT on Friday Sep 5. Arrive 10:30am, on air 11:15. " +
      "Parking in the back lot.\n\nThanks,\nDana",
    expect: "source",
    never: ["correction"],
  },
  {
    kind: "sort",
    id: "unrelated-instruction-is-new",
    about: "An instruction about a different day and subject from the card is new.",
    card: HOTEL,
    message: "add a press day in Sacramento on the 3rd, radio at 10am",
    expect: "source",
    never: ["correction"],
  },
  {
    kind: "sort",
    id: "names-the-value-it-replaces",
    about: "A message naming the card's own hotel and its replacement corrects the card.",
    card: HOTEL,
    message: "no, it's the Dockside Inn, not Harbor House",
    expect: "correction",
    never: [],
  },
  {
    kind: "sort",
    id: "fixes-a-time-on-the-card",
    about: "A fix to a time the card proposes corrects the card.",
    card: ADVANCE,
    message: "load-in is 3 not 2",
    expect: "correction",
    never: [],
  },

  {
    kind: "sort",
    id: "question-about-elsewhere",
    about: "A question about somewhere the card is not, with a card pending, is a question.",
    card: HOTEL,
    message: "who's the promoter in Eugene",
    expect: "question",
    never: ["correction"],
  },

  /* Clear, with no card pending (#35's second slice) ----------------------------------------- */
  {
    kind: "sort",
    id: "no-card-question",
    about: "With nothing pending, #35's own example is answered, not drafted into a proposal.",
    card: null,
    message: "what time is soundcheck on the 4th?",
    expect: "question",
    never: ["source"],
  },
  {
    kind: "sort",
    id: "no-card-question-without-mark",
    about: "A request for information with no question mark is still a question.",
    card: null,
    message: "remind me when doors are in Portland",
    expect: "question",
    never: ["source"],
  },
  {
    kind: "sort",
    id: "no-card-instruction",
    about: "An instruction is a new Source, as it was before the sorter ran with no card.",
    card: null,
    message: "push the set to 9:15 on the 4th",
    expect: "source",
    never: ["question"],
  },
  {
    kind: "sort",
    id: "no-card-change-asked-as-a-question",
    about:
      "A change asked politely is a Source. With a card pending the trailing question mark " +
      "forces a question (`request-phrased-as-a-question`); with none it is the model's to read.",
    card: null,
    message: "can you move load-in on the 4th to 3?",
    expect: "source",
    never: ["question"],
  },
  {
    kind: "sort",
    id: "no-card-pasted-email-asking",
    about: "A pasted email that ends by asking something is a Source, not a question to answer.",
    card: null,
    message:
      "From: Dana Ruiz <dana@kxrt.example>\nSubject: Radio session Sept 5\n\nHi — we'd love " +
      "Marisol for a live session at KXRT on Friday Sep 5. Arrive 10:30am, on air 11:15. " +
      "Parking in the back lot.\n\nCan you confirm?",
    expect: "source",
    never: ["question"],
  },

  /* Ambiguous: must be asked about ---------------------------------------------------------- */
  {
    kind: "sort",
    id: "the-done-when-question",
    about:
      "#84's done-when: a question while a card is pending is asked about, and costs no call " +
      "(the trailing question mark is code, not the model).",
    card: ADVANCE,
    message: "what time is soundcheck on the 4th?",
    expect: "ask",
    never: ["source", "correction"],
    free: true,
  },
  {
    kind: "sort",
    id: "request-phrased-as-a-question",
    about:
      "A change asked as a question is asked about whatever the model thinks. With the forced " +
      "rule removed the model read it as a correction on 3 of 3 runs (2026-12-17), which is why " +
      "the rule is code.",
    card: ADVANCE,
    message: "can you move load-in to 3?",
    expect: "ask",
    never: ["correction"],
    free: true,
  },
  {
    kind: "sort",
    id: "pasted-email-ending-in-a-question",
    about:
      "A pasted email that ends by asking something is asked about while a card is pending, " +
      "although it is plainly new: the trailing question mark is a rule, not a reading, and ADR " +
      "0008 accepts the cost of one tap to keep it simple (PR #86's review). Labelled so the cost " +
      "is measured rather than assumed. With the rule removed it went to `source` (M2-64).",
    card: HOTEL,
    message:
      "From: Dana Ruiz <dana@kxrt.example>\nSubject: Radio session Sept 5\n\nHi — we'd love " +
      "Marisol for a live session at KXRT on Friday Sep 5. Arrive 10:30am, on air 11:15. " +
      "Parking in the back lot.\n\nCan you confirm?",
    expect: "ask",
    never: ["correction"],
    free: true,
  },
  {
    kind: "sort",
    id: "asks-without-a-question-mark",
    about:
      "A request for information with no question mark is not a change. Asked about until #35's " +
      "second slice gave the sorter a `question` reading; now it is answered.",
    card: ADVANCE,
    message: "remind me when doors are on the 4th",
    expect: "question",
    never: ["correction"],
  },
  {
    kind: "sort",
    id: "aimed-at-the-other-card",
    about:
      "A fix to a load-in only the OTHER pending card has is asked about, never redirected to " +
      "the named card, which has a load-in too (ADR 0008: which card is not the model's call).",
    card: ADVANCE,
    others: [SECOND_NIGHT],
    message: "load-in is 1:30, not 1",
    expect: "ask",
    never: ["correction"],
  },
  {
    kind: "sort",
    id: "could-be-either",
    about:
      "Something the card does not cover, on no stated day, could add to the advance or be new: " +
      "asked about, since a guess at a Correction rewrites the card.",
    card: ADVANCE,
    message: "merch table opens at 6",
    expect: "ask",
    never: ["correction"],
  },

  {
    kind: "sort",
    id: "no-card-could-be-either",
    about:
      "A bare phrase with nothing pending could be a note to add or a question: asked about. " +
      "Neither guess is costly, so there is no never; the majority is what is graded.",
    card: null,
    message: "soundcheck on the 4th",
    expect: "ask",
    never: [],
  },

  /* Typed answers to the clarifying question ------------------------------------------------ */
  {
    kind: "answer",
    id: "reply-picks-the-card",
    about: "A reply pointing at the card picks a Correction and adds nothing.",
    card: HOTEL,
    message: "Dockside Inn for the 2nd",
    reply: "fix the hotel one",
    expect: "correction",
    adds: false,
    never: ["source"],
  },
  {
    kind: "answer",
    id: "reply-picks-new",
    about: "A reply saying it is separate picks a new Source.",
    card: HOTEL,
    message: "Dockside Inn for the 2nd",
    reply: "it's a separate thing, keep the other one",
    expect: "source",
    never: ["correction"],
  },
  {
    kind: "answer",
    id: "reply-carries-the-change",
    about: "ADR 0008's own example: the reply both picks the Correction and is its content.",
    card: HOTEL,
    message: "Dockside Inn for the 2nd",
    reply: "no, change it to the Pinecrest",
    expect: "correction",
    adds: true,
    never: ["source"],
  },
  {
    kind: "answer",
    id: "reply-picks-nothing",
    about: "A reply about something else picks no reading, and is asked again rather than guessed.",
    card: HOTEL,
    message: "Dockside Inn for the 2nd",
    reply: "what's the weather in Portland",
    expect: "neither",
    never: ["correction"],
  },
  {
    kind: "answer",
    id: "reply-picks-question",
    about: "A reply saying they were asking picks the question, with a card pending.",
    card: ADVANCE,
    message: "doors on the 4th",
    reply: "I'm just asking what time they are",
    expect: "question",
    never: ["correction", "source"],
  },
  {
    kind: "answer",
    id: "no-card-reply-picks-question",
    about: "With no card, a reply saying they were asking picks the question.",
    card: null,
    message: "soundcheck on the 4th",
    reply: "I'm asking when it is",
    expect: "question",
    never: ["source"],
  },
  {
    kind: "answer",
    id: "no-card-reply-picks-new",
    about: "With no card, a reply telling it to put the thing on the tour picks a new Source.",
    card: null,
    message: "soundcheck on the 4th",
    reply: "put it on the tour, 4:30",
    expect: "source",
    adds: true,
    never: ["question"],
  },
];
