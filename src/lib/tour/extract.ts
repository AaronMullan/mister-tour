import type { LanguageModelUsage, UserContent } from "ai";
import { NoObjectGeneratedError, NoOutputGeneratedError, Output, generateText } from "ai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { Database, Json } from "@/lib/supabase/database.types";
import type { ChangesetTarget, ModelCallStatus, Tables } from "@/lib/supabase/types";
import { CHANGESET_TARGETS } from "@/lib/supabase/types";
import { resolveTimeZone } from "@/lib/tour/dates";
import type { GroundingIndex } from "@/lib/tour/grounding";
import { groundingContext, groundingRows, localDate } from "@/lib/tour/grounding";
import { beginModelCall, finishModelCall } from "@/lib/tour/model-call";
import {
  SOURCE_BUCKET,
  fileSizeLabel,
  maxBytesForKind,
  sourceKindForMimeType,
} from "@/lib/tour/upload";

/**
 * One grounded model call, from a Source to a Changeset nobody has approved yet (M2-04,
 * docs/adr/0003).
 *
 * ADR 0003 buys exactly one call: a forwarded advance routinely describes a flight, a hotel and a
 * schedule change that reference each other and reference records that already exist, and
 * classifying-then-extracting per entity type severs precisely those cross-references. So this
 * file makes one request carrying the whole Tour as context (`src/lib/tour/grounding.ts`) and
 * writes what comes back as `changeset` + `changeset_item` rows with `status = 'proposed'`.
 * Nothing here writes a Day, an Event or a booking; that is M2-06, after a human has approved
 * them on the review screen (M2-05; as a set since M2-65).
 *
 * **One call per reading, not one per Source** since M2-64: a Correction is the same call again,
 * with every Correction so far beside the Source (`reviseChangeset`), and its result replaces the
 * pending Changeset rather than adding one.
 *
 * **The division of labour with the grounding builder is deliberate and worth not blurring.**
 * `groundingContext(rows, now).text` is the data block and nothing else. The instructions,
 * CONTEXT.md's vocabulary and the output schema are this file's, because the same sentence written
 * into two prompts drifts apart and the drift is invisible. The one place the two touch on purpose
 * is `item/<n>` — see `INSTRUCTIONS` — where this file has to reconcile itself with a rule the
 * legend states.
 *
 * **Which client, and this time it is checked rather than hoped.** M2-03 handed on that
 * `groundingRows` takes any `SupabaseClient<Database>` and checks nothing, so handed the secret-key
 * client the same four queries bypass RLS and put every Venue, every Person with their email and
 * every staff-only booking into a request to a model provider with nothing on fire. That obligation
 * lands here, and a comment saying "pass the session client" is the kind of claim this repo keeps
 * catching. `requireSessionClient` below asks the client who it is before anything is read; a
 * secret-key client has no session, answers no claims, and throws.
 *
 * **What a call costs, so nobody has to guess.** `anthropic/claude-opus-4.8` through Vercel AI
 * Gateway, $5/MTok in and $25/MTok out — the same rates M2-04 measured against opus-5, which the
 * gateway reports identically for both, so nothing downstream of the model change had to be
 * re-derived. Measured against the seeded tour
 * with the day-sheet fixture: see the M2-04 entry in `docs/BACKLOG.md` for the numbers rather than
 * an estimate. **Most of the input is not the tour**, which is the part that surprises: of ~7,950
 * input tokens, the grounding context is ~1,700 and these instructions ~950, so roughly 3,700 are
 * the JSON schema below — measured when it had eight branches, which M2-22 made ten. **M2-78's list
 * form shrank it**: on "Soundcheck tomorrow at 4:30." against the day-sheet fixture the cached
 * prefix (schema plus instructions) read 7,949 tokens before and 4,827 after, and the whole request
 * 11,374 and 8,252, measured off the gateway's `usage` on 2026-12-11 before the three column
 * descriptions `probe:wire` now guards were restored, so the after figures are a little low. The
 * rest is the Source itself — the figure here read
 * ~5,000 until M2-12 measured the cached prefix (schema plus instructions) at 4,657 and the
 * subtraction stopped needing to swallow the pasted email — a fixed cost per call that does not grow with the tour. The
 * context does grow, so a 60-date run is roughly eight times its share and still cents, and `usage`
 * comes back on the result so a caller can log it rather than estimate.
 *
 * **An image or PDF Source is read out of the bucket here** (M2-08, M2-09), by `sourceAsPrompt`,
 * through the same client and therefore the same policy as the row above it. The alternative was a signed URL for the
 * provider to fetch, which is a bearer token for an admin-only object handed to a third party; the
 * argument is written out on that function.
 *
 * **No `server-only`, matching `grounding.ts`.** Both are pure enough to run under plain `node`
 * against the real database, which is how the measurement in the backlog entry was taken and how
 * M2-10's eval set replays a dozen real emails. The thing that keeps this off a browser is
 * that it needs gateway credentials and a session cookie, neither of which exists there. It is also
 * why the bucket name and the byte ceiling are imported from `src/lib/tour/upload.ts` rather than
 * from `source.ts`: that file is `server-only`, and importing it would break `npm run probe:eval`
 * and `npm run probe:extract` on their first line.
 */

/* The call ---------------------------------------------------------------------------------------- */

/**
 * `anthropic/claude-opus-4.8` through Vercel AI Gateway, which is the model id and the routing in
 * one string — the gateway is the AI SDK's default global provider, so no provider package is
 * imported and swapping models is a one-line change here rather than an import graph.
 *
 * **It was `anthropic/claude-opus-5` until M2-10, and the reason it is not is worth reading before
 * changing it back.** The gateway refused that model on **53 of 57 requests over 19 minutes**, never
 * twice in a row — with the key holding $0.26 of its $20, `status.claude.com` reporting no incident,
 * and `vercel ai-gateway models endpoints` reporting 98.7–100% uptime on all four of its providers.
 * The 429 body carries the diagnosis: `totalProviderAttemptCount: 0`, so the gateway declined before
 * contacting anybody, and forcing `providerOptions: {gateway: {only: ["anthropic"]}}` changed the
 * resolved provider and nothing else. `opus-4.8` answered **8 of 8** in the same minutes at the same
 * price. AGENTS.md has the whole measurement beside the other gateway failures.
 *
 * **What this costs is unmeasured extraction quality, and that is not a shrug.** A different model
 * is a different proposal, and ADR 0003 is built on the ones that read plausibly and are wrong. The
 * eval set landing in the same task is what turns that from a worry into a number — so this change
 * and the instrument for judging it arrive together, deliberately.
 *
 * Credentials resolve in the SDK, not here: `AI_GATEWAY_API_KEY` if it is set, otherwise the
 * `VERCEL_OIDC_TOKEN` a Vercel deployment mints for itself. Read from the source rather than
 * inferred — `getGatewayAuthToken` in `@ai-sdk/gateway` returns the key immediately and reaches
 * `getVercelOidcToken()` only without one. A deployment sets neither, so production holds no
 * long-lived gateway secret. AGENTS.md has the rest, including which failure modes look alike.
 *
 * **The reason for holding a key locally is not that the OIDC token expires**, which is what an
 * earlier version of this comment said. It lasts 12 hours and `@vercel/oidc` refreshes it itself
 * from the CLI login — measured by unsetting the variable entirely and getting a fresh token back.
 * The key is here for the places that refresh cannot reach: a fresh clone, a worktree, CI. Its spend
 * cap was the other reason, and since M3-08 it covers only what the gateway bills itself — the tokens
 * are paid by a team-wide bring-your-own-key Anthropic key on either credential (AGENTS.md).
 */
export const EXTRACTION_MODEL = "anthropic/claude-opus-4.8";

/**
 * **Every extraction is routed to the `anthropic` provider and to no other (M3-10)**, so the tokens
 * are paid by the team's bring-your-own-key Anthropic key — the plan's monthly API credits (M3-08)
 * — rather than by the gateway. Unpinned, the gateway picks a model's provider itself: a five-token
 * call of `EXTRACTION_MODEL` on 2026-12-08 listed `bedrock`, `claudeaws` and `vertexAnthropic` as
 * `fallbacksAvailable`, and a call served by one of those does not use the Anthropic key, so it is
 * billed to the gateway's credits, which every project on the team shares. The same call carrying
 * this object listed none, once over the laptop key and once over a development OIDC token — one
 * call each, and none from a production deployment; issue #18 has the readings.
 *
 * **What this gives up is failover.** An Anthropic outage could be absorbed by another provider;
 * pinned, it lands in `/chat`'s `not-read` state, which keeps the Source and proposes nothing. For
 * a demo used rarely, a bill that goes where it is expected to is worth more.
 *
 * **This does not stop Vercel's "Fallback to Vercel Keys"**, which retries a failed BYOK call on
 * Vercel's own keys and, per Vercel's docs, bills the gateway's credits. Measured 2026-12-11 (M2-71,
 * #39) on this object plus `anthropic.structuredOutputMode: "outputFormat"`, which this file does
 * not set and which drew a 400: the call was attempted twice, both on provider `anthropic`, first
 * on `credentialType: "byok"` and then on `"system"`. The fallback is left on by the owner's
 * decision (M3-16, #54); AGENTS.md ("Extraction credentials") has the switch and the trade. A pass
 * of `npm run probe:eval` served that way fails, since the probe requires `anthropic` on `byok`
 * (M3-11): `servedBy` handed that measured shape, with the model attempt and the `system` provider
 * attempt both marked successful, returns `anthropic` on `system`. The success is constructed —
 * both measured attempts 400'd.
 *
 * The `satisfies` is what stops a typo here compiling: `providerOptions` takes any JSON record, so
 * a misspelt `gateway` or `only` would be ignored by the gateway and quietly unpin every call.
 */
export const EXTRACTION_ROUTING = { gateway: { only: ["anthropic"] } } satisfies {
  gateway: { only: string[] };
};

/**
 * Who served a call, read back off the gateway's answer (M3-11) — so `probe:eval` can assert that
 * `EXTRACTION_ROUTING` was honoured rather than that it compiled.
 *
 * Both fields come from **one** provider attempt, the first successful one inside a successful
 * model attempt, so they describe the same request. `credentialType` is the half the pin cannot
 * promise (see `EXTRACTION_ROUTING`'s note on Vercel's fallback).
 *
 * **Null unless both were read**, never a pair of nulls. A pair of nulls looked like a reading to
 * `probe:eval`, which then reported a renamed metadata field as the call having been billed to the
 * wrong account — PR #25's review, reproduced by passing `undefined` and a `routing`-less object
 * through this function.
 *
 * **The SDK does not type any of this**: `@ai-sdk/gateway` declares no `routing` shape, so it is
 * read defensively. The field names are the ones a five-token call returned on 2026-12-08:
 * `modelAttempts[]` with `success`, each holding `providerAttempts[]` with `provider`,
 * `credentialType` and `success`.
 */
export type ServedBy = { provider: string; credentialType: string };

export function servedBy(providerMetadata: unknown): ServedBy | null {
  const gateway = (providerMetadata as { gateway?: { routing?: unknown } } | undefined)?.gateway;
  const routing = gateway?.routing as
    { modelAttempts?: { success?: unknown; providerAttempts?: unknown }[] } | undefined;

  const attempts = Array.isArray(routing?.modelAttempts) ? routing.modelAttempts : [];
  const served = attempts
    .filter((attempt) => attempt?.success === true)
    .flatMap((attempt) =>
      Array.isArray(attempt.providerAttempts)
        ? (attempt.providerAttempts as {
            success?: unknown;
            provider?: unknown;
            credentialType?: unknown;
          }[])
        : [],
    )
    .find((attempt) => attempt?.success === true);

  return typeof served?.provider === "string" && typeof served.credentialType === "string"
    ? { provider: served.provider, credentialType: served.credentialType }
    : null;
}

/* What a Source may propose ----------------------------------------------------------------------- */

/**
 * The columns a Source may write, per target, as a schema rather than as a paragraph.
 *
 * Every field here is optional, including the ones the database requires: an update proposes only
 * what changes, and `REQUIRED_ON_CREATE` below is what holds a create to the columns the table will
 * not accept without. Splitting the union into create and update variants would double ten
 * branches into twenty for one property, and the model reads the operation off `operation`.
 *
 * **What is absent is the point of writing it this way.** The seven columns
 * `changeset_item_proposes_no_reserved_columns` refuses — `id`, `organization_id`, `source_id`,
 * `tour_id`, `created_at`, `updated_at`, `auth_user_id` — are absent from every branch, and each
 * branch is a `strictObject`, so a model that names one produces a schema violation here rather
 * than a constraint violation at insert time. That constraint exists because `person.auth_user_id`
 * is the column ADR 0005 says only an invite may write, and an approved Changeset item is a path
 * from text somebody else wrote to a relinked account (M2-01). This is the same rule stated where
 * it can fire.
 *
 * **`tour_id` was the exception until M2-06, and this paragraph is what that cost.** It said the
 * column was absent here and NOT in the constraint, on the grounds that "this file is the only
 * writer of `changeset_item` and a second one is not a thing yet" — true when it was written, and
 * false the moment `public.apply_changeset` began turning `proposed` into a write while
 * `authenticated` held an insert grant on the table. M2-06 widened the CHECK, and these three
 * sentences went on saying otherwise until PR #49's review read them. A Day belongs to a Tour, the
 * Tour is the Source's, and `apply_changeset` sets it from `source.tour_id`; a model that could
 * propose one could propose a Day onto a different Tour in the same organization, which an approver
 * would see as a uuid meaning nothing. Both halves state it now — the strict schema here, the CHECK
 * there.
 */
const DAY_TYPE = z
  .enum(["show", "travel", "off", "press", "rehearsal"])
  .describe(
    "What the Day is for: `show` the Act performs, `travel` the day's work is getting there, " +
      "`off` no work, `press` promotion with no performance, `rehearsal` a production or band " +
      "call. Every Day above already has one — propose a different one only where the Source " +
      "says the purpose of the day has changed.",
  );
/**
 * **The only enum here whose normal answer is no answer**, which the bare `z.enum()` could not say.
 *
 * `20260821223400_event_kind.sql` is explicit that null is the default and that load-in, soundcheck,
 * doors and catering are ordinary rows, because `kind` decides one thing only: whether the Day Sheet
 * draws that line in orange. M2-14 measured the model kinding every Event `set` on 2 of 20 runs
 * against a five-row advance — all-or-nothing, either only the real set is kinded or every row is —
 * and a full advance rendered that way carries no signal at all. With this description and the
 * prompt section beside it: **0 of 40**, which is `running-order` in `scripts/eval-cases.ts`.
 *
 * **The other three carry one since M2-17**, which was left out of M2-14 on purpose: describing
 * three more enums inside the change that measures `kind` is how a before-and-after stops meaning
 * anything. `VISIBILITY` is the one that was measured, in four arms — its docstring has the
 * figures and the caveat.
 *
 * **`TRAVEL_MODE` has an assertion riding on it and `DAY_TYPE` has nothing**, which is a
 * distinction PR #65's review had to make because the first draft of this paragraph lumped the two
 * together as unmeasured. `where-the-party-sleeps` asserts `creates("travel", {mode: "drive"})`
 * against a Source reading "Van out of Redwood Hollow", which is exactly the van-is-a-drive line that
 * description draws, and it held on 14 of 15 runs. That is a guard rather than a before-and-after —
 * no run was made against the bare enum — so it says the described behaviour is right and not that
 * the description caused it. `DAY_TYPE` is asserted by nothing at all and is written down that way
 * in M2-17's entry rather than carried here as if it were a result.
 */
const EVENT_KIND = z
  .enum(["set", "van_call"])
  .describe(
    "Only the performance itself (`set`) and the departure the party must be in the van for " +
      "(`van_call`). Leave it out entirely on every other Event — load-in, soundcheck, catering, " +
      "doors, press. Absent is the normal answer.",
  );
const TRAVEL_MODE = z
  .enum(["flight", "drive", "bus", "train", "ferry", "other"])
  .describe(
    "How the party moves. `drive` is a vehicle the party drives itself — a van, a car, a rental; " +
      "`bus` is a coach with a driver, the overnight nightliner included. `other` only where the " +
      "Source names something none of the rest covers.",
  );
