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
 * **Three more sections were added by M2-28 and none of them is about a date.** They are here rather
 * than in a second probe because they assert the same screen against the same declaration in
 * `extract.ts`, and a `probe:columns` sitting beside `probe:dates` is a file nobody would remember to
 * add a case to. (M2-50 made a probe nobody remembers to RUN impossible; one nobody remembers to
 * add a case to is still exactly as possible, which is why this reasoning stands.) The order section asserts `describeItem`, which is the only caller of the ordering
 * and is a new import here; the caveat section asserts `describeItem`'s sentences, which is the half
 * M2-24 shipped without and `CASES` below cannot see, because `renderValue` answers `unresolved`
 * either way; the map section asserts the contents of `ENUM_COLUMNS`, a snapshot on purpose — see its
 * docstring.
 *
 * `npm run probe:dates`, gating the App job in CI through `probe:pure` (M2-50). Needs no database,
 * no network and no model call.
 */
import { CHANGESET_TARGETS, type ChangesetTarget } from "@/lib/supabase/types";
import type { ReviewItem, TargetRows } from "@/lib/tour/changeset-review";
import { describeItem, renderValue } from "@/lib/tour/changeset-review";
import { resolveTimeZone } from "@/lib/tour/dates";
import { ENUM_COLUMNS, NUMERIC_COLUMNS } from "@/lib/tour/extract";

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
  /**
   * `string | number | boolean` because `renderValue` has a second branch for the last two and it
   * dispatches on the same closed-column set the string branch does. Left as `string` until M2-28,
   * which is why the boolean-on-`visibility` defect PR #67's review found had no case beside it. It
   * has one now, and a `day_type` alongside it: the branch is one line reading `ENUM_COLUMNS`, so the
   * second case is not extra coverage — it is what says the line is not about `visibility`.
   */
  input: string | number | boolean;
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
  /*
   * M2-58: a proposed zone goes through `resolveTimeZone`. Every refused case below drew plainly
   * before this task, so deleting the zone branch from `renderValue` turns each one red. The three
   * column names are all covered, because the set is a list and a name missing from it is the
   * failure. The leading space is the untrimmed check: `trimmed` would pass it and the CHECK refuses
   * it.
   */
  {
    column: "timezone",
    mono: true,
    input: "EST",
    expected: "EST",
    unresolved: true,
    why: "M2-58's filing case: Intl reads it as America/Panama",
  },
  {
    column: "depart_timezone",
    mono: true,
    input: "PST",
    expected: "PST",
    unresolved: true,
    why: "a travel leg's departure zone is the same rule",
  },
  {
    column: "arrive_timezone",
    mono: true,
    input: "Etc/GMT+5",
    expected: "Etc/GMT+5",
    unresolved: true,
    why: "and its arrival zone; a fixed offset with its sign inverted",
  },
  {
    column: "arrive_timezone",
    mono: true,
    input: "America/New_York",
    expected: "America/New_York",
    why: "the accepted side of the same column",
  },
  {
    column: "timezone",
    mono: true,
    input: "Amercia/Los_Angeles",
    expected: "Amercia/Los_Angeles",
    unresolved: true,
    why: "region-shaped, so the CHECK stores it; Intl refuses it, so the Day Sheet reads UTC",
  },
  {
    column: "timezone",
    mono: true,
    input: " America/New_York",
    expected: "America/New_York",
    unresolved: true,
    why: "drawn trimmed, judged as proposed: the CHECK refuses the leading space",
  },
  {
    column: "timezone",
    mono: true,
    input: "america/los_angeles",
    expected: "america/los_angeles",
    why: "accepted, and drawn as proposed rather than as Intl spells it, since that is what is stored",
  },
  {
    column: "venue_timezone_is_not_a_column",
    mono: false,
    input: "EST",
    expected: "EST",
    why: "a column outside the three names is free text, so the set is not matching on a suffix",
  },
  {
    column: "timezone",
    mono: true,
    input: "",
    expected: "(empty)",
    unresolved: true,
    why: "the CHECK refuses an empty zone, so it is not a clearing",
  },
  {
    column: "depart_timezone",
    mono: true,
    input: 5,
    expected: "5",
    unresolved: true,
    why: "a number is written as the string '5', which the CHECK refuses",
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
  /*
   * M2-28: the other three closed columns, which had no branch at all and read as free text. Every
   * refusal quoted below was measured through `jsonb_populate_record` on the local stack, the same
   * way the date and time cases above were — an enum value is not a shape this file can reason its
   * way to.
   *
   * **The two halves are asserted separately on purpose.** A legal value must render as ITSELF and
   * unflagged — unlike `visibility`, whose words are replaced — so a future edit that spells these
   * out, or that flags a good value, fails here rather than on somebody's screen.
   */
  {
    column: "day_type",
    mono: false,
    input: "show",
    expected: "show",
    why: "a legal day type is the word a tour manager already uses, and is not translated",
  },
  {
    column: "day_type",
    mono: false,
    input: "rehearsal",
    expected: "rehearsal",
    why: "the last value in the enum, so the membership test is not passing on a prefix",
  },
  {
    column: "day_type",
    mono: false,
    input: "concert",
    expected: "concert",
    unresolved: true,
    why: 'Postgres: invalid input value for enum day_type: "concert" — it fails the whole apply',
  },
  {
    column: "day_type",
    mono: false,
    input: "Show",
    expected: "Show",
    unresolved: true,
    why: 'an enum is case-sensitive: Postgres refuses "Show" as it refuses "concert" (measured)',
  },
  {
    column: "day_type",
    mono: false,
    input: "",
    expected: "(empty)",
    unresolved: true,
    why: "the defect M2-28 item 5 is: this drew `cleared` in ordinary ink for a refused write",
  },
  {
    column: "day_type",
    mono: false,
    input: "constructor",
    expected: "constructor",
    unresolved: true,
    why: "the inherited-key trap that bit VISIBILITY_LABELS — a Map has no such property, asserted not assumed",
  },
  {
    column: "day_type",
    mono: true,
    input: true,
    expected: "true",
    unresolved: true,
    why: 'a boolean reaches the second branch, which dispatches on the same set (measured: Postgres refuses "true")',
  },
  {
    column: "visibility",
    mono: true,
    input: true,
    expected: "true",
    unresolved: true,
    why: "the defect PR #67's review found, with a case beside it at last — same branch, same set",
  },
  {
    column: "kind",
    mono: false,
    input: "van_call",
    expected: "van_call",
    why: "event.kind — the value the Day Sheet draws in orange, legal and unflagged",
  },
  {
    column: "kind",
    mono: false,
    input: "doors",
    expected: "doors",
    unresolved: true,
    why: "doors is an ordinary Event and not a kind — Postgres: invalid input value for enum event_kind",
  },
  {
    column: "kind",
    mono: false,
    input: "",
    expected: "(empty)",
    unresolved: true,
    why: "kind is nullable, and an empty string is still not a null",
  },
  {
    column: "mode",
    mono: false,
    input: "drive",
    expected: "drive",
    why: "travel.mode, legal",
  },
  {
    column: "mode",
    mono: false,
    input: "hovercraft",
    expected: "hovercraft",
    unresolved: true,
    why: 'Postgres: invalid input value for enum travel_mode: "hovercraft"',
  },
  {
    column: "mode",
    mono: false,
    input: "",
    expected: "(empty)",
    unresolved: true,
    why: "and the empty string on the third of the three",
  },
  {
    column: "notes",
    mono: false,
    input: "drive",
    expected: "drive",
    why: "the branch is keyed on the column: the same word on free text is still that word",
  },
  {
    column: "notes",
    mono: false,
    input: "",
    expected: "(nothing)",
    why: "and an empty string on free text is still a clearing — describeItem draws `cleared`",
  },

  /*
   * The integer columns (M2-28 item 7). Every expectation below is what Postgres 17 does with the
   * same value through `jsonb_populate_record`, measured on the local stack — including the three
   * this screen declines and Postgres would have taken, which are marked as such because a case
   * that looks wrong is how a deliberate false decline gets "fixed" later.
   *
   * A number and a string are both here on purpose: they are two branches of `renderValue`, and the
   * numeric guard was added to each separately.
   */
  {
    column: "room_count",
    mono: true,
    input: "6",
    expected: "6",
    why: "accommodation_booking.room_count, and Postgres coerces the string",
  },
  {
    column: "room_count",
    mono: true,
    input: "",
    expected: "(empty)",
    unresolved: true,
    why: 'Postgres: invalid input syntax for type integer: "" — the case M2-28 item 7 opens with',
  },
  {
    column: "room_count",
    mono: true,
    input: "six",
    expected: "six",
    unresolved: true,
    why: "and the widening: the same refusal, so the same amber, not `cleared` beside it in ink",
  },
  {
    column: "room_count",
    mono: true,
    input: "6.0",
    expected: "6.0",
    unresolved: true,
    why: 'Postgres: invalid input syntax for type integer: "6.0"',
  },
  {
    column: "room_count",
    mono: true,
    input: "+6",
    expected: "+6",
    why: "a sign is a form a human writes and Postgres reads it as 6",
  },
  {
    column: "room_count",
    mono: true,
    input: "0x10",
    expected: "0x10",
    unresolved: true,
    why: "DELIBERATE false decline — Postgres 17 reads this as 16; see renderValue",
  },
  {
    column: "room_count",
    mono: true,
    input: 6,
    expected: "6",
    why: "the number branch, which is a second guard and not the same one",
  },
  {
    column: "room_count",
    mono: true,
    input: 3.5,
    expected: "3.5",
    unresolved: true,
    why: 'Postgres: invalid input syntax for type integer: "3.5"',
  },
  {
    column: "room_count",
    mono: true,
    input: true,
    expected: "true",
    unresolved: true,
    why: 'Postgres: invalid input syntax for type integer: "true"',
  },
  {
    column: "capacity",
    mono: true,
    input: "1200",
    expected: "1200",
    why: "venue.capacity, the second open integer column",
  },
  {
    column: "sort_order",
    mono: true,
    input: "3",
    expected: "3",
    why: "event.sort_order — the one of the five that was not in MONO_COLUMNS until #71's review",
  },
  /*
   * M2-52's floors, each at its edge from both sides and through both branches of `renderValue`.
   * The refused value is the one just under the floor, never further: a floor written one too low
   * fails it, and a floor written one too high fails the accepted edge beside it.
   */
  {
    column: "capacity",
    mono: true,
    input: 0,
    expected: "0",
    unresolved: true,
    why: "venue_capacity_check: capacity >= 1, the number branch",
  },
  {
    column: "capacity",
    mono: true,
    input: "0",
    expected: "0",
    unresolved: true,
    why: "and the string branch, which is a separate guard",
  },
  {
    column: "capacity",
    mono: true,
    input: 1,
    expected: "1",
    why: "the edge a count may hold",
  },
  {
    column: "room_count",
    mono: true,
    input: "0",
    expected: "0",
    unresolved: true,
    why: "accommodation_booking_room_count_check: room_count >= 1",
  },
  {
    column: "room_count",
    mono: true,
    input: "1",
    expected: "1",
    why: "the edge a room count may hold",
  },
  {
    column: "sort_order",
    mono: true,
    input: -1,
    expected: "-1",
    unresolved: true,
    why: "event_sort_order_check: sort_order >= 0",
  },
  {
    column: "sort_order",
    mono: true,
    input: 0,
    expected: "0",
    why: "the default, and the edge a position may hold — a floor of 1 would flag every Event",
  },
  {
    column: "day_offset",
    mono: true,
    input: 0,
    expected: "0",
    why: "DAY_OFFSET's first literal, and 0 is falsy — a truthiness test here would flag it",
  },
  {
    column: "day_offset",
    mono: true,
    input: "1",
    expected: "1",
    why: "and its second, as a string",
  },
  {
    column: "day_offset",
    mono: true,
    input: 7,
    expected: "7",
    unresolved: true,
    why: "Postgres: check ((day_offset >= 0) and (day_offset <= 1)) on public.event",
  },
  {
    column: "arrive_day_offset",
    mono: true,
    input: "2",
    expected: "2",
    unresolved: true,
    why: "the same CHECK on public.travel — the literals are declared once and read here twice",
  },
];

