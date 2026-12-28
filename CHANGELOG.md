# Changelog

All notable changes to Atlasdraw are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); Atlasdraw
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

Atlasdraw is now a static app. The link is the map
(`docs/architecture/adr/0021-the-link-is-the-map.md`).

### Removed

- The storage server, the relay, live rooms, the CLI and the Docker Compose
  stacks. If you ran the servers, open each map and save it as a file with the
  old version before you update.
- Comments. A file with comments opens with a pin for each one, so the words
  stay.
- The build targets. `BASE_PATH` replaces them.
- The Library panel and the dark theme. High contrast stays.

- The "Scroll back to content" button and the "more shapes" menu on a wide
  screen. "Zoom to the whole map" (Ctrl+0) frames the drawing and the data.

### Added

- A new visit draws in the style you chose last: colors, fill, line, edges,
  arrow type, arrowheads, font, text size and text alignment. Opacity starts at
  100% again.
- In a shared map: a key of the colors and dot sizes, "Show where I am",
  "Show the whole map", and a choice of units on the scale bar.
- "Copy position" on a pin's card.
- A PDF starts with the page size and the orientation of the last one you made.
- "Print…" (Ctrl+P). The page has the pins' notes; the browser's own Print
  gives the map too.
- An eye for each class of a layer, a list of values in the filter, and labels
  for a part of a layer only.
- Place search: cities as you type, streets when you ask for them. A found
  place gets a mark, with one button to put a pin on it.
- "Show where I am". The browser is asked only when you press it.
- Pins with a title, a note, a link and a photo. The map shows the title, in
  the shared view and in every export.
- A scale bar in the shared view.
- KML, KMZ, GPX and GeoTIFF import. KML, CSV, GPX and GeoJSON export.
- Measuring of distance, area and radius on the ground.
- Tile layers from a URL. Heatmap, clusters, filters and labels for data.
- "My maps": every map in this browser, with a backup.

### Changed

- A drawing is stored in world coordinates (file version 2). An older file is
  converted when you open it, and an older app cannot open a new file.
- A map up to 700 KiB packed fits in a link. The limit was 36 KB. A link is 52
  to 83 percent shorter than before (`#v3:`), and older links still open.
- A drag on empty map moves the map. Shift and drag selects.
- A new pin asks for its words. Cancel takes the pin away.
- A photo you pick for a pin is made smaller, 1024 px at most, and the map
  keeps only that copy: keep the original yourself. The file you pick may be up
  to 50 MB; the limit was 4 MB. A JPEG loses its camera data and the place where
  it was taken. A GIF and an animated WebP stay as they are.
- Colors for a data layer come from its values at once, with no Apply button.
- A pencil line is as thick as an arrow of the same width. Lines in older maps
  get thinner too.
- A new map starts on the OpenFreeMap "Bright" basemap.
- An import that needs an address lookup asks first and names the server.
- "Import data…" takes several files at once, and the map then shows all of
  them. After a drop of several files it showed only the last one.
- The Layers panel stays open beside the map in a window from 1019 px wide, so
  also on a tablet on its side. A press on the map closed it there. Now its own
  buttons close it.
- Autosave waits 1 second. It waited 5.
- When the browser cannot save a map, the page says so until the map is saved,
  offers a file, tries again every 15 seconds, and asks before it closes.
- The scale bar, the measurements and the PDF use one choice of units.
- A legend shows the colour of each shape and of each class of a layer.
- Ctrl+K finds cities too. The drawing's text search is now a command only.
- A place search lists each city once, and says which result is the region.
- After a pick, the place search keeps the words and the list. Press the box to
  pick another result.
- A shared map with pins far apart shows its streets sooner on a phone with a slow
  connection. The page no longer downloads a street tile that the phone does not
  show.
- A street search or an address lookup waits at most 10 seconds for each answer.
  Then the search says that the service did not answer, and you can try again.
- A pin is a dot of one size at every zoom, also on older maps. A drag on it
  moves it; it cannot be made wider. An arrow to a pin ends on the pin.
- Every pin shows its title. Where pins are close, the title takes a free side.
- A note too small to read shows as a label of a readable size, in the editor,
  the shared view and the exports.
