-- What a model call cost, kept (M2-11).
--
-- M2-04 made this repo's first request that costs money per invocation, and `extractChangeset`
-- returns `usage` to its caller and writes it nowhere. There is no screen and no caller yet — the
-- only caller today is `scripts/probe-extract.mts` — so the
-- window to start measuring is now, before M2-05 and M2-07 put a chat box in front of it. A token
-- count is not backfillable: a call that has already happened cannot be re-measured, and every
-- extraction run between here and a pricing decision is a data point that either exists or does
-- not.
--
-- This is deliberately NOT a billing table. There is no plan, no subscription, no limit and no
-- entitlement check anywhere in this migration, because none of those can be designed before the
-- pricing decision they encode — see "Monetization, when it happens" in docs/BACKLOG.md, which
-- lists what this defers and what it would take. What is here is the measurement, which is useful
-- on its own: M2-10's eval set needs exactly this row to answer "did that prompt change make
-- extraction worse, or only more expensive", and neither half of that question is answerable from
-- a Changeset.
--
-- WHY THE METER IS ON THE CALL AND NOT ON `changeset`. Three reasons, any one of which is enough.
--
--   A Source can be extracted more than once. M2-01 refused `unique (source_id)` on `changeset`
--   precisely so that re-extracting after a prompt change does not overwrite a Changeset somebody
--   already decided on — so calls outnumber Changesets by design, and columns on `changeset` would
--   record the last one.
--
--   A call that fails writes no Changeset at all. `extractChangeset` throws on a schema violation
--   and on a truncated answer, and both of those are calls that were paid for in full. Those are
--   the rows most worth having: an extraction that cost 16,000 output tokens and produced nothing
--   is the failure mode a price has to cover.
--
--   `changeset` cascades from `source`, and ADR 0003 makes a Source individually deletable. So
--   usage columns there would mean tidying up an inbox erases the record of what it cost.

create type public.model_call_purpose as enum ('extraction');

comment on type public.model_call_purpose is
  'What the model was asked to do. One value today; the read-side chat parked in docs/BACKLOG.md '
  'would be the second, and it is an enum now so that adding it does not mean backfilling a guess '
  'over every row written before it.';

-- The four values are the four outcomes `extractChangeset` can actually reach, one per branch, and
-- they are worth reading against that function rather than as generic statuses. **There are five as
-- of M2-15**, which added `repaired` in `20260825210000_model_call_repaired.sql` and describes it
-- there; this list is left at four because it is what this migration created:
--
--   ok                the model answered and the answer matched the schema.
--   schema_violation  `NoObjectGeneratedError` — it answered and the answer did not fit.
--   truncated         `NoOutputGeneratedError` — it stopped before finishing, most often past
--                     `maxOutputTokens`. Distinct from the above because the cost profile is the
--                     opposite: output tokens are at the ceiling rather than wherever the model
--                     stopped.
--   error             everything else. A gateway 401/403, an abort, a socket. Usually zero tokens
--                     and often no usage reported at all, which is why the token columns are
--                     nullable.
create type public.model_call_status as enum ('ok', 'schema_violation', 'truncated', 'error');

