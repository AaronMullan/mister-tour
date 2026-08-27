-- `can_admin_tour` is not about Sources any more (M2-23)
--
-- The function has always asked the general question — `private.is_tour_admin` — and its COMMENT
-- scoped it to the one caller that existed when M2-07 wrote it: "May the caller drop a Source into
-- this Tour? The same question source_insert_admin asks…". M2-23 made the Tour view's note panel a
-- third caller, gated on `tour_update_admin` and with nothing to do with Sources, so the sentence
-- went stale in the same commit that widened it.
--
-- A COMMENT and not a code comment, which is why this is a migration and not an edit. It is what
-- `\df+`, `obj_description` and the Supabase dashboard serve today, so correcting the TypeScript
-- docstring in `src/lib/tour/source.ts` left the database still saying the old thing — read back
-- out of the running project rather than assumed. Found by PR #72's second review.
--
-- The function body is untouched. `create or replace` is deliberately not used: nothing about the
-- definition changed, and re-declaring it would put a second copy of it in the migration history
-- for a sentence.

comment on function public.can_admin_tour(uuid) is
  'May the caller administer this Tour? The question is_tour_admin asks, made callable so a screen '
  'can decide what to draw (M2-07). Callers: the two Source screens and the Tour note (M2-23).';
