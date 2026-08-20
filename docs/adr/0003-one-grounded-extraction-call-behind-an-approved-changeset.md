# Extraction is one grounded model call, and never writes without approval

A single Source — a forwarded advance, a screenshot of an itinerary — routinely describes a flight,
a hotel and a schedule change that all reference each other and reference records that already
exist. We extract with one model call that receives the Tour's existing Days, Venues, Accommodations
and People as context and emits proposed operations referencing those records by id, and we present
the result as a Changeset the human approves item by item before anything is written.

## Considered Options

Classify-then-extract per entity type is easier to build and evaluate per type, but it severs exactly
the cross-references that make a single email coherent, and each sub-call loses the context that
disambiguates the others. Auto-applying with a diff and an undo is faster in the common case and was
rejected because extraction errors are quiet — a wrong confirmation number or a set time off by an
hour reads as plausible and is discovered at the venue. Confidence-gating the two is deferred until
we have a measured error rate rather than a guess at one.

## Consequences

Extraction quality depends on the grounding context, so the read side must be populated before the
pipeline is worth evaluating — testing against an empty database flatters it badly. Entity resolution
surfaces as a visible choice ("link to existing Accommodation" versus "create new") rather than a
silent guess, and creating a Day the Source implies is itself a Changeset line. Every written record
retains a reference to its Source, so any field can be traced back to the email or image behind it;
Sources therefore persist, in private storage, admin-only, and individually deletable.
