// SPDX-License-Identifier: MPL-2.0
// One download for a street tile that several screen tiles need.
//
// OpenFreeMap's tiles stop at zoom 14. Closer in, MapLibre cuts each one into
// smaller screen tiles, and asks for the same file once for each of them.
// Chromium makes the later requests wait for the first. WebKit downloads the
// file 4 to 9 times.

import * as maplibregl from "maplibre-gl";

import { readTile, takeEarly, tileAt, worldAt } from "./early-tile";
import { dropOldest } from "./pmtiles-protocol";

interface SharedTile {
  /** The requests that still want it. */
  waiting: number;
  /** Aborted when nobody wants it, or when it failed: start again. */
  stop: AbortController;
  /** Runs while nobody wants it, before it is stopped. */
  grace?: ReturnType<typeof setTimeout>;
  arrival?: Promise<void>;
  /** Set when it is here. */
  data?: ArrayBuffer;
}

const tiles = new Map<string, SharedTile>();

/**
 * How long a download may bring no bytes. A request that is never answered
 * does not fail by itself, and the app asks again only for a tile that failed.
 * This limits silence, not the total time: a big tile on a slow phone may take
 * minutes, and must not be stopped while it still moves.
 */
const SILENT_MS = 15_000;

/**
 * How long a download goes on when nobody wants it. At each zoom level past
 * 14, MapLibre drops its request for a file, then asks for the same file again
 * a few milliseconds later. A stop at once lost the bytes that were here.
 */
const GRACE_MS = 200;

async function download(url: string, tile: SharedTile): Promise<void> {
  let status = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onBytes = () => {
    clearTimeout(timer);
    timer = setTimeout(
      () => tile.stop.abort(new Error(`No bytes for ${SILENT_MS / 1000} s`)),
      SILENT_MS,
    );
  };
  onBytes();
  try {
    let data = await takeEarly(url, tile.stop.signal, onBytes);
    if (!data) {
      // The limit starts again for a new request.
      onBytes();
      // Low: behind the early tile, which shows the streets first.
      const answer = await fetch(url, {
        priority: "low",
        signal: tile.stop.signal,
      });
      if (!answer.ok) {
        status = answer.status;
        throw new Error(answer.statusText);
      }
      data = await readTile(answer, onBytes);
    }
    tile.data = data;
    dropOldest(tiles);
  } catch (err) {
    tile.stop.abort(err);
    // The error that MapLibre makes itself. It names the tile in the console,
    // and MapLibre reads the status: 404 is an empty tile, not an error.
    // The signal has the reason of the first stop; the browser's own error may
    // say only "aborted".
    const { message } = tile.stop.signal.reason as Error;
    throw new maplibregl.AJAXError(status, message, url, new Blob());
  } finally {
    clearTimeout(timer);
    clearTimeout(tile.grace);
  }
}

/**
 * Tell the page's service worker that a tile was stopped. The browser does not
 * tell it before the answer starts, and the worker would download the tile to
 * the end. The other half is code/apps/atlas-app/public/sw.js.
 */
function tellWorker(url: string): void {
  try {
    navigator.serviceWorker?.controller?.postMessage({
      stop: url,
      at: Date.now(),
    });
  } catch {
    // A sandboxed embed throws when the worker is named. It has none.
  }
}

/** Join the download of a tile, or start it. `signal` leaves it again. */
async function share(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  let tile = tiles.get(url);
  if (!tile || tile.stop.signal.aborted) {
    tile = { waiting: 0, stop: new AbortController() };
    tile.stop.signal.addEventListener("abort", () => tellWorker(url));
    tile.arrival = download(url, tile);
    tiles.set(url, tile);
  }
  const { stop } = tile;
  tile.waiting++;
  clearTimeout(tile.grace);
  signal.addEventListener("abort", () => {
    if (!--tile.waiting && !tile.data) {
      tile.grace = setTimeout(() => stop.abort(), GRACE_MS);
    }
  });
  await tile.arrival;
  return tile.data!;
}

maplibregl.addProtocol("shared", async ({ url }, { signal }) => {
  const data = await share(url.slice("shared://".length), signal);
  // A copy: MapLibre moves the buffer to its worker, which empties it.
  return { data: data.slice(0) };
});

/**
 * Start the download of the street tile under a place that the user may go to
 * next. Returns the stop function; a tile that the map also asked for goes on.
 * Asks for nothing when the map shows no remote street tiles, or when the
 * place is too big for one tile of the deepest zoom.
 */
export function askForPlace(
  map: maplibregl.Map,
  { lng, lat, zoom }: { lng: number; lat: number; zoom: number },
): () => void {
  const stop = new AbortController();
  // No style while it loads.
  for (const source of Object.values(map.getStyle()?.sources ?? {})) {
    if (source.type === "vector" && source.tiles?.[0].endsWith(".pbf")) {
      const { tiles: templates, maxzoom = 22 } = source;
      if (zoom >= maxzoom) {
        // The map asks again itself, and handles every failure.
        share(
          tileAt(templates[0], maxzoom, worldAt(lng, lat)),
          stop.signal,
        ).catch(() => {});
      }
      break;
    }
  }
  return () => stop.abort();
}

/**
 * A map's `transformRequest`. Only vector tiles go through the protocol: it
 * drops the expiry date that MapLibre refreshes a user's own raster layer by.
 */
export const shareTiles: maplibregl.RequestTransformFunction = (url, type) =>
  type === "Tile" && /^http.*\.pbf$/.test(url)
    ? { url: `shared://${url}` }
    : undefined;