/* Field order --------------------------------------------------------------------------------- */

/**
 * What order `describeItem` draws one item's fields in (M2-28).
 *
 * **`proposed` is `jsonb`, so the order it comes back in is Postgres's and not the model's**: keys
 * sorted by length first, then bytewise. Every `proposed` below is written in exactly the order
 * `jsonb` hands it over — measured with `jsonb_build_object` on the local stack rather than sorted by
 * hand — so a case fails if the ordering is removed rather than merely if it is changed.
 *
 * **Asserted through `describeItem` and not through the ordering helper**, which is this file's whole
 * lesson: PR #47's review deleted a branch from `renderValue` and the copy-of-the-code version of
 * this probe reported 13 of 13. `describeItem` is the only caller, so it is what gets called.
 */
const NO_ROWS: TargetRows = Object.fromEntries(
  CHANGESET_TARGETS.map((target) => [target, new Map()]),
) as TargetRows;

function proposedItem(target: ChangesetTarget, proposed: Record<string, unknown>): ReviewItem {
  return {
    id: "e0000000-0000-4000-8000-000000000001",
    sort_order: 0,
    operation: "create",
    target,
    target_id: null,
    proposed,
    status: "proposed",
    applied_at: null,
  };
}

const ORDER_CASES: {
  target: ChangesetTarget;
  proposed: Record<string, unknown>;
  expected: string[];
  why: string;
}[] = [
  {
    target: "event",
    proposed: { title: "Set", day_id: "day/3", ends_at_local: "22:00", starts_at_local: "20:45" },
    expected: ["day_id", "title", "starts_at_local", "ends_at_local"],
    why: "the case in M2-28: the end time drew above the start time on every Event the app can propose",
  },
  {
    target: "day",
    proposed: {
      leg: "West",
      city: "Sonoma",
      date: "2026-09-04",
      notes: "n",
      country: "US",
      day_type: "show",
      timezone: "America/Los_Angeles",
      venue_id: "v",
    },
    expected: ["date", "day_type", "city", "country", "timezone", "leg", "notes", "venue_id"],
    why: "a whole Day: length order in, declaration order out — the date first, which is what names it",
  },
  {
    target: "accommodation_booking",
    proposed: {
      notes: "n",
      day_id: "day/3",
      room_count: 2,
      visibility: "staff",
      check_in_local: "2026-09-02T15:00",
      check_out_local: "2026-09-03T11:00",
      accommodation_id: "item/0",
      confirmation_code: "SNM-4471",
    },
    expected: [
      "day_id",
      "accommodation_id",
      "check_in_local",
      "check_out_local",
      "room_count",
      "confirmation_code",
      "visibility",
      "notes",
    ],
    why: "notes drew first because it is the shortest name, and the check-in and check-out are a pair",
  },
  {
    target: "day",
    proposed: { date: "2026-09-04", encore: "y", haircut: "x", venue_id: "v" },
    expected: ["date", "venue_id", "encore", "haircut"],
    why: "a column that is not in the declaration KEEPS ITS jsonb POSITION AT THE END rather than vanishing",
  },
  {
    target: "person",
    proposed: { phone: "+1 555 0100" },
    expected: ["phone"],
    why: "one field is still one field",
  },
];

