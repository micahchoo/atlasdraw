---
paths:
  - code/apps/atlas-app/src/state/documentStore.ts
  - code/apps/atlas-app/src/state/persistence.ts
  - code/apps/atlas-app/src/session/mapOwnership.ts
  - code/apps/atlas-app/src/hooks/usePersistenceWiring.ts
tags: [persistence, indexeddb, data-loss]
priority: high
source: hand-written
---

# A map kept on leave: `pending:<id>`

A close or a reload ends the page before a save's zip is ready, so a save
that starts on leave never lands. `PersistenceStore.keep` writes the plain
document in the event handler, and `settleKept` saves it on the next load,
open or list.

- **`keep` awaits nothing.** One `await` before its `put` and the edit is
  lost again. Only the browser tests show it.
- **A kept map never replaces newer work.** It goes to the slot only when it
  is later than the slot and follows it: the slot is at the record's `base`,
  or the same page saved it last (`by`, for a save that was under way). Else
  it becomes a map of its own. Never pass a null base when one is known: a
  null base is compared by time only, and a stale tab wins.
- **Tabs settle one at a time, and a load or a claim waits for it**
  (`DocumentStore.settle`). Settling holds each map's own lock for a moment.
  Without the wait, tabs that reload together open the old slot, and ask
  about "another tab" that is not there.
- **A save deletes only what its own page kept**, and only when it is as new.
- **A record that cannot be read stays**, and the load goes on. The record is
  the plain document, not `.atlasdraw` bytes: if a change to the document's
  fields cannot read an old record, raise the manifest version.

Verify with `cd code && npx vitest run
apps/atlas-app/src/state/__tests__/persistenceKeep.test.ts`, then
`e2e/leave-save.spec.ts`.
