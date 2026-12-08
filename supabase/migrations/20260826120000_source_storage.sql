-- The private bucket a Source's file lives in (M2-02).
--
-- docs/adr/0003's last sentence is the whole brief: "Sources therefore persist, in private storage,
-- admin-only, and individually deletable." M2-01 built the row half of that — `source.storage_path`
-- and the CHECK pairing it with `kind` — and left the object half here. M2-08 and M2-09 are what
-- will put anything in this bucket; nothing in the product can yet, which is why the probe
-- (`npm run probe:storage`) is how every assertion below was measured.
--
-- WHY A BUCKET AND NOT A COLUMN. A `bytea` on `source` would go through PostgREST as base64 on
-- every read of the row — the Changeset review screen reads a Source to render its label — and the
-- grounding context builder and the review query would both start paying for a five-megabyte
-- photograph nobody asked for. The bucket keeps the bytes off every query that is not about them.
--
-- WHAT AUTHORIZES A READ, and it is the one design decision in this file. `storage.objects` carries
-- no organization and no Tour; all it has is a text path. So the path IS the authorization claim:
-- the first segment is the Tour's uuid, and the policies below resolve it and ask
-- `private.is_tour_admin` — the identical question `source_select_admin` asks of the row. Two
-- statements of one rule would be two rules; this is one rule asked in two places.
--
-- That claim is worth nothing unless the row and the object agree about which Tour they are on, so
-- `source_storage_path_names_its_tour` below makes the agreement a constraint rather than a
-- convention. Without it a Tour admin could write a `source` row whose `storage_path` named another
-- Tour's folder. Nothing would leak — the storage policies would refuse the read, because they read
-- the path and not the row — but the row would be a dangling pointer that looked like evidence, and
-- "a Source that cannot be traced back to" is the one thing the M2-01 CHECK exists to prevent.

-- The bucket ---------------------------------------------------------------------------------
-- `public = false`, which is the point: a public bucket serves every object to anybody who guesses
-- the path, with no policy consulted at all. Everything here is read through a client carrying the
-- reader's own session, so the policies below are what answer.
--
-- This said "reached by a signed URL" until M2-08, which was true of M2-02 and stopped being true
-- when `/sources/[id]/file` replaced signing with a route that asks per request. Nothing in the app
-- signs anything now. Recorded because a stale sentence in an applied migration is the shape
-- AGENTS.md is organised around, and because the widening grep that is meant to catch it filters
-- any file the diff touched — which this file was, one comment lower down.
--
-- `file_size_limit` is 10 MiB and is a bound rather than a considered number, in the same spirit as
-- `MAX_SOURCE_CHARACTERS` (src/lib/tour/paste.ts). What is known is the shape of the alternative: a
-- phone photograph of a printed itinerary runs two to five megabytes, a scanned PDF advance rather
-- more, and no ceiling means one accidental video is an unbounded bill — storage, and an extraction
-- read on a path that was uncapped when this was written (M3-08 bounded it; AGENTS.md, "Extraction
-- credentials"). Storage enforces it, so a direct
-- POST past the app is refused by the same number the app shows.
--
-- `allowed_mime_types` is the vision-capable set plus PDF, and HEIC is deliberately NOT in it even
-- though it is what an iPhone photograph arrives as. Accepting a format the extraction call cannot
-- read would store a Source that can never be extracted — worse than a refusal at the door, because
-- the refusal would arrive after the upload and be recorded as a failed model call.
--
-- M2-08 made the decision this line was left open for: it refuses HEIC and says the word, rather
-- than converting in the browser or widening this list, because a Source is kept verbatim and a
-- re-encoded photograph is not the thing that arrived. `supabase/tests/rls.sql` now asserts this
-- array against a literal, so widening it fails CI — the four image types here are exactly the four
-- the extraction model reads, which makes this list a statement about the app and not only about
-- storage.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'source',
  'source',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf']
);