/* The sentence beside the amber ----------------------------------------------------------------- */

/**
 * The caveat a closed column earns, asserted because the last time one was not, it was missing.
 *
 * **M2-24 added `unresolved` to `visibility` and did not add the sentence**, four lines under a
 * comment stating the rule that an amber value with nothing saying why is a colour rather than a
 * warning; PR #67's review found it. M2-28 generalised that sentence off `ENUM_COLUMNS`, so the same
 * omission is now possible on three more columns and nothing in `CASES` above would see it —
 * `renderValue` answers `unresolved` either way.
 *
 * Whole sentences rather than a substring: the value list inside the parentheses is the thing a
 * reader acts on, and `visibility`'s extra clause is the thing a general rule would quietly drop.
 */
const CAVEAT_CASES: {
  target: ChangesetTarget;
  proposed: Record<string, unknown>;
  /** The one caveat expected, or null for "this item earns none". */
  expected: string | null;
  why: string;
}[] = [
  {
    target: "day",
    proposed: { day_type: "concert" },
    expected:
      "day_type is concert, which is not one of the values this column can hold (show, travel, " +
      "off, press, rehearsal). It would be refused when the changeset is written, and that fails " +
      "every other item with it. Check it against the source before approving.",
    why: "the column M2-28 item 5 names first, with the values the approver has to choose between",
  },
  {
    target: "day",
    proposed: { day_type: "" },
    expected:
      "day_type is (empty), which is not one of the values this column can hold (show, travel, " +
      "off, press, rehearsal). It would be refused when the changeset is written, and that fails " +
      "every other item with it. Check it against the source before approving.",
    why: "the empty string reaches the same sentence rather than drawing `cleared` in ordinary ink",
  },
  {
    target: "travel",
    proposed: { mode: "hovercraft" },
    expected:
      "mode is hovercraft, which is not one of the values this column can hold (flight, drive, " +
      "bus, train, ferry, other). It would be refused when the changeset is written, and that " +
      "fails every other item with it. Check it against the source before approving.",
    why: "and the second of the three that had no sentence at all",
  },
  {
    target: "event",
    proposed: { kind: "doors" },
    expected:
      "kind is doors, which is not one of the values this column can hold (set, van_call). It " +
      "would be refused when the changeset is written, and that fails every other item with it. " +
      "Check it against the source before approving.",
    why: "the third",
  },
  {
    target: "travel",
    proposed: { visibility: "everyone" },
    expected:
      "visibility is everyone, which is not one of the values this column can hold (tour, " +
      "staff). It says who may read the record. It would be refused when the changeset is " +
      "written, and that fails every other item with it. Check it against the source before " +
      "approving.",
    why: "visibility keeps the clause about disclosure that a general rule would have dropped",
  },
  {
    target: "day",
    proposed: { day_type: "show" },
    expected: null,
    why: "a legal value earns no sentence — a caveat on every enum would be decoration",
  },
  {
    target: "travel",
    proposed: { visibility: "staff" },
    expected: null,
    why: "and the value that carries the badge is not a warning either",
  },

  /* The two sentences M2-28 item 7 adds, and the three values that must earn neither. */
  {
    target: "accommodation_booking",
    proposed: { room_count: "six" },
    expected:
      "room_count is six, which is not written as a whole number, which is the only form this " +
      "screen can read. Some other forms are refused when the changeset is written, which fails " +
      "every other item with it; some are read as a different number, and 0x10 is stored as 16. " +
      "Check it against the source before approving.",
    why: "an open integer column has no list to print, so the sentence states the rule",
  },
  {
    target: "accommodation_booking",
    proposed: { room_count: "" },
    expected:
      "room_count is (empty), which is not written as a whole number, which is the only form this " +
      "screen can read. Some other forms are refused when the changeset is written, which fails " +
      "every other item with it; some are read as a different number, and 0x10 is stored as 16. " +
      "Check it against the source before approving.",
    why: "the empty string reaches it too rather than drawing `cleared` in ordinary ink",
  },
  {
    target: "event",
    proposed: { day_offset: 7 },
    expected:
      "day_offset is 7, which is not one of the values this column can hold (0, 1). It would be " +
      "refused when the changeset is written, and that fails every other item with it. Check it " +
      "against the source before approving.",
    why: "DAY_OFFSET declares two literals and the CHECK enforces them, so there IS a list",
  },
  {
    target: "accommodation_booking",
    proposed: { room_count: "6" },
    expected: null,
    why: "a value Postgres coerces earns no sentence",
  },
  {
    target: "venue",
    proposed: { capacity: 0 },
    expected:
      "capacity is 0, and this column holds nothing under 1. It would be refused when the " +
      "changeset is written, and that fails every other item with it. Check it against the source " +
      "before approving.",
    why: "M2-52: a whole number under the floor gets the floor, not the not-a-number sentence",
  },
  {
    target: "day",
    proposed: { day_type: null },
    expected:
      "day_type is cleared, and this column cannot be empty. It would be refused when the " +
      "changeset is written, and that fails every other item with it. Check it against the " +
      "source before approving.",
    why: "the third case in item 7 — a null on NOT NULL, which drew `cleared` in ordinary ink",
  },
  {
    target: "event",
    proposed: { kind: null },
    expected: null,
    why: "and the nullable enum beside it, where the identical value is a legitimate clearing",
  },
  {
    target: "venue",
    proposed: { timezone: "EST" },
    expected:
      "timezone is EST, which is not a time zone this can use. It has to " +
      "be a region name like America/New_York, because an abbreviation like EST is read as a " +
      "place with no daylight saving. Most values like this are refused when the changeset is " +
      "written, and that fails every other item with it; one that only looks like a region name " +
      "is stored, and read as UTC. Check it against the source before approving.",
    why: "M2-58: the amber gets a sentence, on a nullable column",
  },
  {
    target: "travel",
    proposed: { depart_timezone: "America/Los_Angeles", arrive_timezone: "UTC" },
    expected:
      "arrive_timezone is UTC, which is not a time zone this can use. It has to " +
      "be a region name like America/New_York, because an abbreviation like EST is read as a " +
      "place with no daylight saving. Most values like this are refused when the changeset is " +
      "written, and that fails every other item with it; one that only looks like a region name " +
      "is stored, and read as UTC. Check it against the source before approving.",
    why: "one sentence for the one bad end, none for the good one",
  },
  {
    target: "day",
    proposed: { timezone: "America/New_York" },
    expected: null,
    why: "a region name earns nothing",
  },
  {
    target: "day",
    proposed: { timezone: null },
    expected:
      "timezone is cleared, and this column cannot be empty. It would be refused when the " +
      "changeset is written, and that fails every other item with it. Check it against the " +
      "source before approving.",
    why: "day.timezone is NOT NULL",
  },
  {
    target: "venue",
    proposed: { timezone: null },
    expected: null,
    why: "and venue.timezone is not — the pair a map keyed by column name could not tell apart",
  },
  {
    target: "venue",
    proposed: { name: "" },
    expected: null,
    why: "an empty string on a NOT NULL text column is a write Postgres takes, so it is a clearing",
  },

  /*
   * ONE SENTENCE, not two. A NOT NULL enum column and a NOT NULL integer column each satisfy the
   * value-shaped loop above as well as the null one, and both drew a second caveat reading
   * "day_type is cleared, which is not one of the values this column can hold (…)" until
   * `clearedAndRefused`. These cases are the reason it exists; the probe found it, not a reading.
   */
  {
    target: "travel",
    proposed: { visibility: null },
    expected:
      "visibility is cleared, and this column cannot be empty. It would be refused when the " +
      "changeset is written, and that fails every other item with it. Check it against the " +
      "source before approving.",
    why: "a NOT NULL enum column earns the null sentence and not the enum one as well",
  },
  {
    target: "event",
    proposed: { sort_order: null },
    expected:
      "sort_order is cleared, and this column cannot be empty. It would be refused when the " +
      "changeset is written, and that fails every other item with it. Check it against the " +
      "source before approving.",
    why: "and a NOT NULL integer column earns it instead of the whole-number one",
  },
  {
    target: "event",
    proposed: { day_id: null },
    expected: null,
    why: "a reference says it in its own text — the card draws `no day named`, not `cleared`",
  },
  {
    target: "day",
    proposed: { date: null },
    expected:
      "date is cleared, and this column cannot be empty. It would be refused when the " +
      "changeset is written, and that fails every other item with it. Check it against the " +
      "source before approving.",
    why: "`date` is NOT NULL and a CALENDAR_DATE column — the third loop that had to skip it",
  },
];