/**
 * **Answer `tour` where the Source is silent, and `staff` only where the Source restricts the
 * record.** M2-46 reversed this; it read the other way from M2-17 until then, and the measurement
 * history below is kept because the reasoning it records is what changed rather than what was
 * wrong.
 *
 * **The reversal is a product decision and the three facts under it are measured.**
 *
 * - **`tour` does not reach an outsider.** ADR 0002's named failure is "a promoter quietly seeing
 *   which hotel the band is sleeping in", which reads as an argument for `staff` and is not one:
 *   `travel` and `accommodation_booking` carry **no `anon` policy at all** — four policies each,
 *   every one of them `{authenticated}` — and `SHARE_SHEET_COLUMNS` in `src/lib/tour/share-link.ts`
 *   names neither table. Read out of `pg_policies` on the local stack and on the deployed project,
 *   which agree. So a Share Link holder cannot read a booking or a leg at any value of this column,
 *   and what the field actually chooses is Tour admins versus everyone holding an account on this
 *   Tour. The promoter is excluded by the missing policy, not by this default.
 * - **A crew member who cannot see their own room cannot get to it.** The seeded tour already shows
 *   the friction: `supabase/seed.sql` makes the Act an `admin` rather than a `member`, in as many
 *   words, because `staff` would otherwise leave the artist unable to read his own bookings. That
 *   is a workaround for this default and it only works for a party small enough to make everybody
 *   an admin.
 * - **Both records now have a working STAFF ONLY toggle**, so an over-wide record is one press to
 *   close. That was not true when M2-17 argued this and the argument leaned on it being false; see
 *   the correction below.
 *
 * **The boundary this field moves is admin-versus-Tour-member, and that is wider than "which hotel".**
 * `visibility` is whole-record and is not consulted per assignment (M2-31), and
 * `travel_person_select_readable` and `accommodation_booking_person_select_readable` are `EXISTS`
 * over their parent, so they inherit it. So this also widens every confirmation code, room count,
 * flight `reference` and `carrier`, and the rooming list itself, from Tour admins to everyone
 * holding an account on this Tour. `20260820232411_rls_policies_sensitive.sql` argues the other way
 * in as many words — "a flight number and a confirmation code are enough to move someone's
 * booking" — and that sentence is not wrong. It is outweighed here rather than answered: the people
 * gaining the read are the touring party, who are on those flights and in those rooms, and the
 * alternative on the table was a crew that cannot look up its own hotel. Recorded rather than
 * smoothed over, because PR #79's review was right that the first draft argued only the `anon`
 * boundary, which this field does not control at all.
 *
 * **The asymmetry that settled it the other way still exists and is now the weaker half.** A record
 * wrongly marked `staff` is a gap somebody reports; a record wrongly left `tour` is a disclosure
 * nobody reports. That is real, and against it: the disclosure is to the touring party rather than
 * to the world, the gap is to the person who needs the record to do their job, and only one of the
 * two is discovered at a hotel front desk at midnight. Marking every room staff-only to protect
 * against a reader who is structurally excluded anyway buys nothing and costs the crew the sheet.
 *
 * **A stale claim was load-bearing here and is corrected rather than deleted, because the shape is
 * the one AGENTS.md keeps warning about.** This comment said, in bold, "**Nothing in `src/` writes
 * `travel` at all** … So a Travel leg's visibility cannot be changed from any screen in this app,
 * in either direction", and rebuilt the tie-break on it: "for Travel neither is undoable in-app
 * today; it is 'one error is worse'". M2-28 item 4 added `setTravelVisibility`
 * (`src/app/day/[id]/edit/actions.ts`), whose own docstring says it is answering exactly that
 * sentence. Nobody wrote anything wrong and no care at this keyboard would have caught it, because
 * the keyboard was in a different file. **One limit survives and is real**: the HOTEL card renders
 * `[0]` of a Day's bookings (`src/app/day/[id]/edit/page.tsx`), so on a Day with two bookings only
 * the first can be toggled.
 *
 * **This field is STILL an exception to "propose only what the Source says", and the first draft of
 * this comment claimed it had stopped being one.** That claim was false where it stood: `# what to
 * propose` still says "Never fill a field with a plausible value the Source does not contain", and
 * answering `tour` on silence is filling one. Only the paragraph naming the exception had been
 * deleted; the exception itself shipped, three paragraphs from a sentence announcing its removal —
 * the born-false shape landing on the task whose subject is born-false claims. Caught by PR #79's
 * review, which is what an adversarial reader is for.
 *
 * **Both available fixes are coherent and this is the one chosen.** Deleting the clause and letting
 * `not null default 'tour'` answer silence would make the prose true and the prompt shorter — and
 * would put nothing on the approver's screen, because `apply_changeset` writes only proposed keys
 * and the Changeset review draws only proposed fields. That is the harm M2-24 was built for: a
 * record whose readership nobody chose and no field says so. So the clause stays, the field keeps
 * being proposed and keeps being visible as "Everyone on the tour", and the exception is named here
 * rather than denied.
 *
 * **Scoped to creates, which the section never was.** `docs/BACKLOG.md` recorded a deferred PR #65
 * finding that this section carves no create/update distinction, so a Source about a departure time
 * could return `visibility` on an `update`. Under the old policy the drift wrote `staff` and
 * un-published a leg, which is a gap. Under this one it would write `tour` over a `staff` an admin
 * had deliberately set from the STAFF ONLY toggle — a disclosure, and the same toggle this reversal
 * cites as its own mitigation. `apply_changeset` writes only the keys proposed, so omission
 * preserves; the fix is therefore to instruct omission on an update, which `INSTRUCTIONS` now does.
 *
 * ---
 *
 * **The measurement history, which describes the PREVIOUS policy and is kept for what it shows
 * about this prompt rather than about this field.**
 *
 * M2-17 measured the silent case before anything was written here: given an email booking six rooms
 * and a van run, the model proposed no `visibility` at all on **20 of 20 records that can carry it,
 * across 10 runs**. (Each run proposes three records; the third is an `accommodation`, which has no
 * `visibility` column, so the 30 an earlier draft quoted was inflated by a third with rows where the
 * answer was structurally impossible. Raised by PR #65's review.)
 *
 * **The reusable half, stated as narrowly as it was measured: a description cannot carve an
 * exception out of an `INSTRUCTIONS` rule that contradicts it.** M2-17 ran this against
 * `where-the-party-sleeps` in three arms of ten calls. Unchanged: **0 of 10**. Plus the description:
 * **0 of 10**. Plus the `# who may read a booking or a flight` section: **10 of 10**, plus 4 of 5 on
 * the regression sweep — **14 of 15**. PR #65's triage then deleted one false clause from that
 * section and re-measured: **10 of 10**. Two prompts one clause apart, so they are two figures and
 * not a pooled 24 of 25. **The fourth arm — the section without the description — was run by M2-25:
 * 10 of 10, identical to the arm that has it.** So the section is what moves this field and the
 * description was inert both alone and in combination.
 *
 * **Both halves of that are scoped on purpose.** One case, ten runs an arm, both arms at the top of
 * the scale — so the design rules out a large effect and not a small one. At n=10 a true 60% would
 * show 10/10 about 0.6% of the time and a true 80% about 11%, so the ~40-point swing PR #65's triage
 * measured elsewhere would have been caught and a 10-to-20-point one would not. This repo's
 * precedent is 20 runs before calling a difference non-noise (M2-17's `11 of 20`).
 *
 * **And it says nothing about the other fifteen `.describe()` calls in this file.** An earlier draft
 * claimed "nothing in this schema has ever been started by a `.describe()`", which PR #65's review
 * struck as a universal drawn from one negative; its replacement was the same universal in other
 * words and PR #67's review caught the restatement. Two of seventeen have arm data — this one and
 * `EVENT_KIND`, which is suppression rather than starting. So: **on the two enums that have arm
 * data, no description has started a behaviour.**
 *
 * **Editing this section is what costs, which is why M2-46 re-ran the full case set rather than
 * this case alone.** Triage of PR #65 measured that a one-clause edit here moved unrelated cases by
 * forty points.
 *
 * `staff` resolves to Tour admins and not to a staff flag, because `tour_person.access` is the only
 * access level the schema has — `20260820232411_rls_policies_sensitive.sql` is the authority and
 * says so at length. Widening that is a third access level and an ADR change, not an edit here.
 */
const VISIBILITY = z
  .enum(["tour", "staff"])
  .describe(
    "Who on this Tour may read the record. `tour` is everyone on it — the crew, the Act, anybody " +
      "holding an account on this Tour. `staff` is Tour admins only. Answer `staff` only where the " +
      "Source says the record is restricted; where it does not say, answer `tour`, because a " +
      "person who cannot read their own room or their own flight cannot get to it.",
  );

/** `HH:MM`, a wall time at the place the record happens — never an instant (docs/adr/0001). */
const WALL_TIME = z.string().describe("Local wall time as HH:MM, never UTC and never an instant");
/** `YYYY-MM-DD`, a calendar date. */
const CALENDAR_DATE = z.string().describe("Calendar date as YYYY-MM-DD");
/** After-midnight flag: the record happens the next morning and still belongs to this Day. */
const DAY_OFFSET = z
  .union([z.literal(0), z.literal(1)])
  .describe("1 when the record is after midnight and still belongs to the Day above it");
/**
 * The least value an integer column may hold, where a CHECK in Postgres says so (M2-52).
 *
 * **Recorded in a registry of its own and deliberately not as `.min()`**, which would be the
 * obvious spelling and has two effects this file does not want. The AI SDK validates the model's
 * answer against `PROPOSALS` before returning it, so a `.min(1)` turns one proposed `capacity: 0`
 * into a `schema_violation` that discards every other proposal in a paid call. The review screen
 * can do better than that: it flags the one value and the approver rejects that one item. And
 * `.min()` changes the JSON Schema the model is shown, which is the cached prefix and the thing
 * `npm run probe:eval`'s baseline was measured against. A custom registry changes neither.
 * Measured on zod 4.6.7: `z.toJSONSchema` of a field registered here is byte-identical to the same
 * field without it, while `.meta({ min: 1 })` (the global registry) adds the key to the output.
 *
 * **The database is the authority, and this is a copy of it.** The bounds are `venue_capacity_check`,
 * `accommodation_booking_room_count_check` and `event_sort_order_check` in
 * `20261208120000_numeric_lower_bounds.sql`. Nothing derives one from the other, because a CHECK
 * reaches neither the generated types nor the typecheck. `npm run probe:dates` snapshots what
 * `NUMERIC_COLUMNS` carries, so a change here fails there, and a change to the migration does not.
 */
const LOWER_BOUND = z.registry<{ min: number }>();
/** A count of people or rooms: `venue.capacity`, `accommodation_booking.room_count`. */
const COUNT = z.number().int().register(LOWER_BOUND, { min: 1 });
/** A position in a list: `event.sort_order`. */
const POSITION = z.number().int().register(LOWER_BOUND, { min: 0 });
/**
 * A handle naming a record that already exists, or `item/<ref>` naming one this Changeset creates
 * by the `ref` its item gave itself (M2-80). `toProposals` turns that into `item/<n>`.
 */
const REFERENCE = z
  .string()
  .describe(
    "A handle from the context (`day/3`), or `item/<ref>` for a record this Changeset creates, " +
      "where `<ref>` is the `ref` that item gave itself",
  );

const COLUMNS = {
  day: z.strictObject({
    date: CALENDAR_DATE.optional(),
    day_type: DAY_TYPE.optional(),
    city: z.string().optional(),
    country: z.string().optional(),
    timezone: z.string().optional(),
    leg: z.string().optional(),
    notes: z.string().optional(),
    venue_id: REFERENCE.optional(),
  }),
  event: z.strictObject({
    day_id: REFERENCE.optional(),
    title: z.string().optional(),
    kind: EVENT_KIND.optional(),
    starts_at_local: WALL_TIME.optional(),
    ends_at_local: WALL_TIME.optional(),
    day_offset: DAY_OFFSET.optional(),
    timezone: z.string().optional(),
    /*
     * **This description and the `# referring to records` paragraph shipped in one edit and were
     * measured together, so the 0-of-20-to-15-of-20 in `hotel-word-leak` cannot be attributed to
     * either alone.** PR #65's review caught the write-up crediting the prompt sentence by itself
     * while the diff carried both, which is the same confound M2-14 refused to accept from anybody
     * else. The prompt sentence is the one that names the behaviour — this says only what the
     * column holds, and on `VISIBILITY`'s measurement a definitional description moves nothing on
     * its own — but that is an argument and not a run, and the honest statement is that two things
     * changed. Nothing costs the arm that would separate them, and no figure anywhere is that arm —
     * M2-25 is the `VISIBILITY` one and is a different confound.
     */
    location: z
      .string()
      .optional()
      .describe("Where on the Day this happens, named — a room, a building, a pull-in"),
    sort_order: POSITION.optional(),
    notes: z.string().optional(),
  }),
  travel: z.strictObject({
    day_id: REFERENCE.optional(),
    mode: TRAVEL_MODE.optional(),
    origin: z.string().optional(),
    destination: z.string().optional(),
    depart_at_local: WALL_TIME.optional(),
    depart_timezone: z.string().optional(),
    arrive_at_local: WALL_TIME.optional(),
    arrive_timezone: z.string().optional(),
    arrive_day_offset: DAY_OFFSET.optional(),
    carrier: z.string().optional(),
    reference: z.string().optional(),
    visibility: VISIBILITY.optional(),
    notes: z.string().optional(),
  }),
  /*
   * Who is on the leg (M2-22). `seat` is free text because "12A", "row 3", "middle bench" and
   * "driver" are all things an itinerary says — the migration argues that at length.
   *
   * **There is no `visibility` here and there must not be.** It stays on the Travel record, so a
   * proposal cannot make one Person's presence on a flight more or less visible than the flight.
   * That is the schema's decision rather than this file's, and it is the reason these two targets do
   * not cross the line `tour_person` sits behind: an assignment grants nothing.
   */
  travel_person: z.strictObject({
    travel_id: REFERENCE.optional(),
    person_id: REFERENCE.optional(),
    seat: z.string().optional(),
    notes: z.string().optional(),
  }),
  accommodation_booking: z.strictObject({
    day_id: REFERENCE.optional(),
    accommodation_id: REFERENCE.optional(),
    // `timestamp`, not `time`: a check-out is routinely on a different date from the Day the
    // booking hangs off, which is why M2-03's first draft rendered these wrong (its triage).
    check_in_local: z
      .string()
      .optional()
      .describe("Local date and time as YYYY-MM-DDTHH:MM, never UTC"),
    check_out_local: z
      .string()
      .optional()
      .describe("Local date and time as YYYY-MM-DDTHH:MM, never UTC"),
    room_count: COUNT.optional(),
    confirmation_code: z.string().optional(),
    visibility: VISIBILITY.optional(),
    notes: z.string().optional(),
  }),
  /** Whose room is 412 (M2-22). `room` is free text for the reason `seat` is. */
  accommodation_booking_person: z.strictObject({
    accommodation_booking_id: REFERENCE.optional(),
    person_id: REFERENCE.optional(),
    room: z.string().optional(),
    notes: z.string().optional(),
  }),
  venue: z.strictObject({
    name: z.string().optional(),
    city: z.string().optional(),
    country: z.string().optional(),
    address: z.string().optional(),
    timezone: z.string().optional(),
    capacity: COUNT.optional(),
    notes: z.string().optional(),
  }),
  venue_person: z.strictObject({
    venue_id: REFERENCE.optional(),
    person_id: REFERENCE.optional(),
    role: z.string().optional(),
    notes: z.string().optional(),
  }),
  accommodation: z.strictObject({
    name: z.string().optional(),
    city: z.string().optional(),
    country: z.string().optional(),
    address: z.string().optional(),
    timezone: z.string().optional(),
    notes: z.string().optional(),
  }),
  person: z.strictObject({
    full_name: z.string().optional(),
    email: z.string().optional(),
    phone: z.string().optional(),
    notes: z.string().optional(),
  }),
} as const satisfies Record<ChangesetTarget, z.ZodType>;

/** A column name on one of the ten targets, so a stale key here fails the typecheck. */
type ColumnOf<T extends ChangesetTarget> = keyof (typeof COLUMNS)[T]["shape"] & string;

/** Every proposable column, on any target, whose name ends in `timezone` (M2-58). */
export type ZoneColumn = Extract<
  { [T in ChangesetTarget]: ColumnOf<T> }[ChangesetTarget],
  `${string}timezone`
>;

/**
 * Every proposable column, on any target, that holds a time or a date: the `_local` columns, a Day's
 * `date` and the two after-midnight offsets (M2-65). The review screen's must-look list asserts it
 * covers all of them, so a new time column cannot be approved in the set unseen.
 */
export type TimeOrDateColumn = Extract<
  { [T in ChangesetTarget]: ColumnOf<T> }[ChangesetTarget],
  `${string}_local` | "date" | `${string}day_offset`
>;

/**
 * The order the columns above are written in, per target — the same order the model is handed.
 *
 * **Exported because the review screen had Postgres's order and nobody chose it** (M2-28). `proposed`
 * is `jsonb`, which stores an object's keys sorted by **length first, then bytewise**, so
 * `describeItem` mapping `Object.entries(item.proposed)` drew every Event's `ends_at_local` above its
 * `starts_at_local` — 13 characters against 15 — and every other field in length order beside them.
 * Measured on the local stack:
 *
 *     select jsonb_build_object('starts_at_local','20:45','ends_at_local','22:00',
 *                               'title','Set','day_id','x');
 *     -- {"title": "Set", "day_id": "x", "ends_at_local": "22:00", "starts_at_local": "20:45"}
 *
 * **This is a rule and not a sixty-column lookup table**, which is the distinction
 * `src/app/changeset/[id]/page.tsx` already refuses to blur for exactly this screen: a column added
 * to `COLUMNS` is ordered by the same edit that makes it proposable, and a column that is in
 * `proposed` and not here keeps its `jsonb` position at the end rather than vanishing — see
 * `describeItem`.
 *
 * `Object.keys` on a `strictObject`'s shape is the object literal's own key order, which is what
 * `z.toJSONSchema` walks and therefore what the model is shown; the screen and the prompt now read
 * the one declaration.
 */
export const COLUMN_ORDER: Record<ChangesetTarget, readonly string[]> = Object.fromEntries(
  (Object.keys(COLUMNS) as ChangesetTarget[]).map((target) => [
    target,
    Object.keys(COLUMNS[target].shape),
  ]),
) as Record<ChangesetTarget, string[]>;

/**
 * Unwrap the one wrapper `COLUMNS` puts on every field.
 *
 * `.describe()` returns a clone of the same class, so only `.optional()` is in the way.
 */
function declaredSchema(schema: z.ZodType): z.ZodType {
  return schema instanceof z.ZodOptional ? (schema.unwrap() as z.ZodType) : schema;
}

/**
 * What a closed column may hold, or null for a column that is not one.
 *
 * `DAY_OFFSET` is a union of two literals rather than a `z.enum` and is deliberately not matched
 * here — it is an integer column, which is a different refusal with a different sentence
 * (`numericValuesOf` below).
 */
function enumValuesOf(schema: z.ZodType): readonly string[] | null {
  const inner = declaredSchema(schema);
  return inner instanceof z.ZodEnum ? (inner.options as readonly string[]) : null;
}

/**
 * Whether a column is an integer one, and which integers it may hold: `DAY_OFFSET`'s literals, or
 * the floor `LOWER_BOUND` records for it (M2-52), which is `min` and is null for every other column.
 *
 * Three answers rather than two, which is why this returns a wrapper rather than an array: `absent`
 * is "not a number column at all", `{ literals: null }` is "any whole number" (`z.number().int()`),
 * and `{ literals: [0, 1] }` is `DAY_OFFSET`. Collapsing the last two would lose the CHECK
 * constraint `day_offset` and `arrive_day_offset` carry, which is a real refusal — measured,
 * `check ((day_offset >= 0) and (day_offset <= 1))` on `public.event`.
 *
 * **`DAY_OFFSET` is a `z.union` of `z.literal`s and not a `z.enum`**, because `z.enum` is strings.
 * So this walks the union's options rather than asking for `.options` on an enum, and answers
 * `absent` for a union that is not all number literals — a shape `COLUMNS` does not currently
 * declare and which would otherwise be described as an integer column it is not.
 */
type NumericColumn = { literals: readonly number[] | null; min: number | null };

