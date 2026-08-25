-- What the model proposed and resolution would not write (M2-05).
--
-- `resolveProposals` in `src/lib/tour/extract.ts` refuses an item it cannot resolve — a handle
-- that was never in the grounding context, a create naming a record that already exists, an
-- update proposing no fields — and returns it beside the ones it wrote, with a reason written for
-- a human. M2-04 recorded that those refusals had nowhere to live in the schema, and that a
-- proposal which silently disappears is the same failure as a grounding context that quietly
-- stops mentioning records: the approver reads nine items, believes the email held nine things,
-- and never learns that the tenth named a Venue nobody has heard of.
--
-- WHY A COLUMN ON `changeset` AND NOT A TABLE. A refusal is not addressable and never will be.
-- Nothing approves one, nothing applies one, nothing queries one on its own — it is read with the
-- Changeset it belongs to, rendered, and never updated. A `changeset_refusal` table would buy an
-- id nothing references, three policies restating `can_admin_changeset`, and five list-shaped
-- edits to `supabase/tests/rls.sql` of which the suite would fail on exactly one (M2-11 measured
-- that, and the other four go on silently asserting nothing). The column inherits every policy
-- and grant `changeset` already has, which is what a fact belonging to the Changeset should do.
--
-- WHY NOT A `changeset_item` ROW WITH A STATUS. Two reasons, either sufficient. A refused
-- proposal is frequently not a legal `changeset_item` at all — "a create names an existing
-- record" is a row `changeset_item_target_id_matches_operation` refuses by construction, so the
-- rows most worth showing are the ones that cannot be stored there. And `changeset_item_status`
-- already spends the word: `'rejected'` is the HUMAN's decision on a proposal that reached them.
-- These never reached them. The two facts must not share a column, which is why this one is
-- named `refused` and the code that builds it now says `refused` too.
--
-- IT HOLDS MODEL-DERIVED TEXT AND IS NOT MODEL OUTPUT. Every `reason` string is written by this
-- repo, but interpolates values the model chose — `` `venue/9` is not a venue in the context ``.
-- So it is rendered as text and never as markup, exactly as `source.content` is.
--
-- NO SHAPE CONSTRAINT BEYOND `array`. What each element carries is
-- `{index, target, operation, reason}` and that is a TypeScript type, not a schema: it is written
-- by one function, read by one screen, and pinning it here would be a second copy of the shape in
-- a language that cannot check the first. The array-ness is asserted because it is what the
-- reader iterates — `jsonb_typeof` on `'null'`, `'3'` and `'{}'` are all not-null jsonb that
-- would crash a render, which is the same hole `changeset_item_proposed_is_object` closes on the
-- table below.

alter table public.changeset
  add column refused jsonb not null default '[]'::jsonb;

alter table public.changeset
  add constraint changeset_refused_is_array check (jsonb_typeof(refused) = 'array');

comment on column public.changeset.refused is
  'What the model proposed and resolution would not write, each with a reason written for a '
  'human (M2-05). Distinct from an item a human rejected — those are changeset_item rows with '
  'status = ''rejected'', and these never became rows at all.';

-- NO GRANT AND NO POLICY, and that is the point of putting it here rather than in a table of its
-- own. `authenticated` holds table-level select/insert/update on `changeset` (M2-01), so a column
-- added to it is covered; `anon` holds nothing on `changeset` in any migration, so a Share Link
-- holder cannot reach this by there being no policy to write wrong (docs/adr/0002). Note that
-- this is the opposite of the seven share-sheet tables, where `anon` is granted column by column
-- and a new column is unreadable until a migration grants it (M1c-08).
