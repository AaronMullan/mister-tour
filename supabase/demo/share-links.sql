-- The demo's Share Links (M3-07): how a stranger reads mistertour.app without an account.
--
-- THE TOKENS ARE PUBLIC, ON PURPOSE. Each one is in the README, so writing it here as well gives
-- nothing away, and it makes the links the same on every database this runs against — a local
-- stack gets the README's links too. A Share Link reads one Day of the demo's fictional Tour and
-- the columns `20260823120000_share_link_surface.sql` grants to `anon`, and nothing else.
--
-- WRITTEN AS THE OWNER, because nobody else can. `public.create_share_link` is how a Tour admin
-- mints one, and the demo had no accounts at all when this was written (M3-07; M3-08 later invited
-- one presenter account, which a reset deletes again): an account on the demo's organization
-- would resolve ahead of any real organization the same person joined later, because
-- `private.current_person_id()` takes the oldest Person. So this inserts the row the function
-- would have, with the hash `private.hash_share_token` stores — `private.share_link_day_id()`
-- compares `token_hash` with that same function applied to the presented token. Measured on
-- 2026-12-07 after the reset: both links rendered their Day on mistertour.app and locally, and a
-- made-up token rendered the dead-link screen.
--
-- They expire at the end of 2036. `share_link.expires_at` is `not null`, and `create_share_link`
-- refuses an interval that is not in the future; ten years is "for as long as this demo exists"
-- without pretending a Share Link can be permanent.

insert into public.share_link (id, organization_id, day_id, token_hash, label, expires_at)
values
  ('de300000-0000-4000-8000-000000000001',
   'b1a5e000-0000-4000-8000-000000000001',
   'b1a5e000-0000-4000-8000-000000000023',
   private.hash_share_token('e93315b2aecbda9de20149b9ed339ac784be9e0d1ab0db785e7e3dc2ac8b463b'),
   'Demo: a show day',
   timestamptz '2036-12-31 00:00:00+00'),
  ('de300000-0000-4000-8000-000000000002',
   'b1a5e000-0000-4000-8000-000000000001',
   'b1a5e000-0000-4000-8000-000000000021',
   private.hash_share_token('ab6e8ff4c1980d526e7468f75bd7da2180d949472ca3aeaa9bd92fca726537d0'),
   'Demo: a travel day',
   timestamptz '2036-12-31 00:00:00+00')
on conflict (id) do nothing;
