// SPDX-License-Identifier: AGPL-3.0-only
//
// Ask for the default basemap's tile index as soon as a shared map's page
// starts. useBasemapStyle asks for it only after the map code has arrived
// and run; by then the answer is in the HTTP cache and the connection to the
// tile host is open, so the first tile waits for neither. A map at street zoom
// asks for the tile under its middle too, the last big file before the reader
// sees streets.
//
// The build compiles this file to an inline script in index.html
// (earlyBasemapScript.ts): on a line with a long round trip the entry script
// comes seconds after the page. So keep every import small.
//
// The request is not a tag in index.html, because the page may speak to
// OpenFreeMap only when the map shows it
// (docs/architecture/adr/0006-telemetry.md), and only the link says that.

// By its own path: the package index brings MapLibre.
import { askEarly } from "@atlasdraw/basemap/src/early-tile";

import { parseRoute } from "../routes";

import type { AppConfig } from "../config/app-config";

/** The `url` of the vector source in the default basemap's style. */
const TILE_INDEX = "https://tiles.openfreemap.org/planet";

/**
 * Only the start of a link is read here. packLink writes the title, the
 * basemap and the camera first, and a phone must not unpack a big map twice.
 * It is also the only cap on what a stranger's link unpacks to here. A
 * multiple of 4, so that the cut falls between two groups of base64.
 */
const HEAD_CHARS = 8_000;

/**
 * The start of a `v3:` link's text when it names no basemap, which is how
 * packLink writes the default one (@atlasdraw/data link.ts).
 */
const DEFAULT_BASEMAP = /^{("title":"([^"\\]|\\.)*",)?"camera":(\[.*?\])/;

/**
 * A phone zooms out to show a drawing made on a laptop. From this zoom on it
 * still needs a tile of the deepest zoom, 14; further out the guess is often
 * a tile that the map does not show. The guess is also wrong when the viewer
 * moves from the saved camera to fit the drawing. That costs one unused tile.
 */
const STREET_ZOOM = 16;

/** The address of the tile that shows a place, as MapLibre works it out. */
function tileAt(template: string, z: number, lng: number, lat: number): string {
  const y = Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI;
  const at = (part: number) => `${Math.floor(part * 2 ** z)}`;
  return template
    .replace("{z}", `${z}`)
    .replace("{x}", at((lng + 180) / 360))
    .replace("{y}", at((1 - y) / 2));
}

/** The first part of a `v3:` link's text. Throws when it is damaged. */
async function headOf(map: string): Promise<string> {
  // Not unpackLink or base64UrlToUint8Array: the page stays free of the
  // @atlasdraw/data package, which brings the zip code.
  const head = map.slice(3, 3 + HEAD_CHARS);
  const text = atob(head.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0));
  const json = new Response(bytes).body!.pipeThrough(
    new DecompressionStream("deflate-raw"),
  );
  // One read, not all: the end of a cut stream is an error.
  return new TextDecoder().decode((await json.getReader().read()).value);
}

/** Never rejects: useBasemapStyle asks again and handles every failure. */
export async function warmBasemap(
  { embedEnabled }: Pick<AppConfig, "embedEnabled">,
  location: { pathname: string; hash: string } = window.location,
): Promise<void> {
  try {
    const route = parseRoute(location);
    if (
      route.kind === "editor" ||
      (route.kind === "embed" && !embedEnabled) ||
      !route.map?.startsWith("v3:")
    ) {
      return;
    }
    const camera = DEFAULT_BASEMAP.exec(await headOf(route.map))?.[3];
    if (!camera) {
      return;
    }
    // The body is read to its end, so that the cache keeps the answer.
    const index = await (await fetch(TILE_INDEX)).json();
    const [lng, lat, zoom] = JSON.parse(camera);
    if (zoom >= STREET_ZOOM) {
      askEarly(tileAt(index.tiles[0], index.maxzoom, lng, lat));
    }
  } catch {
    // See above.
  }
}
