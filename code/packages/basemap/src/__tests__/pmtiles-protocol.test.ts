// SPDX-License-Identifier: MPL-2.0
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as maplibregl from "maplibre-gl";

import {
  __resetPmtilesProtocolForTests,
  registerPmtilesProtocol,
} from "../pmtiles-protocol";

// Mock maplibre-gl BEFORE importing the module under test so the import-time
// reference to `addProtocol` resolves to our spy.
vi.mock("maplibre-gl", () => {
  return {
    addProtocol: vi.fn(),
  };
});

describe("registerPmtilesProtocol", () => {
  beforeEach(() => {
    (maplibregl.addProtocol as ReturnType<typeof vi.fn>).mockClear();
    __resetPmtilesProtocolForTests();
  });

  it("registers the pmtiles scheme on first call", () => {
    registerPmtilesProtocol();
    expect(maplibregl.addProtocol).toHaveBeenCalledTimes(1);
    expect(
      (maplibregl.addProtocol as ReturnType<typeof vi.fn>).mock.calls[0][0],
    ).toBe("pmtiles");
  });

  it("is idempotent — second call does NOT re-register", () => {
    registerPmtilesProtocol();
    registerPmtilesProtocol();
    registerPmtilesProtocol();
    expect(maplibregl.addProtocol).toHaveBeenCalledTimes(1);
  });
});

const URL_IN_STYLE = "/data/world.pmtiles";
const HEADER_BYTES = 127;
const TILE_DATA = 256;

/** A number as the directory holds it: 7 bits a byte, lowest first. */
function varint(n: number): number[] {
  return n < 128 ? [n] : [(n % 128) + 128, ...varint(Math.floor(n / 128))];
}

/**
 * An uncompressed archive of zoom 1, each tile filled with `fill`. Two
 * archives with tiles of one size have the same layout, so the place of a
 * part does not tell them apart.
 */
function archive(fill: number, { tiles = 4, tileBytes = 8 } = {}) {
  // The root directory: the count, then for all tiles the id step (zoom 1
  // starts at id 1), the run length, the length and the offset (1 is "at 0",
  // 0 is "after the previous tile").
  const each = (n: number) => new Array<number>(tiles).fill(n);
  const root = [
    tiles,
    ...each(1),
    ...each(1),
    ...each(tileBytes),
    ...each(0).fill(1, 0, 1),
  ].flatMap(varint);
  const bytes = new Uint8Array(TILE_DATA + tiles * tileBytes).fill(fill);
  bytes.fill(0, 0, TILE_DATA);
  bytes.set(new TextEncoder().encode("PMTiles"));
  bytes.set(root, HEADER_BYTES);
  const header = new DataView(bytes.buffer);
  header.setUint8(7, 3); // spec version
  header.setUint32(8, HEADER_BYTES, true); // root directory
  header.setUint32(16, root.length, true);
  header.setUint32(56, TILE_DATA, true); // tile data
  header.setUint8(97, 1); // directories: no compression
  header.setUint8(98, 1); // tiles: no compression
  header.setUint8(99, 1); // vector tiles
  header.setUint8(100, 1); // zoom 1 only
  header.setUint8(101, 1);
  return bytes;
}

