# Extraction is one grounded model call, and never writes without approval

**Superseded in part by [ADR 0006](./0006-chat-is-a-conversation-of-proposals.md)** (M2-61): a Source
may now take several model calls, one per Correction, each a fresh grounded extraction; and a
Changeset is approved as a set, with an explicit look required only where a quiet error is likely —
which partly answers the confidence-gating deferred below.
Grounding, approval before any write, and traceability to the Source stand as written below.

A single Source — a forwarded advance, a screenshot of an itinerary — routinely describes a flight,
a hotel and a schedule change that all reference each other and reference records that already
exist. We extract with one model call that receives the Tour's existing records as context and
emits proposed operations referencing those records by id, and we present the result as a Changeset
the human approves item by item before anything is written.

## Considered Options

Classify-then-extract per entity type is easier to build and evaluate per type, but it severs exactly
the cross-references that make a single email coherent, and each sub-call loses the context that
disambiguates the others. Auto-applying with a diff and an undo is faster in the common case and was
rejected because extraction errors are quiet — a wrong confirmation number or a set time off by an
hour reads as plausible and is discovered at the venue. Confidence-gating the two is deferred until
we have a measured error rate rather than a guess at one.

## Consequences

Extraction quality depends on the grounding context, so the read side must be populated before the
pipeline is worth evaluating — testing against an empty database flatters it badly. "The Tour's
existing records" means every table extraction may write, which as of M2-03 is all eight
`changeset_target` tables and not only the Days, Venues, Accommodations and People that make a name
resolvable — a record the model cannot see is a record it can only duplicate, so withholding the
schedule turns "the set time moved to 21:30" into a second set beside the first, which is this
decision's own example of a quiet error. The Venues and Accommodations are the organization's whole
library rather than this Tour's slice, because those records outlive a Tour by design and ADR 0002's
policies already scope them that way; the People are narrower, because nothing scopes a Person to an
organization — a reader sees the colleagues they share a Tour with and the contacts at Venues they
can see, so somebody added but not yet put on a Tour is invisible to extraction and will be proposed
again. Entity resolution
surfaces as a visible choice ("link to existing Accommodation" versus "create new") rather than a
silent guess, and creating a Day the Source implies is itself a Changeset line. Every written record
retains a reference to its Source, so any field can be traced back to the email or image behind it;
Sources therefore persist, in private storage, admin-only, and individually deletable.
