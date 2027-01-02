---
status: accepted
---

# A Tour has a kind, and a trip is one

Decided in M3-12 (#27), in a grilling session with the owner on 2026-12-30. **Amends ADR 0007 in
part**: a visitor chooses a tour or a trip, and their Sandbox is copied from that kind's template.
There are two templates, each rebuilt from its own demo organization and written by nothing else.

The app generalizes beyond touring, to a group trip such as a vacation, by giving a **Tour** a
**kind**: `touring` or `trip`. It does not do it by rewriting the model in neutral words. The
glossary and the code keep Tour, Day, Event and the rest; a trip's readers see it called a Trip.
The kind is set when the Tour is created and never changes. It decides which touring-only parts
apply. A trip has no **Act**, no **Venue**, no set or van call, and its Days are only `travel` or
`off`. Who sees what does not change: a trip's admins are its staff, shown to its readers as
**organisers**, and staff-only records and Share Links work as they do on a tour. Live music stays
the product's first use and a trip is its second. The glossary's intro says so now; the README
will once the demo trip ships (M3-25).

## Why

The test #27 set was how far the model generalizes "without losing what makes it good for touring".
Most of the model was already neutral: Day, Event, Travel, Accommodation, Assignment, Person, Day
Sheet, Visibility, Share Link, and the whole Thread of ADR 0006, which that ADR already said was not
touring-specific. Only five concepts were touring's own: the Act, the Venue, the day types, and the
set and van call. A kind on the Tour is one place to say which of those apply. It leaves touring's
words, which are a tour manager's own and which the extraction prompt is written in, exactly where
they are.

**Each touring-only concept was weighed for a trip and dropped, not stretched.**

- **Venue.** A Venue is worth having because it builds up notes from repeat visits, and a family
  does not go back to the same trattoria the way a band goes back to the same room. A place on a
  trip is an Event's free-text `location`.
- **The set and the van call.** These are two of the palette's three uses of orange. A trip gets
  no equivalent, so orange keeps its meaning. A "leave by" time on a trip is an Event titled
  "Check out 11:00".
- **Day types.** A trip uses `travel` and `off` only. `Travel` means the same on both kinds. `Off`
  on a trip is an ordinary day, and draws no chip, since every vacation day is a day off. A set of
  trip-only types (free day, excursion) was rejected because those lines are fuzzy, and a
  category people cannot tell apart gets picked at random, by a reader and by a model alike.

**Who sees what was kept because a trip has the same three audiences as a tour**: the people
running it, the people on it, and an outsider who needs one day, such as a house-sitter or a
relative. Staff-only visibility already means Tour admins and nothing else
(`20260820232411_rls_policies_sensitive.sql`, read). On a trip it covers a surprise or a private
booking. A Share Link already carries no Travel or Accommodation.

## How a trip is held to its kind

**Everything that can write a touring-only value to a trip refuses it: the database, the
extraction schema, and the day editor.**

- **The database is the guarantee.** On a trip it refuses a Day typed `show`, `press` or
  `rehearsal`, a Day's Venue, an Event's set or van call (`event.kind`), and an Act. It also
  refuses a trip's Changeset creating or editing a Venue or a Venue contact. Those rows are
  organization-wide and carry no Tour (`apply_changeset` writes both,
  `20260825120000_apply_changeset.sql`, read), so a check on the Day alone would let them through.
- **Extraction has a schema per kind.** The plausible error is a theatre ticket's "the show at 8"
  coming back as a `show` Day with a `set`, a wrong category that looks right at a glance. ADR 0006
  argues that an approver waves the plausible error through, and this is one. The trip schema has
  no value to put it in: `day_type` narrows to `travel | off`, and `day.venue_id`, the `venue` and
  `venue_person` targets, and `event.kind` are dropped. Its descriptions do not mention a crew or
  an Act. A prompt line telling the model "no shows on a trip" was rejected as a claim where an
  assertion was possible. UNVERIFIED: the cost is a second cached prefix. That is a reading of how
  prompt caching keys on the prefix, not a measurement.
- **The day editor offers a trip only what it accepts.** The day editor's type picker, set and
  van call, and Venue would otherwise offer values the database then refuses, so an organiser
  would make a choice the app gave them and get a failed save.

**The kind never changes**, so each refusal checks against a fixed value. Converting a tour into a
trip, allowed only while the tour holds nothing touring-only, was considered and left for when
someone asks for it. No screen creates a Tour today, so nothing would use it yet.

## The demo keeps the two kinds in separate organizations

A visitor chooses at the door to try a tour or a trip, and gets a Sandbox of that kind. The trip
has a demo organization of its own and a template of its own, invented and loaded from its own
file. It does not go into the touring demo organization or the touring template, for three reasons,
each read in the code:

- **Grounding covers the whole organization, not one Tour.** `groundingRows`
  (`src/lib/tour/grounding.ts`) reads every Venue, Accommodation and Person the reader can see, with
  no Tour filter. A trip beside the tour would put its invented hotels and travellers into every
  touring extraction, and the crew into every trip extraction.
- **The touring evals are grounded on the touring demo organization.** `scripts/eval-cases.ts`
  names `supabase/fixtures/day-sheet.sql` as its grounding state, and that fixture's records are
  in the demo organization. A trip there would move the ground under every touring case.
- **The template is rebuilt, not added to.** `private.refresh_sandbox_template`
  (`20261217120000_sandbox_template.sql`) deletes the template organization and copies it again
  from the demo organization. The seed, the fixture and the demo reset all run it, so anything
  written straight into the template is gone on the next run.

**One organization holding both kinds remains possible for a real user, and it mixes their
grounding.** That is accepted, not fixed. ADR 0003 makes the libraries organization-wide on
purpose so that a Venue builds up across Tours, and scoping grounding to a Tour would cost touring
exactly that.

## Considered Options

**One neutral model, with touring as one use**: Trip or Plan for Tour, Place for Venue, the
Act made optional everywhere. This is the cleanest model. It was rejected because touring would
lose its own language to buy a vacation nothing it doesn't get from a kind, and because it means
renaming schema, prompt and the 107 files under `src/` that use the word as a whole word
(`grep -rlw -i tour src`, 2026-12-30).

**Change only the labels, with no kind in the model.** A trip would be a Tour with no Act. This was
rejected because every touring-only rule would then have to guess whether it applied, and the
database could refuse nothing.

**Both kinds in one Sandbox**, the trip added to the touring demo organization or template. The
owner first chose this in the session. PR #136's review then showed the three facts above, and the
owner chose separate organizations instead.

**No trip in the demo yet.** This was the fallback. It was rejected because the demo is how anyone
outside learns that trips exist.

## Consequences

- **`tour.act_id` becomes nullable**, and is null on every trip and on no touring Tour.
- **A Sandbox is copied from one of two templates**, chosen by the visitor. `create_sandbox` takes
  the kind, and the template refresh and `scripts/demo-reset.sh`'s checks learn about the second
  demo organization. The Sandbox entry in `CONTEXT.md` says "a demo Tour of the kind they chose".
- **The invented trip is published.** It stays out of `supabase/seed.sql`, which holds the real
  routing. Its file says every name in it is fictional, and like everything the demo loads it is
  public.
- **The presenter account does not reach the trip.** One account resolves to one Person, the
  oldest (AGENTS.md, "The tour in the seed data"), and the presenter's Person is in the touring demo
  organization. A trip is shown to an audience by starting a trip Sandbox.
- **The touring evals stay the regression check for touring.** The 27 extraction cases in
  `scripts/eval-cases.ts`, 24 in `sort-cases.ts` and 12 in `question-cases.ts` (counted by their
  `id:` lines, 2026-12-30) stay touring cases. Trip cases are grounded on the trip demo
  organization, which needs a claimed account of its own there, and need paid calls to run.
- **`tour.kind` is granted to `anon`** if the Share Link view is to say Trip. `anon` is granted on
  `tour` column by column (`20260823120000_share_link_surface.sql`), and AGENTS.md records that an
  ungranted column fails every Share Link with `42501`, touring ones included.
- **`copy_organization` and `rls.sql`'s list of copied columns** have to name the new column, as
  that function's own comment says of every new column.

The follow-up tasks are M3-22 to M3-26 (#131–#135).
