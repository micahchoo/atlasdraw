// SPDX-License-Identifier: MPL-2.0
// Registers the `pmtiles://` scheme on maplibre-gl, idempotently, so style
// JSONs can reference vendored PMTiles files. Atlas-app's useBasemapStyle
// calls it before it resolves a style.

import * as maplibregl from "maplibre-gl";
import { EtagMismatch, FetchSource, PMTiles, Protocol } from "pmtiles";

import type { RangeResponse, Source } from "pmtiles";

let registered = false;

const MAX_KEPT_BYTES = 4 * 2 ** 20;

/**
 * An archive on a server, whose last downloaded parts stay in memory.
 *
 * An export draws the view again in a second map, which asks for every tile
 * in view again. The pmtiles library keeps no tile, and the browser's cache
 * does not answer for one in Firefox, nor in Chrome and Edge on Windows, where
 * the library turns that cache off on purpose. So the export downloaded the
 * drawn map again, and failed when the connection was gone.
 */
class KeptPartsSource implements Source {
  private readonly server: FetchSource;
  private parts = new Map<string, RangeResponse>();

  constructor(url: string) {
    this.server = new FetchSource(url);
  }

  getKey(): string {
    return this.server.getKey();
  }

  async getBytes(
    offset: number,
    length: number,
    signal?: AbortSignal,
    etag?: string,
  ): Promise<RangeResponse> {
    const key = `${offset}/${length}`;
    // Held here, so that an answer from before a new archive goes into the
    // map that was dropped, not into the new one.
    const parts = this.parts;
    let part = parts.get(key);
    if (!part || (etag && part.etag !== etag)) {
      try {
        part = await this.server.getBytes(offset, length, signal, etag);
      } catch (err) {
        // A new archive. The library now reads the header again, through here.
        if (err instanceof EtagMismatch) {
          this.parts = new Map();
        }
        throw err;
      }
      parts.set(key, part);
      dropOldest(parts);
    }
    // A copy: MapLibre may move the buffer to its worker, which empties it.
    return { ...part, data: part.data.slice(0) };
  }
}

/** Keep `parts` under MAX_KEPT_BYTES. A Map lists its oldest entry first. */
function dropOldest(parts: Map<string, RangeResponse>): void {
  let bytes = 0;
  for (const { data } of parts.values()) {
    bytes += data.byteLength;
  }
  for (const [key, { data }] of parts) {
    if (bytes <= MAX_KEPT_BYTES) {
      return;
    }
    parts.delete(key);
    bytes -= data.byteLength;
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
