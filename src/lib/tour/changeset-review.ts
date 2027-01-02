import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import type {
  ChangesetItemStatus,
  ChangesetOperation,
  ChangesetTarget,
  Database,
  Visibility,
} from "@/lib/supabase/types";

import {
  calendarDateLabel,
  dayAndMonthLabel,
  matchLocalDateTime,
  matchWallTime,
  parseCalendarDate,
  resolveTimeZone,
  weekdayLabel,
} from "./dates";
import {
  COLUMN_ORDER,
  ENUM_COLUMNS,
  NOT_NULL_COLUMNS,
  NUMERIC_COLUMNS,
  REFERENCE_COLUMNS,
  type RefusedProposal,
  type TimeOrDateColumn,
  type ZoneColumn,
} from "./extract";

/**
 * Reading a Changeset back out and turning it into something a tour manager can decide on (M2-05)
 * — `design/Changeset.dc.html`.
 *
 * **The thing this file exists to prevent is a screen full of uuids.** `changeset_item.proposed` is
 * column values for a table chosen at runtime: `{"day_id": "b1a5e000-…-0024", "starts_at_local":
 * "11:00"}`. Rendered as stored that is a row nobody can approve — and approving it is the one act
 * ADR 0003 requires a human for, so an unreadable proposal is not a cosmetic problem. Three
 * separate lookups turn it into English, and each one is a different question:
 *
 * - **What record does this item touch?** `target_id` for an update, nothing for a create. Read
 *   live from its own table, which is also where the *before* half of before-and-after comes from
 *   — M2-01 refused to snapshot it on the item precisely so this read is current rather than hours
 *   stale.
 * - **What do the reference columns inside `proposed` name?** `REFERENCE_COLUMNS` in `extract.ts`
 *   is the list of which columns are references and to what; it is imported rather than restated,
 *   because two copies of that list is how `day_id` silently stops being resolved.
 * - **And what does `item/<n>` name?** A forward reference to a record this same Changeset is
 *   proposing to create, which by definition has no row to read. It resolves against the *other
 *   item's* `proposed`, so "the Person created below" is named rather than printed as a handle.
 *
 * **Every one of those can answer nothing, and the screen says so rather than falling back.** A
 * target deleted since the proposal, a Venue in another organization, a reference to an item a
 * human has just rejected — all three are real and all three render as a stated caveat. The
 * alternative is an approve button over a line whose meaning the approver cannot check, which is
 * the failure this whole pipeline is shaped to avoid.
 *
 * Pure over rows wherever it can be: `describeItem` takes what was read rather than a client, so
 * it is answerable without a database (the property that makes `groundingContext` testable, and
 * the same reason M2-10 will want it).
 */

/* Reading it -------------------------------------------------------------------------------------- */

/**
 * The Changeset, the Source behind it, and every item in apply order.
 *
 * `source(...)` and not `source:source_id(...)`: PostgREST embeds are named after the table, and
 * M1a-09 made these foreign keys composite (AGENTS.md). The `person`/`source` pair is the one
 * ambiguous case in the schema and it is not reached here — nothing on this screen embeds the
 * Person who dropped the Source, so no `!constraint` hint is needed. Adding one later needs
 * `person!source_created_by_fkey(full_name)` or it is a PGRST201, not a result (M2-01).
 */
export const CHANGESET_REVIEW_COLUMNS = `
  id, status, created_at, refused, unplaced, revises_id,
  correction(content, created_at),
  source(id, kind, label, content, created_at, tour(id, name, kind)),
  changeset_item(id, sort_order, operation, target, target_id, proposed, status, applied_at, applied_id, unsure, source_quote)
` as const;

export type ReviewItem = {
  id: string;
  sort_order: number;
  operation: ChangesetOperation;
  target: ChangesetTarget;
  target_id: string | null;
  proposed: Record<string, unknown>;
  status: ChangesetItemStatus;
  applied_at: string | null;
  /** The record it wrote — the id it created, or `target_id` for an edit. Null until written. */
  applied_id: string | null;
  /** The extraction doubted it, or its quote was not in the Source (M2-65, slice 2 of #32). */
  unsure: boolean;
  /** The Source text it was read from, shown beside a must-look value. Null when there is none. */
  source_quote: string | null;
};

export type ReviewSource = {
  id: string;
  kind: Database["public"]["Enums"]["source_kind"];
  label: string | null;
  content: string | null;
  created_at: string;
  /** `kind` decides the visibility badge's words: ORGANISERS ONLY on a trip (M3-23). */
  tour: { id: string; name: string; kind: Database["public"]["Enums"]["tour_kind"] } | null;
};

export type ReviewChangeset = {
  id: string;
  status: Database["public"]["Enums"]["changeset_status"];
  created_at: string;
  /** Raw jsonb. `refusalsOf` is what turns it into something safe to render — never cast it. */
  refused: unknown;
  /** What the Source names on a Day the extraction could not tell, so proposed nothing for (M2-84). */
  unplaced: string[];
  /** The version this one replaced, when a Correction made it (M2-64). */
  revises_id: string | null;
  /** What the reader typed to make this revision. Null for an extraction. */
  correction: { content: string; created_at: string } | null;
  source: ReviewSource | null;
  changeset_item: ReviewItem[];
};

/**
 * A row of one of the ten target tables, as this file needs it.
 *
 * An index signature because the columns are decided by `target`, which is a column value. The
 * embeds below are the only keys read by name, and each renderer checks the shape it found rather
 * than asserting it.
 */
export type TargetRow = { id: string } & Record<string, unknown>;

/** Live rows for every record the items point at, per target. */
export type TargetRows = Record<ChangesetTarget, Map<string, TargetRow>>;

/**
 * What to select per target: everything, plus whatever it takes to *name* the row.
 *
 * `*` rather than a column list, and that is a decision rather than laziness. `proposed` may carry
 * any writable column of the target — the union in `extract.ts` decides which, and it changes
 * there — so a before-and-after built from a fixed list here would render the "before" half of a
 * newly-proposable column as blank, which reads as "this field is empty" rather than "this screen
 * did not ask for it". Reached as `authenticated` through RLS like everything else (docs/adr/0002),
 * so `*` is still only what this reader may see; there is no service-role path here.
 *
 * The embeds exist because a record's name is frequently not on its own row: a booking is named by
 * its Accommodation and its Day, an Event by its Day.
 */
const TARGET_READ = {
  day: "*, venue(name)",
  event: "*, day(date)",
  travel: "*, day(date)",
  travel_person: "*, travel(mode, carrier, reference), person(full_name)",
  accommodation_booking: "*, day(date), accommodation(name)",
  accommodation_booking_person: "*, accommodation_booking(confirmation_code), person(full_name)",
  venue: "*",
  venue_person: "*, venue(name), person(full_name)",
  accommodation: "*",
  person: "*",
} as const satisfies Record<ChangesetTarget, string>;

const TARGETS = Object.keys(TARGET_READ) as ChangesetTarget[];

function emptyTargetRows(): TargetRows {
  return Object.fromEntries(TARGETS.map((target) => [target, new Map()])) as TargetRows;
}

/** `item/<sort_order>` — the forward-reference namespace M2-04 settled on. Never a uuid. */
const FORWARD_REFERENCE = /^item\/(\d+)$/;

/**
 * Every record id these items point at, per target — as an update's `target_id` and as a reference
 * inside `proposed`.
 *
 * Exported because the read below and the renderer both need the same answer, and because it is
 * the pure half: given items, which rows have to be fetched.
 */
export function referencedIds(items: ReviewItem[]): Record<ChangesetTarget, Set<string>> {
  const ids = Object.fromEntries(TARGETS.map((target) => [target, new Set<string>()])) as Record<
    ChangesetTarget,
    Set<string>
  >;

  for (const item of items) {
    if (item.target_id) {
      ids[item.target].add(item.target_id);
    }

    for (const [column, target] of referenceColumnsOf(item.target)) {
      const value = item.proposed[column];

      // A forward reference is not a row and never will be until M2-06 applies the item it names.
      if (typeof value === "string" && !FORWARD_REFERENCE.test(value)) {
        ids[target].add(value);
      }
    }
  }

  return ids;
}

/**
 * The ids a set of already-fetched rows point at that are not fetched yet.
 *
 * **This is the half `referencedIds` cannot answer, and leaving it out was a real bug.** An update
 * proposing `venue_id` renders before-and-after through the same lookup, so the *after* names the
 * new Venue — it is in `proposed`, so it was fetched — and the *before* is the uuid sitting on the
 * target row, which nothing had asked for. It came out as "a venue that could not be read", struck
 * through beside a correctly named after, and the file's own doc says that string means a record
 * the reader cannot see or one deleted since the proposal. It meant neither. Raised by PR #46's
 * review; reproduced against the schema rather than against the probe Changeset, which happens to
 * propose no reference column on any update and so could never have shown it.
 *
 * It has to be a second pass rather than more of the first: what a target row points at is not
 * knowable until the target row has been read.
 */
function unfetchedReferencesOf(rows: TargetRows): Record<ChangesetTarget, Set<string>> {
  const ids = Object.fromEntries(TARGETS.map((target) => [target, new Set<string>()])) as Record<
    ChangesetTarget,
    Set<string>
  >;

  for (const target of TARGETS) {
    for (const row of rows[target].values()) {
      for (const [column, referenced] of referenceColumnsOf(target)) {
        const value = row[column];

        if (typeof value === "string" && !rows[referenced].has(value)) {
          ids[referenced].add(value);
        }
      }
    }
  }

  return ids;
}

/**
 * Fetch rows — one request per target that has any, none for the rest, and a second round for what
 * the first round turned out to point at.
 *
 * **A read that fails and a record that is gone are the same answer here, deliberately.** Both
 * come back as an absent entry and the renderer says "could not be read", because the two are not
 * separable from the caller's side and the approver's move is identical either way: do not approve
 * a line you cannot check. The failure is logged so the difference survives somewhere.
 *
 * **Two rounds and never three.** The second exists so the *before* half of a changed reference
 * names a record instead of apologising for one; those rows are rendered as labels and nothing
 * follows a reference out of them, so a third round would fetch what nothing reads. Bounded by
 * construction rather than by a depth counter, which is the honest way to say "this does not
 * recurse": the second call is passed a set and no items, so there is no shape in which it calls
 * itself.
 */