create table public.model_call (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organization (id) on delete cascade,

  -- Nullable, and `on delete set null` rather than the cascade every other tour-scoped table here
  -- carries. A meter a delete can zero is not a meter: deleting a Tour mid-period would otherwise
  -- silently remove its spend from the organization's total, and the organization is the entity
  -- that would ever be billed. The insert policy below still requires a Tour, so null only ever
  -- arrives afterwards and never at write time.
  tour_id          uuid,

  -- Same nulling as the seven provenance columns M2-01 added, for the same reason and with the
  -- same consequence: deleting the email clears which email it was, and does not remove the fact
  -- that a call was made or what it cost.
  source_id        uuid,

  -- Null when the call failed, and null when the call succeeded but writing the Changeset did not.
  -- Those two are told apart by `status`, which describes the model call and never the write.
  changeset_id     uuid,

  purpose          public.model_call_purpose not null,
  status           public.model_call_status not null,

  -- The gateway's model id verbatim (`anthropic/claude-opus-5` when this was written; M2-10 moved
  -- `EXTRACTION_MODEL` to `anthropic/claude-opus-4.8`), not an enum. It is somebody
  -- else's namespace, it changes without this repo's involvement, and a row written under a model
  -- id that no longer exists still has to read back as what it was.
  model            text not null,

  -- Six columns rather than two, taken from `LanguageModelUsage` in the AI SDK — read out of
  -- `node_modules/ai/dist/index.d.ts` at ai@7.0.78, where `inputTokenDetails` carries
  -- `noCacheTokens`, `cacheReadTokens` and `cacheWriteTokens` and `outputTokenDetails` carries
  -- `reasoningTokens`.
  --
  -- "Mirroring" is what the first version of this said and it is a column short: that type has
  -- seven numeric fields and this table keeps six, dropping `inputTokenDetails.noCacheTokens`
  -- (and `outputTokenDetails.textTokens`). Which matters more than one missing integer, because of
  -- what the SDK puts in the field that IS kept: `asLanguageModelUsage` sets
  -- `inputTokens: usage.inputTokens.total`, so **`input_tokens` below is INCLUSIVE of the cache
  -- columns beside it**. Fresh input is `input_tokens - cache_read_tokens - cache_write_tokens`,
  -- and that subtraction is what the rates further down apply to. Anybody reconstructing money
  -- from these rows who multiplies `input_tokens` by the input rate will overcharge every cached
  -- call. Adding `no_cache_tokens` would make it unambiguous; today it is derivable, so this says
  -- so rather than adding a column M2-11 cannot fill retroactively. **It is owned by the
  -- monetization block under "Parked" in docs/BACKLOG.md**, beside `cost_micros` and
  -- `rate_version` — "the obvious later fix" was what this said until M2-05, which is a sentence
  -- with no task behind it and therefore nobody's.
  --
  -- Splitting cached input from uncached input is the whole point of keeping this shape. Cache
  -- reads and cache writes are priced differently from fresh input — an order of magnitude apart in
  -- each direction — so a single `input_tokens` figure cannot be converted into money at all once
  -- caching is on, and it cannot be split apart afterwards. It also makes the caching question
  -- itself measurable: `cache_read_tokens` staying at zero across a burst of extractions is what
  -- would show that the prompt prefix is not being reused (recorded against M2-10, which measured it
  -- at zero across 52 calls and handed the change on; M2-12 made it, and this column is what says so
  -- on every run).
  --
  -- ALL NULLABLE, including on a successful call, and that is not laziness. Every field of
  -- `LanguageModelUsage` is `number | undefined` in that same file, because what a provider reports
  -- is the provider's business. `0` and "the gateway did not say" are different facts and a meter
  -- that cannot tell them apart will eventually be asked to explain a bill.
  input_tokens       integer,
  cache_read_tokens  integer,
  cache_write_tokens integer,
  output_tokens      integer,
  reasoning_tokens   integer,
  total_tokens       integer,

  -- Wall clock around the gateway request only, measured in `extractChangeset`. Not a cost, but the
  -- other half of what a rate limit or a Server Action timeout would be argued from (M2-07).
  latency_ms       integer,

  created_at       timestamptz not null default now(),

  -- No `cost_micros` and no `rate_version`, deliberately. Money is reconstructible from `model`,
  -- the token columns and `created_at` for as long as the historical rate list survives, so the
  -- cheap insurance is to write today's rates down rather than to add columns nobody can fill in
  -- yet: as of 2026-08-24 `anthropic/claude-opus-5` is $5.00 per million input tokens and $25.00
  -- per million output, and Anthropic's cached input is billed at roughly 0.1x for a read and 1.25x
  -- for a write. Stamping a cost per row is the right shape the moment anyone is charged for this,
  -- because a rate that changed must not silently reprice history — two columns and a migration,
  -- listed with the rest of it in docs/BACKLOG.md.

  -- M1a-09's composite pairing, so a call cannot name a Tour in another organization. All three are
  -- nullable, and a composite foreign key with a NULL in it is satisfied without being checked
  -- (MATCH SIMPLE, the default), which is what makes `on delete set null` on one column legal here.
  constraint model_call_tour_id_fkey
    foreign key (tour_id, organization_id)
    references public.tour (id, organization_id)
    on delete set null (tour_id),

  constraint model_call_source_id_fkey
    foreign key (source_id, organization_id)
    references public.source (id, organization_id)
    on delete set null (source_id),

  constraint model_call_changeset_id_fkey
    foreign key (changeset_id, organization_id)
    references public.changeset (id, organization_id)
    on delete set null (changeset_id),

  -- A Changeset is something a call produced, so it cannot be there when the call did not succeed.
  -- The converse is not asserted and must not be: `status = 'ok'` with no Changeset is the ordinary
  -- record of the write having failed after the model answered.
  --
  -- **The predicate below is no longer the live one.** M2-15 widened it to
  -- `status in ('ok', 'repaired')` in `20260825210001_model_call_repaired_check.sql`, because a
  -- repaired call produces a Changeset too. The name was kept deliberately, so a reader grepping
  -- for it lands here first — which is why this says so rather than leaving the check to read as
  -- current. The sentence above is unchanged and still right about what it asserts.
  constraint model_call_changeset_only_when_ok
    check (changeset_id is null or status = 'ok')
);

comment on table public.model_call is
  'One row per request to a model provider, written whether or not the request succeeded. A meter, '
  'not a bill: it records tokens and never money, and nothing in the app reads it to decide '
  'anything (M2-11).';

