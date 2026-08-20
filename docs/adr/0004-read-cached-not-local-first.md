# Offline support is a read cache, not a sync engine

Venues are concrete boxes and load-in areas have no signal, so the app must be readable without a
connection — this is the main reason the incumbent is a desktop application with offline sync. We
cache the current Tour's Days and Day Sheets in a service worker for offline reading, and accept
that writes require connectivity.

## Considered Options

Full local-first with bidirectional sync was rejected on cost and shape: it needs a client-side
database, a sync protocol and conflict resolution, and roughly doubles the build. The asymmetry that
decided it is behavioural — nobody edits the hotel list from a load-in dock, but everybody checks
set time there. Online-only was rejected because a Day Sheet that fails to load in the venue is the
moment crew stop trusting the app and go back to screenshotting it.

## Consequences

Writes fail loudly offline rather than queueing, which is honest but must be handled in the UI. This
decision is deliberately hard to revisit: retrofitting local-first would mean re-founding the data
layer, so if offline editing ever becomes a real requirement it is a rewrite of that layer, not an
addition to it. It also defers the native mobile question — a PWA with a home-screen install covers
the crew case without a second codebase.