export async function readTargets(
  supabase: SupabaseClient<Database>,
  items: ReviewItem[],
): Promise<TargetRows> {
  const rows = emptyTargetRows();

  await fetchInto(supabase, rows, referencedIds(items));
  await fetchInto(supabase, rows, unfetchedReferencesOf(rows));

  return rows;
}

/** One request per target that has any ids wanted, merged into `rows`. */
async function fetchInto(
  supabase: SupabaseClient<Database>,
  rows: TargetRows,
  wanted: Record<ChangesetTarget, Set<string>>,
): Promise<void> {
  await Promise.all(
    TARGETS.map(async (target) => {
      const ids = [...wanted[target]].filter((id) => !rows[target].has(id));

      if (ids.length === 0) {
        return;
      }

      /*
       * The target is a column value, so the generated types cannot narrow this call — there is no
       * literal table name to narrow against. Cast once, here, to the shape actually used, rather
       * than reaching for `any` and losing the rest of the file's types with it. The polymorphic
       * reference is M2-01's stated price for a single review queue over eight tables.
       */
      const query = supabase.from(target) as unknown as {
        select(columns: string): {
          in(
            column: string,
            values: string[],
          ): PromiseLike<{ data: TargetRow[] | null; error: PostgrestError | null }>;
        };
      };

      const { data, error } = await query.select(TARGET_READ[target]).in("id", ids);

      if (error) {
        console.error("[changeset-review] could not read", target, error.code, error.message);
        return;
      }

      for (const row of data ?? []) {
        rows[target].set(row.id, row);
      }
    }),
  );
}

/* Naming a record --------------------------------------------------------------------------------- */

/** The word for a target, in CONTEXT.md's vocabulary. */
export const TARGET_NOUN: Record<ChangesetTarget, string> = {
  day: "Day",
  event: "Event",
  travel: "Travel",
  /*
   * "Booking", not "Hotel" — the artboard's badge says HOTEL and CONTEXT.md's `_Avoid_` line says
   * not to, and AGENTS.md says those lines are deliberate. The glossary's own distinction is the
   * reason it matters here rather than being pedantry: an Accommodation is the place and survives
   * across Tours, a booking of one belongs to a Day, and this screen proposes writes to both
   * tables in the same list.
   */
  accommodation_booking: "Booking",
  /*
   * "Assignment", not "passenger" or "rooming list" — CONTEXT.md's entry, added by M2-22. The two
   * nouns keep their parents' words in front of them so a card saying which table it writes is
   * still reading as English: a Travel assignment sits next to a Travel, a Booking assignment next
   * to a Booking.
   */
  travel_person: "Travel assignment",
  accommodation_booking_person: "Booking assignment",
  venue: "Venue",
  venue_person: "Venue contact",
  accommodation: "Accommodation",
  person: "Person",
};

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function embedded(row: TargetRow, key: string, field: string): string | null {
  const value = row[key];
  return value && typeof value === "object" && !Array.isArray(value)
    ? text((value as Record<string, unknown>)[field])
    : null;
}

/** `Wed 2 Sep` from a calendar date, or the raw string if it is not one. */
function dateLabel(value: unknown): string | null {
  const raw = text(value);

  if (!raw) {
    return null;
  }

  const date = parseCalendarDate(raw);
  return date ? `${weekdayLabel(date)} ${dayAndMonthLabel(date)}` : raw;
}

/**
 * What to call a record on this screen.
 *
 * Every branch can answer null, and every caller has a sentence for that — a Person with no name
 * and a Venue with no name are both legal rows, and a booking whose Accommodation the reader
 * cannot see is the ordinary case rather than an error (docs/adr/0002 scopes those
 * organization-wide records independently of the Tour).
 */
export function labelOfRow(target: ChangesetTarget, row: TargetRow): string | null {
  switch (target) {
    case "day":
      return (
        [dateLabel(row.date), embedded(row, "venue", "name")].filter(Boolean).join(" · ") || null
      );
    case "event":
      return (
        [text(row.title), dateLabel(embedded(row, "day", "date"))].filter(Boolean).join(" · ") ||
        null
      );
    case "travel":
      return (
        [text(row.carrier), text(row.reference), text(row.mode)].filter(Boolean).join(" ") || null
      );
    case "accommodation_booking":
      return (
        [embedded(row, "accommodation", "name"), dateLabel(embedded(row, "day", "date"))]
          .filter(Boolean)
          .join(" · ") || null
      );
    case "travel_person":
      return (
        [
          embedded(row, "person", "full_name"),
          [embedded(row, "travel", "carrier"), embedded(row, "travel", "reference")]
            .filter(Boolean)
            .join(" ") || embedded(row, "travel", "mode"),
        ]
          .filter(Boolean)
          .join(" on ") || null
      );
    case "accommodation_booking_person":
      return (
        [
          embedded(row, "person", "full_name"),
          embedded(row, "accommodation_booking", "confirmation_code"),
        ]
          .filter(Boolean)
          .join(" on ") || null
      );
    case "venue":
    case "accommodation":
      return text(row.name);
    case "venue_person":
      return (
        [embedded(row, "person", "full_name"), embedded(row, "venue", "name")]
          .filter(Boolean)
          .join(" at ") || null
      );
    case "person":
      return text(row.full_name);
  }
}

/**
 * What to call a record that does not exist yet — read off the item proposing to create it.
 *
 * Deliberately narrower than `labelOfRow`: a proposal carries only the columns the Source
 * mentioned, so there is nothing to join to and frequently nothing but a name.
 */
export function labelOfProposed(
  target: ChangesetTarget,
  proposed: Record<string, unknown>,
): string | null {
  switch (target) {
    case "day":
      return dateLabel(proposed.date);
    case "event":
      return text(proposed.title);
    case "travel":
      return [text(proposed.carrier), text(proposed.reference)].filter(Boolean).join(" ") || null;
    case "venue":
    case "accommodation":
      return text(proposed.name);
    case "person":
      return text(proposed.full_name);
    case "venue_person":
      return text(proposed.role);
    case "accommodation_booking":
      return text(proposed.confirmation_code);
    /*
     * A seat or a room number, which is all a create carries that is not a reference. The Person is
     * frequently `person/2` or `item/3` and naming a card after a handle would be naming it after
     * the thing the reader is trying to look up, so it is left to the caller's fallback sentence.
     */
    case "travel_person":
      return text(proposed.seat);
    case "accommodation_booking_person":
      return text(proposed.room);
  }
}

/* Describing one item ----------------------------------------------------------------------------- */

/** One rendered value: the string, and whether it is the kind of thing that wants tabular digits. */
export type Rendered = {
  text: string;
  mono: boolean;
  /** Set when the value names another record, so the screen can say what it could not resolve. */
  unresolved?: boolean;
  /**
   * Set on `visibility`, so the screen can draw the fact rather than the enum word (M2-24). The
   * classification is here rather than in the page because this function is what `probe:dates`
   * asserts, and a screen that decided it itself would be a second copy of the rule.
   */
  visibility?: Visibility;
  /**
   * Where the record it names can be opened, when there is a screen for it and the record exists
   * (M2-76). Only a Day has one today: its sheet, at `/day/<id>`.
   */
  href?: string;
};

export type ReviewField = {
  column: string;
  /** The value on the record now. Null for a create, and null when the record could not be read. */
  before: Rendered | null;
  after: Rendered;
};

export type ItemDescription = {
  /** The record this line writes to, named — or what it will create. */
  headline: string;
  /** `Edit` or `Create`, as a word rather than as a colour. */
  verb: string;
  noun: string;
  /** True when the item edits a record that could not be read back. */
  targetMissing: boolean;
  fields: ReviewField[];
  /** Sentences the approver has to see before deciding. Never decorative. */
  caveats: string[];
};

function referenceColumnsOf(target: ChangesetTarget): [string, ChangesetTarget][] {
  return Object.entries(REFERENCE_COLUMNS[target] as Record<string, ChangesetTarget>);
}

/** Columns whose value is a wall time or a local timestamp — digits, so they go in the mono face. */
const MONO_COLUMNS = new Set([
  "date",
  "starts_at_local",
  "ends_at_local",
  "check_in_local",
  "check_out_local",
  "depart_at_local",
  "arrive_at_local",
  "confirmation_code",
  "reference",
  "room_count",
  "capacity",
  "phone",
  "email",
  "timezone",
  "depart_timezone",
  "arrive_timezone",
  "day_offset",
  "arrive_day_offset",
  /*
   * The fifth integer column, added by M2-28 item 7's review. It was the only one of the five
   * `NUMERIC_COLUMNS` names that was not here, and the omission became visible the moment a second
   * branch started reading the column's `mono`: the number branch below answers `mono: true`
   * unconditionally, so a stored `3` drew in IBM Plex Mono and a proposed `"3"` drew in Archivo,
   * struck through beside it. Digits are tabular here for the reason every other number column is.
   *
   * **The asymmetry that produced it is still there and is not this list's to fix**: a number on
   * ANY column renders mono, so `title: 3` is mono where `title: "3"` is not. Unreachable from a
   * validated model call and left alone rather than widened into during triage.
   */
  "sort_order",
]);

/**
 * The six columns that hold a time, split by what kind of time — because the column decides what
 * the value has to be, and this is a list on purpose.
 *
 * **The value-shaped dispatch this replaces was the wrong instinct, applied twice.** "A rule, not a
 * list" is right when a value carries its own meaning; it is wrong here, because `"2026-09-02T08:00"`
 * is a perfectly good local date-time and a nonsense `starts_at_local`. Dispatching on the value
 * threw away the one fact that decides the answer, and the review measured both halves of the
 * damage: a date-time proposed for a `time` column rendered as a tidy `2026-09-02 08:00` (Postgres
 * silently discards the date), and a bare `16:00:00` proposed for a `timestamp` column rendered as a
 * tidy `16:00` (Postgres refuses it outright, so M2-06 hard-fails on a value this screen presented
 * as clean). Both are the shown-and-stored divergence the whole screen exists to prevent.
 *
 * **Verified against `information_schema`, not assumed** — the same query that caught an earlier
 * guess putting `travel`'s two columns among the timestamps:
 *
 *     select table_name, column_name, data_type from information_schema.columns
 *      where table_schema = 'public' and column_name like '%\_local';
 *
 * Exactly six, and only `accommodation_booking`'s two are `timestamp without time zone`.
 *
 * **A seventh arriving unlisted fails safe**, which is why this is a tolerable list: it falls
 * through to plain text and renders verbatim. Nothing is converted, nothing is flagged, and the
 * value looks exactly like what was proposed — the same place this screen started.
 */