describe("the pmtiles protocol", () => {
  let served: { bytes: Uint8Array; etag?: string };
  let ranges: string[];
  let signals: AbortSignal[];
  /** An answer waits for the value that this has at the time of the request. */
  let sent: Promise<void>;

  /** Ask for a tile of zoom 1 as MapLibre does; the answer is its bytes. */
  async function tile(
    x: number,
    y: number,
    abort = new AbortController(),
  ): Promise<Uint8Array> {
    const [, load] = vi.mocked(maplibregl.addProtocol).mock.calls[0];
    const url = `pmtiles://${URL_IN_STYLE}/1/${x}/${y}`;
    const { data } = await load({ url, type: "arrayBuffer" }, abort);
    return data as Uint8Array;
  }

  const filled = (n: number) => new Uint8Array(8).fill(n);

  beforeEach(() => {
    vi.mocked(maplibregl.addProtocol).mockClear();
    __resetPmtilesProtocolForTests();
    registerPmtilesProtocol();
    ranges = [];
    signals = [];
    sent = Promise.resolve();
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      // The answer is the archive of the time of the request.
      const { bytes, etag } = served;
      const range = new Headers(init.headers).get("range")!;
      ranges.push(range);
      signals.push(init.signal!);
      await sent;
      init.signal?.throwIfAborted();
      const [from, to] = range.replace("bytes=", "").split("-").map(Number);
      const headers = new Headers(etag ? { ETag: etag } : {});
      return from >= bytes.length
        ? new Response(null, { status: 416, headers })
        : new Response(bytes.slice(from, to + 1), { status: 206, headers });
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("downloads a tile once, although two maps ask for it", async () => {
    served = { bytes: archive(1), etag: '"one"' };
    const first = await tile(0, 0);
    const asked = ranges.length;

    expect(await tile(0, 0)).toEqual(first);
    expect(first).toEqual(filled(1));
    expect(ranges).toHaveLength(asked);
  });

  it("gives a whole tile again after MapLibre has taken the first buffer", async () => {
    served = { bytes: archive(1), etag: '"one"' };
    for (let i = 0; i < 3; i++) {
      const { buffer } = await tile(0, 0);
      expect(new Uint8Array(buffer)).toEqual(filled(1));
      // What a transfer to the worker does: this buffer is empty now.
      structuredClone(buffer, { transfer: [buffer] });
    }
  });

  it("downloads a tile once for requests at the same moment", async () => {
    served = { bytes: archive(1), etag: '"one"' };
    await tile(1, 1);
    const asked = ranges.length;
    const abort = new AbortController();
    const dropped = tile(0, 0, abort);
    const wanted = [tile(0, 0), tile(0, 0)];
    abort.abort();

    await expect(dropped).rejects.toThrow();
    for (const bytes of await Promise.all(wanted)) {
      expect(bytes).toEqual(filled(1));
      structuredClone(bytes.buffer, { transfer: [bytes.buffer] });
    }
    expect(ranges).toHaveLength(asked + 1);
  });

  it("stops a download that nobody wants, and starts it again when asked", async () => {
    served = { bytes: archive(1), etag: '"one"' };
    await tile(1, 1);
    const asked = ranges.length;
    let send = () => {};
    sent = new Promise((resolve) => (send = resolve));
    const aborts = [new AbortController(), new AbortController()];
    const dropped = aborts.map((abort) => tile(0, 0, abort));
    const rejected = dropped.map((d) => expect(d).rejects.toThrow());
    await vi.waitFor(() => expect(ranges).toHaveLength(asked + 1));

    aborts[0].abort();
    expect(signals.at(-1)!.aborted).toBe(false);
    aborts[1].abort();
    expect(signals.at(-1)!.aborted).toBe(true);

    const again = tile(0, 0);
    await vi.waitFor(() => expect(ranges).toHaveLength(asked + 2));
    send();
    expect(await again).toEqual(filled(1));
    await Promise.all(rejected);
  });

  // No browser tells the worker, which would download the part to the end.
  it("tells the page's service worker which part nobody wants", async () => {
    const postMessage = vi.fn();
    vi.stubGlobal("navigator", {
      serviceWorker: { controller: { postMessage } },
    });
    vi.stubGlobal("location", { href: "https://maps.example/atlasdraw/m#v3" });
    served = { bytes: archive(1), etag: '"one"' };
    await tile(1, 1);
    const asked = ranges.length;
    let send = () => {};
    sent = new Promise((resolve) => (send = resolve));
    const abort = new AbortController();
    const dropped = expect(tile(0, 0, abort)).rejects.toThrow();
    await vi.waitFor(() => expect(ranges).toHaveLength(asked + 1));
    expect(postMessage).not.toHaveBeenCalled();

    abort.abort();
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({
      stop: `https://maps.example${URL_IN_STYLE}${ranges.at(-1)}`,
      at: expect.any(Number),
    });
    send();
    await dropped;
  });

  it("starts no download for a request that was aborted before its turn", async () => {
    served = { bytes: archive(1), etag: '"one"' };
    await tile(1, 1);
    const asked = ranges.length;
    const abort = new AbortController();
    const dropped = tile(0, 0, abort);
    abort.abort();

    await expect(dropped).rejects.toThrow();
    expect(ranges).toHaveLength(asked);
  });

  it("asks again after a download that several requests waited for has failed", async () => {
    served = { bytes: archive(1), etag: '"one"' };
    await tile(1, 1);
    const asked = ranges.length;
    sent = Promise.reject(new TypeError("Failed to fetch"));
    const lost = await Promise.allSettled([tile(0, 0), tile(0, 0)]);
    expect(lost.map((l) => l.status)).toEqual(["rejected", "rejected"]);
    expect(ranges).toHaveLength(asked + 1);

    sent = Promise.resolve();
    expect(await tile(0, 0)).toEqual(filled(1));
  });

  it("keeps nothing of a request that was aborted", async () => {
    served = { bytes: archive(1), etag: '"one"' };
    await tile(1, 1);
    const abort = new AbortController();
    const dropped = tile(0, 0, abort);
    const wanted = tile(0, 0);
    abort.abort();

    await expect(dropped).rejects.toThrow();
    expect(await wanted).toEqual(filled(1));
    expect(await tile(0, 0)).toEqual(filled(1));
  });

  it("gives no part of the old archive once a new one has been seen", async () => {
    served = { bytes: archive(1), etag: '"one"' };
    await tile(0, 0);
    served = { bytes: archive(2), etag: '"two"' };

    expect(await tile(0, 1)).toEqual(filled(2));
    expect(await tile(0, 0)).toEqual(filled(2));
  });

  it("gives no part of the old archive when the server sends no ETag", async () => {
    // Only a range past the end of the smaller archive shows the change.
    served = { bytes: archive(1) };
    await tile(0, 0);
    served = { bytes: archive(2, { tiles: 3 }) };

    await tile(1, 0);
    expect(await tile(0, 0)).toEqual(filled(2));
  });

  it("keeps no late answer from before the new archive was seen", async () => {
    // No ETag: nothing but the time of the request tells the two apart.
    served = { bytes: archive(1) };
    await tile(1, 1);
    const asked = ranges.length;
    let send = () => {};
    sent = new Promise((resolve) => (send = resolve));
    const late = tile(0, 0);
    await vi.waitFor(() => expect(ranges).toHaveLength(asked + 1));
    sent = Promise.resolve();
    served = { bytes: archive(2, { tiles: 3 }) };
    await tile(1, 0);

    send();
    await late;
    expect(await tile(0, 0)).toEqual(filled(2));
  });

  it("asks again for a part that did not say which archive it is from", async () => {
    // One server of several has other bytes, and an ETag that proves nothing.
    served = { bytes: archive(1), etag: '"one"' };
    await tile(0, 1);
    served = { bytes: archive(2), etag: 'W/"two"' };
    await tile(0, 0);
    served = { bytes: archive(1), etag: '"one"' };

    expect(await tile(0, 0)).toEqual(filled(1));
  });

  it("keeps a few megabytes at most: the oldest part goes first", async () => {
    served = { bytes: archive(1, { tileBytes: 1.5 * 2 ** 20 }), etag: '"one"' };
    await tile(0, 0);
    await tile(0, 1);
    await tile(1, 0);
    const asked = ranges.length;

    await tile(0, 1);
    await tile(1, 0);
    expect(ranges).toHaveLength(asked);
    await tile(0, 0);
    expect(ranges).toHaveLength(asked + 1);
  });
});
