# ADR 0006: What leaves the browser

- **Status:** Accepted 2026-05-11, rewritten 2026-12-24 (the user's decisions of 2026-06-13 and 2026-12-24 are in the text)

## Decision

Atlasdraw sends no analytics, no crash reports and no update checks, and needs no key or account. `code/scripts/check-telemetry.sh` fails CI if the app imports a telemetry package.

The page talks to another server only for these:

| What | Who gets it | When |
| --- | --- | --- |
| Map tiles | OpenFreeMap; OpenStreetMap for "OSM" | The map shows a remote basemap. "Bright" is the default, so this starts with the first map. A share link or an embed of such a map asks for the tile index as soon as the page starts. The browser keeps the index for 14 days. In that time the page asks for it again only when no tile that it names comes, or when the server says that it has no such tile. When the start of the link says which view the map opens on, it also asks for the street tile in the middle of that view, except when the view shows most of the world. When the start of the link does not say that, and the map was saved at zoom 16 or closer, it can ask for the tile in the middle of the saved view. It asks for both also when a later part of the link is damaged and no map opens. An embed lower down in another page loads when the reader comes near it, and then asks for all the tiles of its view, also if the reader never scrolls to it. An embed that the page hides, without `loading="lazy"`, does so before anyone shows it. A share link that opens in a background tab also asks for all the tiles of its view, also if nobody looks at the tab. After a search for streets, the editor asks for the street tile of the first result before the user picks one, so OpenFreeMap learns where that result is. It does not ask when the browser's data saver is on. |
| Street search | Photon (`photon.komoot.io`) | The user chooses "Search all streets and places", or presses Enter. It gets the words, the middle of the map to 0.1 degree, and the zoom, never closer than an area of about 30 km. |
| Address lookup | Photon | The user imports a CSV with addresses and no coordinates, and says yes to a question that names the server and what is sent. It gets each address, with the city, state, postcode and country from the columns of the same row. When it finds nothing, it gets the address once more without the country. |
| Tiles from a URL | The server the user typed | The user adds a tile layer. |

City search uses a file in the build and calls no one.

"Show where I am" asks the browser for the position, on a press and in the editor only. The position stays in the page; the map then loads the tiles around it.

## Why Bright is the default

The bundled basemap has no streets: at zoom 15 the first map was blank. The cost is that OpenFreeMap sees the IP address and the map view of each visitor. When it does not answer, the app draws the bundled "Light". After a second try fails, it says on the map that the streets are missing. While the map is open, the app asks again after 2 seconds, then less often, at most once a minute, and draws "Bright" when it answers. Because the browser keeps the tile index, the streets on a device can be up to 14 days older than those of OpenFreeMap.

## A build that calls no one

Build with `VITE_ALLOW_REMOTE_BASEMAPS=false` and an empty `VITE_GEOCODER_ENDPOINT`. The content security policy of the page is made from the same settings, so the browser refuses any other host (`code/apps/atlas-app/src/lib/contentSecurityPolicy.ts`).

## Consequence

Nobody counts users. To know if Atlasdraw works for people, ask people.