const DATE_TIME_COLUMNS = new Set(["check_in_local", "check_out_local"]);

const WALL_TIME_COLUMNS = new Set([
  "starts_at_local",
  "ends_at_local",
  "depart_at_local",
  "arrive_at_local",
]);

/**
 * The one column that holds a calendar date, and what a calendar date is allowed to look like
 * (M2-13).
 *
 * **One column, and that is checked rather than assumed.** The same `information_schema` query the
 * comment above uses, with `data_type = 'date'`, returns exactly three columns in `public`:
 * `day.date`, `tour.starts_on` and `tour.ends_on`. `tour` is not a `changeset_target`, so nothing
 * can propose to either of the other two, and `date` is not a column name on any of the other seven
 * targets — so this set is not ambiguous the way a bare column name could be.
 *
 * **The decision is `YYYY-MM-DD` and nothing else, and it is deliberately narrower than Postgres.**
 * `parseCalendarDate` is the matcher: it takes that shape only, and rejects the rollovers
 * (`2026-02-31`, `2026-13-01`) that `Date.UTC` would wave through. "Would Postgres take it" is the
 * obvious rule and is the wrong one, because Postgres takes the value that does the damage.
 * Measured on the local stack, whose `DateStyle` is `ISO, MDY`:
 *
 *     select '04/09/2026'::date;   -- 2026-04-09
 *     select 'Sep 4 2026'::date;   -- 2026-09-04
 *     select 'next Tuesday'::date; -- ERROR: invalid input syntax for type date
 *
 * `04/09/2026` is the ordinary way a European promoter writes 4 September, and it is stored as 9
 * April without complaint. That applies cleanly onto the wrong day, which is ADR 0003's exact
 * shape and the reason acceptance cannot be delegated to the database.
 *
 * `next Tuesday` is the loud half: it reaches `jsonb_populate_record` in `public.apply_changeset`,
 * which refuses it, and there is no `exception` handler — so the whole transaction aborts and every
 * other item in the queue goes with it. Flagging it turns a failed write into a decision made
 * before the write.
 *
 * **`2026-9-4` is refused here and stored correctly by Postgres**, which is a false decline and is
 * the price of the rule. It costs an amber chip on a value the model is told not to produce
 * (`CALENDAR_DATE` in `extract.ts` describes `YYYY-MM-DD`), where the alternative — a matcher loose
 * enough to admit it — reopens the question of which loose forms are safe. A stored value never
 * takes this branch's decline: PostgREST serialises a `date` column as `YYYY-MM-DD`, which is the
 * same assumption `dateLabel` above and every date on the Day Sheet already rest on.
 */
const CALENDAR_DATE_COLUMNS = new Set(["date"]);

/**
 * The six columns that hold a time zone, under three names (M2-58): `timezone` on `day`, `event`,
 * `venue` and `accommodation`, and `travel`'s two ends. No other target has a column by those names.
 *
 * **`resolveTimeZone` in `dates.ts` decides, so the review screen and the Day editor have one rule.**
 * A value it declines falls into one of two cases, and the caveat in `describeItem` states both. Most
 * are not region-shaped (`EST`, `UTC`, `Etc/GMT+5`, `""`), and the CHECKs in
 * `20261208140000_zone_region_names.sql` refuse those, which fails the whole `apply_changeset`. The
 * rest are region-shaped and unknown to `Intl` (`Amercia/Los_Angeles`). Postgres stores those, and
 * nothing downstream can use them as a zone: `zoneFormatter` in `dates.ts` falls back to UTC for
 * ordering, and `zoneLabel` in `day-sheet.ts` prints the raw string (read, not run). Either way the approver should reject the item rather than
 * approve it.
 *
 * **It is asked about the value as proposed, untrimmed**, because that is what `apply_changeset`
 * writes and what the CHECK reads. A trimmed `" America/New_York"` would pass here and be refused
 * there, which is this screen's whole failure: one value shown and a different thing written.
 */
const ZONE_COLUMN_NAMES = ["timezone", "depart_timezone", "arrive_timezone"] as const;
const ZONE_COLUMNS = new Set<string>(ZONE_COLUMN_NAMES);

/**
 * Every proposable column whose name ends in `timezone` is in the list above, by assertion: a new
 * one fails the typecheck rather than drawing `EST` in plain ink beside a CHECK that refuses it
 * (PR #21's review). It is a rule about names, so a zone column called something else is asserted
 * by nothing.
 */
export type _EveryZoneColumnIsListed = Assert<
  [Exclude<ZoneColumn, (typeof ZONE_COLUMN_NAMES)[number]>] extends [never] ? true : false
>;
type Assert<T extends true> = T;

/**
 * The one form of integer this screen reads, and it is narrower than Postgres's on purpose.
 *
 * Anchored at both ends, which is the bug `wallTimeLabel` and `localDateTime` both shipped with
 * (AGENTS.md): an unanchored `\d+` matches the digits inside `"6 rooms"` and calls it a number. A
 * leading sign is admitted because it is what a human writes; everything else Postgres 17 accepts —
 * `0x10`, `1_0` — is declined, and `renderValue` records why beside the branch that uses this.
 */
const WHOLE_NUMBER = /^[+-]?\d+$/;

/**
 * Whether an integer column can hold this whole number: one of `DAY_OFFSET`'s literals where it has
 * them, and not under the floor where `LOWER_BOUND` in `extract.ts` records one (M2-52). A value
 * this refuses is one a CHECK in Postgres refuses, so it fails the whole apply and not one row.
 */
function holds(numeric: NonNullable<ReturnType<typeof NUMERIC_COLUMNS.get>>, value: number) {
  return (
    (numeric.literals?.includes(value) ?? true) && (numeric.min === null || value >= numeric.min)
  );
}

/**
 * What `visibility` means, in the words a reader checks rather than the schema's (M2-24).
 *
 * **`Record<Visibility, string>` rather than `Record<string, string>`**, so a third value added to
 * the enum fails the typecheck here instead of rendering as an unexplained amber string — the same
 * assertion-over-claim shape `src/lib/supabase/types.ts` uses for `changeset_target`. Raised by
 * PR #67's review.
 *
 * **Read it with `Object.hasOwn` and nothing else.** A plain object literal inherits from
 * `Object.prototype`, so `VISIBILITY_LABELS["toString"]` is a function and `["__proto__"]` is an
 * object — six inputs that a `!== undefined` guard reads as *found*, on the one column where being
 * wrong is a disclosure. Measured on the real `renderValue` before the fix: `"constructor"` came
 * back `{ visibility: "constructor" }` with `unresolved` unset and a **function** in `text`, which
 * React renders as nothing at all — a blank value in ordinary ink where the badge should be. Every
 * other dispatch in this file is a `Set`, which has no such property; this was the first plain
 * object, and its own docstring claimed the opposite. Also found by PR #67's review.
 */
const VISIBILITY_LABELS: Record<Visibility, string> = {
  tour: "Everyone on the tour",
  staff: "Staff only",
};

/**
 * True for any column whose value this screen tries to read as a time.
 *
 * `CALENDAR_DATE_COLUMNS` is deliberately not folded in: this gates a caveat that says the value
 * "is not a time", and a date declined for being `04/09/2026` needs a different sentence saying a
 * different thing. Two lists, two sentences, in `describeItem` below.
 */
function isTimeColumn(column: string): boolean {
  return DATE_TIME_COLUMNS.has(column) || WALL_TIME_COLUMNS.has(column);
}

/**
 * A stored or proposed value as a string.
 *
 * `matchWallTime` trims the seconds a Postgres `time` column arrives with, so a proposed `20:45`
 * and a stored `20:45:00` do not render as a change when they are one — before-and-after is the
 * whole point of the row and a spurious difference is worse than none.
 *
 * **That holds for the time columns and does not hold for `date`, which is the price of M2-13's
 * false decline.** A stored `2026-09-04` against a proposed `2026-9-4` draws `Fri 4 Sep 2026 →
 * 2026-9-4`, struck through and amber, for two values Postgres stores identically. Accepted rather
 * than fixed: closing it means a matcher loose enough to admit `2026-9-4`, which reopens the whole
 * question `CALENDAR_DATE_COLUMNS` below settles, and a spurious difference drawn in amber beside
 * a caveat asks for a look rather than asserting a change.
 *
 * Exported so `npm run probe:dates` can assert this function rather than a copy of it. That is not
 * a stylistic preference: the first version of that probe re-implemented the dispatch, and deleting
 * the dispatch from here left it passing 13 of 13.
 */
