-- M1c-09 — the two halves of "has this Day changed since you last looked".
--
-- Half one is a stamp that can answer the question at all. Half two is `day_view`, which records
-- when each Person last read each Day, and `public.mark_day_viewed` which moves it.

-- 1. A Day's stamp has to see its own schedule -----------------------------------------------
--
-- `private.set_updated_at` is BEFORE UPDATE, and BEFORE UPDATE is the whole problem: it fires on
-- the row being written and cannot fire for a row being inserted or removed. So editing an Event
-- moved `event.updated_at` and left `day.updated_at` exactly where it was, and deleting one moved
-- nothing at all. `updatedStampOf` in `src/lib/tour/share-link.ts` worked around it for the Share
-- Link footer by taking a maximum over the rows still present, which is blind to a deletion by
-- construction — pull the support slot at 16:00 and the footer still says 09:00.
--
-- A note on the claim that deferral came with, since this migration is where it gets settled.
-- Both `share-link.ts` and the M1c-09 backlog entry said `set_updated_at` was on `day` and `event`
-- "and on nothing else — checked in `pg_trigger`, not assumed". `pg_trigger` says fourteen tables:
-- the eleven from the core-schema loop plus `venue_person`, `changeset` and `changeset_item`.
-- `venue` is one of them, which matters because `updatedStampOf` reads `venue.updated_at` in the
-- same expression. The operative half — BEFORE UPDATE, so blind to INSERT and DELETE — holds for
-- all fourteen, so the deferral was right about the mechanism and wrong about the census. Both
-- sentences are corrected in this branch.
--
-- WHICH TABLES TOUCH THE DAY: `event`, AND ONLY `event`.
--
-- The first version of this migration also hung the trigger on `travel` and
-- `accommodation_booking`, on the reasoning that all three name exactly one Day and are drawn on
-- exactly that Day's sheet. That was wrong, and an adversarial review caught it. `day.updated_at`
-- is granted to `anon` (`20260823120000_share_link_surface.sql`) and is the leading term in
-- `updatedStampOf`, so it is the `updated 16:40` a logged-out promoter reads in the Share Link
-- footer. Those two tables are precisely the ones a Share Link holder reads **zero** rows of —
-- `rls.sql` calls that pairing "ADR 0002's whole reason for existing" — so stamping from them
-- publishes the timing of touring-party edits to the least-trusted population in the system, on a
-- link that can be forwarded and screenshotted.
--
-- Measured, before it was changed: with the booking trigger in place, editing a
-- `visibility = 'staff'` booking moved `day.updated_at` from 19:58:33.340 to 19:58:33.454, and
-- `has_column_privilege('anon', 'public.day', 'updated_at', 'select')` is true. The promoter's
-- footer would have moved for a record they cannot see the existence of.
--
-- `event` carries no `visibility` column at all, so every row that moves this stamp is one every
-- reader of the sheet — signed in or holding a link — can already see. That is the property worth
-- having, and it is why the line is drawn at the schema rather than at a judgement about which
-- edits feel sensitive.
--
-- THE COST, STATED SO IT IS NOT DISCOVERED. A Travel leg or a hotel booking that changes does not
-- move the Day's stamp, so it marks nothing and it does not date the Share Link footer. Today that
-- cost almost nothing until M2-28 item 4 — nothing in the app wrote `travel` at all, and the only
-- write to `accommodation_booking` was the staff/tour toggle in the day editor, which is the single
-- leakiest thing that could have moved it. **That day has now come**: the day editor's TRAVEL
-- section writes both tables, so a corrected flight time marks nothing for the crew. The answer is
-- still what this comment said it was — a second stamp that `anon` cannot read, not a wider one that
-- it can — and re-hanging this trigger would trade a leak for a marker. **M2-32** in docs/BACKLOG.md
-- owns it; it was recorded against M1c-09 while it was still theoretical.
--
-- `venue` is out for a different reason and always was: it is organization-level and outlives any
-- Tour, so touching it would fan out to every Day that ever played the room, across Tours the
-- editor may not administer. `updatedStampOf` reaches a corrected address through its own
-- `venue.updated_at` term instead.