-- The two questions this table exists to answer, and nothing else. Spend over a period for an
-- organization, and "what did this Source cost" from the review screen M2-05 will build.
create index model_call_organization_id_created_at_idx
  on public.model_call (organization_id, created_at desc);

create index model_call_source_id_idx
  on public.model_call (source_id)
  where source_id is not null;

-- Grants and policies ---------------------------------------------------------------------------
-- The revoke is not belt-and-braces and this migration would be wrong without it. Production's
-- default privileges for `postgres` in `public` are `anon=arwdDxtm, authenticated=arwdDxtm` on
-- tables, so a table created by a migration starts OPEN to a logged-out request there and is closed
-- only by a line like the one below — measured and written up in
-- `20260824220000_service_role_grants.sql`, and parked as a structural fix in docs/BACKLOG.md. A
-- local stack disagrees, so the omission would pass every check that runs here.

revoke all on public.model_call from anon, authenticated;
grant select, insert on public.model_call to authenticated;
grant all on public.model_call to service_role;

alter table public.model_call enable row level security;

-- NO UPDATE AND NO DELETE, for either role, in this migration or any other. A written row is what
-- happened. There is no correction path because a correction to a meter is indistinguishable from
-- an erasure, and the alternative — leaving a bad row and writing a second one — is the honest one.
-- Note that this is a stronger statement than `changeset`'s no-delete: that table grants update so
-- a Changeset can be discarded, and there is no equivalent state here.

-- SELECT IS ORGANIZATION-SCOPED, AND THAT IS THE OPPOSITE OF WHAT M2-01 CHOSE FOR `source`.
-- Worth reading twice, because the two tables sit next to each other and disagree on purpose.
--
-- A Source is content: a forwarded email in full, routinely carrying a guarantee, a deal memo and a
-- promoter's mobile, which is why ADR 0003 makes it tour-admin and why an admin on Tour A has no
-- business reading Tour B's advances. A `model_call` row is an invoice line, and spending is the
-- organization's question, so the organization's admins are the right people to see it.
--
-- BE HONEST ABOUT WHAT THAT EXPOSES, because the first version of this paragraph was not. It said
-- the row "carries no tour content at all — a purpose, a status, a model id and six integers",
-- and the row also carries `tour_id`, `source_id`, `changeset_id`, `latency_ms` and `created_at`.
-- `private.is_org_admin` is "administers AT LEAST ONE Tour in this organization", so an admin on
-- Tour A — the person ADR 0003 walls out of Tour B's advances — can enumerate every extraction
-- Tour B ran: how many, when, how long each took, and roughly how large each pasted advance was,
-- since `input_tokens` scales with the Source. That is activity, volume and timing.
--
-- Accepted, with the reasoning stated rather than assumed away. No content crosses: `source` select
-- is still tour-admin, so a PostgREST embed off `source_id` returns nothing and the uuids are
-- opaque — the same trade M2-01 already took when it declined a column-level grant to hide
-- `source_id` from Share Link holders. What an org admin gains is the shape of the bill they are
-- already paying, which is the thing this table exists to show them. If that ever stops being an
-- acceptable trade, the fix is narrowing this policy to `is_tour_admin(tour_id)` and losing
-- organisation-wide totals — not a column-level grant, which is the failure mode M1c-08 documents.
--
-- The concrete consequence, asserted in `supabase/tests/rls.sql` rather than left as a claim: the
-- fixture admin reads ONE Source and TWO model calls, because the second Tour in that organization
-- is one they do not administer. Those two numbers sitting side by side in the expectations table
-- are this decision; if the scoping were ever narrowed to the Tour, the suite fails on the second.
create policy model_call_select_org_admin on public.model_call
  for select to authenticated
  using (private.is_org_admin(organization_id));

-- Insert is tour-scoped even though select is not, and it requires a Tour: every call this app can
-- make is made in the course of extracting a Source that belongs to one, and `tour_id` is nullable
-- only so that deleting a Tour later does not take the meter with it.
--
-- BE HONEST ABOUT WHAT THIS DOES NOT DO. `authenticated` holds the insert grant, so this row is
-- written by the same session client that made the call rather than by anything privileged — which
-- means an admin can, through PostgREST, insert `model_call` rows that describe calls that never
-- happened. That is deliberate and it is safe only for as long as nothing reads this table to make
-- a decision: today the forgery inflates a number the forger is the only reader of. The moment a
-- limit or a bill is computed from these rows, this grant is wrong and the write has to move behind
-- a `security definer` function or a trigger, exactly as `mark_day_viewed` did for the same reason
-- (M1c-09). Written down here and in docs/BACKLOG.md because it is the kind of thing that reads as
-- settled once it has survived a few migrations.
create policy model_call_insert_tour_admin on public.model_call
  for insert to authenticated
  with check (tour_id is not null and private.is_tour_admin(tour_id));