export function renderValue(column: string, value: unknown): Rendered | null {
  if (value === null || value === undefined) {
    return null;
  }

  const mono = MONO_COLUMNS.has(column);

  if (typeof value === "string") {
    const trimmed = value.trim();

    if (trimmed.length === 0) {
      /*
       * **An empty string is a clearing on a free-text column and an abort on a temporal one**, so
       * the two cannot share an answer. Nothing prunes `""` on the way here: `COLUMNS` in
       * `extract.ts` types these as bare `z.string()`, and `resolveProposals` checks a required
       * column with `=== undefined`, so an empty string is a present value all the way to
       * `proposed`. Returning null here hands `describeItem` its `?? "cleared"` fallback, which
       * drew `date  cleared` in ordinary ink with no caveat — for a value that fails the whole
       * transaction. Measured: `select jsonb_populate_record(null::public.day, '{"date":""}')` is
       * `ERROR: invalid input syntax for type date: ""`, and the same for the `time` and
       * `timestamp` columns. Found by PR #57's review.
       *
       * **An enum refuses `""` exactly as a date does, and the guard named one enum by hand until
       * M2-28.** `visibility` was added by M2-24 as a literal `column === "visibility"`, so
       * `day_type`, `mode` and `kind` — the other three closed columns a Source may propose — went
       * on drawing `day type  cleared` in ordinary ink with no caveat, for a value that fails the
       * whole transaction. Measured, all four:
       * `select jsonb_populate_record(null::public.day, '{"day_type":""}')` is `ERROR: invalid
       * input value for enum day_type: ""`, and `travel.mode`, `event.kind` and `travel.visibility`
       * each give the same error naming their own enum. `ENUM_COLUMNS` is derived from the column
       * declarations in `extract.ts`, so a fifth closed column is covered by the edit that makes it
       * proposable rather than by remembering this line. Raised by PR #67's review; the three that
       * were left became M2-28.
       *
       * **The integer columns are the fourth case and were left open until M2-28 item 7.** `""` on
       * any of the five — `room_count`, `capacity`, `sort_order`, `day_offset`, `arrive_day_offset`
       * — is `ERROR: invalid input syntax for type integer: ""` (measured) and fell through here to
       * `cleared`, in ordinary ink, beside a `day_type` correctly flagged amber for the same
       * failure. `NUMERIC_COLUMNS` is derived from the same declarations `ENUM_COLUMNS` is.
       *
       * **A JSON `null` on a NOT NULL column is the fifth and is not answered here at all**, because
       * this function is handed a column and the fact is per table: `timezone` is NOT NULL on `day`
       * and nullable on `event`, `venue` and `accommodation` (measured out of `information_schema`).
       * `describeItem` has the target and answers it there — see `clearedValue`. **An empty string
       * is not that case**: Postgres takes `""` on a NOT NULL `text` column happily, so `venue.name`
       * of `""` is a clearing this line is right to return null for.
       */
      return isTimeColumn(column) ||
        CALENDAR_DATE_COLUMNS.has(column) ||
        ENUM_COLUMNS.has(column) ||
        NUMERIC_COLUMNS.has(column) ||
        ZONE_COLUMNS.has(column)
        ? { text: "(empty)", mono, unresolved: true }
        : null;
    }

    /*
     * One matcher per column kind, and a value the column's own matcher will not read is flagged
     * rather than drawn as though it were fine — `matchWallTime` and `matchLocalDateTime` answer
     * null for declined, so "would not read it" is a real signal.
     *
     * It was a string comparison until PR #47's second round, which is wrong for exactly the values
     * that matter: `"20:45"` converts to itself, so a successful match was indistinguishable from a
     * refusal and every already-tidy time read as unreadable. The probe caught that within a minute
     * of being pointed at this function instead of a copy of it.
     */
    if (DATE_TIME_COLUMNS.has(column)) {
      const asDateTime = matchLocalDateTime(trimmed);
      return asDateTime !== null
        ? { text: asDateTime, mono }
        : { text: trimmed, mono, unresolved: true };
    }

    if (WALL_TIME_COLUMNS.has(column)) {
      const asWallTime = matchWallTime(trimmed);
      return asWallTime !== null
        ? { text: asWallTime, mono }
        : { text: trimmed, mono, unresolved: true };
    }

    /*
     * The one branch that renders something other than a tidied-up copy of what it was given.
     * `20:45` and `2026-09-02 15:00` are already what a reader checks against an email; a calendar
     * date is not, and the failure that survives this matcher is a date that is well-formed and
     * wrong. `Fri 4 Sep 2026` is checkable against a sentence that says "Friday the 4th" in a way
     * that `2026-04-09` is not. `design/Changeset.dc.html` writes weekday-day-month throughout and
     * puts it in the mono face at line 87, so `date`'s place in `MONO_COLUMNS` stands on the
     * artboard's authority. **The year does not** — no date on that artboard carries one, and PR
     * #57's review was right that citing it for the year read as approval it had not given. The
     * year is this screen's own decision, argued at `calendarDateLabel` in `dates.ts`: a proposal
     * is not necessarily in the tour's year, where an artboard drawing one tour is.
     */
    if (CALENDAR_DATE_COLUMNS.has(column)) {
      const asDate = parseCalendarDate(trimmed);
      return asDate !== null
        ? { text: calendarDateLabel(asDate), mono }
        : { text: trimmed, mono, unresolved: true };
    }

    /*
     * A zone `resolveTimeZone` declines (M2-58). Judged on `value` rather than `trimmed`, for the
     * reason `ZONE_COLUMNS` gives, and drawn in `Intl`'s spelling never, since the proposed string
     * is what gets stored. (A value it accepts is in that spelling already on a Changeset extracted
     * since M2-59, whose `resolveProposals` rewrites it; one extracted before is not, and is stored
     * as it reads. Production held no proposed zone on any item when this shipped — read-only
     * count, 2026-12-08.) **A value with a space at either end is drawn quoted**, so the space
     * shows. Drawn trimmed, `" America/New_York"` read as `America/New_York` in amber beside a
     * caveat asking for exactly that, which an approver takes for a screen bug and approves (PR
     * #21's review, reproduced through `describeItem`).
     */
    if (ZONE_COLUMNS.has(column)) {
      const text = value === trimmed ? trimmed : JSON.stringify(value);

      return resolveTimeZone(value) !== null ? { text, mono } : { text, mono, unresolved: true };
    }

    /*
     * **`visibility` is the one proposed column whose wrong value is silent in both directions, and
     * it fell through to the line below until M2-24** — `"staff"` in ordinary ink, the same as a
     * `notes` value beside it, on the field the approver's whole job is to check. Unreachable before
     * M2-17, which is what made the model propose the field at all: 0 of 20 records that can carry
     * one, across 10 runs, until that task added the section the model answers from.
     *
     * **M2-46 reversed which direction is the dangerous one and did not make either safe.** The
     * default proposed on silence is now `tour`, so the wrong value is a record the whole Tour reads
     * rather than one only admins do — a disclosure to the touring party where it used to be a gap.
     * Both are still worth an approver's eye, which is why this draws the way it does.
     *
     * The word is not what a reader checks. `staff` and `tour` are the schema's spelling of "Tour
     * admins only" and "everyone on this Tour", and the second is the one nobody notices, so both
     * are spelled out and `staff` carries the badge the Day Sheet draws for the same fact
     * (`StaffOnlyBadge`, moved to `src/components/` by this task for that reason). An approver is
     * then reading, before they approve, the thing the Day Sheet will show after they do.
     *
     * **A value that is neither is `unresolved` rather than drawn plainly.** `VISIBILITY` in
     * `extract.ts` is a two-value `z.enum`, so a third value cannot arrive from a model call that
     * validated — but `proposed` is `jsonb` a migration or a later pipeline could put anything in,
     * and the failure to avoid is a disclosure rendered as though somebody had checked it.
     */
    if (column === "visibility") {
      return Object.hasOwn(VISIBILITY_LABELS, trimmed)
        ? {
            text: VISIBILITY_LABELS[trimmed as Visibility],
            mono: false,
            visibility: trimmed as Visibility,
          }
        : { text: trimmed, mono, unresolved: true };
    }

    /*
     * The other three closed columns — `day_type`, `mode`, `kind` — get the amber and not the
     * prose, which is the deliberate half of this (M2-28).
     *
     * **A value outside the enum is flagged for the same reason `visibility`'s is**: Postgres
     * refuses it, `apply_changeset` has no exception handler, and the whole queue goes with it —
     * measured, `'{"day_type":"concert"}'` through `jsonb_populate_record` is `ERROR: invalid input
     * value for enum day_type: "concert"`. Drawn plainly, that is a proposal an approver has no way
     * to tell from a good one.
     *
     * **A value inside the enum renders as the word itself, unlike `visibility`.** That column is
     * spelled out because the schema's spelling of a disclosure decision is not what a reader
     * checks; `show`, `drive` and `set` are the words a tour manager already uses, and translating
     * them would be a sixty-column lookup table with three rows in it. The `visibility` branch above
     * returns first, so this never sees that column — the same value reached twice would be a
     * second answer to a settled question.
     */
    const closed = ENUM_COLUMNS.get(column);

    if (closed) {
      return closed.includes(trimmed)
        ? { text: trimmed, mono }
        : { text: trimmed, mono, unresolved: true };
    }

    /*
     * The integer columns — the same failure as the branch above wearing a different type, and the
     * one M2-24's fix and M2-28 item 5's widening both left open (M2-28 item 7).
     *
     * **Two refusals, and `DAY_OFFSET`'s is the second.** A value Postgres cannot read as an
     * integer is refused by `jsonb_populate_record` — `""`, `"six"` and `"6.0"` each measured — and
     * `apply_changeset` takes the whole queue down with it. A value it *can* read and the column's
     * CHECK constraint refuses is the same outcome one step later: `event_day_offset_check` is
     * `check ((day_offset >= 0) and (day_offset <= 1))` and `travel_arrive_day_offset_check` is the
     * same test on `arrive_day_offset` — two constraints on two differently-named columns, which
     * this sentence had as one constraint on a `travel.day_offset` that does not exist until PR
     * #71's review read `pg_constraint`. That is why `NUMERIC_COLUMNS` carries the two literals
     * rather than being a bare set. Drawn plainly, either is a proposal an
     * approver has no way to tell from a good one.
     *
     * **`WHOLE_NUMBER` declines three forms Postgres 17 would take**, which is deliberate and is
     * the same false decline `CALENDAR_DATE_COLUMNS` accepts: `"0x10"` is 16, `"1_0"` is 10 and
     * `"+6"` is 6, all measured. `+` is admitted because it is a form a human writes; the
     * non-decimal literals are not, and a room count nobody can read as a number is worth an amber
     * chip. The caveat below states the rule rather than asserting a refusal, for exactly this
     * reason.
     *
     * **What it does not catch is an integer too big for the column**, and that is a stated gap
     * rather than an oversight: `"99999999999"` is `ERROR: value "99999999999" is out of range for
     * type integer` (measured), and nothing in `COLUMNS` says whether a column is `smallint`,
     * `integer` or `bigint` — `z.number().int()` is the same declaration for all three. Closing it
     * means a fourth derived set carrying Postgres's widths, which is more than this is worth.
     */
    const numeric = NUMERIC_COLUMNS.get(column);

    if (numeric) {
      const whole = WHOLE_NUMBER.test(trimmed) ? Number(trimmed) : null;
      const allowed = whole !== null && holds(numeric, whole);

      return allowed ? { text: trimmed, mono } : { text: trimmed, mono, unresolved: true };
    }

    // Everything else is text, including the mono columns — a confirmation code is rendered in the
    // mono face because digits should be tabular, not because it is a time.
    return { text: trimmed, mono };
  }

  if (typeof value === "number" || typeof value === "boolean") {
    /*
     * A closed column is flagged here too. The branches above live inside `typeof value ===
     * "string"`, so a `true` in one of them reached this line and drew `visibility  true` in plain
     * mono ink — a value no enum can hold, rendered as though somebody had checked it, which is the
     * failure the string branch exists to prevent. PR #67's review found the guard was true only of
     * strings while its comment said it was true of values, and fixed `visibility` alone; M2-28
     * pointed it at the same derived set the string branch uses, so the other three closed columns
     * behave the same way.
     *
     * A zone column is the same case (M2-58). `jsonb_populate_record` writes `5` and `true` into a
     * `text` column as the strings `'5'` and `'true'`, and the CHECK refuses both: measured on the
     * local stack.
     */
    if (ENUM_COLUMNS.has(column) || ZONE_COLUMNS.has(column)) {
      return { text: String(value), mono: true, unresolved: true };
    }

    /*
     * And a numeric column is flagged here for the mirror-image reason (M2-28 item 7): this is the
     * branch a `true` or a `3.5` arrives on, and both are refused — `'{"room_count":true}'` is
     * `ERROR: invalid input syntax for type integer: "true"` and `'{"room_count":3.5}'` names
     * `"3.5"`, both measured. `Number.isInteger` is false for a boolean, so the one test covers
     * both.
     *
     * **`3.5` cannot reach here from a JSON round trip and can reach here from a migration.** JSON
     * has one number type and `JSON.stringify(6.0)` is `"6"`, so a JS `6.0` is stored as jsonb `6`;
     * `proposed` written in SQL is where a `6.0` survives, and jsonb keeps it — measured,
     * `'{"room_count":6.0}'` is refused where `'{"room_count":6}'` is not. That is the same "a
     * migration or a later pipeline could write anything" reachability every other guard on this
     * screen rests on.
     */
    const numeric = NUMERIC_COLUMNS.get(column);

    if (numeric) {
      const allowed = typeof value === "number" && Number.isInteger(value) && holds(numeric, value);

      return allowed
        ? { text: String(value), mono: true }
        : { text: String(value), mono: true, unresolved: true };
    }

    return { text: String(value), mono: true };
  }

  // An object or an array in a column map is not something a human can approve, and it is not
  // something M2-06 can write either. Shown as what it is rather than as `[object Object]`.
  return { text: JSON.stringify(value), mono: true, unresolved: true };
}

