-- M2-65 (#32), slice 1 — a Changeset is approved as a set, in one action.
--
-- ADR 0006 replaced item-by-item approval. The review screen now asks for a decision only on the
-- items where an error is quiet (`needsALook` in `src/lib/tour/changeset-review.ts`, a fixed list
-- in code), and one button approves everything else and writes. This function is that button.
--
-- WHY A FUNCTION AND NOT TWO REQUESTS. Approving the rest and writing are two statements, and
-- PostgREST gives one per request. Run as two, a write that `apply_changeset` refuses ("item 4
-- edits a day that has been deleted") would leave every item the reader had not touched marked
-- approved: a screen that answers an error by changing what it shows. Here the refusal rolls the
-- approvals back with it, so a refused press leaves the screen as it was.
--
-- WHICH ITEMS, AND WHO SAYS. The caller names them. The must-look list lives in TypeScript (ADR
-- 0006: "a fixed list in code"), so the server action computes which undecided items are routine
-- and passes exactly those. Anything still undecided afterwards, a must-look item included, makes
-- `apply_changeset` refuse with its own sentence, and the approvals roll back. So this function
-- adds no rule of its own: an id that is not on this Changeset, or not undecided, matches nothing.
--
-- `security invoker`, like `apply_changeset`, so RLS answers for every row: the update goes through
-- `changeset_item_update_admin` (a Tour admin, while the Changeset is `proposed`), and a caller it
-- refuses updates nothing and is then refused by `apply_changeset`'s read of the Changeset.

create or replace function public.approve_and_apply_changeset(
  p_changeset_id uuid,
  p_item_ids     uuid[]
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_written integer;
begin
  update public.changeset_item ci
     set status = 'approved'
   where ci.changeset_id = p_changeset_id
     and ci.id = any (coalesce(p_item_ids, '{}'::uuid[]))
     and ci.status = 'proposed';

  select pg_catalog.count(*)::integer into v_written
    from public.apply_changeset(p_changeset_id);

  return v_written;
end;
$$;

comment on function public.approve_and_apply_changeset(uuid, uuid[]) is
  'Approves the named undecided items of a proposed Changeset and writes it, in one transaction '
  '(M2-65). Returns how many items were written. Refuses, and approves nothing, wherever '
  'apply_changeset refuses: anything still undecided, a must-look item included.';

revoke all on function public.approve_and_apply_changeset(uuid, uuid[]) from public, anon;
grant execute on function public.approve_and_apply_changeset(uuid, uuid[]) to authenticated;

-- The table's COMMENT still described the approval ADR 0006 replaced. A COMMENT is schema, so it is
-- corrected here rather than in the M2-01 migration that wrote it (the precedent is
-- `20260827140000_can_admin_tour_comment.sql`).
comment on table public.changeset is
  'The set of creations and edits proposed from one Source and its Corrections, approved as a set '
  'before anything is written; any single item may still be rejected (CONTEXT.md, docs/adr/0006).';
