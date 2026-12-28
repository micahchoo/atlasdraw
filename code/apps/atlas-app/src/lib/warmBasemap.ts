// SPDX-License-Identifier: AGPL-3.0-only
//
// Ask for the default basemap's tile index as soon as a shared map's page
// starts. useBasemapStyle asks for it only after the map code has arrived
// and run; by then this browser keeps the answer (keptTileIndex.ts) and the
// connection to the tile host is open, so the first tile waits for neither.
//
// A map at street zoom asks for the tile under its middle too, the last big
// file before the reader sees streets. On a first visit that waits until the
// viewer's code is here. The tile comes from another host, so the browser
// cannot put it behind the code: on a slow line the two shared the line, and
// the title and the drawing came up to 1.5 s later.
//
// The map's title is in the same first bytes of the link, so the boot shell
// shows it from here, seconds before the viewer's code can.
//
// The build compiles this file to an inline script in index.html
// (earlyBasemapScript.ts): on a line with a long round trip the entry script
// comes seconds after the page. So keep every import small.
//
// The request is not a tag in index.html, because the page may speak to
// OpenFreeMap only when the map shows it
// (docs/architecture/adr/0006-telemetry.md), and only the link says that.

// By its own path: the package index brings MapLibre.
import { askEarly, tileAt } from "@atlasdraw/basemap/src/early-tile";

import { parseRoute } from "../routes";

import { tileIndex } from "./keptTileIndex";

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

/** The title at the start of a `v3:` link's text, as JSON. */
const TITLE = /^{"title":("([^"\\]|\\.)*")/;

/**
 * A phone zooms out to show a drawing made on a laptop. From this zoom on it
 * most often still needs a tile of the deepest zoom, 14; further out the guess
 * is often a tile that the map does not show. showsDeepTile looks closer.
 */
const STREET_ZOOM = 16;

/** Up to the last whole element or list of a `v3:` link's text that is cut. */
const WHOLE = /^(.*)(,{"kind":|],"(layers|tiles|files)":).*/s;

/**
 * From this wait for the page's first byte on, in ms, the line has a long round
 * trip. The tile then spends its time on the way, not on the line's width, and
 * streets come later if it starts after the code.
 */
const LONG_WAIT = 300;

/**
 * When the viewer's code is here. Undefined when the tile must not wait for it.
 */
function codeIsHere(lastCode?: string): Promise<void> | undefined {
  if (!lastCode) {
    return undefined;
  }
  const [page] = performance.getEntriesByType(
    "navigation",
  ) as PerformanceNavigationTiming[];
  if (!page || page.responseStart - page.requestStart > LONG_WAIT) {
    return undefined;
  }
  return new Promise((resolve) => {
    new PerformanceObserver((files, observer) => {
      if (files.getEntries().some(({ name }) => name.endsWith(lastCode))) {
        observer.disconnect();
        resolve();
      }
    }).observe({ type: "resource", buffered: true });
  });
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

/**
 * Give the boot shell's head bar (index.html) the map's title. It is a CSS
 * string, not text in the page, because this script runs before the page has
 * a body. A stranger wrote the title: the escapes keep it one string.
 */
function showTitle(head: string): void {
  const json = TITLE.exec(head)?.[1];
  if (json) {
    const text = (JSON.parse(json) as string).replace(
      /["\\\p{Cc}]/gu,
      (c) => `\\${c.charCodeAt(0).toString(16)} `,
    );
    document.documentElement.style.setProperty("--map-title", `"${text}"`);
  }
}

/**
 * False when this screen must zoom out past the deepest tiles to show the
 * elements (showAllOf in fitMapToContent.ts). The tile under the camera then
 * goes unused, and the tiles that the map needs come after it: the streets
 * were up to 2.6 s late at 1.6 Mbit/s. True when the text does not say:
 * a data layer and what is past the start of the link are not seen.
 */
function showsDeepTile(head: string, zoom: number): boolean {
  try {
    let map;
    try {
      map = JSON.parse(head);
    } catch {
      map = JSON.parse(head.replace(WHOLE, "$1]}"));
    }
    const xs: number[] = [];
    const ys: number[] = [];
    for (const { x, y, width, height, points } of map.elements) {
      // Each point of a line is a step from the one before (packLink).
      const steps: number[] = points ?? [0, 0, width || 0, height || 0];
      const at = [x, y];
      steps.forEach((step, i) => (i % 2 ? ys : xs).push((at[i % 2] += step)));
    }
    // How many levels too big the elements are for the screen less `margin`,
    // the least room that the viewer keeps free around them.
    const levels = (all: number[], screen: number, margin: number) =>
      Math.log2(
        (Math.max(...all) - Math.min(...all)) /
          2 ** (22 - zoom) /
          (screen - margin),
      );
    // Half a level is room for the titles of pins. NaN is not less. A map with
    // a world of its own may have another scale.
    return (
      map.world ||
      !(
        zoom -
          Math.max(
            0,
            levels(xs, innerWidth, 40),
            levels(ys, innerHeight, 124),
          ) <
        14.5
      )
    );
  } catch {
    return true;
  }
}

/**
 * Never rejects: useBasemapStyle asks again and handles every failure.
 * `lastCode` is the file name of the viewer's last big script. The dev server
 * has no such file, and the tile then waits for nothing.
 */
export async function warmBasemap(
  {
    embedEnabled,
    lastCode,
  }: Pick<AppConfig, "embedEnabled"> & { lastCode?: string },
  location: {
    pathname: string;
    search?: string;
    hash: string;
  } = window.location,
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
    const head = await headOf(route.map);
    if (route.kind === "share") {
      showTitle(head);
    }
    const camera = DEFAULT_BASEMAP.exec(head)?.[3];
    if (!camera) {
      return;
    }
    const { index, kept } = await tileIndex(TILE_INDEX);
    const [lng, lat, zoom] = JSON.parse(camera);
    if (
      zoom >= STREET_ZOOM &&
      // The author's view does not zoom out (parseEmbedOptions in embed.ts).
      (/[?&]view=saved(&|$)/.test(location.search ?? "") ||
        showsDeepTile(head, zoom))
    ) {
      // A kept index means a later visit: the browser most often has the code.
      await askEarly(
        tileAt(index.tiles[0], index.maxzoom, lng, lat),
        kept ? undefined : codeIsHere(lastCode),
      );
    }
  } catch {
    // See above.
  }
}
