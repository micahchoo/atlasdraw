// SPDX-License-Identifier: AGPL-3.0-only
//
// Ask for the default basemap's tile index as soon as a shared map's page
// starts. useBasemapStyle asks for it only after the map code has arrived
// and run; by then the answer is in the HTTP cache and the connection to the
// tile host is open, so the first tile waits for neither.
//
// The request is not a tag in index.html, because the page may speak to
// OpenFreeMap only when the map shows it
// (docs/architecture/adr/0006-telemetry.md), and only the link says that.

import { getAppConfig } from "../config/app-config";
import { parseRoute } from "../routes";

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
const DEFAULT_BASEMAP = /^{("title":"([^"\\]|\\.)*",)?"camera":/;

/** The first part of a `v3:` link's text. Throws when it is damaged. */
async function headOf(map: string): Promise<string> {
  // Not unpackLink or base64UrlToUint8Array: the entry stays free of the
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
  location: { pathname: string; hash: string } = window.location,
): Promise<void> {
  try {
    const route = parseRoute(location);
    const { allowRemoteBasemaps, embedEnabled } = getAppConfig();
    if (
      !allowRemoteBasemaps ||
      route.kind === "editor" ||
      (route.kind === "embed" && !embedEnabled) ||
      !route.map?.startsWith("v3:") ||
      !DEFAULT_BASEMAP.test(await headOf(route.map))
    ) {
      return;
    }
    // The body is read to its end, so that the cache keeps the answer.
    await (await fetch(TILE_INDEX)).arrayBuffer();
  } catch {
    // See above.
  }
}