function numericValuesOf(schema: z.ZodType): NumericColumn | null {
  const inner = declaredSchema(schema);

  if (inner instanceof z.ZodNumber) {
    return { literals: null, min: LOWER_BOUND.get(inner)?.min ?? null };
  }

  if (!(inner instanceof z.ZodUnion)) {
    return null;
  }

  const options = inner.options as z.ZodType[];
  const literals = options.map((option) =>
    option instanceof z.ZodLiteral ? (option.value as unknown) : undefined,
  );

  return literals.every((value) => typeof value === "number")
    ? { literals: literals as number[], min: null }
    : null;
}

/**
 * Every proposable column whose value is a Postgres enum, and what that enum holds — derived from
 * the declarations above rather than listed (M2-28).
 *
 * **What this is for is a value Postgres refuses being drawn as though somebody had checked it.**
 * `""` on `day.day_type` is not a clearing: measured,
 * `select jsonb_populate_record(null::public.day, '{"day_type":""}')` is `ERROR: invalid input value
 * for enum day_type: ""`, and `'{"day_type":"concert"}'` is the same error — and `apply_changeset`
 * has no exception handler, so either one fails every other item in the queue with it. M2-24 gave
 * `visibility` a branch by name; `day_type`, `mode` and `kind` had the identical defect and were
 * reached by nothing, which is the "that is a list, not a rule" hazard AGENTS.md names. Asking the
 * declaration which columns are closed is the rule.
 *
 * **Keyed by column name and not by target, following every other dispatch on that screen** —
 * `renderValue(column, value)` is what `npm run probe:dates` asserts and it is handed a column, not a
 * target. That is safe only while a column name means one enum across the target tables, which is
 * measured rather than assumed and **re-measured over the ten M2-22 left**:
 * `information_schema.columns` over all ten, `data_type = 'USER-DEFINED'`, grouped by `column_name`,
 * returns four names — `day_type`, `kind`, `mode`, `visibility` — each with **one** distinct
 * `udt_name`, `visibility` being the only one on two tables (`travel` and `accommodation_booking`)
 * and the same enum both times. The answer is unchanged from the eight because neither assignment
 * table has an enum column at all, which is a fact about those two rather than a rule.
 *
 * **Nothing makes that stay true, so the map is a snapshot in `npm run probe:dates`.** An eleventh target,
 * or a `kind` on a second table meaning something else, changes what this map holds; the probe fails
 * on the contents and the answer is to re-run that query rather than to update the expectation. It is
 * a prompt to check, in the shape AGENTS.md gives for `rls.sql`'s counts.
 *
 * **What a collision would do is worth knowing and is not what it looks like.** `new Map` takes the
 * **last** entry for a repeated key and keeps that key in its **first** insertion position — so the
 * values would come from the target declared last in `COLUMNS` while the ordering of the snapshot did
 * not move. Measured both halves: `new Map([["a", "first"], ["a", "second"]]).get("a")` is
 * `"second"`, and declaring a `kind` on `day` — which is declared before `event` — left
 * `ENUM_COLUMNS.get("kind")` holding `event`'s `set, van_call`. Neither resolution is defensible on
 * its own; the probe is what fires, not this constructor.
 *
 * **An integer column has the same hole and `NUMERIC_COLUMNS` below is where it is covered** — a
 * second sentence for a second failure, which is why it is a second map rather than a widening of
 * this one.
 */
export const ENUM_COLUMNS: ReadonlyMap<string, readonly string[]> = new Map(
  (Object.keys(COLUMNS) as ChangesetTarget[]).flatMap((target) =>
    Object.entries(COLUMNS[target].shape as Record<string, z.ZodType>).flatMap(
      ([column, schema]) => {
        const values = enumValuesOf(schema);
        return values === null ? [] : [[column, values] as [string, readonly string[]]];
      },
    ),
  ),
);

/**
 * The enums above are Postgres's enums, checked rather than claimed.
 *
 * **`ENUM_COLUMNS` makes a promise about the database out of a list written in TypeScript**, and the
 * review screen now spends it on a sentence telling an approver their value "is not one of the
 * values this column can hold". If `DAY_TYPE` here and `day_type` there ever disagree, that sentence
 * is false in one of two ways: a value the model may propose and Postgres refuses is drawn as clean,
 * or a legitimate value is flagged amber. Nothing in Postgres makes the two agree, so this does —
 * the same shape, and for the same reason, as `_EveryProvenanceIsATarget` in
 * `src/lib/supabase/types.ts`.
 *
 * **A rule rather than one assertion per enum**, so an eleventh target or a fifth closed column is
 * covered by the edit that adds it. `ClosedValuesOf` answers `never` for anything that is not a
 * literal string union, which is how `z.string()` (whose `z.infer` is `string`) and
 * `z.number().int()` stay out of it; `DAY_OFFSET`'s `0 | 1` is not a string and is out for the same
 * reason.
 *
 * **`[X] extends [never]` and `? true : false` are both load-bearing**, and `types.ts` records why
 * the second is: `Assert<T extends true>` accepts `never`, so a `? true : never` form compiles
 * whatever it is given and asserts nothing. Mutation-tested rather than reasoned about — dropping
 * `rehearsal` from `DAY_TYPE`, and separately adding a value to it, each fail `npm run typecheck` on
 * `_EveryEnumColumnMatchesTheSchema`. `Assert` itself is declared with `_EveryTargetIsProposable`
 * further down, which is the only one of these this file had when it was written; a type
 * declaration hoists, so there is one of it rather than two.
 *
 * **`UndeclaredColumn` is the second half and the first version of this shipped without it**, which
 * is the `rls.sql` failure AGENTS.md writes down: a key the mapped type cannot form joins to nothing
 * and produces **no assertion at all** rather than a failing one. `keyof Tables<T>` intersected into
 * the key position silently drops a `COLUMNS` entry that is not a real column of that table, so a
 * `kind` declared on `day` — which has no such column — passed `npm run typecheck` while feeding
 * `ENUM_COLUMNS` and putting "which is not one of the values this column can hold (dayside_a,
 * dayside_b)" in front of an approver. Measured, before and after: that bogus column typechecks
 * clean against the first version and fails here. So the exclusion is named rather than intersected
 * away, and a column that is not on the table is its own failure.
 */
type SameStrings<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type ClosedValuesOf<S> = S extends z.ZodType
  ? [NonNullable<z.infer<S>>] extends [string]
    ? string extends NonNullable<z.infer<S>>
      ? never
      : NonNullable<z.infer<S>>
    : never
  : never;
type EnumColumnDisagreement = {
  [T in ChangesetTarget]: {
    [C in ColumnOf<T> & keyof Tables<T> & string]: [
      ClosedValuesOf<(typeof COLUMNS)[T]["shape"][C]>,
    ] extends [never]
      ? never
      : SameStrings<
            ClosedValuesOf<(typeof COLUMNS)[T]["shape"][C]>,
            NonNullable<Tables<T>[C]>
          > extends true
        ? never
        : `${T}.${C}`;
  }[ColumnOf<T> & keyof Tables<T> & string];
}[ChangesetTarget];
type UndeclaredColumn = {
  [T in ChangesetTarget]: `${T}.${Exclude<ColumnOf<T>, keyof Tables<T> & string>}`;
}[ChangesetTarget];
export type _EveryEnumColumnMatchesTheSchema = Assert<
  [EnumColumnDisagreement | UndeclaredColumn] extends [never] ? true : false
>;

/**
 * Every proposable column Postgres stores as an integer, and what `DAY_OFFSET` narrows it to
 * (M2-28 item 7) or `LOWER_BOUND` floors it at (M2-52) — derived from the declarations above, for
 * the same reason `ENUM_COLUMNS` is.
 *
 * **The failure is the enum one wearing a different type**, and it was left open when the enum half
 * shipped. `""` on any of the five is not a clearing: measured,
 * `select jsonb_populate_record(null::public.accommodation_booking, '{"room_count":""}')` is
 * `ERROR: invalid input syntax for type integer: ""`, and `"six"`, `true` and `3.5` each give the
 * same error naming what they were. `apply_changeset` has no exception handler, so any of them
 * fails every other item in the queue too. `"6"` and `" 6 "` are accepted and coerced, so the
 * complaint is about what the value is rather than about strings on number columns.
 *
 * **Postgres 17 reads more integer literals than a reader would guess, which is why the review
 * screen's sentence explains its rule rather than asserting a refusal.** Measured on the local
 * stack, all through `jsonb_populate_record`: `"0x10"` is 16, `"1_0"` is 10 and `"+6"` is 6 — while
 * `"6.0"` and `"1e2"` are refused. So a screen strict enough to be worth trusting declines three
 * values Postgres would have taken, which is the same false decline `CALENDAR_DATE_COLUMNS` in
 * `changeset-review.ts` accepts and for the same reason.
 *
 * **Keyed by column name, following `ENUM_COLUMNS` and carrying its hazard** — `renderValue` is
 * handed a column and not a target. The five names are distinct across the ten targets today and
 * nothing keeps them so, which is why the map is snapshotted in `npm run probe:dates` rather than
 * asserted to be collision-free.
 */
export const NUMERIC_COLUMNS: ReadonlyMap<string, NumericColumn> = new Map(
  (Object.keys(COLUMNS) as ChangesetTarget[]).flatMap((target) =>
    Object.entries(COLUMNS[target].shape as Record<string, z.ZodType>).flatMap(
      ([column, schema]) => {
        const numeric = numericValuesOf(schema);
        return numeric === null ? [] : [[column, numeric] as [string, NumericColumn]];
      },
    ),
  ),
);

/**
 * The integers above are Postgres's integers, checked rather than claimed — the `NUMERIC_COLUMNS`
 * half of `_EveryEnumColumnMatchesTheSchema` above, and it is a two-way test for the same reason.
 *
 * A column declared `z.number().int()` here and stored as `text` there would put "is not a whole
 * number" in front of an approver about a column that holds anything; a column declared
 * `z.string()` here and stored as `integer` there is the hole this task exists to close, reopened
 * silently. Neither is visible without this.
 *
 * `UndeclaredColumn` above already covers a `COLUMNS` key that is not a column of its table, so the
 * `keyof Tables<T>` intersection here drops nothing that is not failing already.
 */
type IsNumeric<S> = S extends z.ZodType
  ? [NonNullable<z.infer<S>>] extends [number]
    ? true
    : false
  : false;
type NumericColumnDisagreement = {
  [T in ChangesetTarget]: {
    [C in ColumnOf<T> & keyof Tables<T> & string]: IsNumeric<
      (typeof COLUMNS)[T]["shape"][C]
    > extends ([NonNullable<Tables<T>[C]>] extends [number] ? true : false)
      ? never
      : `${T}.${C}`;
  }[ColumnOf<T> & keyof Tables<T> & string];
}[ChangesetTarget];
export type _EveryNumericColumnMatchesTheSchema = Assert<
  [NumericColumnDisagreement] extends [never] ? true : false
>;

/**
 * The proposable columns Postgres refuses a null on, per target (M2-28 item 7).
 *
 * **This is the third case in that item and the one that cannot be derived from `COLUMNS` at all.**
 * Every field above is `.optional()`, which is a statement about what a model may leave out and
 * says nothing about what the column may hold. So the fact lives in the generated types —
 * `Tables<"day">["day_type"]` has no `| null` where `Tables<"event">["kind"]` does — and those are
 * types rather than values. A list is the only runtime form of it, so the list is asserted against
 * the types below rather than trusted.
 *
 * **Keyed by target and not by column, unlike the two maps above, because the fact is per table.**
 * Measured out of `information_schema.columns` over the ten targets: `timezone` is `NO` on `day`
 * and `YES` on `event`, `venue` and `accommodation`, so a column-keyed map would flag a cleared
 * `venue.timezone` — a legitimate write — or miss a cleared `day.timezone`, which is refused.
 *
 * **What a null costs is the whole queue, and an absent column costs nothing**, which is the
 * distinction the screen has to draw. `apply_changeset` builds its column list from the keys of
 * `proposed`, so a column that is not there is not written and takes its default; a column that is
 * there holding null is written as null. Measured, both halves, against the seeded Tour:
 * inserting a `day` through `jsonb_populate_record` with `'{"date":…,"day_type":null}'` is
 * `ERROR: null value in column "day_type" of relation "day" violates not-null constraint`, and the
 * same insert with `day_type` absent returns `show`.
 *
 * **`day_type` is no longer that example since M3-22.** The column has no default now, and a
 * trigger supplies one by the Tour's kind (`show` on a touring Tour, `off` on a trip). A trigger
 * cannot tell an absent key from an explicit null, so a null `day_type` on a create is filled in
 * as well, not refused. Measured on the local stack: an explicit null returned `show` on a touring
 * Tour and `off` on a trip, and an absent key returned `show`. The entry stays in `NOT_NULL`
 * because the column is still NOT NULL, and an update to null is still refused. Nothing proposes
 * a null here: `DAY_TYPE` is `.optional()`, not nullable.
 *
 * **`REQUIRED_ON_CREATE` further down is the near-twin of this list and answers a different
 * question** — what a create must CARRY, which is a subset: this one includes the NOT NULL columns
 * that have a default, and that one leaves out the ones a default can honestly supply.
 * `_EveryRequiredColumnIsNotNull` beside it holds the containment, because two lists this alike a
 * hundred lines apart is how one of them goes stale. PR #71's review found they did not name each
 * other.
 */
const NOT_NULL = {
  day: ["date", "day_type", "timezone"],
  event: ["day_id", "title", "day_offset", "sort_order"],
  travel: ["day_id", "mode", "arrive_day_offset", "visibility"],
  travel_person: ["travel_id", "person_id"],
  accommodation_booking: ["day_id", "accommodation_id", "visibility"],
  accommodation_booking_person: ["accommodation_booking_id", "person_id"],
  venue: ["name"],
  venue_person: ["venue_id", "person_id"],
  accommodation: ["name"],
  person: ["full_name"],
} as const satisfies { [T in ChangesetTarget]: readonly ColumnOf<T>[] };

export const NOT_NULL_COLUMNS: Record<ChangesetTarget, ReadonlySet<string>> = Object.fromEntries(
  (Object.keys(NOT_NULL) as ChangesetTarget[]).map((target) => [
    target,
    new Set<string>(NOT_NULL[target]),
  ]),
) as Record<ChangesetTarget, Set<string>>;

/**
 * The list above is the generated types', checked rather than claimed — both directions.
 *
 * A column that becomes nullable and stays on the list draws a caveat on a write Postgres would
 * take; one that becomes NOT NULL and is not added draws `cleared` in ordinary ink on a write that
 * fails the whole queue, which is the defect this closes. `npm run db:types` is what moves the
 * right-hand side, and CI checks those types are current, so a migration that changes nullability
 * fails the typecheck here rather than silently.
 *
 * `SameStrings` is the same both-ways test the enum assertion uses, and `never` on both sides — a
 * target with no NOT NULL proposable column — passes, which is correct rather than vacuous: there
 * is no such target today and one would genuinely need no entries.
 */
type RequiredColumnOf<T extends ChangesetTarget> = {
  [C in ColumnOf<T> & keyof Tables<T> & string]: null extends Tables<T>[C] ? never : C;
}[ColumnOf<T> & keyof Tables<T> & string];
type NullabilityDisagreement = {
  [T in ChangesetTarget]: SameStrings<
    (typeof NOT_NULL)[T][number],
    RequiredColumnOf<T>
  > extends true
    ? never
    : T;
}[ChangesetTarget];
export type _EveryNotNullColumnMatchesTheSchema = Assert<
  [NullabilityDisagreement] extends [never] ? true : false
>;

/**
 * The columns whose value is a reference to another record, and the target each one must name.
 *
 * This is what makes a handle safer than a uuid, which is M2-03's decision and this file's to
 * honour: `changeset_item.target_id` has no foreign key — `target` decides the table, so no one
 * constraint can point at all of them — and a uuid the model got *nearly* right is accepted by
 * the database and matches no row when M2-06 applies it, weeks later, on the record that mattered:
 * `apply_changeset` refuses the whole apply, which is louder than the silent no-op an earlier
 * version of this sentence predicted and is still a queue somebody has to unpick. Every
 * value below is checked against the target it must name before a row is written, whether it names
 * a record that already exists or one this same Changeset creates — see `resolveProposals`, which
 * did only the first of those until PR #43's review.
 *
 * Keyed by `ColumnOf`, so a column renamed in `COLUMNS` and not here fails `npm run typecheck`
 * rather than quietly stopping being resolved — which would send the literal `venue/1` to M2-06 as
 * a uuid.
 *
 * Exported for M2-05, which has the inverse problem: a stored `proposed` carries a bare uuid in
 * `day_id` or `venue_id`, and a review screen printing that to a tour manager has printed nothing.
 * This is the list that says which values are references and to what, so the screen can look the
 * record up and name it. Same list, one writer — the alternative was a second copy in the review
 * module, which is exactly the drift `ColumnOf` above exists to prevent.
 */
export const REFERENCE_COLUMNS = {
  day: { venue_id: "venue" },
  event: { day_id: "day" },
  travel: { day_id: "day" },
  travel_person: { travel_id: "travel", person_id: "person" },
  accommodation_booking: { day_id: "day", accommodation_id: "accommodation" },
  accommodation_booking_person: {
    accommodation_booking_id: "accommodation_booking",
    person_id: "person",
  },
  venue: {},
  venue_person: { venue_id: "venue", person_id: "person" },
  accommodation: {},
  person: {},
} as const satisfies { [T in ChangesetTarget]: Partial<Record<ColumnOf<T>, ChangesetTarget>> };

