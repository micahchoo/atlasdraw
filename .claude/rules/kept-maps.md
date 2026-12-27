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
  follows the slot: the slot is at the record's `base`, or the same page saved
  it last (`by`, for a save that was under way). Else it becomes a map of its
  own. When the slot moved on from the base, a record that is not later than
  the slot is dropped. At the base, do not compare times: the clock may have
  been moved back. Never pass a null base when one is known: a null base is
  compared by time only, and a stale tab wins.
- **Only a map that goes on screen gets a base** (`load`, `open`, a save).
  `read` sets none, and moves nothing aside unless a restore asks
  (`setAside`): a backup reads every map, and a base from it let a stale tab
  replace newer work without a question.
- **Tabs settle one at a time, and a load waits for it**
  (`DocumentStore.settle`). Settling holds each map's own lock for a moment,
  so a claim that finds its map held waits too, then looks again. Without the
  wait, tabs that reload together open the old slot, and ask about "another
  tab" that is not there.
- **The wait has a limit, 8 s (`SETTLE_WAIT_MS`).** A stuck tab never gives
  the lock back. After the limit the page goes on without settling, and the
  records stay for a later load. The limit ends a wait, never a settle that
  runs, so a settle can finish after another tab saved: its save must pass
  the revision it read. With no record there is no wait.
- **A deleted map stays deleted without a lock.** `remove` deletes the slot
  and the record in one transaction, and a settle saves only while its record
  is there (`source`). Keep both halves.
- **A save deletes only what its own page kept**, and only when it is as new.
- **A record that cannot be read stays**, and the load goes on. The record is
  the plain document, not `.atlasdraw` bytes: if a change to the document's
  fields cannot read an old record, raise the manifest version.

Verify with `cd code && npx vitest run
apps/atlas-app/src/state/__tests__/persistenceKeep.test.ts`, then
`e2e/leave-save.spec.ts`.