/**
 * A reference column's value, resolved to the name of the thing it points at.
 *
 * Three outcomes and they are three different sentences on the screen. An existing record names
 * itself. A forward reference names what the item it points at will create, with that item's
 * position, because "the Person created by item 4" is checkable against the card four rows down
 * and a bare `item/3` is not. Anything else — a record the reader cannot see, one deleted since
 * the proposal, an item whose reference points nowhere — says so, and the caller turns that into a
 * caveat rather than letting it read as a value.
 */
function renderReference(
  target: ChangesetTarget,
  value: unknown,
  rows: TargetRows,
  itemsBySortOrder: Map<number, ReviewItem>,
): Rendered {
  const noun = TARGET_NOUN[target].toLowerCase();
  const raw = text(value);

  if (!raw) {
    return { text: `no ${noun} named`, mono: false, unresolved: true };
  }

  const forward = FORWARD_REFERENCE.exec(raw);

  if (forward) {
    const sortOrder = Number(forward[1]);
    const item = itemsBySortOrder.get(sortOrder);

    if (!item) {
      return {
        text: `an item that is not in this Changeset (${raw})`,
        mono: false,
        unresolved: true,
      };
    }

    const named = labelOfProposed(item.target, item.proposed);

    return {
      text: `${named ?? `the ${noun}`} — new, from item ${sortOrder + 1}`,
      mono: false,
      // Once the item it names is written, the record exists and can be opened.
      ...hrefOf(target, item.applied_id),
    };
  }

  const row = rows[target].get(raw);
  const named = row ? labelOfRow(target, row) : null;

  if (!row) {
    return { text: `a ${noun} that could not be read`, mono: false, unresolved: true };
  }

  return { text: named ?? `an unnamed ${noun}`, mono: false, ...hrefOf(target, row.id) };
}

/** `{ href }` for a record with a screen of its own, which is a Day and nothing else (M2-76). */
function hrefOf(target: ChangesetTarget, id: string | null): { href?: string } {
  return target === "day" && id !== null ? { href: dayHref(id) } : {};
}

/** A Day's sheet. One place, so the item cards and the written footer cannot disagree. */
export function dayHref(id: string): string {
  return `/day/${id}`;
}

/**
 * The columns of one `proposed`, in the order `extract.ts` declares them (M2-28).
 *
 * **The order this replaces was Postgres's, and the sentence here used to call it the model's.**
 * "The order the columns appear in `proposed`, which is the order the model wrote them. Not sorted"
 * was written over `Object.entries(item.proposed)` and was false when it was written: `proposed` is
 * `jsonb`, which sorts an object's keys by **length first, then bytewise**, so nothing the model
 * chose survives the column. What a reader saw was length order — `ends_at_local` above
 * `starts_at_local` on every Event the app can propose, 13 characters against 15 — on the screen
 * whose whole job is being checkable against the email beside it. `COLUMN_ORDER` is the declaration
 * the model is handed, so the card and the prompt now read the same list.
 *
 * **A column in `proposed` and not in the declaration keeps its `jsonb` position, at the end.** That
 * is the failure to avoid: `proposed` is `jsonb` a migration or a later pipeline could put anything
 * in, and a field silently dropped from the card is a value approved without being read. Appended
 * rather than interleaved because there is no honest place for it — it has no declared neighbours.
 */
function orderedColumns(target: ChangesetTarget, proposed: Record<string, unknown>): string[] {
  const declared = COLUMN_ORDER[target];

  return [
    ...declared.filter((column) => Object.hasOwn(proposed, column)),
    ...Object.keys(proposed).filter((column) => !declared.includes(column)),
  ];
}

/**
 * What a column with no value renders as, and whether that is a clearing or a refusal (M2-28 item 7).
 *
 * **`renderValue` answers null for two different things and only one of them is a clearing.** A
 * JSON `null` in `proposed` is one; an empty string on a free-text column is the other. Postgres
 * takes `""` on a NOT NULL `text` column, so `venue.name` of `""` is a write that succeeds and
 * `venue.name` of `null` is one that is refused — and both drew the same `cleared`, in ordinary
 * ink, until this. The `value === null` test is what separates them, and it is the reason this
 * takes the raw value rather than just the column.
 *
 * **Per target and not per column**, which is why this is here and not in `renderValue`. Measured
 * out of `information_schema.columns` over the ten targets: `timezone` is NOT NULL on `day` and
 * nullable on `event`, `venue` and `accommodation`, so a column-keyed answer would either flag a
 * legitimate `venue.timezone` clearing or miss a `day.timezone` one that fails the whole queue.
 * `event.kind` is the same shape one enum over: nullable, where the identical value is a
 * legitimate clearing and a caveat would be wrong.
 *
 * **A create is covered as well as an update, and for the same reason.** `apply_changeset` builds
 * its column list from the keys of `proposed`, so an absent column takes its default and a present
 * null is written as null — measured against the seeded Tour, where a `day` inserted with
 * `day_type` absent came back `show` and the same insert with `day_type` null was refused.
 * **Not true of `day_type` since M3-22**, which replaced its column default with a trigger that
 * also fills in an explicit null on a create (`show` on a touring Tour, `off` on a trip; measured
 * on the local stack). So a null `day_type` on a create is flagged here and then applied with a
 * type nobody chose. Nothing proposes one, because `DAY_TYPE` is `.optional()` and not nullable,
 * and an update to null is still refused. `NOT_NULL` in `extract.ts` records the same thing.
 */
function clearedValue(target: ChangesetTarget, column: string, value: unknown): Rendered {
  return {
    text: "cleared",
    mono: false,
    unresolved: value === null && NOT_NULL_COLUMNS[target].has(column),
  };
}

/**
 * Everything the card needs, from the item and what was read — no client, no further queries.
 *
 * The order of `fields` is `orderedColumns` above, which is `extract.ts`'s declaration order.
 */
