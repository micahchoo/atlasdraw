# ADR 0006: What leaves the browser

- **Status:** Accepted 2026-05-11, rewritten 2026-12-24 (the user's decisions of 2026-06-13 and 2026-12-24 are in the text)

## Decision

Atlasdraw sends no analytics, no crash reports and no update checks, and needs no key or account. `code/scripts/check-telemetry.sh` fails CI if the app imports a telemetry package.

The page talks to another server only for these:

| What | Who gets it | When |
| --- | --- | --- |
| Map tiles | OpenFreeMap; OpenStreetMap for "OSM" | The map shows a remote basemap. "Bright" is the default, so this starts with the first map. |
| Street search | Photon (`photon.komoot.io`) | The user chooses "Search streets". It gets the words and the middle of the map to 0.1 degree. |
| Address lookup | Photon | The user imports a CSV with addresses and no coordinates, and says yes to a question that names the server. |
| Tiles from a URL | The server the user typed | The user adds a tile layer. |

City search uses a file in the build and calls no one.

## Why Bright is the default

The bundled basemap has no streets: at zoom 15 the first map was blank. The cost is that OpenFreeMap sees the IP address and the map view of each visitor. When it does not answer, the app draws the bundled "Light".

## A build that calls no one

Build with `VITE_ALLOW_REMOTE_BASEMAPS=false` and an empty `VITE_GEOCODER_ENDPOINT`. The content security policy of the page is made from the same settings, so the browser refuses any other host (`code/apps/atlas-app/src/lib/contentSecurityPolicy.ts`).

## Consequence

Nobody counts users. To know if Atlasdraw works for people, ask people.
