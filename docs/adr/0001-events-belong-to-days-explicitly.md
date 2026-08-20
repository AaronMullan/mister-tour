# Events belong to Days explicitly, and carry local wall time

A show Day runs from lobby call to bus call, not from midnight to midnight: load-out at 01:00 and
bus call at 02:00 belong to the Day of the show they followed, and every person on the tour calls
that day by the show's date. We therefore record which Day an Event belongs to as an explicit
reference and never derive it from the Event's timestamp, and we store each Event's time as local
wall time plus the IANA zone of the place it happens, rather than as an instant in a tour-wide zone.

## Considered Options

Deriving Day membership from the timestamp is the obvious design and is wrong on every show night —
it silently splits the end of each show across two Day Sheets. Storing UTC instants is the obvious
design for the zone problem and is wrong at the input end: a tour manager typing "06:00" means
06:00 where they are standing, and any model that requires them to think in UTC will quietly
collect bad data.

## Consequences

A Day that crosses zones holds Events in different zones, so a Day Sheet renders each Event in its
own zone and marks after-midnight Events as "+1" rather than reordering them. Chronological sorting
must resolve wall time against zone rather than comparing stored strings. Moving an Event between
Days is an explicit edit, which is the intended behaviour: nothing silently migrates because a
time changed.