export function describeItem(
  item: ReviewItem,
  rows: TargetRows,
  itemsBySortOrder: Map<number, ReviewItem>,
): ItemDescription {
  const noun = TARGET_NOUN[item.target];
  const references = new Map(referenceColumnsOf(item.target));
  const targetRow = item.target_id ? (rows[item.target].get(item.target_id) ?? null) : null;
  const targetMissing = item.operation === "update" && targetRow === null;
  const caveats: string[] = [];

  const fields: ReviewField[] = orderedColumns(item.target, item.proposed).map((column) => {
    const value = item.proposed[column];
    const referenced = references.get(column);
    const after = referenced
      ? renderReference(referenced, value, rows, itemsBySortOrder)
      : (renderValue(column, value) ?? clearedValue(item.target, column, value));

    /*
     * NO BEFORE ONCE THE ITEM HAS BEEN WRITTEN, and it is a correctness point rather than a tidy
     * one. The before half is the *live* row, read now — M2-01 refused to snapshot it on the item
     * on the grounds that a current read beats one taken hours earlier, which is right while a
     * proposal is still a proposal. After `apply_changeset` has run, the live row IS the proposal,
     * so the strikethrough asserts "this is what the record used to say" over a value the record
     * says right now: `day type  press → press`, drawn as though the edit had changed nothing.
     * There is no snapshot to fall back on, so the honest rendering is the value alone. Found by
     * applying the probe Changeset in a browser and reading the screen it left behind.
     */
    const before =
      targetRow && item.applied_at === null
        ? referenced
          ? renderReference(referenced, targetRow[column], rows, itemsBySortOrder)
          : renderValue(column, targetRow[column])
        : null;

    return { column, before, after };
  });

  /*
   * The columns whose amber is "this cannot be empty" rather than "this value is wrong" (M2-28
   * item 7), computed once because three loops below need the same answer.
   *
   * **Found by the probe rather than by reading the code, and then found again by PR #71's review.**
   * `day_type` is a NOT NULL enum column, so a null on it satisfies both the enum loop's test and
   * this one's, and it drew two sentences: the enum one first, reading "day_type is cleared, which
   * is not one of the values this column can hold (show, travel, off, press, rehearsal)" — naming
   * `cleared` as though somebody had proposed that word, and diagnosing the wrong failure.
   * `sort_order` and `visibility` are the same shape one type over.
   *
   * **The first fix guarded two of the four value-shaped loops and its comment claimed all four**,
   * which is the born-false shape on the very sentence that describes the fix. `date` is NOT NULL on
   * `day` AND a `CALENDAR_DATE_COLUMNS` member, so `{"date": null}` drew "date is not written
   * YYYY-MM-DD…" — a formatting rule about a value nobody proposed, on the column that decides which
   * Day the item lands on — above the true sentence. The time loop has the same shape and is latent:
   * `DATE_TIME_COLUMNS ∪ WALL_TIME_COLUMNS` and the NOT NULL columns of the ten targets do not
   * intersect today, which is a fact about the schema and not about the code, so it is guarded too.
   * All four loops consult this set now, and a case in `probe:dates` holds each that can be reached.
   *
   * `clearedValue` is asked rather than its test restated: the predicate that decided the amber is
   * the predicate that decides the sentence. References are excluded because `renderReference`
   * already says it in its own text — a null `day_id` renders as `no day named`, not as `cleared`.
   */
  const clearedAndRefused = new Set(
    fields
      .filter(
        (field) =>
          !references.has(field.column) &&
          clearedValue(item.target, field.column, item.proposed[field.column]).unresolved === true,
      )
      .map((field) => field.column),
  );

  /*
   * An amber value with nothing saying why is a colour, not a warning. `unresolved` now means eight
   * things — a reference that would not resolve, a value that is not JSON a column map can carry, a
   * time the column's own matcher declined, a calendar date that is not `YYYY-MM-DD`, a value
   * outside a closed column's enum, a value an integer column cannot hold, a time zone that is not
   * a region name, and a null on a column that cannot be empty — and only the first says so in its
   * own text. This names the columns for the third, because "would not be written as shown" is the
   * whole complaint and the approver cannot infer it from an orange string. **The other six get
   * their own sentences below**: the enum one by M2-28 item 5, the integer and null ones by item 7,
   * the zone one by M2-58.
   * M2-24 added the enum meaning for `visibility` and did not add the caveat, so this comment stated
   * the rule and the code broke it four lines later; PR #67's review caught it on the field the task
   * argues is the one that matters most, and M2-28 found the same gap on the three enum columns
   * M2-24 had not reached. Both halves are now `ENUM_COLUMNS`, so a fifth closed column gets the
   * amber and the sentence in the same edit.
   */
  const unreadableTimes = fields
    .filter(
      (field) =>
        field.after.unresolved &&
        isTimeColumn(field.column) &&
        !clearedAndRefused.has(field.column),
    )
    .map((field) => field.column);

  if (unreadableTimes.length > 0) {
    caveats.push(
      `${unreadableTimes.join(" and ")} ${unreadableTimes.length === 1 ? "is not a time" : "are not times"} ` +
        "this screen can read, so what is stored would not be what is shown here. Check it against " +
        "the source before approving.",
    );
  }

  /*
   * The same complaint for a calendar date, and the sentence explains the RULE rather than
   * classifying the value — which is a correction, twice over. The first draft asserted
   * `04/09/2026 is stored as 9 April` as though it described what was flagged, which reads as a lie
   * under `next Tuesday`. The second said a flagged value is "either" refused outright or read as a
   * different day, and PR #57's review falsified that with this screen's own cases: `Sep 4 2026`
   * and `2026-9-4` are both declined here and both stored correctly by Postgres (measured), so
   * telling the approver the write will fail or land wrong would push them to reject a good
   * proposal. What is always true is that the value is not the one form this screen can read, and
   * that some other forms do each of those things — which is why the rule is this strict.
   */
  const unreadableDates = fields
    .filter(
      (field) =>
        field.after.unresolved &&
        CALENDAR_DATE_COLUMNS.has(field.column) &&
        !clearedAndRefused.has(field.column),
    )
    .map((field) => field.column);

  if (unreadableDates.length > 0) {
    caveats.push(
      `${unreadableDates.join(" and ")} ${unreadableDates.length === 1 ? "is not written" : "are not written"} ` +
        "YYYY-MM-DD, which is the only form this screen can read. Some other forms are refused " +
        "when the changeset is written, which fails every other item with it; some are read as a " +
        "different day, and 04/09/2026 is stored as 9 April. Check it against the source before " +
        "approving.",
    );
  }

  /*
   * The fourth meaning, and the sentence says what will happen rather than classifying the value —
   * the correction the calendar-date caveat above records. A value Postgres cannot read as the
   * column's enum is refused when the changeset is written, and `apply_changeset` refuses the whole
   * transaction with it, so this fails every other item in the queue too.
   *
   * **One sentence per field rather than a joined list, and that is not a loss.** `proposed` is an
   * object, so a column appears at most once on an item — the `join(" and ")` this replaces was
   * always joining one element, and the values are what the sentence has to name.
   *
   * **Over `ENUM_COLUMNS` rather than over `visibility` alone** (M2-28), which is what makes it
   * cover `day_type`, `mode` and `kind`: M2-24 gave `visibility` a caveat by name and the other
   * three stayed silent, so the same amber meant "somebody has told you why" on one column and
   * nothing on three. `visibility` keeps the extra clause because it is the one whose legal values
   * are a disclosure decision, and losing that on the way to a general rule would be a worse screen.
   */
  for (const field of fields) {
    const allowed = ENUM_COLUMNS.get(field.column);

    if (!field.after.unresolved || !allowed || clearedAndRefused.has(field.column)) {
      continue;
    }

    caveats.push(
      `${field.column} is ${field.after.text}, which is not one of the values this column can ` +
        `hold (${allowed.join(", ")}).` +
        (field.column === "visibility" ? " It says who may read the record." : "") +
        " It would be refused when the changeset is written, and that fails every other item " +
        "with it. Check it against the source before approving.",
    );
  }

  /*
   * The fifth meaning, and it needs THREE sentences where the enum one needed one (M2-28 item 7;
   * the floor's is M2-52's).
   *
   * A `day_offset` of `7` has a list to print and gets the enum sentence, because `DAY_OFFSET`
   * declares its two literals and the CHECK constraint enforces them. A `room_count` of `"six"`
   * has no list, so the sentence has to state the rule instead — and it states the rule rather than
   * asserting a refusal because `WHOLE_NUMBER` is narrower than Postgres 17's integer input:
   * `"0x10"` and `"1_0"` are flagged here and stored correctly (measured), which is the same false
   * decline, and the same shape of sentence, as the calendar-date caveat above. A `capacity` of `0`
   * is a whole number with no list, so it gets the third: the floor, which a CHECK enforces.
   */
  for (const field of fields) {
    const numeric = NUMERIC_COLUMNS.get(field.column);

    if (!field.after.unresolved || !numeric || clearedAndRefused.has(field.column)) {
      continue;
    }

    caveats.push(
      numeric.literals && WHOLE_NUMBER.test(field.after.text)
        ? `${field.column} is ${field.after.text}, which is not one of the values this column can ` +
            `hold (${numeric.literals.join(", ")}). It would be refused when the changeset is ` +
            "written, and that fails every other item with it. Check it against the source before " +
            "approving."
        : numeric.min !== null && WHOLE_NUMBER.test(field.after.text)
          ? `${field.column} is ${field.after.text}, and this column holds nothing under ` +
            `${numeric.min}. It would be refused when the changeset is written, and that fails ` +
            "every other item with it. Check it against the source before approving."
          : `${field.column} is ${field.after.text}, which is not written as a whole number, which ` +
            "is the only form this screen can read. Some other forms are refused when the " +
            "changeset is written, which fails every other item with it; some are read as a " +
            "different number, and 0x10 is stored as 16. Check it against the source before " +
            "approving.",
    );
  }

  /*
   * A time zone `resolveTimeZone` declines (M2-58). The sentence states both outcomes, as the
   * calendar-date caveat does, because this screen does not know which one a value gets.
   * `ZONE_COLUMNS` describes the two outcomes, and the second is why the sentence does not just say
   * "refused": `Amercia/Los_Angeles` passes the CHECK and is stored.
   */
  for (const field of fields) {
    if (
      !field.after.unresolved ||
      !ZONE_COLUMNS.has(field.column) ||
      clearedAndRefused.has(field.column)
    ) {
      continue;
    }

    caveats.push(
      `${field.column} is ${field.after.text}, which is not a time zone this can use. It has to ` +
        "be a region name like America/New_York. Most values like this are refused when the " +
        "changeset is written, and that fails every other item with it; one that only looks like " +
        "a region name is stored, and nothing can read it as a time zone. Check it against the " +
        "source before approving.",
    );
  }

  /*
   * The last, and the one that is about the column rather than the value (M2-28 item 7). A null in
   * `proposed` on a NOT NULL column is refused, `apply_changeset` has no exception handler, and it
   * drew `cleared` in ordinary ink — the word for a write that would have succeeded — until
   * `clearedValue` above. `event.kind` is the nullable enum where the same value is a legitimate
   * clearing and earns nothing, which is why the list is per target.
   *
   * The membership is `clearedAndRefused` above, which is where the two exclusions are argued.
   */
  for (const column of clearedAndRefused) {
    caveats.push(
      `${column} is cleared, and this column cannot be empty. It would be refused when the ` +
        "changeset is written, and that fails every other item with it. Check it against the " +
        "source before approving.",
    );
  }

  if (targetMissing) {
    /*
     * This sentence used to end "in which case applying it would change nothing", which M2-06
     * reversed: `apply_changeset` refuses an update that matches no row, and refuses the whole
     * transaction with it, so approving this on the strength of it being harmless costs the
     * reader every other item in the queue. Corrected here after the same claim was corrected in
     * `extract.ts`, `grounding.ts` and M2-01's migration — this is the copy a human reads, and the
     * widening grep cannot reach it because this file is in the same diff.
     */
    caveats.push(
      "The record this edits could not be read — it may have been removed since this was " +
        "proposed. Writing this changeset would then fail on this item and write none of the " +
        "others, so reject it rather than approving it.",
    );
  }

  /*
   * A forward reference to an item the human has just rejected. M2-06 owns what applying that does;
   * saying it here is the point of the review screen at all, because the two cards are
   * frequently not on screen together and approving the second alone is silently incomplete.
   */
  for (const [column, referencedTarget] of references) {
    const value = item.proposed[column];
    const forward = typeof value === "string" ? FORWARD_REFERENCE.exec(value) : null;
    const depended = forward ? itemsBySortOrder.get(Number(forward[1])) : undefined;

    if (depended && depended.status === "rejected") {
      caveats.push(
        `This names the ${TARGET_NOUN[referencedTarget].toLowerCase()} from item ` +
          `${depended.sort_order + 1} (${column}), which has been rejected. Writing it would ` +
          `fail, so reject this too, or undo the rejection of item ${depended.sort_order + 1}.`,
      );
    }
  }

  /*
   * The duplicate a tour admin will meet and should not read as a bug. Nothing scopes a Person to
   * an organization, so the grounding context shows a reader the colleagues they share a Tour with
   * and the contacts at Venues they can see (M2-03, docs/adr/0003) — somebody added but not yet put
   * on a Tour is invisible to extraction and is proposed again. ADR 0003 says so in as many words,
   * and this is the one place a human is in a position to notice it.
   */
  if (item.operation === "create" && item.target === "person") {
    caveats.push(
      "A Person who is not yet on a Tour is invisible to extraction, so somebody already on file " +
        "can be proposed again here. Reject this if you know them.",
    );
  }

  const headline =
    item.operation === "update"
      ? ((targetRow && labelOfRow(item.target, targetRow)) ?? `This ${noun.toLowerCase()}`)
      : (labelOfProposed(item.target, item.proposed) ?? `A new ${noun.toLowerCase()}`);

  return {
    headline,
    verb: item.operation === "update" ? "Edit" : "Create",
    noun,
    targetMissing,
    fields,
    caveats,
  };
}

