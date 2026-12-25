---
paths:
  - code/apps/atlas-app/src/state/pinDetails.ts
  - code/apps/atlas-app/src/state/documentGate.ts
  - code/apps/atlas-app/src/state/documentIO.ts
  - code/apps/atlas-app/src/state/recordChecks.ts
  - code/apps/atlas-app/src/components/FeaturePopup.tsx
  - code/apps/atlas-app/src/components/PinDetailsDialog.tsx
  - code/apps/atlas-app/src/components/EmbedView.tsx
  - code/apps/atlas-app/src/hooks/useMapSelect.ts
  - code/apps/atlas-app/src/hooks/useAtlasdrawTool.ts
  - code/packages/element/src/atlasPin.ts
tags: [pins, security, files]
priority: high
source: hand-written
---

# Pin details: one reader, and every file collector asks `elementFileIds`

A pin's title, description, link and photo live in `customData.pin` on the
pin element (R8c, 2026-10-01). They come from files and links the user did
not write.

- **Read them only through `pinDetails.ts#readPinDetails`.** It drops a
  field of the wrong type, an over-long field, and a link that is not http
  or https. The gate (`recordChecks.ts#checkElement`) repairs a pin with
  the same function. Show the fields as text nodes; a link gets
  `target="_blank" rel="noopener noreferrer"`.
- **A photo is a file of the drawing, named by id.** Two paths keep a
  drawing's files: the file gate (`documentGate.ts`) and the save
  (`documentIO.ts`). Each asks
  `elementFileIds(el)`, never `el.fileId`. A new collector that reads
  `fileId` drops every pin photo as unused, with no error.
- **The popup shows only a `data:image/` photo** (`photoUrlOf`), never a
  URL of another host.
- **An edit is one step of the drawing's history**: `setPinDetails` uses
  `newElementWith` and `CaptureUpdateAction.IMMEDIATELY`. With `NEVER`, the
  e2e shows that Ctrl+Z skips the edit and removes the pin.
  A save that changes nothing makes no step.
- **A pin is no text container** (`packages/element/src/atlasPin.ts`): a bound
  text stretched it. A double-click or Enter on it goes to the host (the
  fork's `onOpen`, `useMapSelect.ts#openPin`), which opens its details.
- **A pin's title is its one name.** `annotations.ts` reads it for the Layers
  panel and the legends, and a rename there writes it.
- **A dropped pin is no history step until its dialog is answered.** It goes
  in with `EVENTUALLY`; Save calls `keepPin` (a step), Cancel `discardPin`.
  Placed with `IMMEDIATELY`, a cancelled pin came back with Redo.
- **Where a title is, only the map knows.** A click asks `pinAtPoint`, which
  asks the map for the title it drew.
- **A dropped pin opens its details at once** (`useAtlasdrawTool.ts`). The
  overlay places on `click`, never `pointerdown`: after a tap, the late mouse
  events would press the new dialog's scrim and close it.
  It lies under the drawing (`MapEditor.module.css`): above it, it covers the
  phone's toolbar, and a second tap on Pin places a pin there.

Verify with `cd code && npx vitest run apps/atlas-app/src/state
apps/atlas-app/src/components`, then in `apps/atlas-app`:
`E2E_PORT=5360 npx playwright test e2e/pin-details.spec.ts --project=chromium`.
