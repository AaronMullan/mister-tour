# Mister Tour

A simplified tour-management system for live music: a chat-first way to get touring logistics
_in_, and a filtered read-only way for everyone else to see them.

## Language

### Touring structure

**Act**:
The performing entity a tour exists to move around — a band, an artist, a DJ.
_Avoid_: Artist, band, client

**Tour**:
A named run of work for a single Act, owning an ordered set of Days.
_Avoid_: Run, campaign

**Day**:
One working date on a Tour, and the unit the touring party talks in. Carries a **day type** —
show, travel, off, press, rehearsal — and optionally a free **leg** label used only for grouping.
_Avoid_: Date, show, gig

**Event**:
Something happening at a clock time on a Day: lobby call, load-in, soundcheck, doors, set time,
bus call. Anything without a time is not an Event.
_Avoid_: Schedule item, appointment, activity

**Venue**:
A place an Act performs, surviving across Tours and accumulating local knowledge with each visit.
_Avoid_: Room, house, building

**Accommodation**:
A place the touring party sleeps, surviving across Tours as a Venue does. A booking of one
belongs to a Day; the place itself does not.
_Avoid_: Hotel, lodging, accom

**Travel**:
A movement of people between places — flight, drive, ferry, overnight bus. Belongs to one Day
and has no life beyond it.
_Avoid_: Transport, transfer, leg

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
records, never to individual fields.
_Avoid_: Permission, privacy setting, access level

**Share Link**:
An expiring URL granting a logged-out outsider read access to exactly one Day.
_Avoid_: Public link, guest access, invite

### Ingestion

**Source**:
The raw thing a human dropped into the chat — a pasted email, a screenshot, a PDF advance — kept
verbatim, and traceable from every record extracted out of it.
_Avoid_: Attachment, upload, input, document

**Changeset**:
The set of creations and edits proposed from one Source, reviewed item by item before anything
is written.
_Avoid_: Draft, suggestion, extraction, proposal
