-- May this reader drop a Source into this Tour? (M2-07)
--
-- One function, and it is the same move `public.can_admin_day` made for the day editor
-- (20260822030000_venue_contact.sql): a `security definer` wrapper over the `private` helper the
-- policies themselves call, so a screen deciding what to DRAW asks the database rather than
-- re-deriving the rule in TypeScript.
--
-- `tour_person` is readable to anyone on the Tour, so the app could work this out itself — and
-- would then own a second copy of an authorization rule in a second language with nothing keeping
-- the two in step. `src/lib/tour/day-editor.ts` records why that trade was refused there; the paste
-- box needs the identical answer, because `source_insert_admin` is `private.is_tour_admin(tour_id)`
-- and nothing else.
--
-- WHAT THIS IS NOT FOR. It decides what a screen draws, never what a write is allowed. The insert
-- still goes through `source_insert_admin` on the way past — a control merely absent from the HTML
-- is not a control that cannot be invoked, and every Server Function in this app is reachable by
-- direct POST from any route (src/lib/auth/person.ts).
--
-- WHY IT IS WORTH A ROUND TRIP AT ALL, since the alternative is to draw the box for everybody and
-- let the insert fail. The failure would arrive after the reader had pasted an email and waited,
-- and it would arrive from a Server Function that had already spent nothing — but the shape is the
-- one M1c-07 refused: a form whose every button fails. Crew see the CHAT tab, because the tab bar
-- is the same on every screen.

create or replace function public.can_admin_tour(p_tour_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.is_tour_admin(p_tour_id), false);
$$;

comment on function public.can_admin_tour(uuid) is
  'May the caller drop a Source into this Tour? The same question source_insert_admin asks, made '
  'callable so a screen can decide what to draw (M2-07).';

-- `from public, anon` and not `from public` alone. `anon` holds its own grant from the `postgres`
-- default ACL on the deployed project rather than one inherited through PUBLIC, so revoking PUBLIC
-- leaves it standing — which is exactly how `can_admin_day` was reachable logged-out for two days
-- (20260824220000_service_role_grants.sql has the measurement). The local stack cannot show the
-- difference: its default ACL for functions in `public` is `{postgres=X/postgres}`, so a
-- `revoke … from public` is sufficient here and insufficient there, and CI builds from migrations
-- onto a local stack. This line is therefore not testable by anything this repo runs.
revoke all on function public.can_admin_tour(uuid) from public, anon;
grant execute on function public.can_admin_tour(uuid) to authenticated;