/* What the closed-column map holds --------------------------------------------------------------- */

/**
 * A snapshot of `ENUM_COLUMNS`, and it is a snapshot on purpose.
 *
 * `renderValue` is handed a column and not a target, so the map is keyed by column name — safe only
 * while a column name means one enum across every target table. That is measured in
 * `extract.ts`'s docstring and nothing keeps it true. This fails the day the derivation changes,
 * which is a prompt to re-run that `information_schema` query, not an expectation to update.
 *
 * The VALUE ORDER is asserted too: it is the order `z.toJSONSchema` puts in the tool schema, so it is
 * what the model is shown, and it is the order the caveat on the review screen lists.
 */
const EXPECTED_ENUM_COLUMNS: [string, string[]][] = [
  ["day_type", ["show", "travel", "off", "press", "rehearsal"]],
  ["kind", ["set", "van_call"]],
  ["mode", ["flight", "drive", "bus", "train", "ferry", "other"]],
  ["visibility", ["tour", "staff"]],
];

/**
 * A snapshot of `NUMERIC_COLUMNS`, for the same reason and with the same hazard (M2-28 item 7).
 *
 * `any` is the open integer columns — `z.number().int()`, which says nothing about which integers —
 * and the two `DAY_OFFSET` columns print their literals. The five names are distinct across the
 * ten targets today; this is what fails the day a sixth arrives or a name is reused.
 *
 * **`NOT_NULL_COLUMNS` deliberately has no snapshot here.** It is checked against the generated
 * types by `_EveryNotNullColumnMatchesTheSchema` in `extract.ts`, which fails the typecheck in both
 * directions on the migration that changes nullability — a stronger assertion than a copy of the
 * list, and one a probe cannot make. Its BEHAVIOUR is asserted, in `CAVEAT_CASES` above.
 */
