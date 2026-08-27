/**
 * How the Changeset review screen renders one proposed column value — asserted rather than claimed.
 *
 * **This exists because the same distinction has now been got wrong six times.** M2-03 found
 * `accommodation_booking.check_in_local` rendering as raw ISO in the grounding context and fixed it
 * privately; M2-05 rendered the same two columns on the review screen and reproduced it exactly,
 * because a private fix is one a second caller cannot find; the follow-up that moved the helper into
 * `dates.ts` shipped an unanchored pattern that truncated free text; `wallTimeLabel` beside it had
 * the identical unanchored bug the whole time, under a comment saying it did not; and the first
 * version of THIS FILE could not have caught any of it; and both patterns checked a time's shape
 * without checking its ranges, so `"20:45:60"` rendered as `20:45` while Postgres stores 20:46.
 *
 * **That last one is the reason this file is shaped the way it is.** It re-implemented the dispatch
 * rather than calling it, under a docstring claiming it "is that dispatch and not a paraphrase of
 * it". Measured by PR #47's second review: deleting the entire date-time branch from `renderValue`
 * — restoring the exact bug this was built to catch — left the probe reporting 13 passed, 0 failed
 * and exiting 0. A copy of the code under test asserts nothing about the code under test. So it
 * imports `renderValue` itself, and every case below names a real column, because **the column is
 * what decides which matcher runs at all** — `DATE_TIME_COLUMNS` and `WALL_TIME_COLUMNS` in
 * `changeset-review.ts`. `mono` is asserted too, as half of the expectation rather than half of the
 * dispatch: it selects the face, and nothing else reaches it.
 *
 * `npm run probe:dates`, gating the App job in CI. Needs no database, no network and no model call.
 */
import { renderValue } from "@/lib/tour/changeset-review";

/**
 * `column` and `input` are what a `changeset_item.proposed` entry actually holds; `expected` is what
 * the approver is shown. `unresolved` is the amber "this screen could not read it" state.
 *
 * The columns are real ones from `COLUMNS` in `src/lib/tour/extract.ts`, and their Postgres types
 * were read out of `information_schema` rather than guessed — a guess about exactly this put two
 * `time` columns in a list of timestamps once already.
 */
