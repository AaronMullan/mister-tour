-- M1c-08 — the Share Link's read surface, narrowed from tables to columns, and the contact the
-- artboard draws.
--
-- M1a-04 opened five doors for `anon` — `day`, `event`, `venue`, `tour`, `act` — each a whole-table
-- `grant select` behind a policy scoped to the link's Day. That was the right shape and the wrong
-- width, and the width was only visible once somebody asked what a logged-out promoter actually
-- receives. Measured against the local stack before a line of this was written, with a minted link
-- on the Big Sur show:
--
--   day?select=notes  →  "No cell signal on Highway 1 past Ragged Point. Open this sheet before
--                         you leave Ventura and it stays readable."
--   venue?select=notes → "Outdoor stage under the redwoods. No dock — hand carry from the pull-in.
--                         Gets cold fast after sundown; bring layers to the merch table."
--
-- Neither is drawn by `design/ShareLink.dc.html`, and not drawing them is not withholding them: the
-- publishable key is public by design (docs/adr/0002 puts the boundary in the policies, not in key
-- secrecy — `.env.example` says so in as many words), and a link holder knows their own token. So
-- whatever `anon` is granted, the holder can ask for at whatever column set they choose.
--
-- WHAT MAKES A NARROWER ANSWER POSSIBLE. RLS has no column filter, and this file said so for one
-- draft on the strength of that. Postgres *grants* are column-aware, though, and PostgREST honours
-- them — verified over the real path rather than reasoned about:
--
--   granted columns + the venue embed   →  200, the full Big Sur day
--   select=notes                        →  42501 permission denied for table day   (HTTP 401)
--   select=*                            →  42501 permission denied for table day   (HTTP 401)
--
-- Note which way that fails: an ungranted column takes down the **whole request** rather than
-- coming back null, so a screen asking for something it may not have is a loud error and never a
-- quietly empty line. That is the same fail-closed direction M1a-04 chose and the reason the
-- contact below is possible at all.
--
-- THIS IS NOT A RETREAT FROM WHOLE-RECORD VISIBILITY (docs/adr/0002). That decision is about rows,
-- and rows are still all-or-nothing: a policy admits the row or it does not, and there is no
-- redacted middle state for a screen to draw. The column list says which fields *exist* for `anon`
-- at all, which is the same kind of statement M1a-02's `revoke all` made about which tables do. It
-- also keeps the rule in the database, where the ADR wants it, rather than in a select string that
-- five read paths each have to remember.
--
-- The cost, stated so it is not discovered: every future column on these five tables is invisible
-- to a Share Link until somebody adds it here. That is the fail-closed direction on a table whose
-- readers are the least-trusted population in the system, and the failure is a 42501 in front of a
-- developer rather than a leak in front of a promoter.

-- The five doors, re-hung on columns ------------------------------------------------------------
-- `revoke` first: a table-level grant subsumes a column-level one, so leaving it in place would
-- make every list below decoration.
--
-- `organization_id` is on every list and is not drawn anywhere. It is the composite half of every
-- foreign key M1a-09 rewrote — `(venue_id, organization_id)`, `(tour_id, organization_id)` — so
-- PostgREST cannot resolve a single embed without reading it. Dropping it turns the whole sheet
-- into a 42501, which is how it was found.

revoke select on public.day from anon;
grant select (
  id, organization_id, tour_id, date, day_type, leg, venue_id, city, timezone, updated_at
) on public.day to anon;
-- Not `notes` — the tour manager's own working note, quoted above. Not `country`, which no screen
-- draws. Not `created_at` or `source_id`: when a record was written, and which email it was
-- extracted from, are the tour's business and not the promoter's.

