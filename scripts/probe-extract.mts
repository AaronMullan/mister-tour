/**
 * One real extraction against the local stack, read and written as a signed-in Tour admin.
 *
 *   node --env-file=.env.local --import ./scripts/at-register.mjs scripts/probe-extract.mts
 *
 * Costs a model call. The Source it drops is deliberately awkward: it moves a time on a record that
 * exists, restates one that has not changed, names a Person who is already on file and one who is
 * not, and adds a Day type and two Events to a Day currently marked off.
 */
import { extractChangeset } from "@/lib/tour/extract";
import { seededTourId, signedInClient } from "./probe-session";

const ADVANCE = `From: Marisol Vance <marisol@juniperridge.example>
Subject: Fwd: Juniper Ridge Library — Weds 9/2 — revised running order

Couple of changes since we last spoke.

Curfew got pulled in to 22:00, so the set now starts at 20:45 rather than 21:00 — still 80 minutes.
Load out straight after.

Doors unchanged.

Catering is moving out from under the redwoods to the parking pull-in. Still 18:00.

Production lead on the night is Dana, who you already have. New for you: box office is Priya
Raghunathan, priya@juniperridge.example.

The party is at the Riverbend Cottage Inn again that night, same as last time — 6 rooms, conf 5512-KR.
In from 16:00, out 11:00 on the 3rd. Nothing else changed there.

One more: we've added a press day on the 3rd — two phoners from the hotel, 11:00 and 11:45.
`;

const LABEL = "probe: Fwd: Juniper Ridge Library — Weds 9/2 — revised running order";

const supabase = await signedInClient();
const tourId = await seededTourId(supabase);

const org = await supabase.from("tour").select("organization_id").eq("id", tourId).single();
if (org.error) throw org.error;

// Earlier runs of this probe, removed rather than piled up. Deleting a Source cascades its
// Changesets and clears provenance on anything already written (M2-01) — which is exactly what a
// repeatable probe wants, and is the delete policy being exercised on the way past.
const swept = await supabase.from("source").delete().eq("label", LABEL).select("id");
if (swept.error) throw swept.error;
if (swept.data.length > 0) console.log(`swept ${swept.data.length} earlier probe source(s)\n`);

const source = await supabase
  .from("source")
  .insert({
    organization_id: org.data.organization_id,
    tour_id: tourId,
    kind: "text",
    label: LABEL,
    content: ADVANCE,
  })
  .select("id")
  .single();
if (source.error) throw source.error;

const started = Date.now();
const result = await extractChangeset(supabase, { sourceId: source.data.id, now: new Date() });
const elapsed = Date.now() - started;

console.log(
  `changeset ${result.changesetId} — ${result.items.length} items, ${result.rejected.length} refused`,
);
console.log(`${elapsed}ms  ${JSON.stringify(result.usage)}  ${result.model}\n`);

for (const item of result.items) {
  console.log(
    `${item.sort_order}  ${item.operation} ${item.target}${item.target_id ? ` ${item.target_id}` : ""}`,
  );
  console.log(`    ${JSON.stringify(item.proposed)}`);
}

for (const bad of result.rejected) {
  console.log(`REFUSED item/${bad.index} (${bad.operation} ${bad.target}): ${bad.reason}`);
}
