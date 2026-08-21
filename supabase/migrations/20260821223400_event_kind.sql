-- Which Event is the set time (M1c-04).
--
-- The Day Sheet spends orange on exactly two rows — the set and the van call — and AGENTS.md's
-- palette section says the same thing from the other end: orange has three uses, set time, van
-- call and primary action. Neither of those two rows is derivable from anything the schema holds
-- today. `event` has a free-text `title` and no type column, so "the set" would have to be found
-- by matching a string.
--
-- IT IS NOT PARSED OUT OF THE TITLE, and that is the whole decision. Matching on 'set' is a
-- heuristic over prose that fails silently the first time somebody types "Vance" or "Showtime"
-- or "MARISOL — 80 min", and it fails by rendering an ordinary grey row where the one thing every
-- person on the tour opens the sheet to check is supposed to be. M1c-03 turned down the identical
-- shortcut for the unresolved chip and for the same reason: ask the record a question it can
-- answer, and leave prose as prose.
--
-- WHY THE VALUES ARE THESE TWO AND NOT A VOCABULARY OF EVENT TYPES. Lobby call, load-in,
-- soundcheck, doors, support, catering, load-out are all ordinary schedule rows — they render
-- identically, so nothing downstream can tell them apart and a column that distinguished them
-- would be structure no screen reads. CONTEXT.md lists those words as examples of what an Event
-- is, not as a closed set, and the tour manager's own wording for them is worth more on the sheet
-- than a category would be. So `kind` is null for almost every Event, and null is the default.
--
-- THE LABEL STILL COMES FROM `title`. `kind` decides emphasis and nothing else: the row prints
-- the Event's own title in orange, so a bus tour writes "Bus call" and gets BUS CALL rather than
-- the enum's word. The value is spelled `van_call` because that is what the artboard and AGENTS.md
-- call this role; CONTEXT.md's Event entry says "bus call" for the same thing, and now records
-- which spelling the schema uses and why, so the glossary and the enum agree rather than merely
-- coexisting.
--
-- NOTHING FORBIDS TWO SETS ON ONE DAY, deliberately. A matinee and an evening show is a real day,
-- the sheet renders both as two orange rows without knowing it did anything unusual, and the one
-- reader that needs a single value — the Tour view's `set 21:00` — takes the first of the day and
-- says so. A unique index here would forbid a real thing to tidy up a caller; it is far easier to
-- add that constraint later than to unpick one people have started working around.

create type public.event_kind as enum ('set', 'van_call');

comment on type public.event_kind is
  'The two Events the Day Sheet draws in orange. Null — the default — is an ordinary schedule '
  'row. The label rendered is always the Event''s own title; this only decides emphasis.';

alter table public.event add column kind public.event_kind;

comment on column public.event.kind is
  'Which of the two emphasised rows this Event is, or null for an ordinary one. Never inferred '
  'from title (M1c-04).';

-- NO INDEX ON THIS COLUMN, which is worth stating because the first draft of this migration added
-- one. The only query that filters on `kind` is the Tour view asking for one Day's set time, and
-- `event_day_id_order_idx` from the core schema is already
-- `(day_id, day_offset, starts_at_local, sort_order)` — the same leading column and the same list.
-- It narrows to one Day's worth of Events, which is ten rows, and filtering `kind` across ten rows
-- is free. A partial index beside it would be a second thing to keep and a second thing to write
-- into every plan, bought with nothing.
