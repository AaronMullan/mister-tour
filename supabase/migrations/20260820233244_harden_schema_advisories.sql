-- Two things the Supabase advisors flagged once the policies landed.
--
-- 1. `private.set_updated_at` predates this work (M0-05) and has a mutable search_path. It runs
--    as a BEFORE UPDATE trigger on the eleven tables the core-schema loop named, so a caller who
--    can influence search_path can influence what `now()` resolves to. Every other function in
--    `private` pins it; this one was written before the rule existed.
--
--    (Two corrections, made in M1c-09 rather than left standing. It is now on fourteen tables —
--    `venue_person`, `changeset` and `changeset_item` joined later — and it is not "on every
--    write": BEFORE UPDATE cannot see an INSERT or a DELETE, which is the whole subject of
--    `20260824120000_day_view.sql`. Neither error changes what this migration did.)
--
-- 2. `share_link.created_by` references `person` with `on delete set null` and had no covering
--    index, so removing a Person sequentially scans share_link. The table is small and always
--    will be, but the index is free.
--
-- The remaining advisory — that `public.create_share_link` is a SECURITY DEFINER function
-- executable by `authenticated` — is deliberate and stays. It has to be definer to write a row
-- the caller cannot write directly, and it has to be callable by signed-in users because minting
-- a link is something a Tour admin does. It checks `private.is_tour_admin` on the Day's Tour
-- before it writes anything, which is the check the advisory is asking about.

create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

create index if not exists share_link_created_by_idx
  on public.share_link (created_by)
  where created_by is not null;
