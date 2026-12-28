# Boot payload

What a visitor downloads before the map paints. The rules that keep it small
are `.claude/rules/boot-payload.md` and
`.claude/rules/static-serving-cache-policy.md`.

## Per route, with a CI budget (2026-10-01)

A route's boot payload is the page entry, the route root and MapLibre's
worker, each with every chunk it imports statically
(`code/apps/atlas-app/src/lib/bootPayload.ts`, read from
`vite build --manifest`). The table is from before the gate counted the worker
(142 KB then, 6 KB now that it shares a chunk with the page). Gzip level 9:

| change                                     |   editor | viewer and embed |
| ------------------------------------------ | -------: | ---------------: |
| before                                     | 1,058 KB |           949 KB |
| import parsers out of the boot chunk       |   960 KB |           870 KB |
| maplibre-gl 4.7 → 6.11 (critical advisory) | 1,009 KB |           920 KB |
| after the R4/R5 merge                      | 1,014 KB |           926 KB |

- The parsers (proj4, shpjs, xmldom, geotiff, papaparse, wkt-parser,
  togeojson) now load only in the import worker. `packages/data` is
  `sideEffects: false`, and the editor asks format questions of
  `lib/importFormat.ts`, never of `lib/importPipeline.ts`.
- Since 2026-12-25 the worker fetches togeojson, xmldom, jszip, shpjs and
  geotiff only when a file needs them. The boot-size check also holds the
  worker to 25 KB.
- Since 2026-12-25 the table of the CJK font (209 faces, 43 KB) loads when the
  browser is idle, or at once when the editor opens a map with CJK text. The
  viewer loads it after the map is drawn. The editor went from 1,001 KB to
  958 KB, the viewer from 934 KB to 891 KB.
- Since 2026-12-25 the fork's welcome screen, logo, command palette and
  collaboration button are deleted. No route showed them. The editor went from
  944 KB to 923 KB, the viewer from 877 KB to 855 KB.
- Since 2026-12-25 Vite never inlines a `.woff2` file. Six font parts for rare
  characters left the script and load when a map uses them. The editor went
  from 923 KB to 910 KB, the viewer from 855 KB to 843 KB.
- Since 2026-12-25 the viewer draws with `ReadOnlyScene`, a small component
  of the fork, and not with the whole editor. The viewer went from 843 KB to
  624 KB. The editor went from 910 KB to 918 KB, because two chunks compress
  worse than one. A reader who presses "Open in Atlasdraw" downloads the
  editor then.
- Since 2026-12-26 the editor drops the fork's icons that nothing shows, and
  the text of rooms, AI chat and diagrams is deleted. The editor went from
  921 KB to 914 KB, the viewer from 579 KB to 578 KB.
- Since 2026-12-27 the schemas use `zod/mini`, which makes the same checks
  without a method for each on every schema. The editor went from 916 KB to
  899 KB, the viewer from 579 KB to 562 KB.
- Since 2026-12-27 the viewer has no arrow editor, history or selection code,
  and MapLibre's style validator ships once, not twice. The editor went from
  903 KB to 874 KB, the viewer from 567 KB to 506 KB.
- The boot-size check in CI fails a route over its budget
  (`scripts/check-boot-size.ts`: editor 879 KB, viewer 512 KB).
- The PRD budget (editor 800 KB, embed about 120 KB) is not met. What is
  left is what both routes render with: the fork's element and canvas code and
  MapLibre 6 (296 KB gzip). jszip (with pako) stays: the viewer opens a
  share link and the editor restores its autosave through it.

## Still open

- Brotli would save about 270 KB more. The nginx image has no brotli module.
- The shared chunk has the name `lz-string-*.js` and holds Excalidraw and
  MapLibre. This is only a confusing name.