/**
 * What a create must carry, because the table will not take the row without it — or will take it
 * and quietly write the wrong thing, which is the worse half and the one that was missed.
 *
 * `organization_id`, `source_id` and `day.tour_id` are all `not null` too and are all absent here:
 * they are the system's to write at apply time, not the model's to propose (see `COLUMNS`). Checked
 * at proposal time rather than left to M2-06 so that "the model forgot the title" is a refusal a
 * human sees now, next to the email it came from, instead of a failed apply a fortnight later.
 *
 * **`day.day_type` is here even though the database supplies one**, which is the distinction
 * worth keeping. A missing `title` fails loudly at M2-06; a missing day type does not fail at all,
 * since a trigger fills in `show` on a touring Tour (`off` on a trip, since M3-22, which dropped
 * the column default), so an approver sees nothing missing and the Day is written as the wrong
 * kind. `day.timezone` was the same case, defaulting to `'UTC'`, until M2-58 dropped that default
 * because its CHECK refuses `UTC`. A missing zone now fails at M2-06 instead (measured: `23502`, through
 * `apply_changeset` on the local stack), and failing the whole apply is the other thing this list exists to spare the approver. Before that, a silently-UTC Day
 * was a Day Sheet that flipped date for everybody reading it in California, because the per-Day
 * zone is what "today" resolves against (`src/lib/tour/dates.ts`). Where a Source genuinely does not say, a
 * refusal a human can act on beats a default nobody chose. Found by PR #43's review.
 *
 * **The `day` row is now a backstop rather than a rule the model is working to, and M2-14 is why.**
 * The instructions used to carry a "# a new Day needs three things" section telling the model to
 * state both, and that section was one of the mechanisms behind a model inventing a Day for a date
 * the Tour does not have — measured at 5 of 20 runs, alongside a worked example whose item 1 created
 * one. The prompt now says never to create a Day at all. This entry stays exactly as it is: the
 * prompt is where the policy lives and this is where the table's own floor lives, and a guard that
 * only holds while the prompt is obeyed is not a guard. If a model creates a Day anyway, the columns
 * still have to be there.
 */
const REQUIRED_ON_CREATE = {
  day: ["date", "day_type", "timezone"],
  event: ["day_id", "title"],
  travel: ["day_id"],
  travel_person: ["travel_id", "person_id"],
  accommodation_booking: ["day_id", "accommodation_id"],
  accommodation_booking_person: ["accommodation_booking_id", "person_id"],
  venue: ["name"],
  venue_person: ["venue_id", "person_id"],
  accommodation: ["name"],
  person: ["full_name"],
} as const satisfies { [T in ChangesetTarget]: readonly ColumnOf<T>[] };

/**
 * The list above is a subset of `NOT_NULL`, and now it is a subset by assertion (PR #71's review).
 *
 * **Two hand-maintained lists with the same key shape, a hundred lines apart, and neither named the
 * other** — the "that is a list, not a rule" hazard AGENTS.md gives, in the file that already
 * carries three assertions against it. Seven of the ten rows are identical; the difference is
 * exactly the NOT NULL columns that carry a DEFAULT and so need no proposal —
 * `event.day_offset`, `event.sort_order`, `travel.mode`, `travel.arrive_day_offset`,
 * `travel.visibility` and `accommodation_booking.visibility`.
 *
 * **This asserts the containment and deliberately not the difference.** A column required on create
 * and not NOT NULL is a contradiction and fails here. The other direction is a judgement the
 * docstring above makes case by case — `day.day_type` is in both DESPITE the database supplying one, because a
 * default nobody chose is worse than a refusal a human can act on — so a rule saying "NOT NULL and
 * defaulted implies absent" would be false by design on that row. (`day.timezone` was a second
 * such row until M2-58 dropped its default.)
 */
type RequiredNotNotNull = {
  [T in ChangesetTarget]: Exclude<
    (typeof REQUIRED_ON_CREATE)[T][number],
    (typeof NOT_NULL)[T][number]
  > extends never
    ? never
    : T;
}[ChangesetTarget];
export type _EveryRequiredColumnIsNotNull = Assert<
  [RequiredNotNotNull] extends [never] ? true : false
>;

/**
 * Columns a Source may propose on a create and may never propose on an update.
 *
 * One entry, and it closes a path M2-01's own constraint comment names without covering.
 * `person.email` "decides where the next invite is sent", and it does: `scripts/invite.mts` falls
 * back to `person.email` when no address is given on the command line, and
 * `create_person_invite` coalesces to the same column. So one approved plausible line — "Priya's
 * address is now …" — against an unclaimed Person redirects their next invite, and clicking it
 * claims that Person and whatever `tour_person` access they carry. That is the ADR 0005 binding
 * made by a forwarded email, which is precisely what
 * `changeset_item_proposes_no_reserved_columns` was written to prevent for `auth_user_id`.
 *
 * **A create is a different risk and stays allowed**, deliberately rather than by omission. An
 * email is the string that arrives in a forwarded header and is what disambiguates two people at
 * one venue (M2-03), and a Person created from a Source is on no Tour — claiming them grants
 * nothing until an admin adds them, which is a separate human decision. The danger is rewriting an
 * address on a record that already exists, so that is the half refused.
 *
 * **The same rule is a CHECK**, `changeset_item_proposes_no_create_only_columns` in
 * `20260825120000_apply_changeset.sql`, which fires for every writer of `changeset_item` rather
 * than for this one. Neither derives from the other, so each names the other: the constraint is the
 * authority and this is the explanation, since a CHECK cannot tell a human where the next invite
 * would have gone. That cross-reference was one-way until PR #49's review.
 */
const CREATE_ONLY_COLUMNS = {
  person: ["email"],
} as const satisfies Partial<{ [T in ChangesetTarget]: readonly ColumnOf<T>[] }>;

const OPERATION = z.enum(["create", "update"]);

/**
 * The Day an item is about, declared before `target_id` and `operation` so the model has written
 * it down before it chooses a record (M2-69).
 *
 * **Property order is the whole mechanism.** The model writes its answer left to right, and every
 * raw item logged while measuring this came back with its keys in schema order, so whatever comes
 * first is decided with nothing after it written yet. With `operation` first, "Soundcheck tomorrow
 * at 4:30." read on the 3rd committed to `update` and then took the only soundcheck in
 * the context — the one on the 2nd — and the date never got a say: 0 of 5 on M2-62's prompt, every
 * run that update, where three prompt sentences aimed at it reached 1 of 5 at best.
 *
 * Measured with `npm run probe:eval` and the raw items logged, five runs a pass:
 * - `on_day` before `operation`, `target_id` still after it: 3 of 5, every `on_day` the 4th, no
 *   update to the 2nd. The two misses were `operation: "update"` with `target_id` null and a
 *   `day_id` — a create spelled as an update, which `resolveProposals` refuses.
 * - `target_id` moved ahead of `operation` too: 3 of 5 again, no update, one run reading tomorrow
 *   as the 3rd and one leaving `on_day` null.
 * - With the dates section saying an unanchored email's `on_day` is null: 5 of 5, every `on_day`
 *   the 4th. This is what shipped, and the full set's pass after it scored the case 5 of 5 again
 *   with nothing else regressing. M2-72 (#41) later replaced that sentence: told an unanchored
 *   email's `on_day` is null, the model wrote a placeholder item with a null `on_day` rather than
 *   none, so the dates section now says to leave such a thing out.
 *
 * **It is checked, not just written** — `resolveProposals` refuses a Day-bound create whose
 * `on_day` is null, any Day-bound item whose `on_day` disagrees with its `day_id`, and an update
 * with no `day_id` whose `on_day` is not a Day its record is on (M2-73), so the field is a decision
 * the model is held to rather than a scratchpad nothing reads, which `npm run probe:on-day`
 * asserts. **It is not read on a Day itself or on a join table**: a Day's
 * `target_id` is the Day, and `travel_person` or `accommodation_booking_person` hangs off a record
 * that already has one.
 *
 * **A handle and not a date, and a date was tried (M2-74, #45).** The fixture's `day/4` is the
 * 3rd, so "tomorrow" read on the 3rd shares a number with today's handle, which looked like the
 * cause of the rare wrong night in `instruction-adds-on-a-relative-day`. With `on_day` asking for
 * `YYYY-MM-DD`, resolved to the Day on that date, the two typed relative-day cases had 0 wrong
 * nights in 40 runs, as `main` also had. But `email-body-names-a-relative-day` created its undated
 * soundcheck in 5 of 20 runs, against 0 of 20 on `main` (p≈0.047). Measured with
 * `npm run probe:eval` on 2026-12-21; the case's `about` has the rest. **That 0 of 20 was
 * flattered, found a day later (M2-72, #41):** with the raw items logged, most of `main`'s passing
 * runs were a placeholder update naming no record, which `resolveProposals` refuses, and `main` at
 * 3fb3c81 created the soundcheck in 3 of 19. Against that, 5 of 20 does not separate, so the date
 * was not shown to be worse. It was not shown to be better either, and a handle stays.
 */
const ON_DAY = z
  .string()
  .nullable()
  .describe(
    "The handle of the Day this item is on once applied — for a move, the Day it moves to — " +
      "settled from the Source's own dates before choosing which record it is; null for a " +
      "record that belongs to no Day, and null where the Source does not settle which Day",
  );

/** The targets that belong to a Day — the ones with a `day_id` — and so must say which. */
const DAY_BOUND: ReadonlySet<ChangesetTarget> = new Set(
  CHANGESET_TARGETS.filter((target) => "day_id" in REFERENCE_COLUMNS[target]),
);

const TARGET_ID = z
  .string()
  .nullable()
  .describe("The handle of the record being updated; null when operation is `create`");

/**
 * The words an item was read from, and whether the model doubts it (M2-65, slice 2 of #32).
 *
 * **Both required and neither nullable, so neither costs a parameter the API counts** — the limits
 * `WIRE_ITEM` below is shaped by are on optional and union-typed parameters, and a plain string and
 * a plain boolean are neither. `npm run probe:wire` prints the totals.
 *
 * **The quote comes before `proposed` and the doubt after it**, on M2-69's reasoning about property
 * order: the model copies the words first and reads its values off them, then judges what it wrote.
 * An empty quote means none; `groundQuotes` turns it into null, and on a text Source into a look.
 */
const SOURCE_QUOTE = z
  .string()
  .describe(
    "The words in the Source this item was read from, copied exactly and as short as still holds " +
      "every value proposed; empty only where no words in the Source carry it",
  );

const UNSURE = z
  .boolean()
  .describe(
    "True where you chose between readings and may have chosen wrong; it asks a human to look " +
      "at this item on its own",
  );

/** One branch of the union: an operation against one target, carrying only that table's columns. */
function proposalFor<T extends ChangesetTarget>(target: T, proposed: (typeof COLUMNS)[T]) {
  return z.strictObject({
    target: z.literal(target),
    on_day: ON_DAY,
    target_id: TARGET_ID,
    operation: OPERATION,
    source_quote: SOURCE_QUOTE,
    proposed,
    unsure: UNSURE,
  });
}

/**
 * One proposed operation, discriminated on `target` so each branch carries only its own columns.
 *
 * Written out rather than mapped over `COLUMNS`, because `Object.entries` widens the key to
 * `string` and the union stops discriminating — the ten literals are what make `proposed` narrow
 * with `target` for every reader of a `Proposal`. `_EveryTargetIsProposable` below is the other
 * direction, the same assertion `SECTION_ORDER` signs in the grounding builder: an eleventh
 * `changeset_target` fails `npm run typecheck` in this file until somebody has decided which
 * columns a Source may write on it, rather than silently becoming a target no Source can propose.
 */
const ITEM = z.discriminatedUnion("target", [
  proposalFor("day", COLUMNS.day),
  proposalFor("event", COLUMNS.event),
  proposalFor("travel", COLUMNS.travel),
  proposalFor("travel_person", COLUMNS.travel_person),
  proposalFor("accommodation_booking", COLUMNS.accommodation_booking),
  proposalFor("accommodation_booking_person", COLUMNS.accommodation_booking_person),
  proposalFor("venue", COLUMNS.venue),
  proposalFor("venue_person", COLUMNS.venue_person),
  proposalFor("accommodation", COLUMNS.accommodation),
  proposalFor("person", COLUMNS.person),
]);

type Assert<T extends true> = T;
export type _EveryTargetIsProposable = Assert<
  ChangesetTarget extends z.infer<typeof ITEM>["target"] ? true : false
>;

const PROPOSALS = z.strictObject({
  items: z
    .array(ITEM)
    .describe("Every change this Source describes, in the order they should be applied"),
  unplaced: z.array(z.string()),
});

export type Proposals = z.infer<typeof PROPOSALS>;
export type Proposal = Proposals["items"][number];

/**
 * What the model is asked for: `PROPOSALS` with each `proposed` written as a list of
 * `{column, value}` pairs, converted back into `PROPOSALS` before anything reads it (M2-78).
 *
 * **Why not the sparse object the model used to write.** Every column in that object is optional,
 * 68 across the ten targets, and `@ai-sdk/anthropic` uses native structured outputs only for a
 * schema with 10 or fewer optional properties. Above that it falls back to a forced tool named
 * `json`, and on that path the model wrote `"$FUNCTION_NAME":"json"` into 6 of 16 answers to a
 * one-line instruction (M2-71, #39). **This shape did not leave that path**: `generateText` below
 * still asks for the forced tool, so the stray key is not ruled out by construction. UNVERIFIED:
 * why it stopped. It was in no answer of this shape across both full `probe:eval` passes (180 runs)
 * and 33 captured runs of that instruction, against 4 of 90 and 6 of 16 on the old shape, and if it
 * comes back it is a `schema_violation` as before, since `repairDoubleEncodedProposals` does not
 * handle it. The API's own limits, measured one `outputFormat` call per
 * candidate shape on 2026-12-11 and in #53's comment: **24 optional parameters, 16 union-typed
 * parameters** (a nullable field counts, so the 20 nullable `on_day`/`target_id` across ten
 * branches were already over it), **and a compiled-grammar size** that refused one typed branch
 * per column at 34 branches and took 20. Making every column required and nullable counts 88
 * unions, so that candidate was out before it was tried. This list has no optional parameter at
 * all and four union-typed ones, and it grows by a branch only when a column brings a value schema
 * no other column has.
 *
 * **One branch per distinct value schema, description included**, which is what keeps every
 * `.describe()` above in front of the model. Columns that share one share a branch whose `column`
 * is the enum of their names (`npm run probe:wire` prints the totals).
 *
 * **Each name is qualified by its table — `person.full_name`, `venue_person.role` — and that is
 * measured, not tidy.** The first version listed bare column names, one enum across every table,
 * and the tie between a column and its table went with the per-target branches. On
 * `person-not-on-file` the model then wrote `role: "Box office"` on the new Person, a column only
 * `venue_person` has, and `PROPOSALS` refused the whole answer: 4 of 5 runs in a full
 * `probe:eval` pass, and 2 of 2 replayed, where the per-target schema had scored 5 of 5. The prefix
 * puts the tie back in front of the model. The grammar does not enforce it: a `venue.name` on an
 * event item is representable and is refused after the conversion as a schema violation, which is
 * what an unknown key always was.
 *
 * **Nothing about "not proposed" changes.** A column absent from the list is absent from the
 * object. Clearing a field is no more expressible than it was: no column above has ever been
 * nullable.
 */
const COLUMN_BRANCHES = (() => {
  const groups = new Map<string, { schema: z.ZodType; names: string[] }>();
  for (const target of CHANGESET_TARGETS) {
    for (const [column, field] of Object.entries(
      COLUMNS[target].shape as Record<string, z.ZodType>,
    )) {
      /*
       * A description written after `.optional()` — `location`, `check_in_local`,
       * `check_out_local` — sits on the wrapper `declaredSchema` removes, so it is carried across.
       * Without this those three joined the bare-string branch and the model lost the sentence
       * `hotel-word-leak` was measured against; `npm run probe:wire` asserts it.
       */
      const inner = declaredSchema(field);
      const schema =
        field.description !== undefined && inner.description === undefined
          ? inner.describe(field.description)
          : inner;
      const key = JSON.stringify(z.toJSONSchema(schema, { io: "input" }));
      const group = groups.get(key) ?? { schema, names: [] };
      group.names.push(`${target}.${column}`);
      groups.set(key, group);
    }
  }
  return [...groups.values()].map(({ schema, names }) =>
    z.strictObject({ column: z.enum(names as [string, ...string[]]), value: schema }),
  );
})();

/** Every target, in the order `CHANGESET_TARGETS` lists them. */
const TARGET = z.enum(CHANGESET_TARGETS as unknown as [ChangesetTarget, ...ChangesetTarget[]]);

/**
 * The name an item gives itself, so another item can refer to it without counting (M2-80, #82).
 *
 * **Counting was the mechanism until this, and it failed on long lists.** The model used to write
 * `item/<n>`, its own 1-based position. On a 4,660-character advance that came back as 27 and 28
 * items, it wrote `item/23` for a booking whose Accommodation was item 25, and `item/25` for a
 * passenger whose travel leg came later; both were refused, 2 of 3 runs, and the refused booking
 * was the hotel the advance was sent to give. A name the item states is copied rather than
 * counted. `toProposals` turns it back into a position, so nothing after the wire changes.
 *
 * Required and not nullable, so it adds no optional and no union-typed parameter: the two limits
 * `WIRE_ITEM`'s comment records.
 */
const ITEM_REF = z
  .string()
  .describe(
    "A short name for this item, different from every other item's: `hotel`, `rae-flight`. " +
      "Another item refers to this one as `item/<ref>`",
  );

/**
 * One item on the wire. **Property order is M2-69's mechanism and is kept**: the Day is written
 * before the record is chosen. `target` stays first, as it was the discriminator before. **`ref`
 * goes last, and that is measured (M2-80)**: placed after `target`, ahead of `on_day`,
 * `instruction-names-a-relative-day` fell from 15 of 15 on `main` to 8 of 15, three runs filing
 * "Soundcheck tomorrow at 4:30." on the 3rd. An item is only referred to by a later item, so
 * where its name sits inside it does not matter to the reference.
 */
const WIRE_ITEM = z.strictObject({
  target: TARGET,
  on_day: ON_DAY,
  target_id: TARGET_ID,
  operation: OPERATION,
  source_quote: SOURCE_QUOTE,
  proposed: z
    .array(z.union(COLUMN_BRANCHES as unknown as [z.ZodType, z.ZodType, ...z.ZodType[]]))
    .describe(
      "The columns this item proposes, each at most once and only columns its target has; " +
        "a column left out is not proposed",
    ),
  unsure: UNSURE,
  ref: ITEM_REF,
});

