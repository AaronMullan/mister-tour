-- The per-Person daily cap on model calls (M2-66, #33; ADR 0006).
--
-- A call is RESERVED before the gateway is asked and FINISHED once after. `begin_model_call` checks
-- the cap and writes a `started` row under one lock, and the app does not call the gateway without the
-- id it returns. `finish_model_call` moves that row out of `started` exactly once, with what the call
-- cost. So the cap is enforced in the database, where a caller cannot skip it, and it is checked and
-- spent in one step.
--
-- WHY RESERVE, RATHER THAN COUNT AND THEN RECORD. Counting first and inserting when the call is done
-- leaves a gap as long as the call, which is seconds. Every request that arrives in that gap counts
-- the same number and goes ahead, so a script sending forty POSTs at once spends forty calls against
-- a cap of 30. That matters most for the visitors M3-09 lets in (ADR 0007). Reserving closes the gap:
-- the row that counts is written before the call it pays for. A call whose process dies partway also
-- leaves its `started` row counted, which is right, because the gateway may already have billed it.
--
-- WHAT THIS DOES TO M2-11's "NO UPDATE". `20260824230000_model_call.sql` says a written row is never
-- updated, because a correction to a meter cannot be told apart from an erasure. That still holds
-- for every row that has an outcome. The one update allowed is `started` to an outcome, once, made by
-- `finish_model_call` on the caller's own row. `authenticated` still holds no UPDATE grant, so that
-- function is the only path to it. Not enforced by a trigger as well, deliberately: the
-- `on delete set null` actions on `tour_id`, `source_id`, `changeset_id` and `person_id` are UPDATEs,
-- so a trigger refusing updates to finished rows would make a Tour impossible to delete.
--
-- WHAT IS STILL FORGEABLE, said plainly, since the first migration's version of this paragraph is
-- why this task exists. Both functions are callable over PostgREST by any signed-in Person, so a
-- Person can reserve calls they never make and finish their own row with any token counts. Both of
-- those affect only that Person's own rows. Reserving fake calls spends their own cap, and the cap
-- counts rows, not tokens. What nobody can do is spend a call without a row, write a row for anybody
-- else, or finish another Person's row. If a bill is ever computed from the token columns, the
-- finish has to move server-side (the secret key, or a signed receipt from the gateway). That is for
-- whichever task first computes money from these rows. Nothing does yet.
--
-- WHAT THIS DOES NOT BOUND. Each Person gets 30 calls. ADR 0007 gives every anonymous visitor a new
-- Person, so this caps a visit, not a visitor. The global cap M3-09 needs is counted from a record that
-- outlives a Sandbox, and its check is inside `begin_model_call`, beside this one, since
-- `20261216130000_sandbox.sql`.

-- The number, in one place. 30 calls in any 24 hours, chosen by the owner on 2026-12-16 with no
-- real-use figures to set it from: production is the demo, and the dogfood tour's rows went with
-- M3-07's reset. At M2-17's measured $0.0256 a warm call and M2-12's $0.049 a cold one, a Person at
-- the cap has spent about $0.75 to $1.50. **One row is up to three gateway requests, not one**:
-- `generateText` in `extract.ts` sets no `maxRetries`, so the AI SDK's default of two retries applies
-- (`maxRetriesArg ?? 2` in `ai/dist/index.js`). It retries only after a retryable failure (a 429, a
-- 5xx), which has usually produced no tokens, so the figure above should roughly hold.
-- UNVERIFIED: whether a retried attempt is ever billed. Raised by PR #64's review. A function and not a GUC or a table so that changing it is a
-- migration, which leaves the history of the number in this directory.
create or replace function private.model_call_daily_cap()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 30;
$$;

comment on function private.model_call_daily_cap() is
  'How many model calls one Person may start in any 24 hours (M2-66).';

-- Rolling 24 hours, not a calendar day, because a calendar day needs a zone and this one has none
-- that is right. A tour crosses zones, and the Person's own zone is not recorded anywhere. Rolling
-- also means the answer to "when can I go again?" is a moment and not a midnight, which is what the
-- screen says.

create or replace function public.begin_model_call(
  p_tour_id   uuid,
  p_purpose   public.model_call_purpose,
  p_model     text,
  p_source_id uuid default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_person    uuid := private.current_person_id();
  v_org       uuid;
  v_cap       integer := private.model_call_daily_cap();
  v_used      integer;
  v_frees_at  timestamptz;
  v_id        uuid;
begin
  if v_person is null then
    raise exception 'Not signed in as a Person' using errcode = 'insufficient_privilege';
  end if;

  -- Who may spend a call on what. Proposing and correcting are admin-only, as Sources are
  -- (ADR 0003, ADR 0006). Questions are for anyone on the Tour. A Tour the caller cannot see and a
  -- Tour that does not exist get the same refusal.
  if p_purpose in ('extraction', 'correction') then
    if not private.is_tour_admin(p_tour_id) then
      raise exception 'Only a tour admin can do that' using errcode = 'insufficient_privilege';
    end if;
  elsif not private.is_tour_member(p_tour_id) then
    raise exception 'Not on this tour' using errcode = 'insufficient_privilege';
  end if;

  -- An extraction and a Correction are always about a Source, and it has to be one on this Tour, or
  -- the row would point the Source's spend at the wrong Tour. The admin check above already covers
  -- whether the caller may read that Source.
  if p_purpose in ('extraction', 'correction') and p_source_id is null then
    raise exception 'An % is about a Source', p_purpose using errcode = 'invalid_parameter_value';
  end if;

  if p_source_id is not null and not exists (
    select 1 from public.source s where s.id = p_source_id and s.tour_id = p_tour_id
  ) then
    raise exception 'No such source on this tour' using errcode = 'no_data_found';
  end if;

  select t.organization_id into v_org from public.tour t where t.id = p_tour_id;

  -- One Person's reservations queue behind each other, and nobody else's do. A transaction-level
  -- advisory lock, released when this function's transaction commits, which over PostgREST is the
  -- end of this one call. The count below is a new statement after the wait, so under READ COMMITTED
  -- (PostgREST's level) it takes a new snapshot and sees the row the previous holder committed. That
  -- is the same reasoning as `20261208130000_tour_keeps_an_admin.sql`. The first key is fixed so
  -- these locks cannot collide with any other advisory lock the app ever takes. It is #33's number.
  perform pg_advisory_xact_lock(33, hashtext(v_person::text));

  select count(*) into v_used
  from public.model_call m
  where m.person_id = v_person
    and m.created_at > now() - interval '24 hours';

  if v_used >= v_cap then
    -- When the caller can go again: when enough of the counted calls have aged out of the window to
    -- leave one free. With exactly `v_cap` counted that is the oldest; if the cap was lowered and
    -- more are counted, it is a later one.
    select m.created_at + interval '24 hours' into v_frees_at
    from public.model_call m
    where m.person_id = v_person
      and m.created_at > now() - interval '24 hours'
    order by m.created_at
    offset v_used - v_cap
    limit 1;

    -- `PT429` is PostgREST's own convention: a SQLSTATE of `PT` and an HTTP status is answered with
    -- that status, so this is a 429 over HTTP and a code the app can test for. The detail is the
    -- moment in ISO 8601 and the hint is the cap, so the screen can say both without a second read.
    raise exception 'Model call cap reached'
      using errcode = 'PT429',
            detail  = to_json(v_frees_at) #>> '{}',
            hint    = v_cap::text;
  end if;

  v_id := gen_random_uuid();

  insert into public.model_call
    (id, organization_id, tour_id, source_id, person_id, purpose, status, model)
  values
    (v_id, v_org, p_tour_id, p_source_id, v_person, p_purpose, 'started', p_model);

  return v_id;
end;
$$;

comment on function public.begin_model_call(uuid, public.model_call_purpose, text, uuid) is
  'Reserve one model call for the signed-in Person against their daily cap, before the gateway is '
  'called, and return the row id finish_model_call takes. Raises PT429 at the cap (M2-66).';

create or replace function public.finish_model_call(
  p_call               uuid,
  p_status             public.model_call_status,
  p_latency_ms         integer,
  -- Defaulted rather than required, so that "the gateway did not say" is an omitted key and not a
  -- zero. Every token count is nullable on the table for that reason (M2-11).
  p_changeset_id       uuid    default null,
  p_input_tokens       integer default null,
  p_cache_read_tokens  integer default null,
  p_cache_write_tokens integer default null,
  p_output_tokens      integer default null,
  p_reasoning_tokens   integer default null,
  p_total_tokens       integer default null
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_person uuid := private.current_person_id();
  v_source uuid;
begin
  if p_status = 'started' then
    raise exception 'A call is finished with how it ended' using errcode = 'invalid_parameter_value';
  end if;

  -- The caller's own row, still open. Anything else (another Person's, a finished one, one that does
  -- not exist) is the same answer, so this cannot be used to find out which ids are real.
  select m.source_id into v_source
  from public.model_call m
  where m.id = p_call
    and m.person_id = v_person
    and m.status = 'started'
  for update;

  if not found then
    raise exception 'No such call to finish' using errcode = 'no_data_found';
  end if;

  -- The Changeset has to be one this call's Source produced. The foreign key already keeps it in the
  -- organization; this keeps a meter row from claiming somebody else's proposal.
  if p_changeset_id is not null and not exists (
    select 1 from public.changeset c where c.id = p_changeset_id and c.source_id = v_source
  ) then
    raise exception 'That changeset is not from this source' using errcode = 'invalid_parameter_value';
  end if;

  update public.model_call
  set status             = p_status,
      changeset_id       = p_changeset_id,
      input_tokens       = p_input_tokens,
      cache_read_tokens  = p_cache_read_tokens,
      cache_write_tokens = p_cache_write_tokens,
      output_tokens      = p_output_tokens,
      reasoning_tokens   = p_reasoning_tokens,
      total_tokens       = p_total_tokens,
      latency_ms         = p_latency_ms
  where id = p_call;
end;
$$;

comment on function public.finish_model_call(
  uuid, public.model_call_status, integer, uuid, integer, integer, integer, integer, integer, integer
) is
  'Record how a reserved model call ended and what it cost. Moves the caller''s own row out of '
  'started, once (M2-66).';

-- `from public, anon` and then to `authenticated`, the shape every function in `public` here takes.
-- The `anon` half matters on the deployed project, whose default ACL hands `anon` execute on every
-- new function (`20260822030000_venue_contact.sql` is the two days that went wrong).
revoke all on function public.begin_model_call(uuid, public.model_call_purpose, text, uuid)
  from public, anon;
grant execute on function public.begin_model_call(uuid, public.model_call_purpose, text, uuid)
  to authenticated;

revoke all on function public.finish_model_call(
  uuid, public.model_call_status, integer, uuid, integer, integer, integer, integer, integer, integer
) from public, anon;
grant execute on function public.finish_model_call(
  uuid, public.model_call_status, integer, uuid, integer, integer, integer, integer, integer, integer
) to authenticated;
