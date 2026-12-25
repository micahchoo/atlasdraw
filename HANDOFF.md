# Handoff: simplify/zoom-out (2026-12-24)

Branch `simplify/zoom-out`, in the worktree `../atlasdraw-simplify`. A push
to `main` deploys GitHub Pages.

## What the change does

It repairs what a stranger meets in the first five minutes:

- Place search had no index in the deployed build. The index is now in the
  repository, its build script runs, and the build fails without it.
- Autosave waits 1 s, not 5. A reload used to lose up to 30 s of drawing.
- The PDF export failed at many window heights.
- A new map starts on Bright (OpenFreeMap), with Light as the fallback.
  `docs/architecture/adr/0006-telemetry.md` records it.
- Share is a button. A build with no server offers only what it can do.
- The first-run tour, the two registries and six unused fork files are gone.

`e2e/first-visit.spec.ts` states all of this for a real browser.

## Decided by the owner, 2026-12-24

The link is the map: Atlasdraw becomes a static app with no server. Next:
delete the CLI, the servers, rooms and the old specs; make a drag move the
map; add street search on Enter; let comments travel with a shared map.

## Known and not fixed

- Comments are not in a share link or an export.
- A pin has no text. The phone has no pin, line or comment tool.
- A comment box opened near the top of the map is cut off.
- A map over 36 KB zipped (roughly 1,600 CSV rows, an estimate) does not fit in a link. Chromium and
  Firefox keep 1 MB; Safari is not tested.