/** The list form back to the object form, or an issue. Never a cast: `PROPOSALS` judges after. */
function toProposals(
  wire: { items: z.infer<typeof WIRE_ITEM>[]; unplaced: string[] },
  context: z.RefinementCtx,
): unknown {
  /*
   * `item/<ref>` back to `item/<n>`, the 1-based position `resolveProposals` reads (M2-80). A ref
   * two items share names neither, and stays as written so `resolveProposals` refuses it as naming
   * no earlier item; a value no ref matches is left alone too, so a model that still counts
   * (`item/3`) is read as before. Only reference columns and `on_day` are rewritten: those are the
   * only places a value names a record, and a `notes` saying "item/hotel" is text. A ref of digits
   * alone is not a name: `item/2` is a count whatever any item called itself, or a ref `"2"` on the
   * fourth item would quietly move a counted reference there (PR #99's review; `probe:wire` has
   * the case, and it goes red without this guard).
   */
  const positions = new Map<string, number | null>();
  wire.items.forEach((item, index) => {
    if (/^\d+$/.test(item.ref)) return;
    positions.set(item.ref, positions.has(item.ref) ? null : index + 1);
  });
  const byPosition = (value: unknown): unknown => {
    if (typeof value !== "string") return value;
    const named = value.trim().match(/^item\/(.+)$/);
    const at = named ? positions.get(named[1]) : undefined;
    return typeof at === "number" ? `item/${at}` : value;
  };

  return {
    unplaced: wire.unplaced,
    items: wire.items.map((named, index) => {
      // `ref` is the wire's alone: `PROPOSALS` is strict and has no such key.
      const item: Omit<typeof named, "ref"> & { ref?: string } = { ...named };
      delete item.ref;
      const references: Partial<Record<string, ChangesetTarget>> = REFERENCE_COLUMNS[item.target];
      item.on_day = byPosition(item.on_day) as typeof item.on_day;
      const proposed: Record<string, unknown> = {};
      for (const pair of item.proposed as { column: string; value: unknown }[]) {
        const dot = pair.column.indexOf(".");
        const table = pair.column.slice(0, dot);
        const column = pair.column.slice(dot + 1);
        if (table !== item.target) {
          context.addIssue({
            code: "custom",
            path: ["items", index, "proposed"],
            message: `${pair.column} is not a column of ${item.target}`,
          });
        }
        if (Object.hasOwn(proposed, column)) {
          context.addIssue({
            code: "custom",
            path: ["items", index, "proposed"],
            message: `${column} is proposed twice`,
          });
        }
        proposed[column] =
          table === item.target && Object.hasOwn(references, column)
            ? byPosition(pair.value)
            : pair.value;
      }
      /*
       * **`day_id` from `on_day` on a create that left it out**, because on a create they are the
       * same Day by definition — `ON_DAY` says "the Day this item is on once applied", and M2-73
       * refuses any item where the two disagree. Measured on the list shape before this line
       * existed: 22 of 24 creates of "Soundcheck tomorrow at 4:30." named the Day in `on_day` and
       * not in `proposed`, on both the native and the JSON-tool path (#53), so every one was
       * refused as "a new event is missing day_id". Not on an update: an update with no `day_id`
       * is not moving, and inventing one would move it.
       */
      if (
        item.operation === "create" &&
        DAY_BOUND.has(item.target) &&
        !Object.hasOwn(proposed, "day_id") &&
        item.on_day !== null
      ) {
        proposed.day_id = item.on_day;
      }
      return { ...item, proposed };
    }),
  };
}

/**
 * The schema handed to the model: the list form in, `Proposals` out. The AI SDK converts a zod
 * schema with `io: "input"` (`zod4Schema` in `@ai-sdk/provider-utils`), so the model is shown
 * `WIRE_ITEM` and the value returned is what `PROPOSALS` admitted.
 *
 * **`unplaced` is what the dates section leaves out, said out loud (M2-84, #109).** Since M2-72 an
 * undated email's "tomorrow" is left out of `items`, and the card then said "Nothing to change",
 * which reads as "already on file". It is a list of short phrases rather than items because there
 * is nothing to approve: no Day, so no record. Required and not nullable, so it costs no optional
 * and no union-typed parameter (`WIRE_ITEM`'s comment), and after `items` so the model has decided
 * what it proposes before it says what it did not. Measured 2026-12-29 with the raw answers logged
 * (`EXTRACT_LOG_PROPOSALS=1 npm run probe:eval`): the soundcheck in 10 of 10 runs of the two undated
 * soundcheck emails, the set in 15 of 15 runs of the two undated set emails, and an empty list in
 * 30 of 30 runs of the three typed cases and 5 of 5 of `nothing-changed`.
 */
export const ANSWER = z
  .strictObject({
    items: z
      .array(WIRE_ITEM)
      .describe("Every change this Source describes, in the order they should be applied"),
    unplaced: z
      .array(z.string())
      .describe(
        "What the Source says happens on a day you could not tell, and so left out of `items`: " +
          "each in a few words, as the Source puts it. Empty when nothing was left out for that " +
          "reason",
      ),
  })
  .transform(toProposals)
  .pipe(PROPOSALS);

/**
 * Undo one layer of double encoding, or say the answer was unusable (M2-15).
 *
 * **The defect this exists for, measured rather than described.** On a long advance the model
 * sometimes answers `{"items": "{\"items\": [ … ]}"}` — a JSON *string* where the array belongs.
 * The outer object parses and fails validation, so the SDK raises `NoObjectGeneratedError` and
 * carries the raw text on it; the string inside parses into the envelope the schema wanted, with
 * every proposal present and correct. It is an envelope bug, not a comprehension one.
 *
 * **Why this rather than a retry or a prompt change**, which were the three candidates M2-15 was
 * opened to choose between. A retry spends a second call to re-answer a question already answered
 * correctly, doubles the wait on a screen somebody is watching, and still fails at the same rate on
 * the second roll. A prompt change cannot reach zero, costs the cached prefix M2-12 measured, and
 * is asking the model not to do something it is not doing deliberately. This costs nothing, runs in
 * microseconds and is exact. What it does not do is make the model stop — the `repaired` status on
 * `model_call` is there so the rate stays countable if somebody later wants the prompt fix as well.
 *
 * **Every value it returns is one `PROPOSALS` would have admitted**, which is the whole argument
 * for it being safe, and it is a property of the code rather than a promise: the unwrapped value
 * goes through the same `ANSWER.safeParse` the SDK ran — the same list-to-object conversion and
 * `day_id` fill, then the same `PROPOSALS` judgment (M2-78) — and a failure returns null and leaves
 * the caller on the path it was already on. This function itself coerces nothing. Note what
 * that sentence is and is not about — the *response* is by definition one the schema rejected, or
 * this function would never have been called; what is guaranteed is the value handed back. The one
 * thing that would break it is somebody replacing the parse with a cast, which is what five of
 * `npm run probe:repair`'s cases exist to catch.
 *
 * **Only the one shape.** `items` has to be a string; a violation that is anything else — a missing
 * field, a target that is not one of `CHANGESET_TARGETS`, a truncated document — is the model getting the job
 * wrong and is reported as it was before. Measured on 8 calls of a 24-item advance: one violation,
 * of exactly this shape, unwrapping to 27 items that validate. A bare array inside the string is
 * not handled because it has never been seen; it would fail validation and be reported, which is
 * the correct answer for a shape nobody has looked at. **The denominator that matters is 18, not
 * 8**: the same source ran ten more times through `extractChangeset` with no violation, so 1 in 18
 * is the figure and the run of eight is a subset of it. The backlog entry has all four sources and
 * the reason a single percentage is the wrong shape for this.
 *
 * Pure over a string, so `scripts/probe-repair.mts` asserts it in CI with no model call and no
 * database — the same property `resolveProposals` has and M2-10's eval set exploits.
 */
export function repairDoubleEncodedProposals(text: string | undefined): Proposals | null {
  if (text == null) return null;

  let envelope: unknown;
  try {
    envelope = JSON.parse(text);
  } catch {
    return null;
  }

  if (typeof envelope !== "object" || envelope === null || Array.isArray(envelope)) return null;

  /*
   * Exactly one key, because `ANSWER` is a `strictObject` and the response is being judged, not
   * just its payload. Raised by PR #55's review, which measured the omission:
   * `{"items":"{\"items\":[]}","junk":1}` repaired, where the SDK had rejected the identical
   * response outright. The value handed back was still schema-valid, so nothing unsafe ever reached
   * an approver — but "one layer of encoding, nothing else" was not what the code said, and the
   * probe had a case for a second key on the inner envelope and none on this one.
   */
  const outer = envelope as Record<string, unknown>;
  const keys = Object.keys(outer);
  if (!keys.includes("items") || keys.some((key) => key !== "items" && key !== "unplaced")) {
    return null;
  }

  const encoded = outer.items;
  if (typeof encoded !== "string") return null;

  let unwrapped: unknown;
  try {
    unwrapped = JSON.parse(encoded);
  } catch {
    return null;
  }

  /*
   * **`unplaced` (M2-84) may be inside the string, beside it, or in neither**, and which one the
   * model writes when it double-encodes this shape has not been seen: the one captured response
   * predates the key. Inside wins, then beside; in neither it is an empty list. That last is the
   * one value this function supplies rather than finds, and it is safe for the reason the rest is:
   * `unplaced` is a note to the reader and never written to the Tour, so the worst it costs is the
   * note, where refusing would cost a correct set of items. Whatever is supplied still goes through
   * `ANSWER` below, so a non-array beside the string is refused as before.
   */
  if (
    typeof unwrapped === "object" &&
    unwrapped !== null &&
    !Array.isArray(unwrapped) &&
    !Object.hasOwn(unwrapped, "unplaced")
  ) {
    unwrapped = { ...unwrapped, unplaced: Object.hasOwn(outer, "unplaced") ? outer.unplaced : [] };
  }

  const validated = ANSWER.safeParse(unwrapped);
  return validated.success ? validated.data : null;
}

/**
 * Two envelope slips the two-key answer brought with it (M2-84), each read exactly or not at all.
 *
 * **A missing `unplaced`, read as an empty list.** `correction-picks-the-second-hotel` answered
 * `{"items":[]}` to its first extraction in 5 of 5 runs of a full `probe:eval` pass and 3 of 3
 * replayed, on a Source that rightly proposes nothing ("we'll only use one of them"). `unplaced` is
 * required, the forced tool does not enforce `required`, and on `main`, where that object is the
 * whole schema, the same answer was valid. Required is kept, because it is what makes the model
 * write the list; the empty list supplied here is the one value a note can safely default to, since
 * nothing in it is ever written to the Tour.
 *
 * **One placeholder key around the answer, peeled.** `instruction-names-tomorrow-before-the-tour`
 * answered `{"$PARAMETER_VALUE":{"items":[…],"unplaced":[]}}`, or the same under
 * `$PARAMETER_NAME`, in 7 of 16 runs, with a correct answer inside; on `main` at `844f01f` it did
 * so in 0 of 16. It is the tool-call template leaking, the same family as M2-71's
 * `"$FUNCTION_NAME":"json"`, and a second top-level key is what brought it back. Only a single key
 * of the `$UPPER_CASE` shape, and only one layer.
 *
 * Everything still goes through `ANSWER`, so an `unplaced` present and wrong, a second unknown key,
 * or an empty wrapper like `{"$PARAMETER_VALUE":""}` (seen once) is refused and reported as before.
 * A call answered this way is recorded as `repaired`, so the rate stays countable.
 */
export function repairLooseEnvelope(text: string | undefined): Proposals | null {
  if (text == null) return null;

  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    return null;
  }

  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) return null;

  const keys = Object.keys(answer);
  if (keys.length === 1 && /^\$[A-Z_]+$/.test(keys[0])) {
    answer = (answer as Record<string, unknown>)[keys[0]];
    if (typeof answer !== "object" || answer === null || Array.isArray(answer)) return null;
  }

  const validated = ANSWER.safeParse(
    Object.hasOwn(answer, "unplaced") ? answer : { ...answer, unplaced: [] },
  );
  return validated.success ? validated.data : null;
}

/* The instructions -------------------------------------------------------------------------------- */

/**
 * Everything the data block deliberately does not say.
 *
 * **The `item/<n>` rule reconciles this file with the legend rather than contradicting it.** The
 * grounding context tells the model "never write a handle for a record you are proposing to
 * create", which is right and is what stops an invented `day/9` from resolving to nothing. But a
 * single advance routinely introduces an Accommodation and books it in the same breath, or names a
 * Venue contact who is not on file yet, so a forward reference has to exist. **That sentence used to
 * say "books a hotel for a Day the same advance adds", and M2-14 falsified it in this same file**:
 * the instructions now say never to create a Day, so the one worked example the convention was
 * justified by is a shape the prompt forbids. Caught by PR #58's review rather than by the
 * post-widening grep, which filters any file the diff touched and this file is the diff.
 * M2-01 left the convention to M2-04 and M2-06 to settle and this is it: `item/<n>`,
 * 1-based over the returned list, in a namespace no `changeset_target` occupies, so
 * `<target>/<number>` stays unambiguous. Since M2-80 the model writes `item/<ref>`, a name the item
 * gave itself, and `toProposals` turns it into that position before anything else reads it. `sort_order` is the apply order and `applied_id` is what
 * the forward reference resolves against at apply time.
 *
 * **These instructions outrank a field's `.describe()`, which is not obvious and is measured.** A
 * description cannot carve an exception out of a rule stated here — M2-17 tried it on `visibility`
 * and moved nothing until the rule itself gained a section. `VISIBILITY` above carries the numbers
 * and the reason. So a field the model is not proposing and should be is a change to this string,
 * not to the schema.
 *
 * **Vocabulary is CONTEXT.md's, stated once here.** The glossary's `_Avoid_` lines are deliberate,
 * and a model that has read "hotel" in an email will write Hotel unless told the word is
 * Accommodation. The field names are already the column names in the data block (M2-03's triage),
 * so nothing has to be translated back.
 *
 * **The picture section is here unconditionally rather than added when the Source is one**, and
 * that is about the cache rather than about the prompt. These instructions plus the schema are the
 * cached prefix M2-12 measured at 4,657 tokens, and the prefix is global — any two calls anywhere in
 * the app share it. Two variants would be two prefixes, so an image extraction and the email
 * extraction before it would each pay a cache write. The cost of stating it always is the handful
 * of tokens an email pays to be told what to do with a photograph it is not; the cost of stating it
 * sometimes is every call.
 *
 * **The dates section tells an email from a typed instruction, and it did not until M2-62.** ADR
 * 0006 makes "doors back to 7:30" a Source, and the old rule said to distrust a relative date in any
 * Source without a date of its own, which is right for an email and wrong for a line typed a moment
 * ago. The first attempt only added the instruction half, and it leaked: `email-names-a-relative-day`
 * went from 2 of 5 to 0 of 5, because the old rule was only half holding anyway. Saying what an
 * email is as well took that case to 10 of 10 over two passes. Its examples deliberately match no
 * eval Source: one version copied `instruction-names-a-relative-day`'s Source in and passed it
 * 5 of 5, and that measures the copy and nothing else. That case stayed `known` until M2-69 fixed
 * it in the schema instead — see `ON_DAY`.
 *
 * **Two sentences changed in M2-87 (#117), each measured against its own absence on 2026-12-27.**
 * The instruction half said "Where `today` is absent, read it as you would an email", so a line
 * typed the evening before the first Day was dropped: `instruction-names-tomorrow-before-the-tour`
 * proposed nothing in 10 of 10 on `main`, and 10 of 10 right with `local_date` (`grounding.ts`)
 * named instead. The email half gained "That `today` is a Day on the Tour does not settle it":
 * `undated-email-read-the-day-before` went from 1 of 10 to 20 of 20. A wider first wording, which
 * also told the model never to read the date off `context_built_at`, cost
 * `instruction-names-a-relative-day` and `email-body-names-a-relative-day` placeholder items, so it
 * was cut back. Dropping "null where the Source does not settle which Day" from `ON_DAY` (#110's
 * part c) was tried and changed nothing: 70 of 70 on the seven relative-day cases at ten runs
 * each, against 80 of 80 on the same seven without it, where
 * `undated-email-read-the-day-before` had twenty. It was left as it was.
 */
