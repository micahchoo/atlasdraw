// SPDX-License-Identifier: MPL-2.0
// Registers the `pmtiles://` scheme on maplibre-gl, idempotently, so style
// JSONs can reference vendored PMTiles files. Atlas-app's useBasemapStyle
// calls it before it resolves a style.

import * as maplibregl from "maplibre-gl";
import { EtagMismatch, FetchSource, PMTiles, Protocol } from "pmtiles";

import type { RangeResponse } from "pmtiles";

let registered = false;

/**
 * Tell the page's service worker that a download was stopped. `range` is the
 * Range header of a part of an archive. The browser does not tell the worker
 * before the answer starts, and the worker would download the file to the end.
 * The other half is code/apps/atlas-app/public/sw.js.
 */
export function tellWorker(url: string, range = ""): void {
  try {
    navigator.serviceWorker?.controller?.postMessage({
      // The worker sees a whole URL; an archive's may be only a path.
      stop: new URL(url, globalThis.location?.href).href + range,
      at: Date.now(),
    });
  } catch {
    // A sandboxed embed throws when the worker is named. It has none.
  }
}

const MAX_KEPT_BYTES = 4 * 2 ** 20;

interface Part {
  /** The requests that still want it. */
  waiting: number;
  /** Aborted when nobody wants it, or when it failed: start again. */
  stop: AbortController;
  arrival?: Promise<RangeResponse>;
  /** Of the archive that was asked for, then of the answer. */
  etag?: string;
  /** Set when it is here. */
  data?: ArrayBuffer;
}

/**
 * An archive on a server. Requests for the same part share one download, and
 * the last downloaded parts stay in memory.
 *
 * Closer in than the deepest zoom of the archive, MapLibre cuts one tile into
 * several screen tiles and asks for it once for each, at the same moment. The
 * browser downloaded it each time: 4 times on a phone, 6 on a laptop.
 *
 * An export draws the view again in a second map, which asks for every tile
 * in view again. The pmtiles library keeps no tile, and the browser's cache
 * does not answer for one in Firefox, nor in Chrome and Edge on Windows, where
 * the library turns that cache off on purpose. So the export downloaded the
 * drawn map again, and failed when the connection was gone.
 */
class KeptPartsSource extends FetchSource {
  private parts = new Map<string, Part>();

  override async getBytes(
    offset: number,
    length: number,
    signal?: AbortSignal,
    etag?: string,
  ): Promise<RangeResponse> {
    // An abort that came before this is not told to the listener below.
    signal?.throwIfAborted();
    const key = `${offset}/${length}`;
    let part = this.parts.get(key);
    if (!part || part.stop.signal.aborted || (etag && part.etag !== etag)) {
      part = { waiting: 0, stop: new AbortController(), etag };
      part.stop.signal.addEventListener("abort", () =>
        tellWorker(this.getKey(), `bytes=${offset}-${offset + length - 1}`),
      );
      part.arrival = this.download(part, offset, length);
      this.parts.set(key, part);
    }
    const wanted = part;
    wanted.waiting++;
    signal?.addEventListener("abort", () => {
      if (!--wanted.waiting && !wanted.data) {
        wanted.stop.abort();
      }
    });
    const answer = await wanted.arrival!;
    // A copy: MapLibre may move the buffer to its worker, which empties it.
    return { ...answer, data: answer.data.slice(0) };
  }

  private async download(
    part: Part,
    offset: number,
    length: number,
  ): Promise<RangeResponse> {
    // Held here, so that an answer from before a new archive counts for the
    // map that was dropped, not for the new one.
    const { parts } = this;
    try {
      const { signal } = part.stop;
      const answer = await super.getBytes(offset, length, signal, part.etag);
      part.etag = answer.etag;
      part.data = answer.data;
      dropOldest(parts);
      return answer;
    } catch (err) {
      part.stop.abort();
      // A new archive. The library now reads the header again, through here.
      if (err instanceof EtagMismatch) {
        this.parts = new Map();
      }
      throw err;
    }
  }
}

/**
 * Keep `parts` under MAX_KEPT_BYTES. A Map lists its oldest entry first. An
 * entry without `data` is still on its way, and stays.
 */
export function dropOldest(parts: Map<string, { data?: ArrayBuffer }>): void {
  let bytes = 0;
  for (const { data } of parts.values()) {
    bytes += data?.byteLength ?? 0;
  }
  for (const [key, { data }] of parts) {
    if (data && bytes > MAX_KEPT_BYTES) {
      parts.delete(key);
      bytes -= data.byteLength;
    }
  }
}

/**
 * Register the `pmtiles://` URL scheme with maplibregl. Idempotent: subsequent
 * calls are no-ops. Safe to call from multiple module entry points.
 */
export function registerPmtilesProtocol(): void {
  if (registered) {
    return;
  }
  const protocol = new Protocol();
  maplibregl.addProtocol("pmtiles", (request, abort) => {
    // `pmtiles://<archive>` for the TileJSON, then /z/x/y for a tile. The
    // library makes an archive that keeps no parts for a URL it does not know.
    const url = request.url.replace(/^pmtiles:\/\/(.+?)((\/\d+){3})?$/, "$1");
    if (!protocol.get(url)) {
      protocol.add(new PMTiles(new KeptPartsSource(url)));
    }
    return protocol.tile(request, abort);
  });
  registered = true;
}

/**
 * Test-only: reset the guard so tests can verify registration behavior.
 * Not exported from the package barrel.
 */
export function __resetPmtilesProtocolForTests(): void {
  registered = false;
}