- A map on "Light" or "Dark", close in, is complete sooner on a slow connection.
  The page downloads each part of the bundled map once. It downloaded the same
  part up to 6 times.
- A new map opens on the whole world.
- A shared map fills the width of a phone.
- A shared map of more than a few streets shows its streets sooner on a first
  visit with a slow connection. The page asks for the first street tile before
  the map starts, at almost every zoom, not only close to the ground.
- A shared map downloads 46 KB less before it starts.
- On a first visit, the editor and a shared map start sooner when the server is
  slow to send each file: the page asks at once for the code it needs to start.
- "Reset north" turns the map back in 0.3 seconds. It took 1 second, and drawing
  is off until the turn ends.
- The map on the screen has its true colors. A tint made it differ from the
  exports and from its own legend.
- The first unit is miles only where the language and the time zone are both of
  the United States, and paper is A4 except where Letter is usual.
- Undo never spends a press on only a change of selection.
- The shape panel folds, and it goes away while you place a pin or measure.
- On a tablet, and in a window of that size, the shape panel shows the five main
  colors and every width and line style at once: one press, not two. It is
  taller than before.
- An unnamed shape is "Rectangle 2", without coordinates, and is in no legend.
- Words on the map have a light outline.
- The "Bright", "Light" and "Dark" basemaps draw their place names in a font of
  your device, so the first map shows sooner on a slow connection. Names can
  look a little different on two devices.
- When you come back, the browser uses the app's files that it has, and does not
  ask the server for them again. A small service worker does this
  (`code/apps/atlas-app/public/sw.js`). It does not open the app without a
  connection. Safari gains less, and we saw no gain in a test with Firefox.
  At first the worker also made Safari download the street map again on each
  visit. That is fixed.
- After an update of the app, a browser that has the older version downloads
  only the parts that changed. Before, it downloaded about two thirds of a
  shared map's code again, also when no code had changed. The drawing engine is
  now a part of its own, so most updates do not download it again.

### Fixed

- An older file of the open map, opened right after an edit, replaced the edit
  with no question. Now the question about the newer copy comes, as it did when
  you waited a second.
- A tab that is read-only, because another tab holds its map, still took a new
  name, an import, a dropped picture, a kept measurement and changes in the
  Layers panel, and could not save them. Now those controls are off or gone, and
  the Layers panel says why.
- When the street map's host does not answer, and the bundled map without
  streets is drawn in its place, the editor, the shared view and the embed say
  so until the streets are back. Before, a reader saw a drawing on plain grey.
- When the file of a basemap itself did not load, the map stayed empty with no
  word about it. Now the editor, the shared view and the embed say so, and to
  reload the page.
- The shared view and the embed say when a part of the map was left out. A
  photo or an image that did not come with the map counts too.
- A map link pasted into a tab that already shows Atlasdraw did nothing. Now the
  tab opens that map, and Back opens the shared map before it.
- Enter right after you typed a city sent its name to the outside search
  service, and the map did not move. Now the city shows as you type, and Enter
  goes there.
- On a slow network, the roads and names waited for the map's icons. Now they
  draw first, and the icons follow.
- A map that lost the network stayed blank until you moved it far away or loaded
  the page again. Now it asks again by itself, and draws when the network is
  back. It asks at once when you come back to the page.
- A shape moved with the arrow keys was not saved, and it was back in its old
  place after a reload. Now each press, or each held key, is saved and is one
  step to undo.
- In a map with a photo or a very large data layer, the last second of drawing
  was often lost when you reloaded, left or closed the page. Now it is there on
  the next visit.
- Words typed for a pin, and a new map name, were lost when the page closed or
  reloaded before you saved them. Now they are saved when you leave the page or
  go to another app. Cancel in the form of the pin still takes them back.
- An import that left out rows with no usable position said only how many places
  it added. Now it warns, and says how many rows are not on the map. Blank rows
  of a CSV do not count.
- In a file of saved places from Google Takeout, a place with no known position
  became a pin in the sea at 0,0, and the import said that it worked. Now that
  place is left out and counted.
