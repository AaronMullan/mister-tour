-- Writing an approved Changeset to the tour, in one transaction (M2-06).
--
-- docs/adr/0003 ends with a human approving proposals item by item. This is the other half of that
-- sentence: what happens after they do. Two functions, and the reason both exist is the same one —
-- PostgREST gives one statement per request, and neither of these is one write.
--
--   `create_changeset` writes the Changeset and its items together. M2-04 wrote them as two
--   statements and could not do otherwise, so a failure between them left an empty Changeset that
--   won M2-05's live-Changeset query ("status = 'proposed' and the newest created_at") over the
--   good one a retry would write. It carried a best-effort `update … set status = 'discarded'` to
--   soften that, and its own comment said the real fix was one function here.
--
--   `apply_changeset` writes every approved item across up to ten tables, stamps each one, and
--   closes the Changeset. Halfway through is the state that must not exist: a booking written
--   against a Day whose creation failed is worse than nothing written at all, because nobody is
--   told to look for it.
--
-- SECURITY INVOKER, AND IT IS THE DECISION IN THIS FILE.
--
-- Every other function this repo put in `public` was `security definer` (M2-64's `revise_changeset`
-- and `undo_revision` are invoker since, for this file's reason), because each has a rule of
-- its own to enforce that no policy expresses — who may mint a Share Link, who may claim an invite.
-- This one has no such rule. It writes `day`, `event`, `venue`, `accommodation`,
-- `accommodation_booking`, `travel`, `person` and `venue_person`, and who may write each of those
-- is already settled, per table, by the policies M1a-02 and M1a-03 wrote. A `security definer`
-- function bypasses all sixteen of them and would have to re-derive the lot — which is precisely
-- what docs/adr/0002 exists to stop ("there is no filtering to write and none to forget").
--
-- Note the asymmetry it would have had to re-derive, because it is not obvious: reviewing a
-- Changeset is TOUR admin (M2-01), and writing a Venue, an Accommodation, a Person or a Venue
-- contact is ORGANIZATION admin. Those coincide today — `private.is_org_admin` is "administers at
-- least one Tour in this organization", which a Tour admin is by construction — and a definer
-- function hard-coding that coincidence would be a security check derived from a fact about a
-- helper function two migrations away.
--
-- WHAT INVOKER COSTS, both measured rather than assumed.
--
--   `private` is unreachable from here. `revoke usage on schema private from public` (M1a-01) is
--   re-checked when a function body runs, unlike a stored policy expression — measured: an invoker
--   function calling `private.can_admin_changeset` as `authenticated` fails with `42501 permission
--   denied for schema private`. So authorization is not a call to a helper: it is that the SELECT
--   below returns no row to a caller `changeset_select_admin` does not admit. `auth.uid()` is
--   reachable from an invoker body and was measured in the same run.
--
--   An UPDATE no policy admits matches zero rows and reports success — the shape the day editor
--   and M2-05's own writes are built around. So every write here counts its rows and raises. An
--   INSERT is the other way about and raises `42501` itself.
--
-- ONE SENTENCE IN THE BODY BELOW IS STALE AND IS LEFT THAT WAY ON PURPOSE. The comment beside the
-- `tour_id` union still reads "the only one of the eight that does, and a rule survives the ninth
-- target"; M2-22 made it ten and the rule did survive, which is the half worth having. It is not
-- corrected because a comment inside a PL/pgSQL body is stored in `pg_proc.prosrc`, so editing it
-- here makes CI's `db diff` report the whole function as drift — measured in M2-22, and now a bullet
-- in AGENTS.md. Fixing it means `create or replace` in a new migration, which is a second copy of
-- three hundred lines for a number. The header is the place that is free to be current.
--
--   NOTHING HERE MAY USE `RETURNING`, and the reason took a while to find because the error names
--   the wrong policy. `RETURNING` is a read of the row just written, so the table's SELECT policies
--   have to admit it — and `person_select_colleague` admits a Person to the reader's own row or to
--   somebody they share a Tour with, which a Person created seconds ago is neither. Measured, as
--   the seeded Tour admin: `insert into public.person (full_name, organization_id) values (…)`
--   succeeds, and the identical statement with `returning id` fails with `new row violates
--   row-level security policy for table "person"` — the message for the WITH CHECK that in fact
--   passed. So a create generates its own `id` before the insert and an update takes `target_id`,
--   and both count rows with `get diagnostics`. The same trap was waiting for the PEOPLE screen,
--   which M2-28 item 3 built and which takes this shape rather than a function of its own, and for
--   anything else that creates a contact. (This said "M2-02's Person
--   screen"; M2-02 is the private Sources bucket and creates no Person.)

-- Two columns the model may not propose ---------------------------------------------------------
--
-- `tour_id` was handed here by M2-04, which closed it in `extract.ts`'s Zod schema — the strict
-- union has no `tour_id` on any branch — and recorded that the CHECK is where it belongs if a
-- second writer of `changeset_item` ever exists. `apply_changeset` is not a second writer, but it
-- is a second *reader* that turns `proposed` into a write, and `authenticated` holds an insert
-- grant on `changeset_item`, so the Zod schema is not the only door. A Day carries the only
-- `tour_id` among the targets, and moving one to another Tour in the same organization is a
-- change an approver reads as a uuid meaning nothing.
--
-- `person.email` on an update is the rule `CREATE_ONLY_COLUMNS` in `src/lib/tour/extract.ts`
-- states, and PR #43's review found why it has to exist: `scripts/invite.mts` and
-- `create_person_invite` both fall back to `person.email`, so one approved plausible line — "Priya's
-- address is now …" — redirects an unclaimed Person's next invite, and clicking it claims that
-- Person and whatever `tour_person` access they carry. That is the docs/adr/0005 binding made by a
-- forwarded email, which is what `changeset_item_proposes_no_reserved_columns` prevents for
-- `auth_user_id`. A create stays allowed, deliberately: an email is what disambiguates two people
-- at one venue, and a Person created from a Source is on no Tour, so claiming them grants nothing.
--
-- The two rules are stated twice on purpose and in different registers. `extract.ts` refuses at
-- resolution time and writes a sentence a human reads next to the email ("that is where the next
-- invite is sent"); the CHECK refuses at insert time for every writer and says nothing useful. The
-- constraint is the authority; the TypeScript is the explanation. Neither can be derived from the
-- other, so each names the other in a comment.

alter table public.changeset_item
  drop constraint changeset_item_proposes_no_reserved_columns;

alter table public.changeset_item
  add constraint changeset_item_proposes_no_reserved_columns
  check (not (proposed ?| array[
    'id', 'organization_id', 'source_id', 'tour_id', 'created_at', 'updated_at', 'auth_user_id'
  ]));

alter table public.changeset_item
  add constraint changeset_item_proposes_no_create_only_columns
  check (operation = 'create' or not (target = 'person' and proposed ? 'email'));

-- Writing a Changeset ---------------------------------------------------------------------------

create or replace function public.create_changeset(
  p_source_id uuid,
  p_items     jsonb,
  p_refused   jsonb default '[]'::jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_organization_id uuid;
  v_changeset_id    uuid;
begin
  -- Read under RLS, so this is `source_select_admin` answering and not a check written here. A
  -- caller who may not read the Source gets no row, and the message says nothing about whether one
  -- exists — the same answer `/auth/sign-in` gives an address nobody invited.
  select s.organization_id
    into v_organization_id
    from public.source s
   where s.id = p_source_id;

  if v_organization_id is null then
    raise exception 'No such source' using errcode = 'no_data_found';
  end if;

  -- `jsonb_array_elements` raises on a non-array, but only after the Changeset row is inserted,
  -- which inside one transaction is harmless and outside a transaction is exactly the bug this
  -- function exists to remove. Refusing first says the true thing in a message a caller can act on.
  if pg_catalog.jsonb_typeof(p_items) <> 'array' then
    raise exception 'Items must be a JSON array' using errcode = 'invalid_parameter_value';
  end if;

  if pg_catalog.jsonb_typeof(p_refused) <> 'array' then
    raise exception 'Refusals must be a JSON array' using errcode = 'invalid_parameter_value';
  end if;

  insert into public.changeset (organization_id, source_id, refused)
  values (v_organization_id, p_source_id, p_refused)
  returning id into v_changeset_id;

  insert into public.changeset_item
    (organization_id, changeset_id, sort_order, operation, target, target_id, proposed)
  select v_organization_id,
         v_changeset_id,
         (i ->> 'sort_order')::integer,
         (i ->> 'operation')::public.changeset_operation,
         (i ->> 'target')::public.changeset_target,
         (i ->> 'target_id')::uuid,
         i -> 'proposed'
    from pg_catalog.jsonb_array_elements(p_items) i;

  return v_changeset_id;
end;
$$;

comment on function public.create_changeset(uuid, jsonb, jsonb) is
  'Writes a proposed Changeset and all of its items in one transaction (M2-06). Tour admins only, '
  'by RLS rather than by a check in the body.';

revoke all on function public.create_changeset(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.create_changeset(uuid, jsonb, jsonb) to authenticated;

-- Applying one ----------------------------------------------------------------------------------

create or replace function public.apply_changeset(p_changeset_id uuid)
returns table (
  applied_item_id   uuid,
  applied_sort      integer,
  applied_operation public.changeset_operation,
  applied_target    public.changeset_target,
  applied_row_id    uuid
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_organization_id uuid;
  v_source_id       uuid;
  v_tour_id         uuid;
  v_status          public.changeset_status;
  v_applied_by      uuid;
  v_now             timestamptz := pg_catalog.now();
  v_undecided       integer;
  v_approved        integer;
  v_already         integer;
  v_item            record;
  v_columns         text[];
  v_uuid_columns    text[];
  v_unknown         text[];
  v_row             jsonb;
  v_key             text;
  v_value           jsonb;
  v_reference       text[];
  v_names           integer;
  v_column_list     text;
  v_row_id          uuid;
  v_rows            integer;
  -- sort_order (as text) -> the uuid that item wrote. What `item/<n>` resolves against, and the
  -- reason `changeset_item_sort_order_unique` is a correctness constraint rather than a tidy one.
  v_written         jsonb := '{}'::jsonb;

  /*
   * EVERY REFUSAL BELOW CARRIES THIS AS ITS HINT, AND THE SCREEN READS IT.
   *
   * `src/app/changeset/[id]/actions.ts` shows the reader `error.message` when the hint is this
   * string and a generic sentence otherwise, because the two kinds of failure here are not alike.
   * "Item 4 edits a day that has been deleted since it was proposed" is worth reading — it says
   * which item to reject — where `22007 invalid input syntax for type time: "25:00"` is a Postgres
   * sentence about a value, addressed to nobody.
   *
   * A marker rather than a list of sqlstates on the TypeScript side, because the codes are not
   * discriminating: `23503` is raised deliberately by the forward-reference check here AND by a
   * real foreign key on the write two lines later, and the app cannot tell those apart from the
   * code. It also keeps the SQL suites reading in condition names (`when no_data_found then`)
   * rather than in a custom errcode nothing can name.
   */
  READER constant text := 'safe to show the reader';

  /*
   * EVERY MESSAGE COUNTS ITEMS FROM 1, BECAUSE THE SCREEN DOES.
   *
   * `sort_order` is 0-based in the column and `src/lib/tour/changeset-review.ts` renders a forward
   * reference as `from item ${sortOrder + 1}` — so the Person stored at `sort_order` 3 is "item 4"
   * everywhere a reader has ever seen it. The first version of this function quoted storage
   * instead, and the two sentences landed on the same screen naming different cards by the same
   * number: the card said "Priya Raghunathan — new, from item 4" while the refusal under the button
   * said "names item/3". Caught by pressing the button rather than by reading.
   *
   * The renumbering is for prose only. `applied_sort` in the returned table is the stored
   * `sort_order`, because that is data a caller joins on rather than a sentence somebody reads.
   */
begin
  /*
   * TWO LOCKS, AND THE FIRST DRAFT TOOK ONLY ONE.
   *
   * The Changeset row stops two admins pressing WRITE at once: both would otherwise read
   * `proposed`, both apply, and write every create twice — there is no unique key on `event` or
   * `person` that would stop it. The second transaction blocks here and, under READ COMMITTED,
   * re-reads the row it was waiting for, so it sees `applied` and refuses below.
   *
   * That is not the whole story, and the comment here said it was. Nothing in `decideItem` or
   * `rejectRemaining` touches `changeset` — they update `changeset_item` — so a decision sails
   * past that lock, and READ COMMITTED gives each statement in this body its own snapshot. So:
   * A presses WRITE with nothing undecided, B's tab presses UNDO in the gap between the count and
   * the loop, and the loop writes the four items still approved and closes the Changeset over a
   * fifth left `proposed`. The screen draws no control on a Changeset that is not `proposed`, so
   * that proposal is unreachable forever — the exact outcome the undecided guard exists to
   * prevent — and `applyChangeset` reports it saved. Raised by PR #49's review and measured both
   * ways against the local stack, with one session holding the locks for five seconds and another
   * timing the decision write: against the Changeset lock alone the write completed in **2.4ms**,
   * and against both locks it blocked for **4.0s**, until the apply committed.
   *
   * Locking the item rows is what makes the guard a decision about a set that cannot move. A
   * decision arriving mid-apply blocks until this commits and then meets
   * `changeset_item_applied_only_when_approved`, which is the right refusal for it.
   */
  select c.organization_id, c.source_id, c.status
    into v_organization_id, v_source_id, v_status
    from public.changeset c
   where c.id = p_changeset_id
     for update;

  if v_organization_id is null then
    raise exception 'No such changeset'
      using errcode = 'no_data_found', hint = READER;
  end if;

  if v_status <> 'proposed' then
    raise exception 'This changeset is %, so there is nothing left to write', v_status
      using errcode = 'object_not_in_prerequisite_state', hint = READER;
  end if;

  select s.tour_id
    into v_tour_id
    from public.source s
   where s.id = v_source_id;

  if v_tour_id is null then
    raise exception 'The source behind this changeset could not be read'
      using errcode = 'no_data_found', hint = READER;
  end if;

  -- The second lock. Separate from the count because `for update` may not be combined with an
  -- aggregate, and before it because a row counted after it moved is the bug above.
  perform 1
    from public.changeset_item ci
   where ci.changeset_id = p_changeset_id
     for update;

  select pg_catalog.count(*) filter (where ci.status = 'proposed'),
         pg_catalog.count(*) filter (where ci.status = 'approved'),
         pg_catalog.count(*) filter (where ci.applied_at is not null)
    into v_undecided, v_approved, v_already
    from public.changeset_item ci
   where ci.changeset_id = p_changeset_id;

  /*
   * Already-written items under a still-proposed Changeset cannot arise from this function, which
   * closes the Changeset in the same transaction that stamps them. It is here because
   * `changeset_item` is writable by any Tour admin over PostgREST, and applying on top of a
   * hand-stamped row would write the same record twice.
   */
  if v_already > 0 then
    raise exception 'This changeset has % item(s) already written, which a proposed changeset cannot have',
      v_already using errcode = 'object_not_in_prerequisite_state', hint = READER;
  end if;

  /*
   * EVERY ITEM HAS TO BE DECIDED, AND THAT IS A PRODUCT DECISION RATHER THAN A TECHNICAL ONE.
   *
   * Writing only the approved half and closing the Changeset would leave the undecided items
   * unreachable forever: `changeset.status` is no longer `proposed`, so a later apply refuses, and
   * nothing else in the app writes an item. The reader would have approved three of nine, written
   * three, and silently lost six proposals they had not read yet — the failure ADR 0003's whole
   * shape is against.
   *
   * The alternative — leaving the Changeset open after a partial write — makes `applied` mean
   * "some of this" and gives `changeset_applied_together` nothing to say. So the queue must be
   * finished first, which is exactly what REJECT ALL on the review screen is for.
   */
  if v_undecided > 0 then
    raise exception 'Decide the remaining % item(s) first — writing a changeset writes every approved item and closes it',
      v_undecided using errcode = 'object_not_in_prerequisite_state', hint = READER;
  end if;

  if v_approved = 0 then
    raise exception 'Nothing in this changeset is approved, so there is nothing to write'
      using errcode = 'object_not_in_prerequisite_state', hint = READER;
  end if;

  /*
   * Who applied it, best-effort — M2-01 says so in as many words, and pairs `status` with
   * `applied_at` rather than with the actor for exactly this reason.
   *
   * This repeats `private.current_person_id()` rather than calling it, because `private` is
   * unreachable from an invoker body (see the header). The repetition is four lines and is safe to
   * be wrong about in a way the helper is not: this decides whose name is on a record of something
   * that already happened, where the helper decides who may read the tour. `person_select_colleague`
   * admits a Person to their own row, so this reads under RLS like everything else.
   */
  select p.id
    into v_applied_by
    from public.person p
   where p.auth_user_id = (select auth.uid())
   order by p.created_at, p.id
   limit 1;

  for v_item in
    select ci.id, ci.sort_order, ci.operation, ci.target, ci.target_id, ci.proposed
      from public.changeset_item ci
     where ci.changeset_id = p_changeset_id
       and ci.status = 'approved'
     order by ci.sort_order
  loop
    /*
     * WHICH COLUMNS THIS ITEM MAY WRITE, AS A RULE RATHER THAN A LIST.
     *
     * Every column of the target table, minus the seven the CHECK above refuses. Not a per-target
     * allow-list restated from `COLUMNS` in `src/lib/tour/extract.ts`: a ninth column added to a
     * table and to that union would then be silently unwritable here, which is the drift
     * `REFERENCE_COLUMNS` is exported to avoid on the other side.
     *
     * Read out of `pg_attribute` and not `information_schema.columns`, which shows only the columns
     * the calling role holds a privilege on — that would make the answer depend on the caller and
     * turn a missing grant into "no such column".
     */
    select pg_catalog.array_agg(a.attname),
           pg_catalog.array_agg(a.attname) filter (where a.atttypid = 'pg_catalog.uuid'::regtype)
      into v_columns, v_uuid_columns
      from pg_catalog.pg_attribute a
      join pg_catalog.pg_class c on c.oid = a.attrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relname = v_item.target::text
       and a.attnum > 0
       and not a.attisdropped;

    select pg_catalog.array_agg(k)
      into v_unknown
      from pg_catalog.jsonb_object_keys(v_item.proposed) k
     where not (k = any(v_columns));

    if v_unknown is not null then
      raise exception 'Item % proposes % on %, which is not a column of that table',
        v_item.sort_order + 1, pg_catalog.array_to_string(v_unknown, ', '), v_item.target
        using errcode = 'undefined_column', hint = READER;
    end if;

    /*
     * An item proposing nothing, which `changeset_item_proposed_is_object` allows and
     * `resolveProposals` refuses upstream — so it arrives only from a hand-written row, which any
     * Tour admin may insert over PostgREST. Refused here rather than by a CHECK on the column,
     * because `{}` breaks nothing until this point: M2-05 renders it as "This proposes no fields"
     * quite happily, and a CHECK would also outlaw the `{}` filler several assertions in
     * `constraints.sql` use as a payload they do not care about. Without this the column list is
     * NULL and `format` emits `update public.day set () = (select  from …)` — `42601 syntax
     * error at or near ")"`, with no hint, so the screen says only that nothing was written.
     * Found by PR #49's review.
     */
    if v_item.proposed = '{}'::jsonb then
      raise exception 'Item % proposes no fields, so there is nothing to write for it',
        v_item.sort_order + 1
        using errcode = 'invalid_parameter_value', hint = READER;
    end if;

    v_row := v_item.proposed;

    /*
     * `item/<sort_order>` — the forward reference M2-04 settled on, resolved against what the item
     * it names actually wrote. Recognised by the column's TYPE and not by a copy of
     * `REFERENCE_COLUMNS`: a uuid column can never legitimately hold the string `item/4`, and a
     * text column that does is somebody's notes rather than a reference.
     *
     * `v_written` only ever holds items already applied in this loop, so a reference to a rejected
     * item, or to one later in the order, finds nothing and raises. M2-05 draws that caveat on the
     * dependent card before anybody presses WRITE; this is the same fact where it cannot be
     * scrolled past.
     */
    for v_key, v_value in select key, value from pg_catalog.jsonb_each(v_row)
    loop
      if pg_catalog.jsonb_typeof(v_value) = 'string' and v_key = any(v_uuid_columns) then
        -- Bounded, so `item/99999999999999999999` is not an item number at all rather than a
        -- `22003 out of range for type integer` from the cast below. It then falls through to the
        -- ordinary bad-uuid path, which is where every other unusable value lands.
        v_reference := pg_catalog.regexp_match(v_value #>> '{}', '^item/(\d{1,9})$');

        if v_reference is not null then
          v_names := v_reference[1]::integer;

          if not (v_written ? v_names::text) then
            raise exception
              'Item % depends on item % in %, and nothing was written for item % — that item was rejected, or it comes later in the order',
              v_item.sort_order + 1, v_names + 1, v_key, v_names + 1
              using errcode = 'foreign_key_violation', hint = READER;
          end if;

          v_row := pg_catalog.jsonb_set(v_row, array[v_key], v_written -> v_names::text);
        end if;
      end if;
    end loop;

    v_row_id := null;

    if v_item.operation = 'create' then
      /*
       * PROVENANCE IS WRITTEN HERE AND NEVER TAKEN FROM THE PROPOSAL — M2-01's sentence, and the
       * CHECK above is what makes it true rather than merely intended. `organization_id` and
       * `tour_id` come from the Source, so a Day lands on the Tour the email was dropped into and
       * nowhere else. Union last, so these win over anything in `proposed`.
       *
       * `tour_id` by asking whether the table has one rather than by naming `day`: it is the only
       * one of the eight that does, and a rule survives the ninth target.
       */
      v_row_id := pg_catalog.gen_random_uuid();

      v_row := v_row || pg_catalog.jsonb_build_object(
        'id', v_row_id,
        'organization_id', v_organization_id,
        'source_id', v_source_id
      );

      if 'tour_id' = any(v_columns) then
        v_row := v_row || pg_catalog.jsonb_build_object('tour_id', v_tour_id);
      end if;

      select pg_catalog.string_agg(pg_catalog.quote_ident(k), ', ' order by k)
        into v_column_list
        from pg_catalog.jsonb_object_keys(v_row) k;

      /*
       * `jsonb_populate_record` against the table's own row type does every cast — `"11:00"` to
       * `time`, `"press"` to `day_type`, `"2026-09-02T16:00"` to `timestamp` — and raises on a
       * value the column cannot hold, which is the answer wanted. Every identifier interpolated
       * here came out of `pg_attribute` above, so `%I` is quoting names this database already has.
       *
       * An INSERT no policy admits raises 42501 rather than matching zero rows, so this branch
       * needs no row count where the UPDATE below does. And it does not ask for the id back — see
       * the header: `returning` is a read, and a Person nobody shares a Tour with yet is not one
       * this reader may make. The id is generated above instead, which is also what makes it
       * available to `item/<n>` regardless of what the SELECT policies would have allowed.
       */
      execute pg_catalog.format(
        'insert into public.%I (%s) select %s from pg_catalog.jsonb_populate_record(null::public.%I, $1)',
        v_item.target::text, v_column_list, v_column_list, v_item.target::text
      )
      using v_row;
    else
      select pg_catalog.string_agg(pg_catalog.quote_ident(k), ', ' order by k)
        into v_column_list
        from pg_catalog.jsonb_object_keys(v_row) k;

      /*
       * SOURCE_ID IS NOT TOUCHED BY AN UPDATE, and that is a decision rather than an omission.
       *
       * M2-01's own comment gives the column a meaning that overwriting would destroy: "null is the
       * ordinary value here … a screen reading this column has to treat null as 'a human put this
       * here', not as missing data." A Venue somebody typed in and an email later corrected the
       * address of would then claim to have come out of that email entirely, which is a false
       * sentence about the other nine fields — and `on delete set null` makes it worse, since
       * deleting the newer Source would clear provenance the older one still justified.
       *
       * The honest record of an edit is `changeset_item.applied_id`, which M2-01 calls the other
       * half of provenance and which is exact: every line that ever touched this row, in order,
       * with the Source behind each. `source_id` stays what it has always meant — where the record
       * came into being.
       *
       * `organization_id` in the predicate is belt and braces over RLS: a `target_id` naming a row
       * in another organization would be refused by policy anyway, and this makes it a miss rather
       * than a refusal.
       */
      execute pg_catalog.format(
        'update public.%I set (%s) = (select %s from pg_catalog.jsonb_populate_record(null::public.%I, $1)) '
        'where id = $2 and organization_id = $3',
        v_item.target::text, v_column_list, v_column_list, v_item.target::text
      )
      using v_row, v_item.target_id, v_organization_id;

      get diagnostics v_rows = row_count;
      v_row_id := v_item.target_id;

      /*
       * Zero rows — counted rather than read back, for the `returning` reason in the header. This
       * is what M2-01 predicted: `target_id` has no foreign key, so the record may have been
       * deleted between the proposal and this. It is an error and not a skip — the whole
       * transaction goes back, and the reader rejects that item and writes the rest. Silently
       * closing a Changeset with an approved item that never landed is the one outcome nobody
       * would go looking for.
       *
       * It also covers an UPDATE no policy admits, which matches zero rows and reports success.
       * The two cannot be told apart from here and the message says both.
       */
      if v_rows = 0 then
        raise exception
          'Item % edits a % that could not be written — it has been deleted since it was proposed, or this account may not write it',
          v_item.sort_order + 1, v_item.target
          using errcode = 'no_data_found', hint = READER;
      end if;
    end if;

    update public.changeset_item ci
       set applied_at = v_now,
           applied_id = v_row_id
     where ci.id = v_item.id;

    get diagnostics v_rows = row_count;

    if v_rows <> 1 then
      raise exception 'Could not record item % as written', v_item.sort_order + 1
        using errcode = 'insufficient_privilege';
    end if;

    v_written := v_written || pg_catalog.jsonb_build_object(v_item.sort_order::text, v_row_id);

    applied_item_id   := v_item.id;
    applied_sort      := v_item.sort_order;
    applied_operation := v_item.operation;
    applied_target    := v_item.target;
    applied_row_id    := v_row_id;
    return next;
  end loop;

  update public.changeset c
     set status      = 'applied',
         applied_at  = v_now,
         applied_by  = v_applied_by
   where c.id = p_changeset_id;

  get diagnostics v_rows = row_count;

  if v_rows <> 1 then
    raise exception 'Could not close this changeset' using errcode = 'insufficient_privilege';
  end if;

  return;
end;
$$;

comment on function public.apply_changeset(uuid) is
  'Writes every approved item of a proposed Changeset to its table in one transaction, stamps each '
  'item with what it wrote, and closes the Changeset (M2-06, docs/adr/0003). Refuses while anything '
  'is undecided. Authorization is RLS on every table it touches, not a check in the body.';

revoke all on function public.apply_changeset(uuid) from public, anon;
grant execute on function public.apply_changeset(uuid) to authenticated;