revoke select on public.venue from anon;
grant select (id, organization_id, name, address, city, updated_at) on public.venue to anon;
-- `updated_at` on both `venue` and `event` feeds the footer's `updated 11:04` — the latest thing
-- that changed on the sheet, taken as a maximum across the rows the sheet draws (`updatedStampOf`).
-- This comment used to add "rather than the Day row's own stamp", and M1c-09 falsified that half:
-- `day.updated_at` now moves when an Event is written *or removed*, so it is the leading term
-- rather than the one being worked around. Both grants below still have that function as their
-- reader — see `updatedStampOf` for what each of its three terms is still doing. Granted
-- because it has a consumer: `ends_at_local` was on this list for one draft with none, and a review
-- asked what it was for. Nothing here is granted speculatively — a column with no reader is a
-- column nobody can justify narrowing back later.
-- Not `notes`, for the reason quoted above — venue notes are advance knowledge accumulated across
-- visits (CONTEXT.md), written by and for the touring party. Not `capacity`, which is commercially
-- somebody else's, and not `timezone`: the sheet prints the Day's zone, and the room's own is the
-- fallback for a Day that has not got one, which a Share Link's Day always has.

revoke select on public.event from anon;
grant select (
  id, organization_id, day_id, title, starts_at_local, day_offset, timezone,
  location, notes, sort_order, kind, updated_at
) on public.event to anon;
-- `notes` **is** granted here, and the difference from `day.notes` is not a judgement call about
-- tone. `design/ShareLink.dc.html` draws it: `80 minutes · hard curfew 22:30` under the orange SET
-- row, and `30 min` under Support, are `event.notes`. A schedule line's detail is the schedule.
--
-- WHAT ELSE THAT SHIPS, because a review pointed out that the example above is the flattering one
-- and the decision is wider than it. On the same fixture Day, `event.notes` also carries
-- `Hand carry from the pull-in — no dock` — which is a sentence out of `venue.notes`, withheld nine
-- lines above — and `Hwy 1 north · 4h 15m · no fuel after Cambria`, which is a routing note on a Day
-- whose `travel` table is deliberately shut. Both render on the promoter's sheet. Checked in the
-- built HTML rather than reasoned about.
--
-- Granted anyway, and deliberately: what makes a note reachable here is that a human put it on a
-- schedule row, and a schedule is the thing this link exists to send. `venue.notes` and `travel` are
-- withheld because nothing on the approved screen asks for them, not because those words are
-- secret — the same sentence is fine in one place and absent from the other because one is drawn and
-- one is not. The real consequence is for whoever writes the note: an Event's detail goes to
-- everybody the Day is shared with, and the Day's own note does not.

revoke select on public.tour from anon;
grant select (id, organization_id, act_id, name) on public.tour to anon;
-- The header needs the Tour's name and the Act it belongs to. Not `starts_on`/`ends_on` — the whole
-- routing's shape from a link to one Day — and not `archived_at`.

revoke select on public.act from anon;
grant select (id, organization_id, name) on public.act to anon;

-- The contact ----------------------------------------------------------------------------------
-- `design/ShareLink.dc.html` draws `TOUR MGR · Rae Okafor · +1 503 555 0198` under the venue
-- address, and that is a **tour** contact rather than a venue-side one — the artboard has no
-- PRODUCTION line, unlike `design/Main.dc.html`. So the widening M1c-07 deferred to this task
-- turns out not to be the one the approved screen asks for: `venue_person` stays closed, with no
-- `anon` grant and no policy, and the answer to its open question is "no, and here is the artboard
-- that says so" rather than a decision still pending.
--
-- What the artboard does ask for is `tour_person` and `person`, which is a wider door than
-- `venue_person` would have been — and the only reason it is defensible is the column list. A
-- holder gets a name and a number. `person.auth_user_id`, `email` and `notes` are not on the list,
-- so the request that asks for one is refused outright, and `select=*` with it.

grant select (id, organization_id, tour_id, person_id, role, access) on public.tour_person to anon;

-- Admins, not everybody on the Tour. `tour_person.access` is the only thing in the schema that
-- means somebody is running this, and a day sheet listing twelve crew with their mobile numbers is
-- a directory rather than a contact — the same argument `contactsOf` makes for a signed-in reader,
-- made in SQL here because this population cannot be trusted to have asked nicely.
--
-- `role` rides along because it is the label the sheet prints (TOUR MGR), and it is a free-text job
-- title rather than a permission (M1a-01). `access` rides along because the app filters on it as
-- well, and a column the policy tests but the caller cannot read makes the two disagree silently.
drop policy if exists tour_person_select_share_link on public.tour_person;
create policy tour_person_select_share_link on public.tour_person
  for select to anon
  using (
    tour_id = (select private.share_link_tour_id())
    and access = 'admin'
  );