- When the importer itself did not load, for example in a tab that was open
  during an update, the message blamed the file. Now it says that the importer
  did not load, and to reload the page.
- The message at the end of an import or an export was gone when you came back
  from another tab. Now it waits until you see the page. When many messages come
  at once, an error stays and the other messages go first.
- An import that was still running when you opened another map put its layer in
  that other map. Now it stops, sends no more addresses, and says so. Import the
  file again in the map you want it in.
- "Take over" and "Open read-only" showed the map as it was before the question,
  not what the other tab had saved since. Now they show the newest saved copy,
  and the tab that loses the map saves its last edit first.
- In the command palette (Ctrl+K), a mouse that lay still over the list chose the
  row, so Enter could run another command than the first one. Now a row is chosen
  only when the mouse moves. Enter and the arrow keys also work while the places
  still load: Enter then goes to the first place.
- A hidden shape still counted: a shared map and Ctrl+0 zoomed out to make room
  for it, and Delete right after you hid it removed it. Now both frame only what
  shows, and a shape you hide is no longer selected. The Share window says how
  many hidden items are in the link, because they still travel with it.
- Delete or Cut on a group also removed a shape in it that you had hidden, and
  Paste did not bring it back. Now the hidden shape stays in the map.
- After "Back up my maps", an old tab could save over newer work from another tab
  and not ask. Now it asks. One damaged map also stopped the backup, and the next
  backup left that map out without a word. Now a backup or a restore goes on with
  the other maps, and says which ones it could not read.
- "Back up my maps" gave no sign while it worked, and a second press downloaded
  a second file. Now the button says "Backing up…" until the file is there,
  and "Restore a backup" says "Restoring…".
- A layer exported as CSV showed "CafÃ©" for "Café" when you opened the file in
  Excel. Now the file says that it is UTF-8, so Excel shows the accents.
- A CSV with an ID column, and headers such as "Lat (WGS84)" or "GPS Latitude",
  put every place in the wrong part of the world and said that it worked. Now
  the places are where the file says.
- GeoJSON with a single feature, a bare geometry or a feature without properties
  was refused, and so was a file in ETRS89, NAD83 or GDA94, the usual systems of
  government data in Europe, North America and Australia. Now they open.
- A CSV with the city, state, postcode or country in columns of their own was
  looked up by the street only, so many pins were in the wrong town. Now those
  columns are sent too, and the question before the lookup says so. An address
  that is not found is left out and counted.
- The notes of a Google My Maps or Google Earth file (KML, KMZ) showed as code,
  with tags in it. Now they are words with line breaks. A link shows its address
  after its words. The addresses of images in a note are not kept. Import the
  file again to correct a map that you made before.
- A pin's photo was lost when you pressed Save right after you picked it.
- A pin copied into another map lost its photo, with no message. The photo goes
  with the pin now.
- A map file (.atlasdraw) dropped on the map was called invalid. Now it opens, as
  "Open" does. Save then writes to the dropped file, or asks for a file, and
  never to the file that the map had before.
- After "Keep both", Save of the newer map wrote over the older file that you had
  opened. Now that file stays with the copy, and the newer map asks where to
  save. A shape drawn just before the question came is no longer lost.
- A map deleted in one tab came back when you drew on it in another. That tab
  asks now: keep it as a new map, or not.
- A second unnamed map had one name in the head bar and another in My maps. A
  new map takes a free name now, and a double-click on "New map" makes one map.
- An arrow with words on it disappeared when you zoomed in on it.
- A shared link that a chat app changed, with `%3A` for its colon or with a full
  stop, a bracket or a tracking tag at its end, was called damaged. Now the map
  opens.
- A shared link on GitHub Pages answered 404, although the map opened. It
  answers 200, so a chat app does not take it for a dead link.
- A shapefile with no .cpg file lost each letter with an accent, for example in
  "Vélmora". Now the import uses the code page that the file names, or Windows
  Western if it names none. It knows the Windows pages for Western and Central
  European, Cyrillic, Greek and Turkish, and DOS Cyrillic (866). A file that
  names another page, for example DOS 437 or 850, still loses them.
