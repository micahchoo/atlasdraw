// SPDX-License-Identifier: MPL-2.0
// One download for a street tile that several screen tiles need.
//
// OpenFreeMap's tiles stop at zoom 14. Closer in, MapLibre cuts each one into
// smaller screen tiles, and asks for the same file once for each of them.
// Chromium makes the later requests wait for the first. WebKit downloads the
// file 4 to 9 times.

import * as maplibregl from "maplibre-gl";

import { takeEarly } from "./early-tile";
import { dropOldest } from "./pmtiles-protocol";

interface SharedTile {
  /** The requests that still want it. */
  waiting: number;
  /** Aborted when nobody wants it, or when it failed: start again. */
  stop: AbortController;
  arrival?: Promise<void>;
  /** Set when it is here. */
  data?: ArrayBuffer;
}

const tiles = new Map<string, SharedTile>();

async function download(url: string, tile: SharedTile): Promise<void> {
  let status = 0;
  try {
    let data = await takeEarly(url, tile.stop.signal);
    if (!data) {
      const answer = await fetch(url, { signal: tile.stop.signal });
      if (!answer.ok) {
        status = answer.status;
        throw new Error(answer.statusText);
      }
      data = await answer.arrayBuffer();
    }
    tile.data = data;
    dropOldest(tiles);
  } catch (err) {
    tile.stop.abort();
    // The error that MapLibre makes itself. It names the tile in the console,
    // and MapLibre reads the status: 404 is an empty tile, not an error.
    const { message } = err as Error;
    throw new maplibregl.AJAXError(status, message, url, new Blob());
  }
}

maplibregl.addProtocol("shared", async ({ url }, { signal }) => {
  let tile = tiles.get(url);
  if (!tile || tile.stop.signal.aborted) {
    tile = { waiting: 0, stop: new AbortController() };
    tile.arrival = download(url.slice("shared://".length), tile);
    tiles.set(url, tile);
  }
  const { stop } = tile;
  tile.waiting++;
  signal.addEventListener("abort", () => {
    if (!--tile.waiting && !tile.data) {
      stop.abort();
    }
  });
  await tile.arrival;
  // A copy: MapLibre moves the buffer to its worker, which empties it.
  return { data: tile.data!.slice(0) };
});

/**
 * A map's `transformRequest`. Only vector tiles go through the protocol: it
 * drops the expiry date that MapLibre refreshes a user's own raster layer by.
 */
export const shareTiles: maplibregl.RequestTransformFunction = (url, type) =>
  type === "Tile" && /^http.*\.pbf$/.test(url)
    ? { url: `shared://${url}` }
    : undefined;
