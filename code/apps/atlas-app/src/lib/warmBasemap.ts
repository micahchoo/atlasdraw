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

/** The basemap that a v3 link leaves out (@atlasdraw/data link.ts). */
const DEFAULT_BASEMAP = "openfreemap-bright";

/** The `url` of the vector source in that basemap's style. */
const TILE_INDEX = "https://tiles.openfreemap.org/planet";

/**
 * A longer link is not read here: the viewer unpacks it anyway, and a phone
 * must not unpack a big map twice.
 */
const MAX_CHARS = 8_000;

/** The basemap that a `v3:` link names. Throws when the link is damaged. */
async function basemapOf(map: string): Promise<string> {
  // Not unpackLink or base64UrlToUint8Array: the entry stays free of the
  // @atlasdraw/data package, which brings the zip code.
  const text = atob(map.slice(3).replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0));
  const json = new Response(bytes).body!.pipeThrough(
    new DecompressionStream("deflate-raw"),
  );
  const { basemap = DEFAULT_BASEMAP } = await new Response(json).json();
  return basemap;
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
      route.map.length > MAX_CHARS ||
      (await basemapOf(route.map)) !== DEFAULT_BASEMAP
    ) {
      return;
    }
    // The body is read to its end, so that the cache keeps the answer.
    await (await fetch(TILE_INDEX)).arrayBuffer();
  } catch {
    // See above.
  }
}