- When a part of the app's own code did not come, for example on a bad line, the
  page spoke of an unexpected error and of saved changes, also to a reader of a
  shared map. Now it says to check the connection and reload.
- The Share window used the browser's serif font.
- A pinch brought an old selection back, so the bin could delete it.
- In a KML or GPX export, places had no name when the column was called Name,
  NAME or Title. Now that column names them in Google Earth and on a GPS.
- PNG and PDF exports lost each arrow longer than about 1.4 km.
- An export failed when you looked at another tab for more than 30 seconds while
  it was made. Now it goes on when you come back.
- Cancel while a PDF was made still gave you the file, and then closed the next
  dialog that you opened. Now there is no file, and that dialog stays open.
- A GeoJSON export of the drawing had no words, and a closed line was not an
  area. Now a pin has its name, description and link, and a note or a labelled
  shape has its text as the name. "Convert to data layer" keeps the words of a
  pin too, but not its photo.
- A hachure, cross-hatch or zigzag fill on a zoomed-out map froze the page, for
  the author and for the person who opened the link. At some zooms the fill was
  also empty: an older map with such a shape shows its pattern now.
- A JPEG photo put on the drawing kept the camera's metadata, also the place
  where it was taken, in the file and in the link. It is removed now, and the
  photo takes less room. This also works without a connection, and in a tab that
  was open when a new version came out. Only if the browser itself cannot read
  or write the photo does the original file go in with its metadata. A photo
  already in a map does not change.
- When the browser dropped its graphics memory, the streets came back but the
  drawing did not. Now the drawing comes back too, in browsers that report the
  loss. The Safari engine we tried does not report it, so nothing changes there.
- When the street map's host took a request and never answered it, the map
  stayed blank. Now the app gives up after 15 seconds with no data and asks
  again. A slow download that still moves is not stopped.
- In Safari's engine, a map on "Light" or "Dark" downloaded its parts of the
  bundled map again on each visit. Now the browser uses the parts that it has.
- An arrow with words on it was missing from the PNG and the PDF when it was drawn
  on a zoomed-out map; only its words were there. In Firefox, and in Safari's
  engine at some zooms, more of the drawing was lost with it.
- On a phone, some arrowheads were cut off flat: a start head with no end head, a
  bar head, and other heads on a very wide line. The exports were right.

## [1.0.0] — 2026-05-15

First standalone-app release. Atlasdraw is a collaborative web map studio
combining an Excalidraw drawing surface with a MapLibre basemap. The 1.0
release ships the FOSS standalone app (self-host or local-only) plus the
optional maintainer-hosted SaaS overlay.

### Phase 6 — this release

- **Anchored comments.** Per-room second `Y.Doc` carrying comment threads
  anchored to either a MapLibre coordinate or an Excalidraw element id.
  CRDT-merged the same way scene state is. UI: `CommentsPanel` +
  inline `CommentAnchor` markers.
- **Maputnik integration.** Modal dialog hosts the public (or self-hosted)
  Maputnik editor against the active basemap style URL; round-trips style
  edits back into `@atlasdraw/basemap`.
- **Categorical + graduated layer styling.** Style compiler extended with
  `expression: { kind: "categorical" | "graduated", property, stops }` —
  deterministic MapLibre expression output. New `StylePanel` +
  `ColorRampPicker` UI.
- **Photon geocoder client.** Fetch-based, LRU-cached, **opt-in by
  configuration** (`VITE_GEOCODER_ENDPOINT` empty by default, no
  call-home). Wired into the existing CSV reader's address column.
- **Print-to-PDF.** `pdf-lib`-based layout panel; exports the current
  map + scene at chosen page size + dpi.
- **Excalidraw asset library.** `.excalidrawlib` reader and curated
  fixture set; `AssetLibraryPanel` UI.
- **Workspace abstraction.** `WorkspaceId` plumbed through every storage
  route. Self-host operators get the foundation; default single-workspace
  behaviour is preserved.
