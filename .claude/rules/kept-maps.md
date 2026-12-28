---
paths:
  - code/apps/atlas-app/src/state/documentStore.ts
  - code/apps/atlas-app/src/state/persistence.ts
  - code/apps/atlas-app/src/state/leaveCopy.ts
  - code/apps/atlas-app/src/session/mapOwnership.ts
  - code/apps/atlas-app/src/session/fileActions.ts
  - code/apps/atlas-app/src/hooks/usePersistenceWiring.ts
  - code/apps/atlas-app/src/state/myMaps.ts
  - code/apps/atlas-app/src/commands/commands.ts
  - code/apps/atlas-app/src/components/LayerPanel.tsx
  - code/apps/atlas-app/src/components/MeasureLayer.tsx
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
- **The browser can drop that `put` with the page.** WebKit drops it on nearly
  each reload, navigation and close. Chromium drops it sometimes: about 1 in
  10 under load, and for a map with a photo between 0 in 10 and 11 in 15
  reloads, by test setup. No error says so.
  `keep` therefore writes a second copy to localStorage first
  (`leaveCopy.ts`), also when the database is not open yet. The next load puts
  back a record that is missing, then settles it by the rules below. Whatever deletes a record deletes its copy
  too, or the old edit comes back; `remove` does so while its transaction is
  open, because another tab reads the copy inside one.
- **The copy names what it has no room for, and the slot gives it back**
  (`settleOne`). A photo is named by its id. A data layer is named only when
  the copy with the layer in it does not fit. A layer is known by identity
  (`SlotParts`), so never change a `FeatureCollection` of the document in
  place, and never give a photo id other bytes. `bases` holds the parts with
  the revision they are of: a new revision without its parts must drop the old
  ones. A layer comes only from the revision `base`; a photo also from a later
  save of the same page (`slotCanFill`). Else the copy is dropped and the saved
  map stays, and so does a whole record of an earlier leave: such a copy must
  not replace it. A
  photo or a very large layer that no save has yet gives no copy at all.
- **A copy that names parts has `partial`, not `doc`.** A tab of an older build
  reads `doc`, and it would save the map without the photos. It goes into the
  record with only the names, because WebKit stores no Blob in the database of
  a private window.
- **A kept map never replaces newer work.** It goes to the slot only when it
  follows the slot: the slot is at the record's `base`, or the same page saved
  it last (`by`, for a save that was under way). Else it becomes a map of its
  own. When the slot moved on from the base, a record that is not later than
  the slot is dropped. At the base, do not compare times: the clock may have
  been moved back. Never pass a null base when one is known: a null base is
  compared by time only, and a stale tab wins.
- **"Replace the newer copy" moves the base before the write.** If the write
  fails, the retry and a kept record then replace that revision without a
  second question; a later revision still asks.
- **Only a map that goes on screen gets a base** (`load`, `open`, a save,
  `read` with `toShow`). A plain `read` sets none, and moves nothing aside
  unless a restore asks (`setAside`): a backup reads every map, and a base
  from it let a stale tab replace newer work without a question.
- **A file has no base, and it loses the base last.** Open saves the open map
  first, and that save sets its base. The file can be an older copy of the
  same map, so `openedFromFile` runs after that save and before the file's own.
  When it ran earlier, the file replaced the edit just saved, with no question.
- **A dropped map takes its file handle there too**, or null when the browser
  gives none. The handle this browser had for the map goes: a copy that comes
  back from someone else has the same id, and Save would write it over the
  user's own file.
- **After "Keep both", the file goes with the copy that came from it**, and Save
  of the newer map asks. Only a map marked by `openedFromFile` and not saved
  since moves its handle (`save` with `insteadOf`). When two tabs saved one map,
  no file was opened, and the handle is the map's own: it stays.
- **"Keep both" copies the map on screen, not the refused `file`.** That was
  read before its save ran, and an edit made since is not in it.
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
- **A save does not bring a deleted map back.** A base and no slot gives
  `deleted`, and the tab asks: keep the open map as a new map, or open a blank
  one. The question does not say who deleted it: a damaged map that was moved
  aside has no slot either. A restore from a file saves with `over: null`,
  because the tab can still have the base of the deleted map.
- **A save on leave asks too when it is refused.** It cancels the autosave,
  and a hidden tab comes back. An editor that goes away cannot ask: its map
  becomes a new map.
- **A save deletes only what its own page kept**, and only when it is as new.
- **A record that cannot be read stays**, and the load goes on. The record is
  the plain document, not `.atlasdraw` bytes: if a change to the document's
  fields cannot read an old record, raise the manifest version.

# A map taken over by another tab (`session/mapOwnership.ts`)

- **The tab that gets the map reads the slot again.** The question can wait
  while the other tab saves. `showNewest` runs after the lock is won, or after
  "Open read-only", and before editing starts. It leaves an edit made here
  alone. `read` with `toShow` moves this tab's base, so a copy that was read
  and not shown must leave the tab read-only: else the next save replaces it.
- **The tab that loses the map makes one normal save, with its own base,
  before `setReadOnly(true)`.** `getDoc` gives nothing after it. Do not use
  `keep` here: settling drops a record when the slot moved on and is newer.
- **A read-only tab never asks about a conflict or a deleted map.** Its
  version, with the last edit, becomes a new map.
- **`readOnly` closes every control that edits the map**, because nothing
  there is saved: `canEdit` in `commands/commands.ts`, the name field, the
  Layers panel, the pin dialog, "Put a pin here", Measure's "Keep as line", the
  import, the drawing's view mode. A new control that edits must ask it too.
  `Document.dispatch` does not, and most callers ignore its answer, so a
  refusal there would be silent.
- `forceSave` in a read-only tab saves nothing and does not fail. A caller
  that would drop the map asks `readOnly` first (`myMaps.ts#keepOpenMap`).
- The two tabs do not wait for each other. When the last save lands after the
  reread, the first edit in the new tab asks about a newer copy.

Verify with `cd code && npx vitest run
apps/atlas-app/src/state/__tests__/persistenceKeep.test.ts
apps/atlas-app/src/session/takeOver.test.ts`, then `e2e/leave-save.spec.ts`
and `e2e/map-ownership.spec.ts`.