const CASES: {
  column: string;
  input: string;
  expected: string;
  /** The tabular-digits face. Asserted because nothing else does, and it is half of `Rendered`. */
  mono: boolean;
  unresolved?: boolean;
  /**
   * The `visibility` discriminator the Changeset screen draws the badge off (M2-24). Asserted
   * because PR #67's review deleted it from `renderValue` — which removes the green badge from the
   * review screen entirely — and this suite still reported 51 passed. The runner compared `text`,
   * `mono` and `unresolved` and nothing else, so the field the task shipped was guarded by nothing.
   */
  visibility?: "tour" | "staff";
  why: string;
}[] = [
  // The two `timestamp` columns, in every shape PostgREST and a model produce.
  {
    column: "check_in_local",
    mono: true,
    input: "2026-09-02T15:00:00",
    expected: "2026-09-02 15:00",
    why: "the shape PostgREST sends — the T becomes a space so it cannot read as a UTC instant",
  },
  {
    column: "check_in_local",
    mono: true,
    input: "2026-09-02T15:00:00.123456",
    expected: "2026-09-02 15:00",
    why: "the same with fractional seconds",
  },
  {
    column: "check_out_local",
    mono: true,
    input: "2026-09-03T11:00",
    expected: "2026-09-03 11:00",
    why: "what a model proposes, which carries no seconds",
  },
  {
    column: "check_in_local",
    mono: true,
    input: "2026-09-02 15:00:00",
    expected: "2026-09-02 15:00",
    why: "already space-separated — idempotent, so a second pass cannot mangle it",
  },

  // The `time` columns. `travel.depart_at_local` and `arrive_at_local` are `time`, not `timestamp`,
  // which a column list got wrong once.
  {
    column: "starts_at_local",
    mono: true,
    input: "20:45:00",
    expected: "20:45",
    why: "event.starts_at_local, seconds trimmed",
  },
  {
    column: "starts_at_local",
    mono: true,
    input: "20:45",
    expected: "20:45",
    why: "the same without seconds",
  },
  {
    column: "depart_at_local",
    mono: true,
    input: "08:00:00",
    expected: "08:00",
    why: "travel.depart_at_local, which is a time and not a timestamp",
  },

  // TRUNCATION, both halves. A renderer that returns its captured groups and is anchored only at
  // the start shows the approver less than they are approving, on the one screen that exists to
  // show them what they are approving. Both patterns had this defect, found a round apart.
  {
    column: "notes",
    mono: false,
    input: "2026-09-02 16:00 lobby call, keys at the desk",
    expected: "2026-09-02 16:00 lobby call, keys at the desk",
    why: "a note beginning with a DATE must survive whole",
  },
  {
    column: "starts_at_local",
    mono: true,
    input: "20:45 doors 19:00",
    expected: "20:45 doors 19:00",
    unresolved: true,
    why: "a time column carrying more than a time survives whole AND is flagged — the screen cannot read it as a time",
  },
  {
    column: "reference",
    mono: true,
    input: "12:30-XYZ",
    expected: "12:30-XYZ",
    why: "an ordinary travel.reference that merely starts like a time",
  },
  {
    column: "notes",
    mono: false,
    input: "20:45 lobby call, keys at the desk",
    expected: "20:45 lobby call, keys at the desk",
    why: "a note beginning with a TIME — the case the old paraphrase could not express",
  },

  // Ordinary values.
  {
    column: "location",
    mono: false,
    input: "Parking pull-in",
    expected: "Parking pull-in",
    why: "free text",
  },
  {
    column: "confirmation_code",
    mono: true,
    input: "5512-KR",
    expected: "5512-KR",
    why: "a confirmation code, not a time",
  },
  {
    column: "timezone",
    mono: true,
    input: "America/Los_Angeles",
    expected: "America/Los_Angeles",
    why: "a zone name in a mono column",
  },

  // A BARE TIME ON A FREE-TEXT COLUMN must not be rewritten. `notes` and `location` are in neither
  // column set, so nothing tries to read them as a time — these are what fail if one is ever added
  // to a set by mistake. They were written against an earlier `mono ? … : …` gate, which the
  // column-set dispatch replaced; the cases still earn their place, the header naming that gate
  // did not.
  {
    column: "notes",
    mono: false,
    input: "20:45:00",
    expected: "20:45:00",
    why: "a note that is only a time is still a note, and is not trimmed",
  },
  {
    column: "location",
    mono: false,
    input: "09:15:00",
    expected: "09:15:00",
    why: "the same on another free-text column",
  },
  {
    column: "notes",
    mono: false,
    input: "2026-09-02T15:00:00",
    expected: "2026-09-02T15:00:00",
    why: "a note that is only a date-time keeps its T — shown must equal stored",
  },

  // THE WRONG KIND OF TIME FOR THE COLUMN. Postgres discards the date on the first and refuses the
  // second outright, so both are values M2-06 would not write as shown.
  {
    column: "depart_at_local",
    mono: true,
    input: "2026-09-02T08:00:00",
    expected: "2026-09-02T08:00:00",
    unresolved: true,
    why: "a date-time proposed for a time column — Postgres silently drops the date",
  },
  {
    column: "check_in_local",
    mono: true,
    input: "16:00:00",
    expected: "16:00:00",
    unresolved: true,
    why: "a bare time proposed for a timestamp column — Postgres refuses it outright",
  },
  {
    column: "starts_at_local",
    mono: true,
    input: "9:30",
    expected: "09:30",
    why: "an unpadded hour, which Postgres accepts — padded, not flagged",
  },

  // OUT OF RANGE. A shape check that is not a range check says a wrong value is fine. Postgres
  // refuses the first two outright, and — the one that matters — ROUNDS "20:45:60" UP to 20:46:00
  // while the unranged pattern rendered the truncated "20:45": the approver reads one time and a
  // different one is stored.
  {
    column: "starts_at_local",
    mono: true,
    input: "25:00",
    expected: "25:00",
    unresolved: true,
    why: "Postgres: date/time field value out of range",
  },
  {
    column: "starts_at_local",
    mono: true,
    input: "20:60",
    expected: "20:60",
    unresolved: true,
    why: "the same for minutes",
  },
  {
    column: "starts_at_local",
    mono: true,
    input: "20:45:60",
    expected: "20:45:60",
    unresolved: true,
    why: "Postgres stores 20:46:00 — rendering the truncated 20:45 showed a DIFFERENT time",
  },
  {
    column: "starts_at_local",
    mono: true,
    input: "24:00",
    expected: "24:00",
    unresolved: true,
    why: "Postgres takes it as end-of-day; this app models after-midnight with day_offset",
  },
  {
    column: "check_in_local",
    mono: true,
    input: "2026-02-31T15:00",
    expected: "2026-02-31T15:00",
    unresolved: true,
    why: "a day that does not exist — Postgres: date/time field value out of range",
  },
  {
    column: "check_in_local",
    mono: true,
    input: "2026-13-01T15:00",
    expected: "2026-13-01T15:00",
    unresolved: true,
    why: "month out of range",
  },
  {
    column: "check_in_local",
    mono: true,
    input: "2026-09-02T25:00",
    expected: "2026-09-02T25:00",
    unresolved: true,
    why: "hour out of range on the date-time side too",
  },
  {
    column: "starts_at_local",
    mono: true,
    input: "00:00",
    expected: "00:00",
    why: "midnight is a real time and must still convert",
  },
  {
    column: "starts_at_local",
    mono: true,
    input: "23:59:59",
    expected: "23:59",
    why: "the top of the range still converts",
  },

  // Values this screen cannot honestly convert. Declined by both renderers AND on a `*_local`
  // column, so they are flagged rather than drawn as though they were fine.
  {
    column: "check_in_local",
    mono: true,
    input: "2026-09-02T15:00:00Z",
    expected: "2026-09-02T15:00:00Z",
    unresolved: true,
    why: "a model can propose a UTC instant for a column that holds none",
  },
  {
    column: "check_in_local",
    mono: true,
    input: "2026-09-02T15:00:00+01:00",
    expected: "2026-09-02T15:00:00+01:00",
    unresolved: true,
    why: "the same with an offset",
  },
  {
    column: "starts_at_local",
    mono: true,
    input: "half eight",
    expected: "half eight",
    unresolved: true,
    why: "a time column this screen cannot read at all",
  },
  {
    column: "notes",
    mono: false,
    input: "2026-09-02T15:00:00Z",
    expected: "2026-09-02T15:00:00Z",
    why: "the same value on a column that is not a time is just text, and is not flagged",
  },

  // THE CALENDAR DATE COLUMN (M2-13). `day.date` is the only `date` in the writable set, and the
  // rule is `YYYY-MM-DD` and nothing else — narrower than Postgres on purpose, because the value
  // that does the damage is one Postgres accepts. All three Postgres behaviours quoted below were
  // measured on the local stack, whose `DateStyle` is `ISO, MDY`.
  {
    column: "date",
    mono: true,
    input: "2026-09-04",
    expected: "Fri 4 Sep 2026",
    why: "the shape the model is told to produce, rendered as something checkable against an email",
  },
  {
    column: "date",
    mono: true,
    input: "2026-04-09",
    expected: "Thu 9 Apr 2026",
    why: "a transposed date is well-formed and wrong — the weekday is what a reader catches it by",
  },
  {
    column: "date",
    mono: true,
    input: "04/09/2026",
    expected: "04/09/2026",
    unresolved: true,
    why: "the one that matters: Postgres stores 9 April for a promoter who meant 4 September",
  },
  {
    column: "date",
    mono: true,
    input: "next Tuesday",
    expected: "next Tuesday",
    unresolved: true,
    why: "Postgres refuses it, aborting apply_changeset's whole transaction — flagged before the write",
  },
  {
    column: "date",
    mono: true,
    input: "Sep 4 2026",
    expected: "Sep 4 2026",
    unresolved: true,
    why: "Postgres reads this one correctly and it is still declined — the rule is the shape, not Postgres",
  },
  {
    column: "date",
    mono: true,
    input: "2026-9-4",
    expected: "2026-9-4",
    unresolved: true,
    why: "the known false decline, stored correctly by Postgres and refused here; see CALENDAR_DATE_COLUMNS",
  },
  {
    column: "date",
    mono: true,
    input: "2026-02-31",
    expected: "2026-02-31",
    unresolved: true,
    why: "a day that does not exist — Postgres: date/time field value out of range",
  },
  {
    column: "date",
    mono: true,
    input: "2026-13-01",
    expected: "2026-13-01",
    unresolved: true,
    why: "month out of range on the date column too",
  },
  {
    column: "date",
    mono: true,
    input: "2026-09-04T15:00",
    expected: "2026-09-04T15:00",
    unresolved: true,
    why: "a date-time for a date column — Postgres silently drops the 15:00, so shown would not be stored",
  },
  {
    column: "date",
    mono: true,
    input: "2026-09-04 (holding)",
    expected: "2026-09-04 (holding)",
    unresolved: true,
    why: "anchored at both ends: a date column carrying more than a date survives whole AND is flagged",
  },
  {
    column: "date",
    mono: true,
    input: "0000-01-01",
    expected: "0000-01-01",
    unresolved: true,
    why: "JavaScript has a year zero and Postgres does not — the latent hole PR #57's review found",
  },
  {
    column: "date",
    mono: true,
    input: "",
    expected: "(empty)",
    unresolved: true,
    why: "an empty string is not a clearing on a NOT NULL date — jsonb_populate_record refuses it",
  },
  {
    column: "starts_at_local",
    mono: true,
    input: "   ",
    expected: "(empty)",
    unresolved: true,
    why: "the same on a time column, and whitespace-only takes the same path as empty",
  },
  {
    column: "notes",
    mono: false,
    input: "2026-09-04",
    expected: "2026-09-04",
    why: "a date on a free-text column is text, and is neither reformatted nor flagged",
  },
  /*
   * M2-24. Not a date, and here because this is the file that asserts `renderValue` rather than a
   * copy of it — the defect was that `visibility` had no branch at all and read as free text, so
   * the assertion that matters is that the enum's two values do NOT render as themselves.
   */
  {
    column: "visibility",
    mono: false,
    input: "staff",
    expected: "Staff only",
    visibility: "staff",
    why: "the field whose wrong value is a disclosure is spelled out, not left as the enum word",
  },
  {
    column: "visibility",
    mono: false,
    input: "tour",
    expected: "Everyone on the tour",
    visibility: "tour",
    why: "and the value nobody notices is the one that has to say what it means",
  },
  {
    column: "visibility",
    mono: false,
    input: "everyone",
    expected: "everyone",
    unresolved: true,
    why: "a value outside the enum is flagged rather than drawn as though somebody had checked it",
  },
  {
    column: "notes",
    mono: false,
    input: "staff",
    expected: "staff",
    why: "and the branch is keyed on the column, so the same word on free text is still that word",
  },
  /*
   * The six words that resolve on `Object.prototype`. A plain-object lookup read with `!== undefined`
   * answered *found* for every one of these, so the column whose wrong value is a disclosure was
   * drawn without its amber and with a function or an object in `text` (PR #67's review). One case
   * each rather than a loop, because a loop would have been written against the same assumption.
   */
  {
    column: "visibility",
    mono: false,
    input: "__proto__",
    expected: "__proto__",
    unresolved: true,
    why: "an inherited key is not a value this column can hold",
  },
  {
    column: "visibility",
    mono: false,
    input: "constructor",
    expected: "constructor",
    unresolved: true,
    why: "and this one put a Function in `text`, which React renders as nothing at all",
  },
  {
    column: "visibility",
    mono: false,
    input: "toString",
    expected: "toString",
    unresolved: true,
    why: "the remaining four inherited keys take the same path",
  },
  {
    column: "visibility",
    mono: false,
    input: "hasOwnProperty",
    expected: "hasOwnProperty",
    unresolved: true,
    why: "same",
  },
  {
    column: "visibility",
    mono: false,
    input: "valueOf",
    expected: "valueOf",
    unresolved: true,
    why: "same",
  },
  {
    column: "visibility",
    mono: false,
    input: "",
    expected: "(empty)",
    unresolved: true,
    why: "an empty string is not a clearing on an enum — Postgres refuses it as it refuses one on a date",
  },
];

