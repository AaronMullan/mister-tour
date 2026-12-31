# Mister Tour

A simplified tour-management system for live music: a chat-first way to get touring logistics
_in_, and a filtered read-only way for everyone else to see them. It plans a group trip too, as a
second use of the same model.

## Language

### Touring structure

**Act**:
The performing entity a touring Tour exists to move around — a band, an artist, a DJ. A trip has
none.
_Avoid_: Artist, band, client

**Tour**:
A named, ordered set of Days that one party travels through and reads together, of one **kind**:
**touring**, a run of work for a single Act, or **trip**, travel with no Act, such as a vacation.
The kind is fixed when the Tour is created and decides which touring-only parts apply. Readers of
a trip see it called a Trip; the term here stays Tour for both.
_Avoid_: Run, campaign, plan, itinerary

**Day**:
One working date on a Tour, and the unit the touring party talks in. Carries a **day type** —
show, travel, off, press, rehearsal — and optionally a free **leg** label used only for grouping.
A trip's Days are travel or off only, and an off Day in a trip is an ordinary day, not a rest from
work.
_Avoid_: Date, show, gig

**Event**:
Something happening at a clock time on a Day: lobby call, load-in, soundcheck, doors, set time,
bus call. Anything without a time is not an Event.
Two of those are not just examples. The **set** is what the Day exists for and the **van call** is
the deadline that ends it, and a Day Sheet draws both differently from every other Event — so they
are the two values of `event.kind`, and every other Event carries none (M1c-04). The vehicle is
whatever the tour is on, so a bus tour writes "Bus call" in the Event's own title and that is what
renders; the enum is spelled `van_call` because that is the word the approved artboards use, and it
names the role rather than the vehicle. The set and the van call are touring-only: no Event on a
trip is either.
_Avoid_: Schedule item, appointment, activity

**Venue**:
A place an Act performs, surviving across Tours and accumulating local knowledge with each visit.
Touring-only: a place on a trip is an Event's location, visited once.
_Avoid_: Room, house, building

**Accommodation**:
A place the touring party sleeps, surviving across Tours as a Venue does. A booking of one
belongs to a Day; the place itself does not.
_Avoid_: Hotel, lodging, accom

**Travel**:
A movement of people between places — flight, drive, ferry, overnight bus. Belongs to one Day
and has no life beyond it.
_Avoid_: Transport, transfer, leg

**Assignment**:
Which People a Travel or an Accommodation booking carries — who is on AS 1129, whose room is 412.
An assignment says who is on a record; it never says who may read one, which stays the record's own
**visibility**.
_Avoid_: Manifest, passenger, rooming list, pax

**Day Sheet**:
The shareable rendering of a single Day, and the system's primary deliverable.
_Avoid_: Itinerary, call sheet, schedule

### People and access

**Person**:
A human in the system — crew, band member, promoter, driver — held as one record whether or not
they ever sign in. Role is how a Person relates to a Tour, not a kind of Person.
_Avoid_: User, contact, crew member, member

**Visibility**:
Whether a sensitive record appears to everyone on a Tour or only to its staff. Applies to whole
records, never to individual fields. A Tour's **staff** are its admins; on a trip they are called
its **organisers**, and are the same thing.
_Avoid_: Permission, privacy setting, access level

**Share Link**:
An expiring URL granting a logged-out outsider read access to exactly one Day.
_Avoid_: Public link, guest access, invite

**Sandbox**:
An organization of one anonymous visitor's own, holding a temporary copy of a demo Tour of the
kind they chose, touring or trip, so they can try the app without being invited. It expires and is deleted, along with everything dropped
into it.
_Avoid_: Trial, guest account, playground, demo account

### Ingestion

**Thread**:
One Person's running exchange with the app about one Tour: the Sources they dropped in, the
Changesets proposed from them, their Corrections, their questions with the answers, and any question the app asked them about what they meant. Between a
Person and the app, never between People.
_Avoid_: Chat, conversation, session, history

**Source**:
The raw thing a human dropped into a Thread to start a proposal — a pasted email, a screenshot, a
PDF advance, a typed instruction — kept verbatim, and traceable from every record extracted out of
it.
_Avoid_: Attachment, upload, input, document, prompt

**Changeset**:
The set of creations and edits proposed from one Source and its Corrections, revised while
pending, and approved as a set — any single item may still be rejected — before anything is
written.
_Avoid_: Draft, suggestion, extraction, proposal

**Correction**:
A reader's message that revises a pending Changeset — "no, the 4th" — kept and traceable like the
Source it amends.
_Avoid_: Reply, feedback, edit, refinement

**Model call**:
One request to a model provider, and the row recording what it cost in tokens. A meter, not a
bill: it holds no money. What a Person has spent in calls is what their daily cap is read from. Kept whether or not the request
succeeded, because a failed call is billed too.
_Avoid_: Usage, invoice line, the meter, LLM request

## Deliberately not doing

Recorded so they don't get re-proposed. Guest lists, set lists, accounting and settlement,
tasks, advance templates, tour books, in-app messaging between People, push notifications, `.ics` import,
structured passport/visa/medical fields, and local-first offline editing (ADR 0004).