grant select (id, organization_id, full_name, phone) on public.person to anon;

-- `security definer`, so a policy on `person` does not re-enter `tour_person`'s own policies from
-- inside a policy — the same reason `private.is_venue_contact` is one (M1c-07). Everything it
-- consults is a column on the row it is looking at or another `private` definer function, so there
-- is no path back to `person`.
create or replace function private.is_share_link_contact(p_person_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tour_person tp
    where tp.person_id = p_person_id
      and tp.tour_id = private.share_link_tour_id()
      and tp.access = 'admin'
  );
$$;

comment on function private.is_share_link_contact(uuid) is
  'Is this Person an admin of the Tour a live Share Link on this request grants? The contact '
  'design/ShareLink.dc.html draws, and the only Person a logged-out holder may read.';

drop policy if exists person_select_share_link on public.person;
create policy person_select_share_link on public.person
  for select to anon
  using ((select private.is_share_link_contact(id)));

-- The link's own expiry ------------------------------------------------------------------------
-- The artboard's header says `Shared day sheet · expires 4 Sep`, and nothing on the five doors can
-- answer it. `anon` has no grant on `share_link` and must never get one: the lookup happens inside
-- `private.share_link_day_id()`, which reads the table as its owner, and that is precisely what
-- stops a holder enumerating tokens (M1a-04).
--
-- So the answer arrives as a function rather than a table, in `public` because it has to be
-- callable over PostgREST and `private` is not an exposed schema — the same placement, for the same
-- reason, as `create_share_link`, the two invite functions and `can_admin_day` (AGENTS.md).
--
-- It tells a holder something they could work out by refreshing until the page stops loading, which
-- is the whole of what it discloses. Saying it on the page is the difference between a promoter
-- knowing to ask for a fresh link and a promoter finding a dead URL at 4pm.

-- ONE OWNER FOR "IS THIS LINK LIVE", which is a correction rather than a flourish. The first draft
-- of the function below copied M1a-04's four-part predicate — token present, hash matches, not
-- revoked, not expired — verbatim, making it the only copy outside the function built to hold it.
-- The other three `private.share_link_*_id()` helpers all derive from `share_link_day_id()`; this
-- one would have been the exception, and the failure mode of a second copy is that revocation stops
-- meaning the same thing in two places without anything failing.
--
-- So the predicate moves into `share_link_id()` and `share_link_day_id()` is redefined on top of it.
-- `create or replace` keeps the existing signature, so every policy written against it in M1a-04 is
-- untouched and does not need re-granting.

create or replace function private.share_link_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select sl.id
  from public.share_link sl
  where private.presented_share_token() is not null
    and sl.token_hash = private.hash_share_token(private.presented_share_token())
    and sl.revoked_at is null
    and sl.expires_at > pg_catalog.now()
  limit 1;
$$;

comment on function private.share_link_id() is
  'The live, unexpired, unrevoked Share Link on this request, or null. The only place the liveness '
  'rule is written; everything that needs it derives from here.';

create or replace function private.share_link_day_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select sl.day_id from public.share_link sl where sl.id = private.share_link_id();
$$;

-- Its own comment moves with it. M1a-04 set this to "Expiry and revocation are checked here", which
-- stopped being true the moment the body above became a lookup by id — the check moved one function
-- along. A `comment on function` is the database's own description of itself and goes stale exactly
-- as silently as a comment in a file.
comment on function private.share_link_day_id() is
  'The one Day a live Share Link on this request grants, or null. Liveness — expiry and revocation '
  'both — is decided by private.share_link_id(), which this derives from.';

create or replace function public.share_link_expires_at()
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select sl.expires_at from public.share_link sl where sl.id = private.share_link_id();
$$;

comment on function public.share_link_expires_at() is
  'When the Share Link on this request dies, or null if there is not a live one. The only thing a '
  'holder may learn about their own link row; anon has no select on share_link and must not.';

revoke all on function public.share_link_expires_at() from public;
grant execute on function public.share_link_expires_at() to anon, authenticated;