const EXPECTED_NUMERIC_COLUMNS: [string, string][] = [
  ["day_offset", "0 1"],
  ["sort_order", "any >=0"],
  ["arrive_day_offset", "0 1"],
  ["room_count", "any >=1"],
  ["capacity", "any >=1"],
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

console.log("");

for (const { target, proposed, expected, why } of ORDER_CASES) {
  const actual = describeItem(proposedItem(target, proposed), NO_ROWS, new Map()).fields.map(
    (field) => field.column,
  );
  const ok = actual.join(",") === expected.join(",");

  if (!ok) {
    failed += 1;
  }

  console.log(
    `${ok ? "ok  " : "FAIL"} ${target.padEnd(23)} ${actual.join(" ")}` +
      (ok ? `   ${why}` : `   expected ${expected.join(" ")} — ${why}`),
  );
}

console.log("");

for (const { target, proposed, expected, why } of CAVEAT_CASES) {
  const { caveats } = describeItem(proposedItem(target, proposed), NO_ROWS, new Map());
  const actual = caveats.length === 0 ? null : caveats.join(" / ");
  const ok = actual === expected;

  if (!ok) {
    failed += 1;
  }

  console.log(
    `${ok ? "ok  " : "FAIL"} ${target.padEnd(23)} ${JSON.stringify(actual)}` +
      (ok ? `   ${why}` : `   expected ${JSON.stringify(expected)} — ${why}`),
  );
}

console.log("");

const actualEnumColumns = [...ENUM_COLUMNS.entries()].map(
  ([column, values]) => `${column}: ${values.join(" ")}`,
);
const expectedEnumColumns = EXPECTED_ENUM_COLUMNS.map(
  ([column, values]) => `${column}: ${values.join(" ")}`,
);

for (const [index, expected] of expectedEnumColumns.entries()) {
  const actual = actualEnumColumns[index] ?? "(nothing)";
  const ok = actual === expected;

  if (!ok) {
    failed += 1;
  }

  console.log(
    `${ok ? "ok  " : "FAIL"} ENUM_COLUMNS            ${actual}` +
      (ok ? "" : `   expected ${expected}`),
  );
}

if (actualEnumColumns.length !== expectedEnumColumns.length) {
  failed += 1;
  console.log(
    `FAIL ENUM_COLUMNS            ${actualEnumColumns.length} closed columns, expected ` +
      `${expectedEnumColumns.length} — re-run the information_schema query in extract.ts`,
  );
}

const actualNumericColumns = [...NUMERIC_COLUMNS.entries()].map(
  ([column, { literals, min }]) =>
    `${column}: ${literals === null ? "any" : literals.join(" ")}` +
    (min === null ? "" : ` >=${min}`),
);
const expectedNumericColumns = EXPECTED_NUMERIC_COLUMNS.map(
  ([column, values]) => `${column}: ${values}`,
);

for (const [index, expected] of expectedNumericColumns.entries()) {
  const actual = actualNumericColumns[index] ?? "(nothing)";
  const ok = actual === expected;

  if (!ok) {
    failed += 1;
  }

  console.log(
    `${ok ? "ok  " : "FAIL"} NUMERIC_COLUMNS         ${actual}` +
      (ok ? "" : `   expected ${expected}`),
  );
}

if (actualNumericColumns.length !== expectedNumericColumns.length) {
  failed += 1;
  console.log(
    `FAIL NUMERIC_COLUMNS         ${actualNumericColumns.length} integer columns, expected ` +
      `${expectedNumericColumns.length} — re-run the information_schema query in extract.ts`,
  );
}

/**
 * `resolveTimeZone` (M2-54): a region name, decided on what was typed. Every refused case but the
 * last two is one `Intl` accepts on its own, which is what aims it at the region check: drop that
 * check and each resolves to something. The typo and `""` are `Intl`'s own refusals and test that
 * step instead. `EST`'s `America/Panama` is the defect the task was filed for.
 */
const ZONE_CASES: { input: string; expected: string | null; why: string }[] = [
  { input: "America/New_York", expected: "America/New_York", why: "the ordinary case" },
  { input: "america/los_angeles", expected: "America/Los_Angeles", why: "Intl's spelling back" },
  { input: "America/Argentina/Buenos_Aires", expected: "America/Buenos_Aires", why: "three parts" },
  { input: "US/Pacific", expected: "America/Los_Angeles", why: "a legacy link, same rules" },
  { input: "EST", expected: null, why: "Intl alone: America/Panama, no daylight saving" },
  { input: "PST", expected: null, why: "Intl alone: America/Los_Angeles, but an abbreviation" },
  { input: "CET", expected: null, why: "Intl alone: Europe/Brussels" },
  { input: "UTC", expected: null, why: "not a place" },
  { input: "Etc/GMT+5", expected: null, why: "a fixed offset, sign inverted" },
  { input: "SystemV/EST5", expected: null, why: "EST under another name; Intl keeps it as is" },
  { input: "Japan", expected: null, why: "Intl alone: Asia/Tokyo, but a country, not a zone" },
  { input: "etc/utc", expected: null, why: "the Etc refusal ignores case, as Intl does" },
  { input: "+05:00", expected: null, why: "an offset" },
  { input: "Amercia/Los_Angeles", expected: null, why: "region-shaped, and Intl refuses the typo" },
  { input: "", expected: null, why: "the caller's cleared branch is its own decision" },
];

for (const { input, expected, why } of ZONE_CASES) {
  const actual = resolveTimeZone(input);
  const ok = actual === expected;

  if (!ok) {
    failed += 1;
  }

  console.log(
    `${ok ? "ok  " : "FAIL"} resolveTimeZone ${JSON.stringify(input).padEnd(34)} -> ${actual}` +
      (ok ? "" : `   expected ${expected} — ${why}`),
  );
}

const total =
  ZONE_CASES.length +
  CASES.length +
  ORDER_CASES.length +
  CAVEAT_CASES.length +
  expectedEnumColumns.length +
  expectedNumericColumns.length;

console.log(`\n${total - failed} passed, ${failed} failed`);

if (failed > 0) {
  process.exitCode = 1;
}
