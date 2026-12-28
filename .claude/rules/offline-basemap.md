---
paths:
  - code/packages/basemap/**
  - code/apps/atlas-app/public/basemap/**
  - code/apps/atlas-app/scripts/vendor-basemap-assets.sh
  - code/apps/atlas-app/src/hooks/useBasemapStyle.ts
  - code/apps/atlas-app/src/lib/askAgain.ts
  - code/apps/atlas-app/src/lib/warmBasemap.ts
  - code/apps/atlas-app/src/lib/firstView.ts
  - code/apps/atlas-app/src/lib/fitMapToContent.ts
  - code/apps/atlas-app/src/lib/fitRoom.ts
  - code/apps/atlas-app/src/lib/titleReach.ts
  - code/apps/atlas-app/src/lib/keptTileIndex.ts
  - code/apps/atlas-app/src/hooks/useGeocoderSearch.ts
  - code/apps/atlas-app/src/lib/earlyBasemapScript.ts
  - code/apps/atlas-app/src/lib/contentSecurityPolicy.ts
  - code/apps/atlas-app/src/lib/tileLayers.ts
  - code/apps/atlas-app/src/components/AddTileLayerForm.tsx
  - code/apps/atlas-app/nginx.conf
  - infra/Makefile
tags: [basemap, offline, csp, self-host]
priority: high
source: hand-written
---

# An offline basemap fetches from this origin only

A basemap with `requiresRemote: false` must draw with every other host
unreachable: tiles, label letters and sprite. Before R8c (2026-10-01) the
Light and Dark styles loaded glyphs from `protomaps.github.io`. Offline, the
map drew roads and water and no name, and only the console said why.

- **The style holds tokens, not hosts.** `__PMTILES_PATH__` and
  `__BASEMAP_ASSETS__` (`style-builder.ts`). The caller passes
  `pmtilesPath` and `assetsPath` from `app-config.ts`; both are under the
  base path. `packages/basemap/src/__tests__/offline-basemaps.test.ts`
  fails on any URL with a host. `useBasemapStyle` resolves `assetsPath`
  against the page before it reaches the style: MapLibre 6 refuses a
  relative sprite URL ("must be absolute") and draws no icons. Only the
  production-build e2e sees this, because it fails on a console error.
- **Every font stack a style names is bundled, all 256 ranges.** MapLibre
  fails all labels of a tile when one range does not load. A stack can
  hide in `text-field`: the themes pick "Noto Sans Devanagari Regular v1"
  per script through a `format` expression's `text-font` option. A new stack
  (a theme change, a new `text-font`) goes into
  `scripts/vendor-basemap-assets.sh` and `public/basemap/` in the same
  change. `lib/__tests__/basemapAssets.test.ts` walks every `text-font` in
  a layout and checks the stacks and sprite sheets against the files.
- **Regenerate the styles with `node scripts/build-styles.mjs`**, never by
  hand. It refetches "Bright" verbatim; check its diff.
- **Every style loses its glyphs URL when it is resolved**
  (`style-builder.ts`). MapLibre then draws the labels in the device's own
  font. With the URL, the map stayed blank until the last font file came:
  about 20 (0.9 MB) for Bright, 3 to 12 for Light and Dark. So a missing
  `glyphs` does not mean "no labels": `mapOverlays.ts#labelFontOf` reads the
  label layers instead.
- **`["get","pgf:name"]` goes away with the URL.** It holds codes for the
  bundled Devanagari font, not text, so the resolved style reads `name`. The
  JSON files keep `pgf:name`, for the browsers that keep the URL.
- **The URL and the bundled fonts stay for a browser where `canDrawLetters()`
  is false. Keep that check.** MapLibre reads each letter back from a canvas,
  and Firefox with `privacy.resistFingerprinting` answers with noise and no
  error: every name was a row of grey blocks. No Chromium test sees this.
- **A remote style loses its `sprite` too, until the files are here**
  (`useBasemapStyle.ts#addSpriteLater`). MapLibre holds a tile with an icon
  back, roads and names included, until the sprite comes, with no time limit.
  So the first `getStyle()` has no `sprite`, and a later one has an array.
  Fetch the same two files that MapLibre asks for, or they load twice.
- **A lost basemap is asked for again (`lib/askAgain.ts`), with one HEAD
  request before any `refreshTiles`.** MapLibre never repeats a failed tile
  that stays in view. But while it loads one again, it hides the coarser tile
  that the reader still sees: `refreshTiles` against a host that hangs turned
  a readable map blank. Name the tiles in `refreshTiles`; without names a
  failed tile stays blank.
  The pause between two tries grows to 60 s. "online" and a return to the page
  (`visibilitychange`) end it early, with the same one HEAD request. Keep both:
  a weak network often sends no "online".
  A self-hosted tile host must answer HEAD, also across origins (CORS): only
  2xx or 404 counts, so a host that allows only GET never gets its failed
  tiles loaded again.
- **The bundled map in place of the chosen one is said on the map**
  (`MapNotes.tsx`), in the editor, the viewer and the embed. It shows after a
  second try fails, so every e2e test without the network has it on the
  screen. It must let each press through to the map. The credit still names
  the chosen basemap. When the file of the style itself does not come, the note
  is `NO_MAP` and asks for a reload: the browser keeps a failed `import()` until
  then, so the hook does not try again. **Open:** no other failure counts. When
  the host or the browser's HTTP cache (for an hour) gives the index and
  no tile comes, or the style names no index (OSM), the map stays blank and
  says nothing.
- **MapLibre gets the tile index, not its URL**
  (`useBasemapStyle.ts#withTileIndexes`). After a lost WebGL context MapLibre
  loads its saved style again. With a `url` in it, a phone that woke before
  its network lost the streets until a reload, because a failed index has no
  tile and `askAgainForTiles` skips it. So the live style's source has `tiles`
  and no `url`.
- **The browser keeps the tile index for 14 days** (`lib/keptTileIndex.ts`).
  OpenFreeMap renames all its tiles about once a week, so with a new index a
  reader who came back downloaded the same place again. `warmBasemap.ts` and
  `useBasemapStyle.ts` must both read it there, or the early tile has another
  URL than the map's and loads twice.
  Measured on 2026-12-27: OpenFreeMap answers the path of any old release with
  the present tile, and lets the browser keep it for a day, not ten years. No
  one promises this, so the hook asks the host for the index again when a tile
  fails and no street has come, or when a tile is a 404. MapLibre reports a 404
  as a tile that came, with no `latestFeatureIndex`. A failed tile next to
  streets must not start this: a new index replaces the style, and the reader
  loses the streets on the screen. `askAgainForTiles` gets that tile. So a
  host that refuses old tiles with an answer that the page cannot read leaves
  part of the map blank until the kept index is 14 days old. To take a failed
  retry as "gone" was tried: a short network loss then wiped good streets. Only
  sources with a kept index count, not a layer of the user. Tests that count
  index requests must clear localStorage.
- **The empty map draws every frame until the style is set**
  (`map.repaint`, `MapCanvas.tsx`). MapLibre shows names with no wait and no
  fade only until its first `idle`; when the empty map took that `idle`, the
  first names came 0.3 to 0.6 s late. `useBasemapStyle` ends it on every way
  out, after `setStyle`. A new way out, or a new user of `MapCanvas`, must end
  it too; a 10 s limit in `MapCanvas` is only the safety net.
- **A font that no layer of the live style uses is not asked for**
  (`MapCanvas.tsx#refuseOldFont`). A worker can still read a tile of the last
  style when the style changes, and MapLibre sends that tile's glyph request to
  the new style's glyphs URL, if it kept one. The first pins are on the empty
  map in "Noto Sans Bold", which the bundled folder does not have: a 404 in 27
  of 184 test loads.
- **The map has an "error" listener now, so MapLibre prints no error itself.**
  `askAgainForTiles` prints each one. Keep that line, or a broken style fails
  with nothing in the console.
- **The CSP follows the styles.** `contentSecurityPolicy.ts#styleOrigins`
  reads the style files at build time; a token is no origin, so an
  offline basemap adds no host. A remote basemap adds its hosts.
- **A tile host the policy blocks is refused in the form**, with the host
  and `VITE_CSP_CONNECT_SRC` named (`tileLayers.ts#blockedTileOrigin`). A
  blocked tile is no MapLibre error; without the check the layer is blank.
- **The last 4 MB of an archive's parts stay in memory**
  (`pmtiles-protocol.ts`). An export draws the view in a second map, and the
  browser's cache does not answer for a tile in Firefox, or in Chrome and Edge
  on Windows. A kept part is used only for the ETag that the library asks
  for, and all go when the library sees a new archive. Keep both rules, or a
  map after a deploy mixes two archives. Return a copy: MapLibre can empty
  the buffer that it gets. `e2e-build/offline-export.spec.ts` exports with no
  connection; it must not use `page.route()`, which turns the browser's cache
  off.
- **Requests for one part of an archive share one download**
  (`pmtiles-protocol.ts`). Past the deepest zoom of the bundled archive (6),
  several screen tiles are cut from one archive tile, and each browser
  downloaded it once for each of them: measured 4 times on a phone, 6 on a
  laptop. A download stops only when every request for it was dropped. A failed
  one must be stopped too: a server without ranges sends the whole archive, and
  only that stop ends it. WebKit, Firefox, and Chrome on Windows still download
  the parts once more on each visit.
- **A remote street tile (`.pbf`) goes through `shared://`**
  (`shared-tiles.ts`), one download for all the screen tiles that need it.
  Past zoom 14, WebKit downloaded the same file once for each of them, 4 to 9
  times. Chromium does not, so no Chromium test sees the difference. Three
  rules: only `.pbf`, because the protocol drops the expiry date and the image
  `Accept` header that a user's raster layer needs; a failure must carry
  `.status`, or a 404 is an error in place of an empty tile; and each request
  gets a copy of the bytes, because MapLibre empties the buffer.
- **A street tile that nobody wants goes on for 200 ms** (`GRACE_MS` in
  `shared-tiles.ts`). At each zoom level past 14, MapLibre drops its request
  for a file and asks for the same file again some ms later. A stop at once
  downloaded the tile again from its first byte, up to four times while a
  reader zoomed on a slow line.
- **A street tile that sends no bytes for 15 s fails** (`SILENT_MS` in
  `shared-tiles.ts`). A request that is never answered is no error, so
  `askAgainForTiles` never started and the map stayed blank. It is a limit on
  silence, not on the total time: every part of the body starts the 15 s
  again, or a slow phone never gets a big tile. The bytes of an early tile
  count too, from the moment the map takes it over. The bundled `pmtiles://`
  source has no such limit.
- **A shared map has one tile on its way before MapLibre runs**
  (`early-tile.ts`, called by `warmBasemap.ts`). The build compiles
  `warmBasemap.ts` to an inline script in `index.html`
  (`lib/earlyBasemapScript.ts`), so it runs before the entry script is here.
  `shared-tiles.ts`, in the map's code, takes the tile over. The two are
  separate copies of `early-tile.ts`, so the tile is a property of the page's
  global object: in a module variable the map never finds it, and WebKit
  downloads it twice. What `warmBasemap.ts` imports is in the HTML of every
  visitor: no MapLibre, no zod. The tile's URL must be the one that MapLibre
  makes, or the tile loads twice.
  It has the default priority; the later tiles (`shared-tiles.ts`) and the icon
  sheet (`addSpriteLater`) have low. OpenFreeMap sends by priority: when the
  early tile was the low one, it came last, and the streets came about 2 s later
  at 1.6 Mbit/s. A lab server that ignores priority does not show this.
- **A wrong early tile is not free.** The tiles that the map needs come after it:
  at 1.6 Mbit/s the streets were up to 2.6 s late, on a phone that must zoom out
  to show pins far apart. So `firstView.ts` works out the view that the map opens
  on, and `warmBasemap.ts#viewToAsk` asks for nothing when the start of the link
  does not say enough: a link cut in its shapes or its data layers, a turned
  shape, a map with its own `world`. A map saved at zoom 16 or closer is the
  exception: it gets the tile of its saved view, but not when the part that
  was read already needs a view below zoom 14.
  `firstView.ts` is a second, short copy of the rules in `fitMapToContent.ts`,
  `useEmbedCamera.ts`, `embed.ts#contentBox` and `pinPlaces.ts`, and it reads
  the field names of `packLink`. To put that code itself in the page costs twice
  as much as the copy. A change of the fit must change the copy too:
  `firstView.test.ts` runs both on the same links and compares the tiles. The
  margins (`fitRoom.ts`) and the width of a title (`titleReach.ts`) are shared.
  Known limit: it leaves no room for the words of a small note at the edge.
  Below zoom 2 the page asks for no tile: MapLibre then zooms in until the world
  fills the height of the map, and the copy does not know that.
- **On a first visit that tile waits until the viewer's code is here**
  (`warmBasemap.ts#codeIsHere`). It comes from another host, so the browser
  cannot put it behind the code: at 1.6 Mbit/s it held the title and the drawing
  back by 1.5 s. The signal is the file `maplibre-gl-shared-*.js`, the last big
  script that the page asks for; the build puts its name in the page and stops if there is no
  such chunk. If another chunk becomes the last one, change the name in
  `earlyBasemapPlugin`. Two cases do not wait: a kept tile index (a later visit)
  and a first byte that took more than 300 ms, where a tile after the code
  brings the streets later. A map that asks first takes the tile over, and the
  waiting request never starts. Known cost in WebKit: the streets come 0.4 to
  0.6 s later at 1.6 Mbit/s, and 0.2 s later at 10 Mbit/s with a first byte just
  under the 300 ms, where the drawing gains nothing.
- **A street search asks for the tile of its first result before the pick**
  (`shared-tiles.ts#askForPlace`, called by `useGeocoderSearch.ts`). Only for
  the outside search: a tile request for a city in the list would tell the tile
  host about words that stay in the page. It must be the same download that the
  map later joins. The stop runs when the results leave the box, not at the
  pick: a stop at the pick comes before the map asks, and ends the download.
- **Never commit or bundle an extract.** A self-hoster's streets come from
  `make -f infra/Makefile basemap-region` into `infra/data/` (git-ignored),
  mounted over the bundled file (`docs/self-host/README.md`). The 43 MB world file is the
  only archive in git.
- **`/basemap/` has its own cache class**: 30 days in `nginx.conf`
  (`static-serving-cache-policy.md`). The files change only
  when the vendor script moves its pin.

Verify with `cd code && npx vitest run packages/basemap
apps/atlas-app/src/lib`, then
`E2E_PORT=5360 npx playwright test e2e/offline-basemap.spec.ts --project=chromium`
in `apps/atlas-app`. It refuses every other host and counts drawn labels.