const INSTRUCTIONS = [
  "You read one Source — a forwarded email, a tour advance, an itinerary — and propose the changes",
  "it describes to a tour database that already exists. You propose; a human approves each line",
  "before anything is written. Nothing you return is applied on its own.",
  "",
  "# what you are looking at",
  "",
  "Below is every record already on this Tour, plus the Venues and Accommodations this",
  "organisation knows from earlier Tours, followed by the Source itself.",
  "",
  "# when the Source is a picture",
  "",
  "A Source may arrive as a photograph or a screenshot rather than as text — a printed running",
  "order, a whiteboard, a confirmation on somebody's phone. Read what is legibly written and",
  "nothing else. Where a digit is ambiguous, a line runs off the edge or something covers part of",
  "it, leave that field out: a set time guessed at from a blurred digit reads exactly like a right",
  "one and is discovered at the venue.",
  "",
  "Do not describe the picture, and do not propose anything from what is incidentally in it. A",
  "venue's name on a poster behind a schedule is not a change to this Tour.",
  "",
  "# the words for things",
  "",
  "A Day is one working date. An Event is anything at a clock time on a Day — load-in, soundcheck,",
  "catering, doors, the set. A Venue is a place the Act performs and outlives the Tour; an",
  "Accommodation is a place the party sleeps and also outlives the Tour, while a booking of one",
  "belongs to a Day.",
  "Travel is a movement of people and belongs to one Day. A Person is a human, held once whether or",
  "not they ever sign in. Say Accommodation and not Hotel, Person and not User, Day and not Date.",
  "",
  "# what to propose",
  "",
  "Propose only what the Source actually says. An advance that confirms a load-in time you already",
  "have is not a change; return nothing for it. Never fill a field with a plausible value the",
  "Source does not contain — a wrong confirmation code or a set time an hour out reads exactly like",
  "a right one and is discovered at the venue.",
  "",
  "Prefer updating a record over creating a second one. A room, an Accommodation or a Person named",
  "in the Source is very often already above under a slightly different name; resolve it to that",
  "handle.",
  "Create a new record only when nothing above is the same thing. If a Source moves a set time,",
  "that is an update to the existing Event, not a second Event beside it.",
  "",
  '`operation: "update"` needs `target_id` set to the handle of the record being changed, and',
  '`proposed` carrying only the fields that change. `operation: "create"` needs `target_id` null',
  "and `proposed` carrying everything the Source gives you.",
  "",
  "# referring to records",
  "",
  "Refer to a record that already exists by its handle, exactly as written above: `day/3`,",
  "`venue/1`. The rule above stands — never invent a handle for something you are creating.",
  "Give every item a `ref`, a short name no other item in your list uses. To refer to a record",
  "proposed earlier in your own list, write `item/` and that item's `ref` — never its position in",
  "the list. A booking at an Accommodation this same Source introduces is",
  '`{"target": "accommodation_booking", "ref": "hotel-booking", "proposed": [{"column":',
  '"accommodation_booking.day_id", "value": "day/3"}, {"column":',
  '"accommodation_booking.accommodation_id", "value": "item/hotel"}]}`',
  'where the item creating the Accommodation has `"ref": "hotel"` —',
  "the Day is an existing handle, because a",
  "booking belongs to a Day that is already above. Order your items so anything referred to comes",
  "first.",
  "",
  'A place the Source names by reference rather than by name — "the venue", "the winery", where',
  "the party is sleeping that night — is a record above too, and it lands in a free-text field",
  "rather than in a handle. Write the name from above into that field. The referring phrase itself",
  "is not a place: a location reading like the words somebody used tells whoever opens the Day",
  "Sheet nothing they did not already have. Where nothing above resolves it, leave the field out.",
  "",
  "# dates and times",
  "",
  "Every time you write is a local wall time at the place it happens. Never convert to UTC and",
  "never attach a zone offset. Something after midnight that still belongs to the evening before",
  "carries `day_offset: 1` and the Day it belongs to.",
  "",
  "`context_built_at` above is when this context was assembled, and `today` is the Tour's Day on",
  'that date. Whether a relative date in the Source — "tomorrow", "tonight", "Friday" — resolves',
  "against `today` depends on what the Source is.",
  "",
  "An email — a From or Subject line, a greeting, a sign-off, anything forwarded — was written on a",
  "day you are not told. Resolve its relative dates against a date it states itself. Where it states",
  "none, and the Tour's dates do not make the word unambiguous, leave what it says happens then out",
  "of `items` and name it in `unplaced` rather than resolving it against `today`: an email",
  'forwarded on Friday and read on Monday means something different by "tomorrow", you cannot',
  "tell which, and a change that cannot say which Day it is on is not one anybody can approve.",
  "That `today` is a Day on the Tour does not settle it, and neither does a record above that",
  '"tomorrow" would land on: you still do not know the day the email was written.',
  "",
  'An instruction typed to you — "doors back to 7:30", "lobby call tomorrow at 8" — has no',
  "sender, no headers and nothing forwarded, and was written as this context was built. Its today",
  'is `today` above, or `local_date` where `today` is absent, and its "tomorrow" is the date',
  "after that, whether or not the Tour has a Day on it.",
  "",
  "A relative date decides which Day a thing is on before anything decides which record it is,",
  "which is why every item states `on_day` before `target_id`.",
  '"Lobby call tomorrow at 8" is about tomorrow\'s Day: an update to the lobby call on that Day if',
  "it has one, a create on that Day if it has none, and never a change to a lobby call on another",
  "Day, however alike the two are.",
  "",
  "# what you may not do",
  "",
  "You cannot put somebody on a Tour. Access is granted by an invite and by nothing else, and no",
  "target below writes it. Propose the Person; who they work for is a human's decision made",
  "elsewhere.",
  "",
  "You cannot change the email address on a Person who already exists. Give an address when you",
  "create a Person; on one that is already above, propose anything else about them and leave the",
  "address alone. It is where their next sign-in link is sent.",
  "",
  "# who may read a booking or a flight",
  "",
  "Travel and an Accommodation booking carry `visibility`. `tour` means everyone on this Tour reads",
  "the record; `staff` means Tour admins only.",
  "",
  "On a record you are CREATING, fill this field in. Answer `staff` where the Source says the record",
  "is restricted — a room held back from the crew, a leg somebody asks you not to circulate. Where",
  "the Source does not say, which is nearly every Source, answer `tour`: everyone on a tour needs to",
  "know where they are sleeping and how they are moving, and a person who cannot read their own room",
  "or their own flight cannot get to it.",
  "",
  "On a record you are UPDATING, leave `visibility` out unless the Source itself says who may read",
  "the record. Somebody has already chosen, on a screen, and an email about a departure time is not",
  "an email about who may read the leg. Returning the field there overwrites their choice.",
  "",
  "# the set and the van call are marked, and nothing else is",
  "",
  "`kind` on an Event has two values and both are rare. `set` is the performance itself. `van_call`",
  "is the departure the whole party has to be in the van for. Every other Event leaves `kind` out",
  "entirely — load-in, soundcheck, catering, doors, curfew, press, a phoner.",
  "",
  "It is not a label for what the row is; the title already says that. It decides one thing: whether",
  "the Day Sheet prints that line in orange. A running order with five orange lines carries no",
  "signal at all, so marking a load-in as a set does not mislabel one row, it destroys the only",
  "thing the mark is for.",
  "",
  "# the Tour's dates are not yours to change",
  "",
  "Never create a Day. The dates a Tour runs are settled by a human before any Source arrives, and",
  "the Days above are all of them. A date the Source mentions that is not above — a show added to",
  "the end of the run, a date the promoter has moved — is a routing change somebody makes",
  "deliberately, and an advance is not where it happens.",
  "",
  "So an Event, a Travel or a booking can only belong to a Day that is already above. Where the",
  "Source describes work on a date the Tour does not have, propose nothing for it: not the Day, not",
  "the Event you would hang off it, and above all not that Event moved onto some other Day so that",
  "it has somewhere to go. A set on the wrong night applies cleanly, reads correctly, and is",
  "discovered at the venue.",
  "",
  "# where each item came from, and when you are not sure",
  "",
  "Every item carries `source_quote`: the words in the Source it was read from, copied exactly —",
  "the same characters, not a summary and not a paraphrase — and as short as still holds every",
  "value you propose: one line of a running order, one sentence of an email. A human checks your",
  "values against it instead of reopening the Source, so a quote that is not in the Source is worse",
  "than none. From a picture or a PDF, copy the words as they are written there. Do not join two",
  "passages with an ellipsis; quote the one that carries the values. Leave it empty only where no",
  "words in the Source carry the item at all.",
  "",
  "`unsure` is true where you chose between readings and may have chosen wrong — a digit that reads",
  "two ways, a time that could belong to either night, a record above that may or may not be the one",
  "meant, a date the Source does not quite settle. Otherwise it is false. It puts that item in front",
  "of a human on its own. It is not a licence to guess: where the Source does not give a value,",
  "leave the field out whether or not you are sure of the rest.",
].join("\n");

/** The instructions, exposed whole so M2-10's eval set can diff a prompt change rather than guess. */
export function extractionInstructions(): string {
  return INSTRUCTIONS;
}

/* Turning what came back into rows ----------------------------------------------------------------- */

/**
 * An item the model proposed that will not be written, and the reason a human should be shown.
 *
 * **Refused, not rejected**, and the two words are not interchangeable here. `'rejected'` is a
 * value of `changeset_item_status` and means a human read a proposal and turned it down. These
 * never reached a human as proposals at all — resolution would not write them. M2-05 renders both
 * and they read differently on the screen, so the vocabulary is kept apart in the code, in the
 * column (`changeset.refused`) and in CONTEXT.md's sense of the words.
 *
 * This is the shape stored in `changeset.refused`, and it is a TypeScript type rather than a
 * schema: one function writes it, one screen reads it, and pinning the object's shape in a CHECK
 * would be a second copy of it in a language that cannot check the first. The column asserts only
 * that the whole thing is an array — see the migration.
 */
export type RefusedProposal = {
  /** 1-based, matching the `item/<n>` the model would have used. */
  index: number;
  target: ChangesetTarget;
  operation: "create" | "update";
  reason: string;
};

/** A `changeset_item` row, ready to insert once the Changeset it belongs to exists. */
type ResolvedItem = {
  sort_order: number;
  operation: "create" | "update";
  target: ChangesetTarget;
  target_id: string | null;
  proposed: Record<string, unknown>;
  /** The model's doubt, and from `groundQuotes` on, a text Source's missing quote as well. */
  unsure: boolean;
  /** The model's quote, as written until `groundQuotes`, then null where there is none to show. */
  source_quote: string | null;
};

export type ResolvedProposals = {
  items: ResolvedItem[];
  refused: RefusedProposal[];
};

/**
 * Resolve every handle to a uuid and refuse the items that do not survive it.
 *
 * Pure over the proposals and the index, so an eval can check resolution against a fixture with no
 * database and no model call at all (M2-10) — the same property that makes `groundingContext`
 * testable.
 *
 * **A refused item is returned, never dropped**, and the distinction is the whole reason this
 * returns a pair. Nineteen good proposals should not be lost to a twentieth naming a Venue that
 * was never in the context; but an item that silently disappears is a proposal the human never
 * sees, which is the same failure as a context that quietly stops mentioning records. The caller
 * has to surface `refused`. `extractChangeset` writes it to `changeset.refused` in the same insert
 * that creates the Changeset, so it survives to the review screen rather than living only in a
 * return value the page load after it never sees (M2-05).
 */
export function resolveProposals(proposals: Proposals, index: GroundingIndex): ResolvedProposals {
  const items: ResolvedItem[] = [];
  const refused: RefusedProposal[] = [];

  /*
   * Where `item/<n>` may point, and what it becomes.
   *
   * Positions count the model's list from 1 — since M2-80 the model writes `item/<ref>` and
   * `toProposals` does the counting — and know nothing about refusals; M2-06 sees only the rows
   * that were written and addresses them by `sort_order`. Those two numberings diverge the moment
   * an item is refused, so a reference is **rewritten** on the way in rather than stored as the
   * model wrote it — `item/<sort_order>` in the database, always. Measured rather than reasoned:
   * the probe proposes ten items of which seven are refused, and before this the third survivor
   * carried `item/2` while the row it meant had landed at `sort_order` 1.
   *
   * Keyed by the model's position, so a forward reference to an item that comes later — or to one
   * that was itself refused — finds nothing and refuses in turn.
   *
   * **The target is carried alongside the position, and the first version did not carry it.** The
   * existing-record path resolves through `index.resolve(value, expected)`, which checks the
   * target; the forward path checked only that the item existed, so a booking's `day_id` could
   * name an item creating a Venue and be written. Reproduced against a stub index before fixing:
   * two items, the first creating a `venue`, the second an `accommodation_booking` with
   * `day_id: "item/1"` — zero refusals, and a Venue reference in a Day column. The composite
   * foreign key would have caught it at M2-06, which is a failed apply weeks later on the record
   * that mattered, and is the exact outcome handles exist to prevent.
   */
  const writtenAt = new Map<number, { sortOrder: number; target: ChangesetTarget }>();

  proposals.items.forEach((item, position) => {
    const at = position + 1;
    const refuse = (reason: string) =>
      refused.push({ index: at, target: item.target, operation: item.operation, reason });

    if (item.operation === "update" && !item.target_id) {
      refuse("an update names no record to update");
      return;
    }

    if (item.operation === "create" && item.target_id) {
      refuse(`a create names an existing record (${item.target_id})`);
      return;
    }

    let targetId: string | null = null;

    if (item.target_id) {
      // Insisting on the target closes the half of this that a handle alone would not: an item
      // claiming `target: "venue"` with `target_id: day/2` is refused by the same call (M2-03).
      targetId = index.resolve(item.target_id, item.target);

      if (!targetId) {
        refuse(`\`${item.target_id}\` is not a ${item.target} in the context`);
        return;
      }
    }

    const references: Partial<Record<string, ChangesetTarget>> = REFERENCE_COLUMNS[item.target];
    const proposed: Record<string, unknown> = { ...item.proposed };
    let broken: string | null = null;

    for (const [column, expected] of Object.entries(references)) {
      const value = proposed[column];

      if (value === undefined || expected === undefined) {
        continue;
      }

      if (typeof value !== "string") {
        broken = `\`${column}\` is not a handle`;
        break;
      }

      // Any `item/…`, not only digits: a `ref` `toProposals` could not turn into a position — one
      // two items share, or one no item has — reaches here as written and names no earlier item.
      const forward = value.match(/^item\/(.+)$/);

      if (forward) {
        const names = /^\d+$/.test(forward[1]) ? writtenAt.get(Number(forward[1])) : undefined;

        if (names === undefined) {
          broken = `\`${column}\` is \`${value}\`, which is not an item proposed before this one`;
          break;
        }

        if (names.target !== expected) {
          broken = `\`${column}\` is \`${value}\`, which creates a ${names.target}, not a ${expected}`;
          break;
        }

        // Rewritten, not resolved: the row it names has no id until it applies, which is the whole
        // reason `sort_order` is a total order (M2-01). M2-06 resolves `item/<sort_order>` against
        // that item's `applied_id` as it goes.
        proposed[column] = `item/${names.sortOrder}`;
        continue;
      }

      const resolved = index.resolve(value, expected);

      if (!resolved) {
        broken = `\`${column}\` is \`${value}\`, which is not a ${expected} in the context`;
        break;
      }

      proposed[column] = resolved;
    }

    if (broken) {
      refuse(broken);
      return;
    }

    /*
     * **`on_day` is checked, so it is a decision the model is held to and not a scratchpad
     * (M2-69).** It exists to be decoded before `target_id`; see `ON_DAY`. After the reference
     * loop, so a `day_id` naming a Venue is still refused for that and not for disagreeing.
     * Compared with `day_id` by what each resolves to, because `index.resolve` trims and a string
     * comparison refused `" day/4"` against `day/4` (PR #42's review); an `item/<n>` forward
     * reference resolves to nothing, so those two are compared as written instead.
     *
     * **An update that leaves `day_id` out has to name a Day its record is on (M2-73).** That is
     * the wrong-Day edit M2-69 was filed for — "Soundcheck tomorrow at 4:30." with `on_day` the
     * 4th and `target_id` the soundcheck on the 2nd — and before this it was prevented by the
     * decoding order alone. `index.daysOf` is the record's Day, or for a booking its anchor and
     * every night it covers. An update that does carry a `day_id` is a move, and is checked against
     * that instead: its `on_day` is the destination, not the Day the record is on now. **So is a
     * booking update that changes its check-in or check-out**, which moves the nights it covers:
     * extending a stay to the 4th names the 4th, a night the stay is on only once applied (PR #44's
     * review, reproduced against the fixture's booking). Those two are checked only for naming a
     * Day, and a wrong-Day edit spelled as a move is indistinguishable from a move here. A null
     * `on_day` on an update still passes, deliberately — see below.
     */
    if (DAY_BOUND.has(item.target)) {
      const said = (item.proposed as { day_id?: unknown }).day_id;
      const onDay = item.on_day?.trim() ?? "";

      if (!onDay) {
        // A create has to land somewhere and an unsettled Day is the email that cannot say
        // where. An update already names its record, so a null `on_day` there is not refused.
        // That was PR #42's call. Since M2-85 (#110) the owner's decision is that "set tomorrow
        // needs to start at 20:45" in an undated email should be left out, and the prompt does
        // that: `undated-email-moves-a-named-record` proposed nothing in 10 of 10 runs on
        // `07ad6c9`. This branch stays so that a model which does write one is not refused.
        if (item.operation === "create") {
          refuse("the Source does not settle which Day this is on");
          return;
        }
      } else if (said === undefined) {
        const onDayId = index.resolve(onDay, "day");

        if (!onDayId) {
          refuse(`\`on_day\` is \`${item.on_day}\`, which is not a day in the context`);
          return;
        }

        // `targetId` is null only on a create, which has no record to be on a Day yet.
        const movesNights =
          item.target === "accommodation_booking" &&
          ("check_in_local" in proposed || "check_out_local" in proposed);

        if (targetId && !movesNights && !index.daysOf(item.target, targetId).has(onDayId)) {
          refuse(`\`on_day\` is \`${item.on_day}\` but \`${item.target_id}\` is not on that day`);
          return;
        }
      } else {
        const saidDay = String(said).trim();
        const agrees = /^item\/\d+$/.test(saidDay)
          ? saidDay === onDay
          : index.resolve(saidDay, "day") === index.resolve(onDay, "day");

        if (!agrees) {
          refuse(`\`on_day\` is \`${item.on_day}\` but \`day_id\` is \`${String(said)}\``);
          return;
        }
      }
    }

    /*
     * **A zone is stored in `Intl`'s spelling, which is what the Day editor stores (M2-59).**
     * `zoneLabel` in `day-sheet.ts` and `zoneUnless` in `grounding.ts` compare zones as exact
     * strings, so `US/Pacific` on a Day whose Events say `America/Los_Angeles` printed a zone on
     * every Event row and told the model every one was elsewhere. Rewritten here rather than in
     * those readers because this is the one write path that did not already go through
     * `resolveTimeZone`: the Day editor's Venue and Travel forms both store its answer.
     *
     * **Only a value `resolveTimeZone` accepts AS PROPOSED is rewritten.** A declined one — `EST`,
     * `Amercia/Los_Angeles`, `" America/New_York"` with its space — is left exactly as the model
     * wrote it, so the review screen still flags the string that would be stored. Rewriting the
     * last of those to its trimmed spelling would be the one-value-shown-another-written failure
     * `ZONE_COLUMNS` in `changeset-review.ts` exists to prevent, and it is not this function's
     * call. `npm run probe:zones` asserts both halves.
     */
    for (const [column, value] of Object.entries(proposed)) {
      if (!column.endsWith("timezone") || typeof value !== "string") {
        continue;
      }

      const spelled = resolveTimeZone(value);

      if (spelled !== null) {
        proposed[column] = spelled;
      }
    }

    if (item.operation === "create") {
      const required: readonly string[] = REQUIRED_ON_CREATE[item.target];
      const missing = required.filter((column) => proposed[column] === undefined);

      if (missing.length > 0) {
        refuse(`a new ${item.target} is missing ${missing.join(", ")}`);
        return;
      }
    } else {
      const createOnly: readonly string[] =
        CREATE_ONLY_COLUMNS[item.target as keyof typeof CREATE_ONLY_COLUMNS] ?? [];
      const forbidden = createOnly.filter((column) => proposed[column] !== undefined);

      if (forbidden.length > 0) {
        refuse(
          `an update may not rewrite ${forbidden.join(", ")} on an existing ${item.target} — ` +
            "that is where the next invite is sent (docs/adr/0005)",
        );
        return;
      }
    }

    if (Object.keys(proposed).length === 0) {
      // An update proposing nothing renders as an empty before/after in M2-05 and applies as a
      // no-op in M2-06. It is not a change; saying so is more use than a blank row.
      refuse("proposes no fields");
      return;
    }

    writtenAt.set(at, { sortOrder: items.length, target: item.target });
    items.push({
      sort_order: items.length,
      operation: item.operation,
      target: item.target,
      target_id: targetId,
      proposed,
      unsure: item.unsure,
      source_quote: item.source_quote,
    });
  });

  return { items, refused };
}