- **Hosted-mode (managed) overlay.** Opt-in via `MANAGED_MODE=true`
  on the storage server + `VITE_MANAGED_MODE=true` on the atlas-app.
  Adds: per-workspace Stripe billing (Pro tier), per-workspace
  map-count quotas (free=3, pro=100 by default; configurable via
  `QUOTA_FREE_MAPS` / `QUOTA_PRO_MAPS`), `WorkspaceSwitcher`
  dropdown, `BillingPage` route. ADR-0011 governs telemetry: hosted
  mode emits server-side `pino` operational events only — no client
  beacon, Stripe holds billing PII. Self-host is unaffected; quota
  middleware short-circuits as a no-op when `MANAGED_MODE=false`.
- **Accessibility pass.** `@react-aria/focus` keyboard nav + focus
  management across modals; `@react-aria/announce` hidden aria-live
  region for screen-reader announcements.

### Phase 5 — recap

- Real-time collaboration via Y.Doc + Socket.IO. Per-room CRDT;
  end-to-end encrypted scene payloads with 32-byte room keys carried
  in the URL fragment.
- Snapshot election (Q-P5-1, joiner-pull): joiners request a snapshot
  from existing peers; the relay elects the first responder within a
  5-second window, falling back to retry on disconnect.
- Share URL convention (Q-P5-2): `#room:<roomId>,<base64url-key>` —
  the `room:` prefix is mandatory and gates write-capable collab.

### Phase 4 — recap

- Self-host MVP. Two storage adapters: `sqlite-fs` (minimal stack) and
  `postgres-minio` (full stack). Docker Compose stack with optional
  `realtime` profile. Share links (read-only / read-write).

### Phase 3 — recap

- `.atlasdraw` file format (versioned zipped JSON + assets).
- Data readers: CSV, GeoJSON, Shapefile via `packages/data`. (KML/GPX
  remain unimplemented planned adapters.)

### Notable decisions

- **Q-P5-1** — Snapshot election strategy (joiner-pull, 5s window,
  retry on disconnect). `docs/decisions/phase-5-research-notes.md`.
- **Q-P5-2** — Room URL convention: `#room:` prefix mandatory; read-only
  share view (`/m`) never grants write capability even when a `#room:`
  fragment is present.
- **Q-P6-1** — Phase 6 scope cut. v1.0 ships the standalone app only.
  No AtlasdrawAPI, no Embed SDK, no Felt importer, no `packages/sdk`
  surface freeze. `docs/decisions/phase-6-research-notes.md`.

### Out of scope for 1.0 (explicit)

- **AtlasdrawAPI / SDK / embed widget.** Cut per Q-P6-1. There is no
  third-party automation surface in v1.0 and no commitment to one in
  the immediate roadmap.
- **Felt importer.** Cut per Q-P6-1. Atlasdraw is inspired by Felt; it
  is not a Felt-compatible product.
- **Phase 7 plugin sandbox.** Flagged for revision; see seeds issue
  `atlasdraw-c547`.

### Migration notes for self-hosters

- New env var: `MANAGED_MODE` (storage server) — defaults to `false`,
  preserves Phase 4 self-host behaviour. Setting it to `true` enables
  the hosted-mode routes (`/api/workspaces`, `/api/billing/*`) and the
  quota middleware. The atlas-app's `VITE_MANAGED_MODE` is the
  client-side counterpart; defaults to `false`.
- New optional env var: `VITE_MAPUTNIK_URL` — defaults to
  `https://maputnik.github.io/editor/`. Point at a self-hosted
  Maputnik instance to avoid third-party traffic.
- New optional env var: `VITE_GEOCODER_ENDPOINT` — **empty by default**.
  Set to e.g. `https://photon.komoot.io` or a self-hosted Photon
  instance to opt into address-column geocoding for CSV imports. With
  no value, no geocoding requests are made (ADR-0006 / ADR-0011: zero
  call-home in the default posture).

### License

- Applications (`apps/atlas-app`, `apps/storage`, `apps/realtime`) —
  AGPL-3.0-only.
- Packages (`packages/*`) — MIT, except `packages/basemap` and
  `packages/tools` (MPL-2.0). See `code/LICENSING.md` for the full
  per-package breakdown.

[1.0.0]: https://github.com/micahchoo/atlasdraw/releases/tag/v1.0.0
