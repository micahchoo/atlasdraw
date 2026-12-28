---
paths:
  - code/packages/geo/**
  - code/packages/basemap/src/CameraBridge.ts
  - code/packages/tools/src/convert.ts
  - code/packages/element/src/atlasStyleUnit.ts
  - code/packages/element/src/atlasStamp.ts
  - code/packages/element/src/shape.ts
  - code/packages/element/src/renderElement.ts
  - code/packages/excalidraw/atlasStyleScale.ts
  - code/packages/excalidraw/components/App.tsx
  - code/packages/excalidraw/actions/**
  - code/packages/excalidraw/clipboard.ts
  - code/apps/atlas-app/src/lib/placeDrawing.ts
  - code/apps/atlas-app/src/hooks/useCameraBridge.ts
  - code/apps/atlas-app/src/tools/**
  - code/apps/atlas-app/src/state/annotations.ts
  - code/apps/atlas-app/src/state/document.ts
  - code/apps/atlas-app/src/components/MapEditor.tsx
tags: [geo, camera, world-coordinates, adr-0015]
priority: high
source: hand-written
---

# World coordinates: a camera move writes no element

A drawn element is stored in Web Mercator pixels at zoom 22, minus the
document's origin (`DocumentState.world`, saved as `manifest.world`;
ADR-0015). The map owns the camera; `CameraBridge` writes Excalidraw's
scrollX / scrollY / zoom from each map `move`. Keep these true:

- **Nothing writes an element because the camera moved.** Undo and dirty
  tracking depend on it. A new feature that needs
  screen positions reads them through the viewport or `map.project`; it
  never stores them. `geo.known-red.test.tsx` and the e2e
  `phase-1-geo-foundation.spec.ts` check it.
- **Lng/lat comes from scene coordinates through the frame**:
  `toLngLat(currentDocument().snapshot().world, p)`, with `shapeOutline` /
  `shapeCenter` for an element's geometry (they apply its own `angle`). Do not
  store a geographic anchor on an element; it goes stale the moment the
  element moves. One converter, `tools/convert.ts`, serves export and
  convert-to-layer.
- **The frame is read when it is used**, not captured: opening a document
  replaces it. The bridge takes a getter for that reason.
- **Pixel-sized things are scene units at a zoom.** A size given in screen
  pixels (stroke, font, default circle) is multiplied by
  `sceneUnitsPerPixel(frame, zoom)` at creation, and the element records that
  number as `customData.atlas.unit`. The fork draws arrowheads, dashes, rough
  jitter, the adaptive corner radius, an elbow arrow's corner radius (drawn
  and hit-tested) and cache padding in it
  (`element/src/atlasStyleUnit.ts`), and makes a pattern fill at that size
  and scales it up (`element/src/shape.ts`): roughjs scans one scene unit at
  a time, which took seconds at a low zoom. A creation path that skips the unit
  gives arrows without heads and invisible dashes.
- **An ellipse has a bounded number of curve pieces**
  (`element/src/shape.ts#ellipseCurveStepCount`): roughjs alone counts them
  from the size in scene units, 76,000 operations for one circle at zoom 1.
  The count is for 256x the drawn zoom, not 1x: with fewer, a step shows where
  the outline closes once a reader zooms in. A change of
  the count moves the closing marks of every hand-drawn circle in saved maps.
  The circle of an arrowhead uses the same count.
- **One creation seam.** Every fork path that puts a new element in the
  scene calls `App.stampNewElements(elements, how)`, which calls the
  `stampNewElements` prop. The atlas passes `atlasStampNewElements`
  (`element/src/atlasStamp.ts`). `how` decides the rule, never a missing
  unit: draw, text and insert-image record `1 / zoom`; paste (a clipboard
  marked `worldUnits`) and duplicate keep their size; import (another
  Excalidraw's clipboard, a .excalidraw file through `placeDrawing`, a
  chart) comes in at its screen size. A new creation path calls
  the seam and gets a case in `excalidraw/tests/atlasSceneUnits.test.tsx`.
  App-side creators (pins, seeds, tools) write the unit themselves.
- **Every upstream distance in scene units takes a unit** (W4b, ADR-0015
  "Leftovers fixed"). Part of the drawing (a gap, a padding, a route
  spacing): the element's `styleUnit`. Part of the interaction (a reach, a
  nudge, an icon): `editorUnit(appState)`, which reads the
  `screenSizedStyles` prop mirrored into `AppState` (the viewer's
  `ReadOnlyScene` sets it itself). A value upstream
  already divides by the zoom is screen pixels and needs neither.
  `excalidraw/tests/atlasSceneUnits.test.tsx` compares the atlas editor at
  zoom 1/1024 with upstream at zoom 1; add a case for a new distance.
- **Excalidraw's own zoom never runs.** Zoom actions and fitting
  `scrollToContent` go to `onZoomAction`; wheel and trackpad pinch go to the
  map (`useMapWheelRouter`); a touch pinch goes through the bridge with its
  zoom unclamped (`App.tsx#pinchZoom`). Excalidraw clamps zoom to [0.1, 30]
  and steps by 0.1, which at zoom value 2^-10 jumps the map many levels.
  Ctrl+0 (Excalidraw's 100%, map zoom 22) frames the drawing instead.
- **Shapes are stretched bitmaps while the map zooms.** `useCameraBridge`
  sets `shouldCacheIgnoreZoom` on a zoom step and clears it 300 ms after the
  last one. `renderElement.ts` makes a bitmap again when it is more than 2x
  off; without that bound, a flight to a place lost arrows and borders. A
  bitmap at its size limit stays, because a closer zoom gives the same one. A
  shape whose bitmap would be larger than the screen's canvas has none and is
  drawn for each frame (`drawsWithoutBitmap` lists the kinds that keep it). A test
  that compares the drawing's pixels after a zoom waits for the flag to clear.
- **A drag on empty map is the map's own drag.** With the selection tool the
  fork decides what was pressed (`App.tsx#handleSelectionOnPointerDown`): a
  shape, a handle or the selection's box keeps the press; empty canvas goes
  to `onEmptyCanvasPress`, and `lib/pressMap.ts` gives it to MapLibre.
  Shift+drag (and Ctrl/Cmd+drag) draws the selection box, so a test that
  box-selects holds Shift. The selection stays through the pan. A path on
  pointer up that mutates a selected element must not run after one
  (`wasEmptyCanvasPress`).
- **Bearing is a CSS turn of the canvases only** (`--world-rotate`), and
  drawing stays blocked while turned: `MapEditor#drawingBlocked` turns off
  the pointer (CSS) and the keyboard (the fork's `placementBlocked` prop
  stops paste and arrow-key nudges). Hit tests that must work turned go
  through `map.unproject` and the frame, not Excalidraw's viewport math.
  A surface that draws the map outside the live DOM (PNG, PDF) does not
  know the turn by itself: it reads a `MapView` (`lib/mapView.ts`), whose
  `renderDrawing` makes the same turn (`map-view.md`).

Scene numbers reach 2^31. Upstream had 1e6 limits (elbow arrows,
`newElement`); they are `MAX_SCENE_EXTENT` now. `restore.ts` deleted an arrow
longer than 75,000 units (1.4 km) until 2026-12-25: the PNG, the PDF and a
paste lost it with no error. Chromium clamps canvas,
CSS and SVG fonts to 10000px; text above `MAX_CANVAS_FONT_SIZE` is measured,
drawn, typed (`textWysiwyg.tsx`) and exported scaled. Any new upstream code with a fixed scene-unit size or limit needs
the same treatment.

Verify with `cd code && npx vitest run packages/geo packages/basemap packages/data apps/atlas-app/src/hooks/__tests__/geo.known-red.test.tsx`,
then the chromium e2e geo specs.
