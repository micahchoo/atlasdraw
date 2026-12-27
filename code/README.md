# Atlasdraw workspace

This folder is the Atlasdraw code: a Yarn 4 workspace with one app and nine packages. What the product is and how to host it are in the [repository README](../README.md).

## Layout

- `apps/atlas-app/` — the editor, the read-only viewer (`/m`) and the embed (`/embed`).
- `packages/geo/`, `packages/basemap/`, `packages/tools/`, `packages/data/` — the Atlasdraw packages.
- `packages/excalidraw/`, `packages/element/`, `packages/math/`, `packages/common/`, `packages/utils/` — the Excalidraw fork. Atlasdraw owns it; nothing syncs from upstream (`../docs/architecture/adr/0010-own-the-fork.md`).
- `bench/` — parse timings for `packages/data`, and an A/B gate that CI runs, as a report only, when that code changes.

## Quick start

```bash
corepack enable      # gives the yarn version that package.json pins
yarn install
yarn start           # the editor on http://localhost:5174
```

Before you commit, run `yarn test:typecheck` and `yarn test --watch=false`. [`CLAUDE.md`](CLAUDE.md) lists the other commands.

## Licence

Each package has its own licence. The app is AGPL-3.0-only; `geo` and `data` are MIT; `basemap` and `tools` are MPL-2.0. The table and the reasons are in [`LICENSING.md`](LICENSING.md).

## Credits

The drawing engine is a fork of [Excalidraw](https://github.com/excalidraw/excalidraw); its licence is in [`LICENSE-EXCALIDRAW-UPSTREAM`](LICENSE-EXCALIDRAW-UPSTREAM). The map is [MapLibre GL](https://maplibre.org/), and the bundled basemap uses the [Protomaps](https://protomaps.com/) format.
