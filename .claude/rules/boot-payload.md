---
paths:
  - code/apps/atlas-app/src/lib/importFormat.ts
  - code/apps/atlas-app/src/lib/importPipeline.ts
  - code/apps/atlas-app/src/lib/importClient.ts
  - code/apps/atlas-app/src/lib/maplibreWorker.ts
  - code/apps/atlas-app/src/lib/maplibreStyleSpec.ts
  - code/apps/atlas-app/src/lib/layerStyle.ts
  - code/apps/atlas-app/src/lib/preloadRouteCode.ts
  - code/apps/atlas-app/src/lib/preloadRouteCodeScript.ts
  - code/apps/atlas-app/src/lib/mapView.ts
  - code/apps/atlas-app/src/components/EmbedView.tsx
  - code/apps/atlas-app/src/components/AboutDialog.tsx
  - code/apps/atlas-app/src/components/EditorDialogs.tsx
  - code/apps/atlas-app/src/components/ExportDialog.tsx
  - code/packages/excalidraw/components/ReadOnlyScene.tsx
  - code/packages/excalidraw/components/frameName.ts
  - code/packages/excalidraw/components/icons.tsx
  - code/packages/excalidraw/components/sharedIcons.tsx
  - code/apps/atlas-app/src/lib/icons.tsx
  - code/apps/atlas-app/src/config/app-config.ts
  - code/apps/atlas-app/src/state/recordChecks.ts
  - code/apps/atlas-app/src/state/documentGate.ts
  - code/apps/atlas-app/src/state/loadShareDocument.ts
  - code/packages/excalidraw/data/addNewFiles.ts
  - code/apps/atlas-app/src/hooks/useBasemapStyle.ts
  - code/apps/atlas-app/src/hooks/useDataFileImport.ts
  - code/apps/atlas-app/scripts/check-boot-size.ts
  - code/apps/atlas-app/vite.config.ts
  - code/packages/data/package.json
  - code/packages/data/src/atlasdraw.ts
  - code/packages/data/src/format.ts
  - code/packages/data/src/link.ts
  - code/packages/data/src/manifest-schema.ts
  - code/packages/data/src/geoxml.ts
  - code/packages/data/src/shapefile.ts
  - code/packages/data/src/geotiff.ts
  - code/packages/excalidraw/fonts/**
  - code/packages/excalidraw/data/encode.ts
  - code/packages/element/src/**
  - code/packages/element/package.json
  - code/packages/common/package.json
  - code/packages/math/package.json
  - code/packages/utils/package.json
tags: [bundle, boot-size, maplibre, import]
priority: high
source: hand-written
---

# What the editor and the viewer download before the map paints

CI's production build job (`e2e-build` in `ci.yml`) fails a route over its gzip
budget (`scripts/check-boot-size.ts`). Twenty-one things hold the numbers down or the map
up. Each fails silently.

- **The viewer never imports a value from the `@atlasdraw/excalidraw` index.**
  The index holds the whole editor, 220 KB gzip. The viewer draws with
  `components/ReadOnlyScene.tsx`, imported by its own path, and
  `lib/mapView.ts` loads `exportToCanvas` with `import()`. Types are free.
  `ReadOnlyScene` must not reach `data/blob.ts` either: that brings the export
  code. The drawing now has two hosts. Ink on the canvas comes from the one
  `StaticCanvas`; a mark that the editor draws as an element over it, as a
  frame's name is (`components/frameName.ts`), must be added to both.
- **What the viewer draws with never imports the editing code of
  `packages/element`**: `store`, `delta`, `elbowArrow`, `binding`, `collision`,
  `frame`, `groups`, `selection`, `elementLink`, or the `LinearElementEditor`
  class. The modules that draw are `bounds`, `shape`, `renderElement`,
  `textElement`, `utils`, `cropElement`, `mutateElement` and what they import.
  One import puts about 20 KB gzip back in the viewer. Take the function from
  `linearElementGeometry`, `frameClip`, `groupMembers`, `selectedElements`,
  `hitBounds`, `shouldTestInside`, `isElementLink` or `captureUpdateAction`, or
  move it there. Types are free. `mutateElement` gets the elbow router from
  `App.tsx` (`setElbowArrowRouter`); without it, new points for an elbow arrow
  throw.
- **`packages/element`, `common`, `math` and `utils` are `sideEffects: false`.**
  Without it the viewer keeps most of that editing code. Keep them free of
  top-level effects: the build drops a bare `import "./x"` there without a
  message.
- **Code that the viewer reaches never imports `read` or `write`
  statically.** They bring jszip, 30 KB gzip, and only a file and a v2 link
  are a zip. `documentGate.ts` loads `packages/data/src/atlasdraw.ts` with
  `import()` of that path, not of the package root. What a link needs without
  a zip is in `format.ts`. The editor imports `write` statically, so the zip
  code is in its boot, and a save or an opened file fetches nothing. A failed
  download is `Refused.notLoaded`: never call that map damaged.
- **The app takes the fork's icons from `components/sharedIcons.tsx`**, not
  from `components/icons.tsx`. One icon from there puts all the editor's icons,
  10 KB gzip, in the viewer. To use another one, move it to `sharedIcons.tsx`.
- **`createIcon` in `sharedIcons.tsx` keeps its `@__NO_SIDE_EFFECTS__` mark**,
  directly above the export. Without it Rollup keeps every icon in
  `icons.tsx`, used or not: 4.6 KB gzip in the editor's boot.
- **Never import a value from `lib/importPipeline.ts` outside the import
  worker.** It reaches every parser, and proj4, papaparse and wkt-parser
  statically. Rollup puts a whole module in one
  chunk, so one function from it put ~100 KB gzip in the editor's boot.
  Format and size questions go to `lib/importFormat.ts`. Types are free.
- **togeojson, xmldom, shpjs and geotiff load with `import()` inside their
  adapter in `packages/data`**, and so does jszip in `geoxml.ts` and
  `shapefile.ts`. One static import puts the library back in the import
  worker, which every import downloads. The worker has its own budget in the
  same script. Keep the `import()` outside the adapter's `try`, or a failed
  download is reported as a bad file. Only jszip in `shapefile.ts` is inside
  one: it repairs names after a good parse, so a failure keeps that result.
- **`packages/data` is `sideEffects: false`.** Without it a consumer of one
  adapter keeps them all (the viewer kept the parsers). A new module there
  must stay free of top-level effects.
- **Never import `fonts/Xiaolai` statically in the fork.** It is the table of
  the CJK font: 209 faces, 43 KB gzip. `Fonts.ts` loads it with `import()`:
  in the editor at once for a map with CJK text, otherwise when the browser is
  idle; for an export with CJK text, at once. Keep the idle load: it gives
  typed CJK text its font. Keep the check in the editor's `updateScene`: the
  app opens every map through it, after the fork's own first font load. A
  failed download is final until a reload; a browser does not request a failed
  module again.
- **The viewer loads the CJK font after the map is drawn**, or after 10 s if
  the tiles do not answer (`EmbedView.tsx`). One sentence needs up to 600 KB of
  font, on the same link as the tiles; a system font shows the text meanwhile.
  The viewer only registers the faces, and the browser downloads those of the
  characters on the canvas. Do not call `document.fonts.load` for them: a note
  too small to draw (`isSmallNote`) then downloads its font too.
- **pako loads with `import()` in the fork's `data/encode.ts`**, when an
  image that holds a scene is read or written. A static import puts 14 KB
  gzip back in both boots. A failed download travels as `CodeLoadError`: do
  not turn it into an error about the file, or a drop puts the scene on the
  map as a picture. A browser does not request a failed module again, so the
  message asks for a reload.
- **Export, About and the attribute table load when the browser is idle**
  (`EditorDialogs.tsx`), so a later deploy or a lost connection does not take
  them from an open tab. The idle load and `lazy()` must share one `import()`
  call: Vite fetches the dialog's CSS only through that call. A static import
  puts about 8 KB gzip in the editor's boot.
- **Schemas use `zod/mini`, never `zod`**, in the app and in `packages/data`.
  One import of `zod` puts 17 KB gzip in both boots: each of its schemas
  carries every method, and the JSON Schema writer. `zod/mini` has no message
  texts ("Invalid input"), so give a check its own text if a person reads it.
  `zod` also calls `new Function`, which the page's policy forbids.
- **MapLibre 6 needs `lib/maplibreWorker.ts`.** It looks for its worker
  beside its own module at run time; a bundle moves that module, the worker
  404s and the map paints no tiles. The only symptom is "Worker failed to
  load" in the console. Keep the import in `useBasemapStyle.ts` (or wherever
  the first map is made). The production e2e boot test catches its loss.
- **`maplibreWorkerPlugin` in `vite.config.ts` makes that worker a chunk of
  the page's build.** Vite's own `?worker&url` is a separate build, so
  MapLibre's shared module shipped twice (123 KB gzip) and the gate did not
  see the worker. The plugin matches the import's exact text; a MapLibre
  upgrade that renames the worker file ends the match. The gate then fails
  with "no maplibre-gl-worker chunk" or "ships twice". Do not remove that
  check. The dev server still uses Vite's `?worker&url`, so only the
  production e2e runs the worker that ships. A chunk the worker imports runs
  without a `document`: put no page code in `maplibre-gl-shared`.
- **The build takes MapLibre from its `-dev` files, and the style validator
  from inside MapLibre** (`maplibreStyleSpecPlugin` in `vite.config.ts`,
  `lib/maplibreStyleSpec.ts`). The npm package
  `@maplibre/maplibre-gl-style-spec` is also in MapLibre's shared module, so it
  shipped twice: 29 KB gzip in both boots. The `-dev` files have the same
  source, not minified, and their export names can be read. To use one more
  function of the npm package in the app, add it to `FUNCTIONS`; until then the
  build says that it is not exported. If a MapLibre upgrade renames a function,
  the build stops and says what to do. The dev server and the unit tests use
  the npm package; `maplibreStyleSpec.test.ts` compares the two copies.
- **The PDF writer (pdf-lib, 211 KB gzip) starts to download when the PDF
  pane opens**, as a `fetch` that only fills the HTTP cache; the `import()`
  stays at the press. Do not import it early: Chromium keeps a failed import
  until a reload. `pdfWriterUrlPlugin` in `vite.config.ts` gives the chunk's
  URL without `emitFile`, which splits the boot chunks. It finds the chunk by
  the name `print-pdf`.
- **`pmtilesTreeShakePlugin` in `vite.config.ts` lets Rollup drop what the app
  does not use of pmtiles**, 0.9 KB gzip in both boots. It marks the library's
  name helper as free of side effects. If a pmtiles upgrade changes the
  helper, the build stops with a message.
- **No chunk imports the page entry (`index-*.js`).** A chunk's name is a hash
  of its content, and its content has the names of its imports. The entry has
  the names of all the lazy chunks, so almost every deploy renames it, and then
  every chunk that imports it. A returning visitor downloaded about 393 KB of a
  shared map again after a deploy that changed only a test. `stableChunks` in
  `vite.config.ts` moves what the entry shares into `vendor` and `base`, and the
  gate fails if a chunk imports the entry. For the same reason, never put a
  value that changes with each commit in a script: `AboutDialog` reads the
  commit hash from `<meta name="build">` in the page.
- **The drawing engine never loads the app's code.** Code that the editor and
  the viewer share goes to the chunk `map`. If a module of the app, or one of
  its style sheets, gets into the engine's chunk or is imported by it, each
  change of the app renames the engine and the fork's editor: about 350 KB gzip
  that a returning visitor downloads again. `stableEnginePlugin` then stops the
  build and names the module. `MAP_MODULES` in `vite.config.ts` lists files of
  `packages/data` one by one: add a new one there if both routes use it. Do not
  add the whole package, or `map` imports the zip and CSV libraries. Do not send
  code that only the viewer runs to `map`: the editor then downloads it, 2 KB
  gzip, and is over its budget.

The size gate does not see when a file starts. The browser would find a route's
code only after the entry has loaded and run, so `preloadRoutesPlugin` in
`vite.config.ts` names it in the page. The three large chunks that both routes
import are tags. An inline script (`lib/preloadRouteCode.ts`) names the rest
for the route in the URL, because a server can send the same page for every
path. The gain is on a first visit when the host's edge does not hold the
files, which is usual on GitHub Pages: each file then waits about 0.1 s more,
and in Chromium on a phone the drawing and the streets come about 0.1 to 0.2 s
sooner. WebKit gains less, and little for the streets. With a warm edge there is
no gain, so a lab server that answers at once does not show it.

- Keep that script last in the head. It waits for the style sheets, and in
  Chromium the preload tags after it started 0.2 s later.
- Do not add MapLibre's worker or the default map style to the lists. With them,
  the streets came 0.3 to 1.6 s later in WebKit on a slow line.
- The build fails if the routes stop sharing a chunk. The production e2e test
  holds the entry script back and looks at what the page asks for.

Verify with `vite build --manifest` and
`node --experimental-strip-types scripts/check-boot-size.ts` in
`code/apps/atlas-app`, and with
`npx playwright test --config=playwright.build.config.ts`.