create or replace function private.touch_day_updated_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day_ids uuid[];
begin
  -- OLD is unassigned on INSERT and NEW on DELETE, so branch rather than coalesce. The UPDATE arm
  -- carries both because an Event can be moved between Days, and both sheets changed when it was.
  if tg_op = 'INSERT' then
    v_day_ids := array[new.day_id];
  elsif tg_op = 'DELETE' then
    v_day_ids := array[old.day_id];
  else
    -- Sorted and de-duplicated, which is not tidiness. Two transactions each moving an Event
    -- between the same pair of Days, in opposite directions, would otherwise take the two `day`
    -- row locks in opposite orders and deadlock. Sorting gives every writer the same order.
    select array_agg(id order by id)
      into v_day_ids
      from (select distinct unnest(array[new.day_id, old.day_id]) as id) ids;
  end if;

  update public.day d
     set updated_at = pg_catalog.now()
   where d.id = any(v_day_ids);

  return null;
end;
$$;

-- FOR EACH ROW rather than a statement-level trigger with `REFERENCING NEW TABLE`, which would
-- write the Day once per statement instead of once per Event. Considered and not done: a day
-- editor save is a handful of Events on one Day, so the saving is a handful of row versions on a
-- table holding a tour's worth of rows, and the transition-table form is meaningfully more code to
-- get the three `tg_op` arms right in. Worth revisiting if anything ever writes Events in bulk —
-- M2's extraction apply is the candidate.

comment on function private.touch_day_updated_at() is
  'Moves day.updated_at when a row that is drawn on the Day''s sheet is written or removed. '
  'AFTER INSERT OR UPDATE OR DELETE, which is the half private.set_updated_at cannot do.';

-- `security definer`, and the honest reason is narrower than the one this comment first gave. It
-- claimed that without it `day_update_admin` would filter the UPDATE to zero rows and the stamp
-- would fail silently. A review checked the schema and that cannot happen as things stand:
-- `day_update_admin` is `is_tour_admin(tour_id)`, every policy admitting a write to `event` is
-- `can_admin_day(day_id)` = `is_tour_admin(day_tour_id(day_id))` — the same predicate — and
-- `authenticated` holds table UPDATE on `day`. Anyone who can fire this trigger already passes it.
--
-- It stays because the stamp is bookkeeping and not a permission decision, and the two predicates
-- agreeing is a fact about today's policies rather than a rule anybody wrote down. If they ever
-- diverge, this must keep working rather than start silently not-working — and an UPDATE filtered
-- by RLS matches zero rows rather than raising, so that failure would be invisible. Who may write
-- an Event is settled by `event_insert_admin` and friends long before this runs.
--
-- No recursion: `day` has no trigger that writes back to any of these three. `day_set_updated_at`
-- fires on the UPDATE above and sets the same value again, which is harmless and left alone rather
-- than special-cased.
--
-- Postgres checks EXECUTE on a trigger function when the trigger is CREATED, not when it fires, so
-- this needs no grant — the same reason `private.set_updated_at` works with `private` revoked from
-- public. `supabase/tests/rls.sql` asserts that with `has_function_privilege` rather than by
-- provoking a denial: a function EXECUTE denial raised under `set local role` segfaults this
-- Postgres image (AGENTS.md).

-- One trigger. The function is written against `day_id` and would attach to `travel` and
-- `accommodation_booking` unchanged, which is exactly the mistake the block above describes — so
-- read it before adding a second `create trigger` here.

create trigger event_touch_day
  after insert or update or delete on public.event
  for each row execute function private.touch_day_updated_at();