/* What a Correction changed ------------------------------------------------------------------------ */

/**
 * How one item of a revision stands against the version it replaced (M2-64).
 *
 * - `unchanged`: the same target, operation, record and proposed values as an item of the old
 *   version — the test `public.revise_changeset` carries a decision across with, exception and
 *   all. An item holding an `item/<n>` value is never unchanged, because `item/0` names whatever
 *   item 0 of *this* version creates, which a Correction may have changed: the same text can book
 *   a different hotel. PR #89's review reproduced exactly that being drawn "Unchanged".
 * - `changed`: no exact match, but exactly one leftover item of the old version proposes the same
 *   operation on the same target and record, so the two are read as one proposal, revised.
 *   `columns` are the ones whose values differ, in either direction.
 * - `new`: nothing in the old version answers to it.
 */
export type VersionMark =
  | { kind: "unchanged" }
  | { kind: "new" }
  | { kind: "changed"; previous: ReviewItem; columns: string[] };

export type VersionComparison = {
  /** Keyed by the revision's item id. Every item of the revision has one. */
  marks: Map<string, VersionMark>;
  /** Items of the old version with no counterpart in the revision, in apply order. */
  removed: ReviewItem[];
};

/**
 * What a Correction changed, item by item (M2-64): the revision against the version it replaced.
 *
 * **The pairing of a `changed` item is a reading, not a fact**, and it is deliberately narrow. Two
 * extractions share no item identity — the model numbers its proposals afresh each time — so "this
 * Show is that Show, moved to the 4th" can only be inferred. It is inferred only when it is
 * unambiguous: one leftover on each side with the same target, operation and record (for a create,
 * the record is "none", so it is one new Show against one Show that went). Two hotels against two
 * hotels is not guessed at; they come back as two new and two dropped, which is a true sentence
 * where a wrong pairing would put one hotel's old values under the other.
 *
 * Exact matches are one-to-one here, which the database's carry-over is not (it lets two equal new
 * items both take one old item's decision). One-to-one is what makes `removed` true: an old item
 * counted as matched twice would hide one that the revision dropped.
 */
export function compareVersions(previous: ReviewItem[], current: ReviewItem[]): VersionComparison {
  const marks = new Map<string, VersionMark>();
  const left = inApplyOrder(previous);
  const used = new Set<string>();
  const unmatched: ReviewItem[] = [];

  for (const item of inApplyOrder(current)) {
    const match = left.find(
      (old) =>
        !used.has(old.id) &&
        !namesAnItem(item) &&
        pairKey(old) === pairKey(item) &&
        canonicalJson(old.proposed) === canonicalJson(item.proposed),
    );

    if (match) {
      used.add(match.id);
      marks.set(item.id, { kind: "unchanged" });
    } else {
      unmatched.push(item);
    }
  }

  const leftovers = left.filter((old) => !used.has(old.id));

  for (const item of unmatched) {
    const key = pairKey(item);
    const mine = unmatched.filter((other) => pairKey(other) === key);
    const theirs = leftovers.filter((old) => !used.has(old.id) && pairKey(old) === key);

    if (mine.length === 1 && theirs.length === 1) {
      const old = theirs[0];
      used.add(old.id);
      marks.set(item.id, { kind: "changed", previous: old, columns: changedColumns(old, item) });
    } else {
      marks.set(item.id, { kind: "new" });
    }
  }

  return { marks, removed: leftovers.filter((old) => !used.has(old.id)) };
}

/** `item/<n>`: a reference to another item of the same version (M2-04). */
const ITEM_REFERENCE = /^item\/[0-9]+$/;

function isItemReference(value: unknown): boolean {
  return typeof value === "string" && ITEM_REFERENCE.test(value);
}

/** The same test as `revise_changeset`'s exception: any top-level value is an item reference. */
function namesAnItem(item: ReviewItem): boolean {
  return Object.values(item.proposed).some(isItemReference);
}

function pairKey(item: ReviewItem): string {
  return `${item.target}|${item.operation}|${item.target_id ?? ""}`;
}

/**
 * Columns proposed on either side whose values differ, the revision's order first. A column holding
 * an item reference on either side counts as changed even when the text is equal, since the two
 * texts name items of two different versions; the strip then shows what it named before.
 */
function changedColumns(old: ReviewItem, item: ReviewItem): string[] {
  const columns = [
    ...Object.keys(item.proposed),
    ...Object.keys(old.proposed).filter((column) => !Object.hasOwn(item.proposed, column)),
  ];

  return columns.filter(
    (column) =>
      !Object.hasOwn(old.proposed, column) ||
      !Object.hasOwn(item.proposed, column) ||
      isItemReference(old.proposed[column]) ||
      isItemReference(item.proposed[column]) ||
      canonicalJson(old.proposed[column]) !== canonicalJson(item.proposed[column]),
  );
}

/**
 * JSON with object keys sorted, so two values compare equal exactly when `jsonb` would call them
 * equal: `jsonb` stores keys in its own order and PostgREST hands back that order, which is not the
 * order the model wrote them in. Numbers are left to `JSON.stringify`, which is where this and
 * `jsonb` part: `jsonb` calls `1` and `1.0` equal and this does not. UNVERIFIED whether the model
 * ever writes one number both ways across two extractions; if it does, the cost is a column marked
 * changed whose two values read the same, on a screen that only displays it.
 */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner !== null && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : inner,
  );
}

/* The state of the whole queue -------------------------------------------------------------------- */

/* Where a written Changeset leads (M2-76) ----------------------------------------------------------- */

/**
 * The records the written items wrote, as items `readTargets` can fetch — so the rows that say
 * which Day each one is on come back in the same requests as everything else on the screen.
 *
 * An edit's `target_id` already names its record; a create's record is known only once written, by
 * `applied_id`. Posing every written item as an edit of its `applied_id`, with nothing proposed,
 * asks for exactly those rows in round one, and round two follows their references — an Event's
 * Day, a seat's Travel, a room's booking — which is as far as any of them is from a Day.
 */
export function writtenRecords(items: ReviewItem[]): ReviewItem[] {
  return items.flatMap((item) =>
    item.applied_id === null
      ? []
      : [{ ...item, operation: "update" as const, target_id: item.applied_id, proposed: {} }],
  );
}

/** A reference column's value on a written item: a record's id, with `item/N` resolved to what N wrote. */
type ProposedReference = (column: string) => string | null;

/**
 * Which Day a written item changed, as a column of its own or one step away through the record it
 * belongs to. A Venue, an Accommodation, a Person and a Venue contact are on no Day: a Day may name
 * a Venue, but a Venue edit is not a change to one Day, so no Day is offered for it.
 *
 * **What the item proposed comes first, and the record as it is now only when it proposed nothing.**
 * The row is read today, so a later Changeset that moved the Event to another night would otherwise
 * make this one's footer link a Day it never touched (PR #93's review). An edit of a time alone
 * proposes no `day_id`, and for that the row is all there is.
 *
 * **A move names the Day it went to and not the one it left.** Nothing records what an edit
 * replaced — M2-01 declined to snapshot the row on the item — so the Day an Event was moved off is
 * not knowable once written. Recorded on #47 rather than guessed at.
 */
const DAY_OF: Record<
  ChangesetTarget,
  | ((
      item: ReviewItem,
      row: TargetRow | undefined,
      rows: TargetRows,
      ref: ProposedReference,
    ) => unknown)
  | null
> = {
  day: (item) => item.applied_id,
  event: (_, row, __, ref) => ref("day_id") ?? row?.day_id,
  travel: (_, row, __, ref) => ref("day_id") ?? row?.day_id,
  accommodation_booking: (_, row, __, ref) => ref("day_id") ?? row?.day_id,
  travel_person: (_, row, rows, ref) =>
    rows.travel.get(String(ref("travel_id") ?? row?.travel_id))?.day_id,
  accommodation_booking_person: (_, row, rows, ref) =>
    rows.accommodation_booking.get(
      String(ref("accommodation_booking_id") ?? row?.accommodation_booking_id),
    )?.day_id,
  venue: null,
  venue_person: null,
  accommodation: null,
  person: null,
};

/**
 * The Days a written Changeset changed, each once, in the order the items wrote them — by `DAY_OF`
 * above. An item that was not written changes no Day, and one whose Day cannot be worked out names
 * none rather than a guessed one.
 *
 * `rows` must hold what `readTargets` fetched for `writtenRecords(items)` alongside `items`.
 */
