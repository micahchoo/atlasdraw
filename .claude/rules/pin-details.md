---
paths:
  - code/apps/atlas-app/src/state/pinDetails.ts
  - code/apps/atlas-app/src/state/documentGate.ts
  - code/apps/atlas-app/src/state/documentIO.ts
  - code/apps/atlas-app/src/state/recordChecks.ts
  - code/apps/atlas-app/src/components/FeaturePopup.tsx
  - code/apps/atlas-app/src/components/PinDetailsDialog.tsx
  - code/apps/atlas-app/src/components/EmbedView.tsx
  - code/apps/atlas-app/src/hooks/useCommitOnLeave.ts
  - code/apps/atlas-app/src/hooks/useMapSelect.ts
  - code/apps/atlas-app/src/hooks/useAtlasdrawTool.ts
  - code/apps/atlas-app/src/state/pinPoints.ts
  - code/apps/atlas-app/src/lib/pinPhoto.ts
  - code/apps/atlas-app/src/lib/pinPlaces.ts
  - code/apps/atlas-app/src/lib/mapOverlays.ts
  - code/apps/atlas-app/src/hooks/useMapOverlays.ts
  - code/packages/element/src/atlasPin.ts
  - code/packages/element/src/atlasNote.ts
  - code/packages/excalidraw/clipboard.ts
  - code/packages/tools/src/convert.ts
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
  `target="_blank" rel="noopener noreferrer"`. One exception:
  `packages/tools/src/convert.ts` cannot import the app, so it reads the
  title, description and link itself, and drops a link that is not http or
  https: a pasted pin has not been through the gate.
- **A photo is a file of the drawing, named by id.** Two paths keep a
  drawing's files: the file gate (`documentGate.ts`) and the save
  (`documentIO.ts`). Each asks
  `elementFileIds(el)`, never `el.fileId`. A new collector that reads
  `fileId` drops every pin photo as unused, with no error. The fork cannot
  import the app, so its copy (`excalidraw/clipboard.ts`) asks `pinPhotoId`
  (`atlasPin.ts`), the reader `readPinDetails` uses too.
- **The popup shows only a `data:image/` photo** (`photoUrlOf`), never a
  URL of another host.
- **A photo is shrunk when it is picked** (`lib/pinPhoto.ts`), and the map
  keeps only the small copy. Save waits for it: a save that does not wait
  loses the photo with no error. The canvas drops a JPEG's EXIF and GPS.
  The fork's `shrinkPicture` does the work for a pin (1024 px) and for an
  image on the drawing (`resizeImageFile`, 1440 px). Keep it free of an
  `import()`: when that fails, the drawing takes the original, GPS included.
  For a pin, a PNG or WebP whose copy is not smaller, every GIF and every
  animated WebP stay as picked, metadata included. Never shrink a photo that is already in a map.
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
- **Leaving the page answers for the user, and Cancel can take it back.**
  When the page is hidden or left, the dialog writes a changed form onto the
  pin (`hooks/useCommitOnLeave.ts`) before the save on leave, and stays open.
  That pin is a step and may be saved, so Cancel then calls `removeKeptPin`
  (a step), not `discardPin`: without a step nothing is dirty, and the
  canceled pin comes back on the next visit.
- **A pin is a point, and the drawing draws its dot.** The element is
  `PIN_SIZE` (one scene unit) wide at every zoom; `drawPin` draws the dot,
  `PIN_REACH_PX` from its middle to its edge. Every gesture asks `isPin` and
  `pinReach(zoom)`, never the element's box. The map draws only the words,
  and an unseen letter on each pin that keeps all words off the dot.
- **The gate makes an old, wide pin a point** (`pinPoints.ts`) and moves the
  straight arrows bound to it to its middle. Arrows end on the pin itself: a
  gap is a distance on the map, and grows when the map comes nearer.
- **A note under `SMALL_NOTE_PX` on the screen is a label of the map.** The
  drawing leaves it out only while `appState.smallNotesOnMap` is true, and
  `useMapOverlays` sets that once the map has the layers. An export copies
  the flag with the app state, so both halves of the picture agree.
- **Where a title is, only the map knows.** A click asks `pinAtPoint`, which
  asks the map for the title it drew.
- **A dropped pin opens its details at once** (`useAtlasdrawTool.ts`). The
  overlay places on `click`, never `pointerdown`: after a tap, the late mouse
  events would press the new dialog's scrim and close it.
  It lies under the drawing (`MapEditor.module.css`): above it, it covers the
  phone's toolbar, and a second tap on Pin places a pin there.

Verify with `cd code && npx vitest run apps/atlas-app/src/state
apps/atlas-app/src/components`, then in `apps/atlas-app`:
`E2E_PORT=5360 npx playwright test e2e/pin-details.spec.ts
e2e/pins-and-notes.spec.ts e2e/leave-save.spec.ts --project=chromium`. The fork's gestures:
`npx vitest run packages/excalidraw/tests/atlasMapMarks.test.tsx`. Real
photos: `npx playwright test --config=playwright.build.config.ts -g "a pin's"`.
