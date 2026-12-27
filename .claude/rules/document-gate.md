---
paths:
  - code/apps/atlas-app/src/state/documentGate.ts
  - code/apps/atlas-app/src/state/documentIO.ts
  - code/apps/atlas-app/src/state/loadShareDocument.ts
  - code/apps/atlas-app/src/state/myMaps.ts
  - code/apps/atlas-app/src/state/persistence.ts
  - code/apps/atlas-app/src/state/recordChecks.ts
  - code/apps/atlas-app/src/state/commentPins.ts
  - code/apps/atlas-app/src/session/fileActions.ts
  - code/apps/atlas-app/src/session/mapOwnership.ts
  - code/apps/atlas-app/src/hooks/usePersistenceWiring.ts
  - code/apps/atlas-app/src/components/EmbedView.tsx
  - code/packages/data/src/atlasdraw.ts
  - code/packages/data/src/format.ts
  - code/packages/data/src/limits.ts
  - code/packages/data/src/link.ts
tags: [document, validation, security, limits]
priority: high
source: hand-written
---

# One door for a document from outside the tab

`state/documentGate.ts#admit(input, from)` is the only way a document from
a file, a share link, the browser's saved copy or a `.excalidraw` import
reaches the editor. `loadDocument` and `fromFile` take
an `Admitted`, which only `admit` makes, so the type system closes the door.
Do not add a cast that builds an `Admitted`; spread an existing one only to
change identity (`copyOfSharedMap`).

- **The record checks are `recordChecks.ts`**: `checkElement`,
  `checkFeatures`, `checkOverlay`, `isImageType`. A new rule goes there once.
  They repair a field to a default; they never guess a place.
- **A corrupt part is dropped and counted, never fatal**: elements, layers,
  files (`dropped`). A style the map cannot draw is reset to the default
  (`repaired`). `loadDocument`'s `onDropped` shows `droppedMessage`; every
  editor caller passes it, and the viewer prints the same words on the map.
- **A photo that did not come with the map is `missing`, not `dropped`.** The
  reader is told of both. But `settleKept` refuses a map with a dropped part:
  counted there, a map without its photo would never be saved.
- **A frame is refused, never guessed.** `worldProblem` refuses a missing
  frame and a `z0` other than geo `REFERENCE_ZOOM`.
- **Comments end here.** `commentPins.ts` makes a pin of each comment of a
  file from before 2026-12, so nothing behind the gate knows about them.
- **Every size cap is `@atlasdraw/data` `LIMITS`.** `read()` counts
  inflated bytes as they arrive (declared zip sizes lie) and reads the entry
  count before JSZip allocates. `limits.test.ts` holds the order.

- **A v3 link is a second byte form, not a second loader.** `link.ts#unpackLink`
  counts the bytes as they unpack (`LIMITS.linkText`) and gives a plain
  document to `admit`. Its usual values are frozen: a link made today must
  look the same in every later build. A new element field needs no change
  there; it travels as it is.

Verify with `cd code && npx vitest run apps/atlas-app/src/state
packages/data`.