let failed = 0;

for (const { column, input, expected, mono, unresolved, visibility, why } of CASES) {
  const rendered = renderValue(column, input);
  const actualText = rendered?.text ?? "(nothing)";
  const actualUnresolved = rendered?.unresolved === true;
  const actualMono = rendered?.mono === true;
  const actualVisibility = rendered?.visibility;
  const ok =
    actualText === expected &&
    actualUnresolved === (unresolved === true) &&
    actualMono === mono &&
    actualVisibility === visibility;

  if (!ok) {
    failed += 1;
  }

  const flag =
    `${actualMono ? " [mono]" : ""}${actualUnresolved ? " [unresolved]" : ""}` +
    `${actualVisibility ? ` [${actualVisibility}]` : ""}`;
  const wanted =
    `${mono ? " [mono]" : ""}${unresolved ? " [unresolved]" : ""}` +
    `${visibility ? ` [${visibility}]` : ""}`;

  console.log(
    `${ok ? "ok  " : "FAIL"} ${column.padEnd(19)} ${JSON.stringify(input).padEnd(48)} -> ` +
      `${JSON.stringify(actualText)}${flag}` +
      (ok ? `   ${why}` : `   expected ${JSON.stringify(expected)}${wanted} — ${why}`),
  );
}

console.log(`\n${CASES.length - failed} passed, ${failed} failed`);

if (failed > 0) {
  process.exitCode = 1;
}