-- 2. When this Person last read this Day ------------------------------------------------------
--
-- One row per Person per Day. `viewed_at` is the whole row: there is no `created_at` recording the
-- first view and no `updated_at` beside a column that is already a timestamp of the last write,
-- because nothing reads either and a column with no reader is one nobody can justify narrowing
-- back later (the rule M1c-08's anon grants were argued from).
--
-- The composite foreign keys are M1a-09's, for M1a-09's reason: `organization_id` is what a
-- multi-tenant world will filter on, and Postgres refuses a row whose organization disagrees with
-- the Person's or the Day's rather than leaving it to a policy that is not asking that question.
--
-- `on delete cascade` on both sides. A Day pulled from the routing or a Person removed from the
-- organization takes their view rows with them; there is nothing here worth keeping past either.

create table public.day_view (
  organization_id  uuid not null references public.organization (id) on delete cascade,
  person_id        uuid not null,
  day_id           uuid not null,
  viewed_at        timestamptz not null default now(),

  constraint day_view_pkey primary key (person_id, day_id),

  constraint day_view_person_id_fkey
    foreign key (person_id, organization_id)
    references public.person (id, organization_id)
    on delete cascade,

  constraint day_view_day_id_fkey
    foreign key (day_id, organization_id)
    references public.day (id, organization_id)
    on delete cascade
);

comment on table public.day_view is
  'When a Person last read a Day (M1c-09). Absent means never read, which the app draws as '
  'nothing rather than as new.';

-- The primary key answers the only two reads there are — one Day for this Person, and this
-- Person's rows across a Tour's Days — because `person_id` is its leading column. The
-- organization index is the convention every other table here follows.
create index day_view_organization_id_idx on public.day_view (organization_id);
create index day_view_day_id_idx on public.day_view (day_id);

alter table public.day_view enable row level security;

-- Supabase hands `anon` and `authenticated` the full grant bag on every new table in `public`, so
-- a new table starts wide open behind RLS alone — on the deployed project, which is the side that
-- matters; a local stack under CLI 2.115.0 hands out less (see M1a-02's note and M1d-08).
-- Narrow it the way M1a-02 did: nothing for `anon`,
-- and SELECT only for `authenticated` — every write goes through `mark_day_viewed` below, so
-- INSERT and UPDATE are not granted at all rather than granted and then policed.
revoke all on public.day_view from anon, authenticated;
grant select on public.day_view to authenticated;

-- Your own rows and nobody else's. Not scoped to Tour membership on top of that: a row you wrote
-- for a Day you have since been taken off is a fact about you, and hiding it would make the Day
-- silently unread rather than read. What that Day *contains* is still the Day policies' answer.
drop policy if exists day_view_select_own on public.day_view;
create policy day_view_select_own on public.day_view
  for select to authenticated
  using (person_id = (select private.current_person_id()));

-- No insert, update or delete policy, deliberately. A table with RLS on and no policy for an
-- action is closed to that action, and the only writer is the definer function below.

-- 3. Moving the stamp ---------------------------------------------------------------------------
--
-- A `security definer` function in `public` rather than an upsert from the app, for the three
-- reasons the invite functions are (docs/adr/0005, and `create_share_link` before them): the rule
-- about who may do it stays in the database, it has to be callable over PostgREST and `private` is
-- not an exposed schema, and it can write a row the caller has no grant to write.
--
-- It buys two things an upsert could not. `organization_id` is derived from the Day here instead
-- of being sent by a client that would have to be trusted to send the right one. And `greatest`
-- makes the stamp monotonic: two renders of the same sheet racing cannot move a reader's
-- last-viewed backwards and re-flag a Day they have already read.
--
-- `can_read_day` is the gate, so this stamps only Days the caller may actually read — otherwise
-- it is an oracle for which Day ids exist, on the same ids M1c-08 hands to promoters. A Day the
-- caller cannot read and a Day that does not exist both return false, which is the same answer
-- `src/app/day/[id]/page.tsx` gives for the same reason.
--
-- **`p_viewed_at` is the instant the page was rendered, not the instant this runs, and the gap is
-- not academic.** The Day Sheet reads `day.updated_at`, sends a response, and stamps afterwards in
-- an `after` callback; a write committing in between would be recorded as seen by a reader who was
-- never shown it, and — because the comparison is `updated_at > viewed_at` — would never be
-- marked again. Stamping the render instant closes the window rather than narrowing it. A review
-- found this; the default keeps every other caller honest.
--
-- Bounded at both ends. `least(..., now())` so a caller cannot stamp the future and suppress the
-- marker for good, and `greatest(existing, ...)` so it cannot move a reader's stamp backwards.

create or replace function public.mark_day_viewed(
  p_day_id     uuid,
  p_viewed_at  timestamptz default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_person_id       uuid := private.current_person_id();
  v_organization_id uuid;
  -- `least`, `greatest` and `coalesce` are SQL constructs rather than functions, so they resolve
  -- under `search_path = ''` without qualification. `now()` is a real function and is qualified.
  v_viewed_at       timestamptz := least(coalesce(p_viewed_at, pg_catalog.now()), pg_catalog.now());
begin
  if v_person_id is null then
    return false;
  end if;

  if not private.can_read_day(p_day_id) then
    return false;
  end if;

  select d.organization_id into v_organization_id
    from public.day d
   where d.id = p_day_id;

  insert into public.day_view (organization_id, person_id, day_id, viewed_at)
  values (v_organization_id, v_person_id, p_day_id, v_viewed_at)
  on conflict (person_id, day_id) do update
    set viewed_at = greatest(day_view.viewed_at, excluded.viewed_at);

  return true;
end;
$$;

comment on function public.mark_day_viewed(uuid, timestamptz) is
  'Records that the signed-in Person has read this Day, as of the instant the page was rendered. '
  'Returns false rather than raising when there is no Person or the Day is not theirs to read.';

revoke all on function public.mark_day_viewed(uuid, timestamptz) from public, anon;
grant execute on function public.mark_day_viewed(uuid, timestamptz) to authenticated;