-- The path, read back ------------------------------------------------------------------------
-- The Tour a `storage.objects` row belongs to, or null for a path that does not name one.
--
-- `substring(… from …)` with one capture group returns the capture or null, and the pattern is the
-- strict uuid shape rather than "everything before the first slash" — which matters, because the
-- alternative is a cast. `'not-a-uuid/x'` split on the slash and cast raises `22P02`, and an error
-- raised inside a policy expression is not a refusal: it is a failed statement, and on a `select`
-- over a bucket holding one such object it fails the whole query for a reader who was entitled to
-- the others. Null is the fail-closed answer — `private.is_tour_admin(null)` is false — and every
-- object this app writes matches, because `sourceObjectPath` in src/lib/tour/upload.ts builds the
-- path and `source_storage_path_names_its_tour` refuses a row that disagrees with it. (It was in
-- `source.ts` until M2-08 moved it, so that the browser and the probes could read the same rule.)
--
-- **LOWERCASE ONLY, and the first draft was `[0-9a-fA-F]`, which put this function and that CHECK
-- into disagreement.** Postgres renders `uuid::text` lowercase always, so the CHECK — plain
-- `starts_with`, and therefore case-sensitive — accepts nothing else, while a case-insensitive
-- pattern here admitted an uppercase path to the bucket. Measured before narrowing:
-- `starts_with('B1A5E000-…/x', tour_id::text || '/')` is false while the old pattern resolved the
-- Tour, so a Tour admin posting past the app with an uppercase segment could write an object and
-- then never record a `source` row for it — a readable object no row points at, which is the one
-- orphan class this design says is tolerable only because it is unreachable. Narrowing is the
-- fail-closed direction: the app writes lowercase because `uuid::text` does, so anything else is a
-- hand-built request and is refused at both ends. `rls.sql` asserts the uppercase path is refused.
--
-- Not `security definer`: it reads nothing. It is in `private` for the same reason the membership
-- helpers are — `private` is outside PostgREST's exposed schemas, so it has no HTTP surface, and
-- schema USAGE is not re-checked when a stored policy expression runs (20260820232222).
create or replace function private.source_object_tour(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select substring(
    p_name
    from '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/'
  )::uuid;
$$;

comment on function private.source_object_tour(text) is
  'The Tour named by the first segment of a Sources-bucket object path, or null. The storage '
  'policies authorize on this, and public.source_storage_path_names_its_tour makes the row agree.';

-- The row agrees with the object ---------------------------------------------------------------
-- Added to M2-01's table rather than written there, because the convention it pins down did not
-- exist until this migration chose it. A text Source has no path and is unaffected.
alter table public.source
  add constraint source_storage_path_names_its_tour check (
    storage_path is null or starts_with(storage_path, tour_id::text || '/')
  );

comment on constraint source_storage_path_names_its_tour on public.source is
  'An image or PDF Source is held under its own Tour''s folder, so the storage policies and '
  'source_select_admin answer the same question (M2-02).';

-- Who may reach an object ----------------------------------------------------------------------
-- Three policies and deliberately not four. There is NO update policy, exactly as there is no
-- update grant on `source` itself (M2-01): a Source is kept verbatim, and a Source that can be
-- edited is not evidence. The practical consequence is that `upsert: true` on an upload fails —
-- which is right, because every path this app mints carries a fresh uuid and an upload landing on
-- an existing object would mean two Sources were about to claim one file.
--
-- `to authenticated` and no `anon` policy at all, which is what shuts a Share Link holder out. RLS
-- on `storage.objects` is the only gate there is here: `supabase_storage_admin` grants both `anon`
-- and `authenticated` full DML on that table, and neither grant is ours to revoke — it is shared
-- with every other bucket Supabase might serve. A table with no policy for a role is closed to it
-- (docs/adr/0002), and `supabase/tests/rls.sql` asserts that this bucket stays that way.
--
-- `bucket_id = 'source'` first in every expression, so nothing here can widen another bucket.

create policy source_objects_select_admin on storage.objects
  for select to authenticated
  using (
    bucket_id = 'source'
    and private.is_tour_admin(private.source_object_tour(name))
  );

create policy source_objects_insert_admin on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'source'
    and private.is_tour_admin(private.source_object_tour(name))
  );

-- ADR 0003's "individually deletable", at the object. The `source` row's own delete policy has
-- existed since M2-01; this is the half that lets the bytes go with it. `deleteSource` in
-- src/lib/tour/source.ts deletes the row first and removes the object second, and says why.
create policy source_objects_delete_admin on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'source'
    and private.is_tour_admin(private.source_object_tour(name))
  );
