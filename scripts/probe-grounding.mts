/**
 * Print the grounding context for the seeded tour, built exactly as M2-04 builds it.
 *
 *   node --env-file=.env.local --import ./scripts/at-register.mjs scripts/probe-grounding.mts
 *
 * Costs nothing — four queries and no model call.
 */
import { groundingContext, groundingRows } from "@/lib/tour/grounding";

import { seededTourId, signedInClient } from "./probe-session";

const supabase = await signedInClient();
const rows = await groundingRows(supabase, await seededTourId(supabase));
const context = groundingContext(rows, new Date());

console.log(context.text);
console.error(`\n--- ${context.text.length} chars, ${context.index.size} handles ---`);
console.error(JSON.stringify(context.counts));