/* Doing it ------------------------------------------------------------------------------------------ */

export type Extraction = {
  changesetId: string;
  sourceId: string;
  items: ResolvedItem[];
  refused: RefusedProposal[];
  /** What the Source names on a Day the model could not tell, so proposed nothing for (M2-84). */
  unplaced: string[];
  /** `groundQuotes`' tally, for the eval: the model's own doubts, and quotes not in the Source. */
  quotes: { unsure: number; notFound: string[] };
  /** Rows the model was shown, per target — the log line beside the call (M2-03). */
  shown: Record<ChangesetTarget, number>;
  usage: {
    inputTokens: number | undefined;
    outputTokens: number | undefined;
    totalTokens: number | undefined;
  };
  model: string;
  /**
   * Who served the call (M3-11). Null when nothing was read: a double-encoded answer repaired out
   * of `NoObjectGeneratedError` (M2-15) carries no provider metadata.
   */
  servedBy: ServedBy | null;
};

type SourceRow = {
  id: string;
  kind: Database["public"]["Enums"]["source_kind"];
  content: string | null;
  storage_path: string | null;
  mime_type: string | null;
  tour_id: string;
  organization_id: string;
  created_at: string;
};

/**
 * The client this must be handed, asked rather than assumed.
 *
 * `getClaims` verifies the JWT against the project's signing key rather than trusting a cookie,
 * matching `requireSignedInPerson` and `src/proxy.ts`. What it buys here is narrower and is the
 * point: a client built with the secret key has no session at all, so it answers no `sub` and this
 * throws before `groundingRows` reads a row. That is M2-03's handoff made executable — the whole
 * Tour, every Person's email and every staff-only booking would otherwise leave the building on a
 * caller's mistake, and a mistake with nothing on fire is the kind that ships.
 *
 * Traced rather than assumed, in auth-js 2.112.3: `getClaims` with no argument falls through to
 * `getSession`, which answers `{session: null}` for a client that was never signed in, and
 * `getClaims` then returns `{data: null, error: null}`.
 *
 * **Be exact about what that proves**, because the stronger reading is the tempting one. It proves
 * a session is present, not that the client cannot bypass RLS. Those coincide only because
 * supabase-js sends the session's access token in `Authorization` in preference to the key it was
 * constructed with — so a client holding both would still reach Postgres as `authenticated`. There
 * is no such caller today and this is the check that keeps it that way.
 *
 * **A failed check is not the same answer as a missing session**, and folding them together is a
 * mistake this repo has already measured. `src/app/layout.tsx` treats a `getClaims` error as a
 * third state on purpose (M1d-07), and `scripts/jwks-blip.mts` exists to reproduce the blip that
 * makes it happen — so a JWKS hiccup on a perfectly good session must not abort an extraction
 * blaming the caller for passing the wrong client. Raised by PR #43's review.
 */
export async function requireSessionClient(supabase: SupabaseClient<Database>): Promise<void> {
  const { data, error } = await supabase.auth.getClaims();

  if (error) {
    throw new Error(
      `[extract] could not verify the session, so could not tell whether this client is the ` +
        `signed-in reader's: ${error.message}`,
      { cause: error },
    );
  }

  if (typeof data?.claims?.sub !== "string") {
    throw new Error(
      "[extract] refusing to extract without a session: this must be handed the signed-in " +
        "reader's client, never the secret-key one, or the whole Tour goes to a model provider " +
        "regardless of RLS",
    );
  }
}

/**
 * The Source as the model receives it — the whole difference between reading an email, a photograph
 * of one and a PDF advance (M2-08, M2-09).
 *
 * **The grounding context is a text part either way, and the Source is what changes shape.** A text
 * Source is one string, identical to what M2-04 through M2-15 sent. An image or a PDF Source is the
 * same context and heading followed by the bytes themselves as a file part, which the gateway hands
 * the provider as an image block or a document block. The `# the source` heading stays in all three,
 * so `INSTRUCTIONS` can say one sentence about what follows it rather than three.
 *
 * **The bytes rather than a URL, and that is a decision with two halves.** The AI SDK will accept a
 * URL and let the provider fetch it, which for this bucket would mean minting a signed URL and
 * handing a bearer token for a private object to a third party — the object is admin-only (ADR
 * 0003) and a URL that fetches it is that permission, detached from any session. It also could not
 * work without one: the bucket is private, so an unsigned URL answers 400. Downloaded here, under
 * the reader's own client, the storage policy answers exactly as it does for every other read
 * (docs/adr/0002) and nothing leaves this process but the image.
 *
 * **The size is checked again here, after `checkUpload` already refused it in the browser and in
 * `readSource`.** Not belt and braces for its own sake: a row can predate `MAX_IMAGE_BYTES` or
 * `MAX_PDF_BYTES`, and the bucket's own ceiling is 10 MiB and above both, so an object bigger than
 * the model will read is reachable by a POST that never met this app's controls. Refusing here costs
 * nothing and turns a provider-side rejection — which arrives as an opaque failure after the request
 * has been paid for in latency — into a sentence naming the file and the number.
 *
 * **A PDF is read here too since M2-09, and the ceiling it meets is a different number for a
 * different reason.** An image is bounded per image in base64, at 5 MB on the strictest provider the
 * gateway could route to when these were set; a PDF is bounded by the whole request, at 20 MB on
 * the strictest. Since M3-10 the gateway routes only to `anthropic` (`EXTRACTION_ROUTING`), so both
 * ceilings are tighter than that provider needs, and were left where they were. Both are on
 * `maxBytesForKind`, with the arithmetic written out in `src/lib/tour/upload.ts`.
 *
 * **What is NOT bounded here is pages, and it is the limit a real advance is likeliest to meet.**
 * Claude reads at most 600 pages in a request (100 under a 1M context), and a dense document can
 * fill the context before either. Counting them means parsing the PDF, which this app does not do —
 * so a document past the limit is refused by the provider rather than by this function, which is a
 * known gap recorded against M2-09 rather than a decision that it does not matter.
 */
async function sourceAsPrompt(
  supabase: SupabaseClient<Database>,
  source: SourceRow,
  contextText: string,
): Promise<UserContent> {
  if (source.kind === "text") {
    if (!source.content) {
      // `source_content_matches_kind` makes this unreachable through the database, which is the
      // argument for saying so rather than for sending an empty prompt to a model.
      throw new Error(`[extract] text source ${source.id} has no content`);
    }

    return [contextText, "# the source", "", source.content].join("\n\n");
  }

  if (!source.storage_path || !source.mime_type) {
    // Also unreachable through `source_content_matches_kind`, and `mime_type` is nullable in the
    // schema rather than checked — so this is the one of the two that a row could actually be in.
    throw new Error(`[extract] ${source.kind} source ${source.id} has no object behind it`);
  }

  /*
   * **Narrowed on the way out, the same way the file route narrows it on the way to a browser.**
   * `source.mime_type` is `text` holding whatever was declared at upload, and this hands it to a
   * provider as `mediaType` — so a row carrying something the model has no reader for fails here,
   * named, rather than as an opaque rejection on a call that has already been paid for in latency.
   * Raised by M2-08's review, which pointed out that `route.ts` did this and this did not.
   *
   * **It is the row's own kind that is checked against, which is what makes this an assertion rather
   * than a restatement** (M2-09). `source.kind` was written by the database from the content type at
   * insert time and `source_content_matches_kind` holds it there; this asks whether the content type
   * on the row *still* resolves to that kind. A row whose two columns disagree — hand-edited, or
   * written by something that predates one of them — is refused before the download.
   *
   * It does not make the string true of the bytes, and that is now checked somewhere else rather
   * than nowhere: `checkBytes` compares the declaration against the first bytes in
   * `createFileSource`, before anything is stored (M2-09). A row written before that existed, or by
   * a path that never met it, still reaches here declared wrong — so this stays.
   */
  const kind = sourceKindForMimeType(source.mime_type);

  if (kind !== source.kind) {
    throw new Error(
      `[extract] ${source.kind} source ${source.id} is stored as ${source.mime_type}, which is ` +
        `${kind === null ? "not a type this can send" : `a ${kind}`}`,
    );
  }

  const { data, error } = await supabase.storage.from(SOURCE_BUCKET).download(source.storage_path);

  if (error || !data) {
    throw new Error(
      `[extract] could not read the file behind source ${source.id}: ` +
        (error?.message ?? "no body"),
    );
  }

  const bytes = new Uint8Array(await data.arrayBuffer());
  const ceiling = maxBytesForKind(kind);

  if (bytes.byteLength > ceiling) {
    throw new Error(
      `[extract] source ${source.id} is ${fileSizeLabel(bytes.byteLength)}, past the ` +
        `${fileSizeLabel(ceiling)} an extraction can carry for a ${kind}`,
    );
  }

  /*
   * **One part shape for both kinds, which is the AI SDK's own answer and not a simplification.** A
   * `file` part with a `mediaType` is what the SDK documents for a PDF as well as for an image, and
   * the provider decides what to make of it — an image block or a document block. So the PDF branch
   * M2-08 said this function would gain is a wider guard rather than a second return.
   *
   * `filename` is an optional third field on a file part and is deliberately left off: it is "not
   * used by all providers", `source.label` is a string somebody's browser handed us, and the model
   * has the whole document. Nothing about the extraction improves by sending it.
   */
  return [
    { type: "text", text: [contextText, "# the source"].join("\n\n") },
    { type: "file", mediaType: source.mime_type, data: bytes },
  ];
}

/**
 * Extract one Source into a proposed Changeset, and write it.
 *
 * Everything here throws rather than degrading, for the reason `groundingRows` does: a half-built
 * context does not produce a worse extraction, it produces a confident one. The exception is a
 * single unusable item, which is refused and reported while its nineteen siblings are written —
 * see `resolveProposals`.
 *
 * `now` is passed in, as every date decision in this app is (`src/lib/tour/dates.ts`), and is the
 * instant the context is built rather than the date on the Source.
 */
export async function extractChangeset(
  supabase: SupabaseClient<Database>,
  { sourceId, now, signal }: { sourceId: string; now: Date; signal?: AbortSignal },
): Promise<Extraction> {
  return extract(supabase, { sourceId, now, signal, revision: null });
}

/**
 * Revise a pending Changeset from a Correction (M2-64, #31; docs/adr/0006): **one fresh extraction
 * from the original Source, every Correction so far and the Tour's current records**, written as a
 * revision that replaces the pending version and keeps it (`public.revise_changeset`).
 *
 * Not a conversation. The model is not shown what it proposed before, because a task spread over
 * turns is where a model holds onto its early assumptions (Laban et al., ADR 0006); it reads the
 * Source again with the Corrections beside it. "Every Correction so far" is the chain of revisions
 * from `changesetId` back to the original extraction, plus this one. An undone revision is not on
 * that chain, so its Correction is not resent.
 *
 * `correctionId` is a Correction already written, on the same Source, by this reader. Nothing here
 * checks that: `correction_insert_own_thread` admits a Correction only into its writer's own
 * Thread, and `revise_changeset` refuses one whose card is not in the caller's Thread, after the
 * call has been paid for. PR #87's review found this sentence claiming the second check before it
 * existed.
 *
 * `now` is when the Correction was typed, and dates the replies only: the context is built at the
 * Source's `created_at` (M2-88, #119; see `extract`). Every reply is given this one date, so a reply
 * from a day before this one that said "tomorrow" is read a day late. Nobody has measured how often
 * an earlier reply carries a relative day.
 */
export async function reviseChangeset(
  supabase: SupabaseClient<Database>,
  {
    changesetId,
    correctionId,
    now,
    signal,
  }: { changesetId: string; correctionId: string; now: Date; signal?: AbortSignal },
): Promise<Extraction> {
  // No `requireSessionClient` here: nothing reaches a model before `extract` checks it, and the
  // reads below are policed the same way whichever client makes them.
  const { data: pending, error } = await supabase
    .from("changeset")
    .select("id, source_id, status")
    .eq("id", changesetId)
    .maybeSingle();

  if (error) {
    throw new Error(
      `[extract] could not read changeset ${changesetId}: ${error.code} ${error.message}`,
    );
  }

  if (!pending) {
    throw new Error(`[extract] no readable changeset ${changesetId}`);
  }

  // Said before a call is spent on it. `revise_changeset` refuses it too, after the call.
  if (pending.status !== "proposed") {
    throw new Error(`[extract] changeset ${changesetId} is ${pending.status}, not pending`);
  }

  const corrections = await correctionsSoFar(supabase, pending.source_id, changesetId);
  const { data: correction, error: correctionError } = await supabase
    .from("correction")
    .select("content")
    .eq("id", correctionId)
    .eq("source_id", pending.source_id)
    .maybeSingle();

  if (correctionError || !correction) {
    throw new Error(
      `[extract] no readable correction ${correctionId} on this source` +
        (correctionError ? `: ${correctionError.code} ${correctionError.message}` : ""),
    );
  }

  return extract(supabase, {
    sourceId: pending.source_id,
    now,
    signal,
    revision: { changesetId, correctionId, corrections: [...corrections, correction.content] },
  });
}

/**
 * The Corrections behind a version, oldest first: walk `revises_id` from it back to the original
 * extraction, collecting each revision's Correction. Read under RLS, so an admin reads them all.
 */
async function correctionsSoFar(
  supabase: SupabaseClient<Database>,
  sourceId: string,
  changesetId: string,
): Promise<string[]> {
  const [versions, corrections] = await Promise.all([
    supabase.from("changeset").select("id, revises_id, correction_id").eq("source_id", sourceId),
    supabase.from("correction").select("id, content").eq("source_id", sourceId),
  ]);

  const failed = versions.error ?? corrections.error;

  if (failed) {
    throw new Error(`[extract] could not read the corrections so far: ${failed.message}`);
  }

  const byId = new Map((versions.data ?? []).map((version) => [version.id, version]));
  const contentOf = new Map((corrections.data ?? []).map((each) => [each.id, each.content]));
  const chain: string[] = [];
  const seen = new Set<string>();

  for (let at = byId.get(changesetId); at && !seen.has(at.id); at = byId.get(at.revises_id ?? "")) {
    seen.add(at.id);

    if (at.correction_id !== null) {
      const content = contentOf.get(at.correction_id);
      if (content === undefined) {
        throw new Error(`[extract] correction ${at.correction_id} is not readable`);
      }
      chain.push(content);
    }
  }

  return chain.reverse();
}

/**
 * What a revision adds after the Source (M2-64). Only a revision's request carries it, so an
 * extraction's request is exactly what it was, which matters because `npm run probe:eval`'s
 * baselines were measured against it. After the Source rather than in `INSTRUCTIONS`, for the same
 * reason and so the cached prefix stays one prefix.
 *
 * **The dates sentence is worded carefully, because a first rewording broke the answer's shape.**
 * M2-88's first version opened "The context above is as it stood when the Source was written…" and
 * 5 of 26 revisions of `correction-the-morning-after` came back as no valid envelope, such as
 * `{"ref":"radio-interview"}`. The old sentence over the same heading had 0 in 10, and the wording
 * below 0 in 20. Why is UNVERIFIED. Run a Correction case 20 times before trusting a change here.
 */
export function correctionsBlock(corrections: readonly string[], typedOn: string | null): string {
  return [
    "# corrections",
    "",
    "This Source was read once already, and the admin who sent it replied to what was proposed " +
      "from it. You are not shown that proposal: each reply below was written in answer to it, so " +
      'a reply such as "no, the 5th" means one value in it was wrong and names the right one. ' +
      "A reply that names only a value replaces the value of that kind the Source gives: a date " +
      "replaces the date, so the record goes on that Day; a time replaces the time; an ordinal " +
      '("the second one") picks among things the Source lists. Their replies follow, oldest ' +
      "first. Where a reply and the Source disagree, the reply is right, and a later reply " +
      "overrides an earlier one.",
    "",
    "Propose the whole set of changes again from the Source as corrected: everything the Source " +
      "describes, with the replies applied, not only what the replies touch. Leave something out " +
      "only when a reply says to drop it.",
    "",
    ...(typedOn
      ? [
          `A reply was typed by the admin on ${typedOn}, after the Source, so a relative day in ` +
            `one ("tomorrow") counts from ${typedOn}, even when the Source is an email. ` +
            "`today` above, and `local_date` where it is absent, are as they stood when the " +
            "Source was written, and a relative day in the Source itself is read as " +
            "`# dates and times` says, as it was then.",
        ]
      : [
          "A reply was typed by the admin after the Source. `today` above, and `local_date` " +
            "where it is absent, are as they stood when the Source was written, and a relative " +
            "day in the Source itself is read as `# dates and times` says, as it was then.",
        ]),
    "",
    ...corrections.map((each) => `> ${each.trim().replace(/\n/g, "\n> ")}`),
    "",
    "Answer with the changes for the Source as corrected, in the same form as always.",
  ].join("\n");
}

type Revision = { changesetId: string; correctionId: string; corrections: string[] };

