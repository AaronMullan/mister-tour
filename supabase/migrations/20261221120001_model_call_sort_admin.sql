-- `sort` is admin-only, and the per-Person cap is 60 (M2-81, #84; ADR 0008).
--
-- `begin_model_call` is `20261216130000_sandbox.sql`'s verbatim, comments included, except for the
-- block headed "Who may spend a call on what", which adds `sort` to the admin-only purposes: `diff`
-- of the two definitions shows that block and nothing else. A sort, like a question, names no
-- Source, so the Source check below it needs no change; it is reached only for `extraction` and
-- `correction`.
--
-- THE CAP MOVES FROM 30 TO 60, by the owner's decision on 2026-12-17. ADR 0008 counts the sorter
-- against the cap like any other call, and the issue left open whether the cap moves with it. With
-- a card pending, an instruction is now two calls, a sort and an extraction, so 30 would have bought
-- about half the instructions it did. 60 keeps roughly the same number. What it doubles is the worst
-- case: a Person who spends all 60 on extractions has spent about $1.50 to $3.00 at the figures in
-- `20261216120001_model_call_cap.sql`, where 30 was $0.75 to $1.50. A sort runs on a small model and
-- costs far less than an extraction, but the cap counts rows, not dollars.
--
-- ONE CONSEQUENCE FOR SANDBOXES, said rather than changed. `private.sandbox_model_call_daily_cap()`
-- is also 60, so one visitor at their own cap can now spend every Sandbox's shared allowance for the
-- day, where until now it took two. Whether that number moves is the owner's call (ADR 0007).

create or replace function private.model_call_daily_cap()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 60;
$$;

comment on function private.model_call_daily_cap() is
  'How many model calls one Person may start in any 24 hours (M2-66; 60 since M2-81).';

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
  -- (ADR 0003, ADR 0006), and so is sorting, because only an admin's message has more than one
  -- reading: anybody else's is a question (ADR 0008). Questions are for anyone on the Tour. A Tour
  -- the caller cannot see and a Tour that does not exist get the same refusal.
  if p_purpose in ('extraction', 'correction', 'sort') then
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

  -- THE GLOBAL CAP (M3-09). Only for a call in a Sandbox, and only once the caller's own cap has
  -- admitted it, so a visitor at their own cap is told about their own cap and spends nothing here.
  --
  -- Every Sandbox reservation queues behind this one lock, taken after the per-Person one: always
  -- in that order, so two callers cannot each hold the lock the other wants. The first key is #9's
  -- number, as the per-Person lock's is #33's. The second is fixed; `create_sandbox` uses
  -- `(9, hashtext(account))`, and if one ever hashes to this the cost is a moment's wait, not a
  -- wrong answer.
  --
  -- Same `PT429` and the same detail and hint as the per-Person cap, so the screen can say when and
  -- how many. The message is what tells the two apart: `src/lib/tour/model-call.ts` reads it.
  if private.is_sandbox(v_org) then
    perform pg_advisory_xact_lock(9, 0);

    v_cap := private.sandbox_model_call_daily_cap();

    select count(*) into v_used
    from private.sandbox_model_call s
    where s.created_at > now() - interval '24 hours';

    if v_used >= v_cap then
      select s.created_at + interval '24 hours' into v_frees_at
      from private.sandbox_model_call s
      where s.created_at > now() - interval '24 hours'
      order by s.created_at
      offset v_used - v_cap
      limit 1;

      raise exception 'Sandbox model call cap reached'
        using errcode = 'PT429',
              detail  = to_json(v_frees_at) #>> '{}',
              hint    = v_cap::text;
    end if;

    insert into private.sandbox_model_call (id) values (v_id);
  end if;

  insert into public.model_call
    (id, organization_id, tour_id, source_id, person_id, purpose, status, model)
  values
    (v_id, v_org, p_tour_id, p_source_id, v_person, p_purpose, 'started', p_model);

  return v_id;
end;
$$;
