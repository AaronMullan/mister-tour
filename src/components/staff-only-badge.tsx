import type { TourKind } from "@/lib/supabase/types";
import { RESTRICTED_LABEL } from "@/lib/tour/kind";

/**
 * The green STAFF ONLY badge: this record is readable by Tour admins and nobody else.
 *
 * It is a label for the reader who *can* see the record — "do not read this out to the promoter" —
 * and never an admission to one who cannot, because a reader who cannot see the record never
 * receives the section that carries it.
 *
 * **It lived in `src/app/day/[id]/sections.tsx` until M2-24**, which is where it was written and
 * stopped being where it belonged the moment a second screen drew the same fact. The Changeset
 * review now proposes `visibility` (M2-17 made the model fill it in; M2-46 changed the answer it
 * gives on silence from `staff` to `tour` and kept it filling the field in), and an approver deciding
 * whether `staff` is the right answer should be reading the same badge the Day Sheet will draw
 * once they approve it — the vocabulary is the point, not the markup.
 *
 * On a trip it reads ORGANISERS ONLY (M3-23): the same records and the same rule, in a trip's words.
 */
export function StaffOnlyBadge({ kind }: { kind: TourKind }) {
  return (
    <span className="font-label text-ground bg-green text-11 tracking-16 px-1.5 py-0.5 font-medium uppercase">
      {RESTRICTED_LABEL[kind]}
    </span>
  );
}