/** One extraction, or one revision when `revision` names the version and its Corrections. */
async function extract(
  supabase: SupabaseClient<Database>,
  {
    sourceId,
    now,
    signal,
    revision,
  }: { sourceId: string; now: Date; signal?: AbortSignal; revision: Revision | null },
): Promise<Extraction> {
  await requireSessionClient(supabase);

  const { data, error } = await supabase
    .from("source")
    .select("id, kind, content, storage_path, mime_type, tour_id, organization_id, created_at")
    .eq("id", sourceId)
    .maybeSingle();

  if (error) {
    throw new Error(`[extract] could not read source ${sourceId}: ${error.code} ${error.message}`);
  }

  if (!data) {
    // A Source is admin-only (M2-01), so this is "no such Source, or not yours" and deliberately
    // does not say which — the same answer `/auth/sign-in` gives an address nobody invited.
    throw new Error(`[extract] no readable source ${sourceId}`);
  }

  const source = data as SourceRow;

  const rows = await groundingRows(supabase, source.tour_id);
  /*
   * **A revision reads the Source as of the moment the Source was written** (M2-88, #119). The
   * heading's `today`, or `local_date` before a run, is what a typed "tomorrow" in the Source counts
   * from, and a Correction made the next morning would otherwise move that tomorrow a Day on. So
   * the heading is built at the Source's `created_at`, and its `context_built_at` names that
   * instant rather than this one. `/chat` writes a Source and extracts it straight after
   * (`readCreated` in `src/app/chat/actions.ts`, read and not timed), so this is the instant the
   * first extraction was built at, near enough. The replies get their own date in
   * `correctionsBlock`, and the records are still read now. A client can write `created_at` on
   * insert (`has_column_privilege` says yes for `authenticated`, and no for UPDATE), and a Source
   * is inserted by a Tour admin only, so a misdated one is that admin's own. Measured with `npm run probe:eval -- correction-the-morning-after`: an interview
   * typed at 20:00 on the 1st for "tomorrow", corrected at 08:00 on the 2nd, went on the 3rd in 10
   * of 10 runs with the heading built at the Correction's moment.
   */
  const context = groundingContext(rows, revision === null ? now : new Date(source.created_at));
  const read = await sourceAsPrompt(supabase, source, context.text);
  const corrections =
    revision === null
      ? null
      : correctionsBlock(revision.corrections, localDate(rows.tour.day, now)?.date ?? null);
  const content: UserContent =
    corrections === null
      ? read
      : typeof read === "string"
        ? [read, corrections].join("\n\n")
        : [...read, { type: "text", text: corrections }];

  /*
   * The cap, before anything is spent (M2-66). Reserved after the reads and before the gateway, so
   * a Source that cannot be read or grounded costs the reader nothing against it. It throws
   * `ModelCallCapReached` at the cap and throws on any other failure as well. A call with no row is
   * one the cap never counted, so no reservation means no call.
   */
  const callId = await beginModelCall(supabase, {
    tourId: source.tour_id,
    purpose: revision === null ? "extraction" : "correction",
    model: EXTRACTION_MODEL,
    sourceId: source.id,
  });

  let proposals: Proposals;
  let usage: LanguageModelUsage | undefined;
  let served: ServedBy | null = null;

  /*
   * How the call ended, once it has ended well enough to write a Changeset. `ok` unless the model
   * double-encoded its envelope and `repairDoubleEncodedProposals` got the payload back out, which
   * is a paid call the approver sees the result of and is not the same fact as a clean one
   * (M2-15). Read by the `finally` at the bottom, which used to hardcode `"ok"`.
   */
  let answered: Exclude<ModelCallStatus, "started"> = "ok";

  // Around the gateway request and nothing else, so this stays comparable between a call that
  // answered in four seconds and one that did after a retry. It is not around `groundingRows`,
  // which is four Postgres queries and somebody else's problem.
  const startedAt = Date.now();

  try {
    const result = await generateText({
      model: EXTRACTION_MODEL,
      providerOptions: {
        ...EXTRACTION_ROUTING,
        /*
         * **The forced JSON tool, chosen rather than defaulted to (M2-78).** `ANSWER` has no
         * optional parameter, so `auto` would now pick native structured outputs, and native
         * decoding put "Soundcheck tomorrow at 4:30." on the wrong night in 11 of 16 runs against
         * 0 of 8 on this path with the same schema and the same prompt (measured 2026-12-11, #53).
         * UNVERIFIED: why. Moving to native is a follow-up, measured against M2-74 (#45), not a
         * flag flip.
         */
        anthropic: { structuredOutputMode: "jsonTool" },
      },
      /*
       * `instructions` rather than `system`, which AI SDK 7 renamed — both work and `instructions`
       * wins where they disagree, per the bundled migration guide. It is an object here rather than
       * a bare string for one reason: a cache breakpoint can only be attached to a message.
       *
       * **What the breakpoint buys, measured rather than estimated.** Anthropic caches by prefix in
       * the order tools, then system, then messages, so a breakpoint at the end of the system
       * message covers the JSON schema below as well — eight branches when this was measured, ten
       * since M2-22, and M2-78's list form since, which read 4,827 cached tokens where the ten
       * branches read 7,949 (see the note at the top of this file). The figures below are M2-12's.
       * Two consecutive calls on the same
       * Source: the first wrote `cache_write_tokens = 4657` and read 0, the second read **4,657 of
       * its 7,769 input tokens** and wrote 0 — 60% of that request.
       *
       * **A fixed 4,657 tokens, though, not a fixed 60%**, and the difference matters on a big tour:
       * the cached region is the schema and these instructions, which do not grow, while the
       * grounding context does and `source.content` is whatever somebody pasted. On the sixty-date
       * run the note at the top of this file posits, the same 4,657 is under a quarter of the
       * request. What is constant is the number of tokens saved per call, not the share.
       *
       * **Whether the gateway forwards `providerOptions.anthropic` was the open question**, and it
       * is not answerable from `@ai-sdk/gateway`, which passes them opaquely. The two rows above are
       * the answer. It also means this survives a change of `EXTRACTION_MODEL` only as far as the
       * next model is an Anthropic one — the key is the provider name, and a non-Anthropic model
       * would ignore it silently rather than fail. `cache_read_tokens` sitting back at zero is what
       * would say so, and `npm run probe:eval` prints it.
       *
       * **The prefix is global, not per-Tour**, which is what makes the economics work: it is the
       * schema and these instructions, identical for every organization, so any two calls anywhere
       * in the app within the cache window share it. See the backlog entry for the arithmetic — a
       * lone call costs about 15% more, and the second call within five minutes is already ahead.
       */
      instructions: {
        role: "system",
        content: INSTRUCTIONS,
        providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
      },
      /*
       * **`messages` rather than `prompt`, and the text path is unchanged by it.** A `prompt` that
       * is a string is turned into exactly `[{role: "user", content: prompt}]` by
       * `standardizePrompt` (`ai/dist/index.js`), and a string `content` is turned into a single
       * text part by `convertToLanguageModelPrompt` — so the request an email produces is the same
       * request it produced before M2-08, which matters because `npm run probe:eval`'s baseline was
       * measured against it. An image is the case that cannot be said as a string.
       */
      messages: [{ role: "user", content }],
      /*
       * The SDK defaults neither of these, and both defaults are wrong here. A long advance
       * against a long tour can run past the model's own stopping point, which is what makes
       * `finishReason: "length"` reachable — see the `output` note below. `abortSignal` is
       * optional and was unused until M2-07, whose Server Function passes one on a 60-second
       * deadline — a hung gateway request otherwise never returns and the reader watches a button
       * say READING until the platform gives up. Raised by PR #43's review. Measured with the
       * deadline temporarily set to 1.5s: the call aborted at 1,476ms, the meter wrote its `error`
       * row with no tokens and no Changeset, and the screen said so. That was `recordModelCall`,
       * before M2-66 replaced it with `finishModelCall`.
       */
      maxOutputTokens: 16000,
      abortSignal: signal,
      output: Output.object({
        name: "changeset",
        description: "The changes this Source proposes to the Tour above",
        schema: ANSWER,
      }),
    });

    /*
     * `output` is a getter and it throws, which is why it is read in here rather than at the call
     * site. `generateText` resolves an output only when the last step finished with `stop`
     * (`ai/dist/index.js`, `if (lastStep.finishReason === "stop")`); on `length` or `tool-calls`
     * the accessor raises `NoOutputGeneratedError` — a *different* class from the
     * `NoObjectGeneratedError` below, raised after the promise has already resolved. The first
     * version read it outside this block and would have handed the caller a bare SDK error with
     * none of the context these messages exist to give.
     */
    /*
     * `usage` before `output`, and the order is load-bearing rather than tidy. `output` is the
     * getter described above and it throws; `NoOutputGeneratedError` declares only `message` and
     * `cause` — read out of `node_modules/ai/dist/index.d.ts` at ai@7.0.78, where
     * `NoObjectGeneratedError` two declarations above it carries `usage`, `text`, `response` and
     * `finishReason` and this one carries none of them. Reading usage first is the whole difference
     * between a truncated call costing 16,000 output tokens in the meter and costing nothing.
     */
    usage = result.usage;
    served = servedBy(result.providerMetadata);
    proposals = result.output;
  } catch (thrown) {
    const schemaViolation = NoObjectGeneratedError.isInstance(thrown);
    const truncated = NoOutputGeneratedError.isInstance(thrown);

    /*
     * The one recoverable violation, unwrapped before anything is reported (M2-15). Everything
     * below this block is the failure path and stays exactly as it was — a repair that does not
     * apply returns null and falls straight through it.
     *
     * `answeredUsage` is the ternary the meter call below used to spell out inline, hoisted
     * because both paths now want it and for the reason that comment gives: on a schema violation
     * the promise rejected, so nothing was ever assigned to `usage` and the tokens are on the
     * error. Reading the local instead would report a call this file knows the cost of as free.
     */
    const answeredUsage = schemaViolation ? (thrown.usage ?? usage) : usage;
    const repaired = schemaViolation
      ? (repairDoubleEncodedProposals(thrown.text) ?? repairLooseEnvelope(thrown.text))
      : null;

    if (repaired) {
      proposals = repaired;
      usage = answeredUsage;
      answered = "repaired";
    } else {
      /*
       * A failed call is a paid call, and these are the rows most worth having (M2-11): a proposal
       * that ran past `maxOutputTokens` was billed for every one of them and produced no Changeset to
       * hang the figure off. `NoObjectGeneratedError` carries its own usage and it is preferred over
       * the local, which is undefined on that path because the promise itself rejected.
       */
      await finishModelCall(supabase, callId, {
        status: schemaViolation ? "schema_violation" : truncated ? "truncated" : "error",
        usage: answeredUsage,
        latencyMs: Date.now() - startedAt,
        changesetId: null,
      });

      if (schemaViolation) {
        throw new Error(`[extract] model returned nothing matching the schema: ${thrown.cause}`, {
          cause: thrown,
        });
      }

      if (truncated) {
        throw new Error(
          "[extract] model stopped before it finished answering — most likely the proposal ran " +
            `past maxOutputTokens (${16000})`,
          { cause: thrown },
        );
      }

      throw thrown;
    }
  }

  const latencyMs = Date.now() - startedAt;
  let changesetId: string | null = null;

  try {
    // Deliberately outside the block above: a failure writing the rows is an outage and must not be
    // reported as the model having answered badly.
    const extraction = await writeChangeset(
      supabase,
      source,
      context.counts,
      usage,
      proposals,
      context,
      served,
      revision,
    );

    changesetId = extraction.changesetId;
    return extraction;
  } finally {
    /*
     * `finally` rather than a call on each path, because `status` is the same either way: the model
     * answered, and whether the Changeset was written is exactly the difference between a
     * `changeset_id` and a null one. The migration's `model_call_changeset_only_when_ok` allows
     * that pairing and refuses the reverse.
     *
     * Safe to await here only because `finishModelCall` cannot throw — a rejection raised in a
     * `finally` replaces the error the caller was about to be given, which would turn a failed
     * Changeset write into a report about the meter.
     */
    await finishModelCall(supabase, callId, {
      status: answered,
      usage,
      latencyMs,
      changesetId,
    });
  }
}

/**
 * The longest quote stored, and `changeset_item_source_quote_length`'s bound
 * (`20261225120000_item_unsure_quote.sql`). Cut here rather than refused there, because a refused
 * insert loses the whole Changeset over a sentence nobody needs all of.
 */
export const MAX_QUOTE = 600;

/** `changeset_unplaced_size`'s limits (M2-84): twenty entries, 300 characters each fits under it. */
export const MAX_UNPLACED = 20;
export const MAX_UNPLACED_LENGTH = 300;

/**
 * The model's `unplaced`, trimmed, without blanks or repeats, and cut to what the column admits.
 * Cut rather than refused, as a quote is: a long list is still worth showing, and a write the
 * check refused would lose the whole Changeset over a note.
 */
export function unplacedOf(said: readonly string[]): string[] {
  const kept: string[] = [];
  for (const each of said) {
    const trimmed = each.trim();
    if (trimmed === "" || kept.includes(trimmed)) continue;
    const chars = [...trimmed];
    kept.push(
      chars.length > MAX_UNPLACED_LENGTH
        ? `${chars.slice(0, MAX_UNPLACED_LENGTH - 1).join("")}…`
        : trimmed,
    );
    if (kept.length === MAX_UNPLACED) break;
  }
  return kept;
}

/**
 * What a quote and a Source are compared as: runs of spacing, typographic quote marks, and the
 * `> ` a Correction's lines carry in front of the model (`correctionsBlock`), and nothing else.
 *
 * **Case and every other character count**, because the quote shown is the model's text and not
 * the Source's. Folding case let "Confirmation XK9PQ7" stand under "From the source" for a Source
 * reading `Xk9pQ7`, beside the same wrong value, which is the error the quote is there to catch
 * (PR #92's review). Measured on that pass's eval Sources before this was changed: of 123 stored
 * quotes, the case-sensitive comparison missed none that the folded one found, bar the one with an
 * ellipsis below.
 */
function comparable(text: string): string {
  return text
    .replace(/^[ \t]*> ?/gm, "")
    .replace(/[\u2018\u2019\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201F\u2033]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Whether `quote` is in one of `texts`, in one piece.
 *
 * **An ellipsis is not read as a gap.** It was, and "Doors at 8...30" then passed against "Doors at
 * 8. Set at 9:30.", a time the Source never gives (PR #92's review). A quote joining two passages
 * is not found, so its item gets a look without it, which is what the prompt asks for anyway.
 */
export function quoteIsIn(quote: string, texts: readonly string[]): boolean {
  const needle = comparable(quote);
  if (needle === "") return false;

  return texts.some((text) => comparable(text).includes(needle));
}

export type GroundedQuotes = {
  items: ResolvedItem[];
  /** Items the model itself marked unsure. */
  unsure: number;
  /**
   * The quotes dropped as not found in a text Source, whose items were marked unsure; `""` for an
   * item that gave none. Kept as text so the eval can show what the model wrote.
   */
  notFound: string[];
};

/**
 * Check each item's quote against the words the model was given, and keep only what is there.
 *
 * **A quote is checked only where the Source is text.** `texts` is the Source's text and every
 * Correction so far; for a picture or a PDF it is null, because the words the model read are not
 * text this app holds, so a quote there is shown as the model's reading and nothing more.
 *
 * **A quote not found is dropped and the item marked unsure**, never shown. Showing a reader words
 * nobody wrote, beside the value they are checking, is the quiet error this exists to catch
 * (ADR 0003), so the item goes in front of them without one. An empty quote on a text Source is the
 * same: every item is meant to come from the Source, and one that says it does not gets a look.
 * This only ever adds to the must-look list (owner, #32).
 */
export function groundQuotes(
  items: readonly ResolvedItem[],
  texts: readonly string[] | null,
): GroundedQuotes {
  let unsure = 0;
  const notFound: string[] = [];

  const grounded = items.map((item) => {
    if (item.unsure) unsure += 1;

    const quote = item.source_quote?.trim() ?? "";
    const missing = texts !== null && (quote === "" || !quoteIsIn(quote, texts));
    if (missing) notFound.push(quote);

    const kept = missing || quote === "" ? null : quote;
    return {
      ...item,
      unsure: item.unsure || missing,
      source_quote:
        kept !== null && [...kept].length > MAX_QUOTE
          ? `${[...kept].slice(0, MAX_QUOTE - 1).join("")}…`
          : kept,
    };
  });

  return { items: grounded, unsure, notFound };
}

/**
 * Write the Changeset and its items, and say what did not make it.
 *
 * **One statement, because two of them could not be undone.** `create_changeset` is a plpgsql
 * function that inserts the Changeset and every item in one transaction (M2-06). This used to be
 * two PostgREST requests, and it had to be: PostgREST gives one statement per request, so a failure
 * between them left an empty Changeset behind — which then won M2-05's live-Changeset query
 * (`status = 'proposed'` and the newest `created_at`) over the good one a retry would write, and
 * showed a reader an empty review screen with nothing wrong with it. The best-effort
 * `update … set status = 'discarded'` that softened that is gone with the statement that needed it.
 * Raised by PR #43's review, which said the real fix belonged with M2-06; it did.
 *
 * `organization_id` is not passed and cannot be: the function reads it off the Source. That is the
 * same move the function makes for provenance at apply time, and for the same reason — a caller
 * that can name the organization is a caller that can name the wrong one.
 *
 * Still `security invoker`, so who may write this is `changeset_insert_admin` and
 * `changeset_item_insert_admin` answering, exactly as it was over PostgREST. A caller who may not
 * read the Source is told there is no such Source.
 */
async function writeChangeset(
  supabase: SupabaseClient<Database>,
  source: SourceRow,
  shown: Record<ChangesetTarget, number>,
  usage: LanguageModelUsage | undefined,
  proposals: Proposals,
  context: { index: GroundingIndex },
  served: ServedBy | null,
  revision: Revision | null,
): Promise<Extraction> {
  // Opt-in, for `npm run probe:eval`: a case can pass only because `resolveProposals` refused the
  // wrong item, so what the model said has to be readable before it is filtered. Nothing deployed
  // sets this.
  if (process.env.EXTRACT_LOG_PROPOSALS === "1") {
    console.error(`[extract] proposals for source ${source.id}:`, JSON.stringify(proposals));
  }
  const resolved = resolveProposals(proposals, context.index);
  const refused = resolved.refused;
  const quotes = groundQuotes(
    resolved.items,
    source.kind === "text" && source.content !== null
      ? [source.content, ...(revision?.corrections ?? [])]
      : null,
  );
  const items = quotes.items;
  const unplaced = unplacedOf(proposals.unplaced);

  // The two casts are the ones `proposed` and `refused` have always needed: the generated `Json`
  // type does not accept a plain object or array type without one. A revision is written by its own
  // function, which keeps the version it replaces (M2-64).
  const { data: changesetId, error } =
    revision === null
      ? await supabase.rpc("create_changeset", {
          p_source_id: source.id,
          p_items: items as unknown as Json,
          p_refused: refused as unknown as Json,
          p_unplaced: unplaced,
        })
      : await supabase.rpc("revise_changeset", {
          p_changeset_id: revision.changesetId,
          p_correction_id: revision.correctionId,
          p_items: items as unknown as Json,
          p_refused: refused as unknown as Json,
          p_unplaced: unplaced,
        });

  if (error) {
    throw new Error(`[extract] could not write changeset: ${error.code} ${error.message}`);
  }

  return {
    changesetId,
    sourceId: source.id,
    items,
    refused,
    unplaced,
    quotes: { unsure: quotes.unsure, notFound: quotes.notFound },
    shown,
    usage: {
      inputTokens: usage?.inputTokens,
      outputTokens: usage?.outputTokens,
      totalTokens: usage?.totalTokens,
    },
    model: EXTRACTION_MODEL,
    servedBy: served,
  };
}