export function changedDayIds(items: ReviewItem[], rows: TargetRows): string[] {
  const bySortOrder = new Map(items.map((item) => [item.sort_order, item]));
  const days = new Set<string>();

  for (const item of items) {
    const dayOf = DAY_OF[item.target];

    if (dayOf === null || item.applied_id === null) continue;

    const ref: ProposedReference = (column) => {
      const value = text(item.proposed[column]);
      if (value === null) return null;

      const forward = FORWARD_REFERENCE.exec(value);
      return forward ? (bySortOrder.get(Number(forward[1]))?.applied_id ?? null) : value;
    };

    const day = dayOf(item, rows[item.target].get(item.applied_id), rows, ref);
    if (typeof day === "string") days.add(day);
  }

  return [...days];
}

export type ReviewCounts = {
  total: number;
  approved: number;
  rejected: number;
  undecided: number;
};

export function countDecisions(items: ReviewItem[]): ReviewCounts {
  const approved = items.filter((item) => item.status === "approved").length;
  const rejected = items.filter((item) => item.status === "rejected").length;

  return {
    total: items.length,
    approved,
    rejected,
    undecided: items.length - approved - rejected,
  };
}

/* Which items need a look (M2-65) ----------------------------------------------------------------- */

/**
 * The columns where an error is quiet, so an item proposing one needs its own decision before the
 * set is approved (ADR 0006). A fixed list in code, by the ADR's own words.
 *
 * - **Times and dates**: every `_local` column, a Day's `date`, and the two after-midnight offsets,
 *   which decide which night a time falls on, and the time zones, because a wrong zone shifts every
 *   time it governs (owner, 2026-12-18, from PR #91's review). `_EveryTimeColumnNeedsALook` below
 *   asserts this part covers every proposable column of those shapes.
 * - **Confirmation and flight numbers**: `confirmation_code` on a booking, and `reference` on Travel,
 *   which is where a flight number goes (`AS 1129`). Neither name is a column on any other target.
 * - **Phone, room and seat numbers**: `phone` on a Person, `room` on a booking's Assignment and
 *   `seat` on a Travel's. The owner added phone and room numbers on 2026-12-18 (#32): a swapped
 *   digit there is as plausible as in a confirmation number, and `seat` is the same kind of value
 *   (PR #91's review). Names, addresses and Assignments themselves are an accepted risk, because
 *   a wrong name or a wrong person is easy to spot.
 *
 * Read against `information_schema` on 2026-12-18: `reference` is on `travel` only, `room` on
 * `accommodation_booking_person` only, `phone` on `person` only, `confirmation_code` on
 * `accommodation_booking` only, `seat` on `travel_person` only.
 */
const MUST_LOOK_COLUMN_NAMES = [
  "date",
  "starts_at_local",
  "ends_at_local",
  "day_offset",
  "depart_at_local",
  "arrive_at_local",
  "arrive_day_offset",
  "check_in_local",
  "check_out_local",
  "timezone",
  "depart_timezone",
  "arrive_timezone",
  "confirmation_code",
  "reference",
  "phone",
  "room",
  "seat",
] as const;

const MUST_LOOK_COLUMNS: ReadonlySet<string> = new Set(MUST_LOOK_COLUMN_NAMES);

export type _EveryTimeColumnNeedsALook = Assert<
  [Exclude<TimeOrDateColumn | ZoneColumn, (typeof MUST_LOOK_COLUMN_NAMES)[number]>] extends [never]
    ? true
    : false
>;

/**
 * Whether an item needs its own decision before the set can be approved, and why. Five reasons:
 *
 * - `edit`: an edit (`operation` is `update`; nothing proposes a delete) always does, whatever it
 *   touches. ADR 0006 lists "any edit to an existing record", because it changes something a crew
 *   may already be acting on.
 * - `columns`: a create proposing a value in a must-look column. A null or an empty string there
 *   proposes nothing to check, so it does not count.
 * - `flagged`: any column whose value this screen already draws amber, because `renderValue`
 *   declines it — an enum value the column cannot hold, a negative count, a malformed time, date or
 *   zone. The card's caveat tells the reader to check it before approving, so it cannot go with the
 *   set unseen. Raised by PR #91's review. A reference column's id or `day/3` handle is not
 *   flagged: measured, `renderValue("day_id", "day/3")` is not unresolved.
 * - `dependsOnRejected`: a value naming another item (`item/<n>`) that has been rejected. Writing it
 *   would fail (`apply_changeset` refuses it), so it has to be rejected too or the other item
 *   approved again. Also raised by PR #91's review: before M2-65 the reader pressed APPROVE on it and
 *   met the caveat; with set approval nobody would have.
 *
 * - `unsure`: the extraction said it was unsure of this item, or quoted words that are not in the
 *   Source (`groundQuotes` in `extract.ts`). The model may add to this list and never take from it
 *   (owner, #32), which is why this is one more reason beside the others rather than a filter on
 *   them. **Anything but `false` counts**: a select that forgot the column reads `undefined`, and
 *   that puts every item in front of the reader rather than quietly approving them with the set.
 *
 * `rejected` is the sort orders of the Changeset's rejected items. `columns` and `flagged` are in
 * the order the item's own `proposed` lists them, which is not the screen's order; the card reads
 * them as sets.
 */
export type LookReason = {
  edit: boolean;
  columns: string[];
  flagged: string[];
  dependsOnRejected: boolean;
  unsure: boolean;
};

/** What `lookReason` reads of an item: enough for `/chat`'s card, which reads no more than this. */
export type LookItem = Pick<
  ReviewItem,
  "id" | "sort_order" | "operation" | "target" | "proposed" | "status" | "unsure"
>;

export function lookReason(
  item: LookItem,
  rejected: ReadonlySet<number> = new Set(),
): LookReason | null {
  const entries = Object.entries(item.proposed);

  const columns = entries
    .filter(
      ([column, value]) =>
        MUST_LOOK_COLUMNS.has(column) && value !== null && value !== undefined && value !== "",
    )
    .map(([column]) => column);
  const flagged = entries
    .filter(([column, value]) => renderValue(column, value)?.unresolved)
    .map(([column]) => column);
  const dependsOnRejected = entries.some(([, value]) => {
    const forward = typeof value === "string" ? FORWARD_REFERENCE.exec(value) : null;
    return forward !== null && rejected.has(Number(forward[1]));
  });
  const edit = item.operation !== "create";
  const unsure = item.unsure !== false;

  return edit || columns.length > 0 || flagged.length > 0 || dependsOnRejected || unsure
    ? { edit, columns, flagged, dependsOnRejected, unsure }
    : null;
}

/** The sort orders of a Changeset's rejected items, which `lookReason` reads. */
export function rejectedSortOrders(items: LookItem[]): ReadonlySet<number> {
  return new Set(items.filter((item) => item.status === "rejected").map((item) => item.sort_order));
}

/**
 * What the WRITE button can do with a pending Changeset (M2-65).
 *
 * `toLook` is the items that need a look and that nobody has decided yet: while any are left,
 * nothing is written. `routine` is the undecided items that do not need one, which WRITE approves as
 * it writes. So the number written is `approved + routine.length`, where `approved` counts items
 * already approved one by one, must-look or not.
 */
export type SetApproval = { toLook: number; routine: string[]; approved: number };

export function setApproval(items: LookItem[]): SetApproval {
  const rejected = rejectedSortOrders(items);
  const undecided = items.filter((item) => item.status === "proposed");

  return {
    toLook: undecided.filter((item) => lookReason(item, rejected) !== null).length,
    routine: undecided.filter((item) => lookReason(item, rejected) === null).map((item) => item.id),
    approved: items.filter((item) => item.status === "approved").length,
  };
}

/**
 * Apply order, which is also reading order.
 *
 * `sort_order` is unique per Changeset and load-bearing rather than presentational — a forward
 * reference resolves against the position of the item it names (M2-01) — so this sorts on it and
 * never on what PostgREST returned. An embed comes back in heap order, which moves when a row is
 * updated: without this, approving one item reshuffles the list under the person working down it.
 * The day editor was bitten by exactly that (`inScheduleOrder`).
 */
export function inApplyOrder(items: ReviewItem[]): ReviewItem[] {
  return [...items].sort((a, b) => a.sort_order - b.sort_order);
}

/**
/**
 * A refusal as this screen renders it — `index` may be absent, where the stored shape's is not.
 *
 * See `refusalsOf` for why the two types differ: what `resolveProposals` writes and what this
 * screen may be handed are not the same guarantee, and pretending otherwise is what the cast this
 * replaces was doing.
 */
export type ReviewRefusal = Omit<RefusedProposal, "index"> & { index: number | null };

/**
 * The refusals, as stored.
 *
 * `changeset.refused` is jsonb and the CHECK on it asserts only that it is an array, so this reads
 * defensively: the shape of each element is a TypeScript type (`RefusedProposal`), and a row
 * written by something other than `resolveProposals` — a hand-run UPDATE, a future writer — must
 * not take the screen down.
 *
 * **The first version said exactly that and did not do it**, which is the born-false shape this
 * repo keeps producing. `target` was cast rather than checked, and the renderer calls
 * `TARGET_NOUN[entry.target].toLowerCase()` — so an element carrying a `reason` and no `target`
 * survived the guard and threw during the Server Component render. There is no `error.tsx` over
 * this route, so the whole screen 500s and every item that was fine goes with it. That is precisely
 * the case the paragraph above claims to handle, and the PR that shipped it drove this block from
 * hand-written rows. Raised by PR #46's review.
 *
 * **What is dropped and what is merely absent.** A refusal with no reason is dropped, because it
 * tells the approver nothing they can act on; one whose `target` is not a real `changeset_target`
 * is dropped, because "the model proposed something, about nothing in particular" is the same
 * emptiness. `index` is neither — it is a cross-reference, not the content — so a missing or
 * nonsensical one leaves the refusal standing and unnumbered rather than throwing it away, and
 * never renders as `0`, which reads as an off-by-one rather than as an absence.
 */
export function refusalsOf(value: unknown): ReviewRefusal[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return [];
    }

    const record = entry as Record<string, unknown>;
    const reason = text(record.reason);
    const target = TARGETS.find((known) => known === record.target);

    if (!reason || !target) {
      return [];
    }

    return [
      {
        index:
          typeof record.index === "number" && Number.isInteger(record.index) && record.index > 0
            ? record.index
            : null,
        target,
        operation: record.operation === "update" ? "update" : "create",
        reason,
      } satisfies ReviewRefusal,
    ];
  });
}
