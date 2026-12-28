// SPDX-License-Identifier: MPL-2.0
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as maplibregl from "maplibre-gl";

import { askEarly } from "../early-tile";
import { askForPlace, shareTiles } from "../shared-tiles";

vi.mock("maplibre-gl", async (original) => ({
  ...(await original<typeof maplibregl>()),
  addProtocol: vi.fn(),
}));

/** The protocol is registered once, when the module loads. */
const [scheme, load] = vi.mocked(maplibregl.addProtocol).mock.calls[0];

const HOST = "https://tiles.example.org/planet";
const TILE = "Tile" as maplibregl.ResourceType;

/** The answers of a test: each fetch waits until the test settles it. */
interface Asked {
  url: string;
  signal: AbortSignal;
  answer: (body: BodyInit | null, init?: ResponseInit) => void;
  drop: () => void;
}
let asked: Asked[];

// Answers stay in memory between tests, so each test has tiles of its own.
let column = 0;
const newTile = () => `${HOST}/14/${column++}/0.pbf`;

/** Ask for a tile as MapLibre does, through the transform and the protocol. */
async function tile(url: string, abort = new AbortController()) {
  const shared = await shareTiles(url, TILE);
  expect(shared?.url).toMatch(new RegExp(`^${scheme}://`));
  const { data } = await load({ url: shared!.url, type: "arrayBuffer" }, abort);
  return data as ArrayBuffer;
}

const bytes = (...values: number[]) => new Uint8Array(values);
const settled = () => new Promise((resolve) => setTimeout(resolve));
/** Longer than a download goes on when nobody wants it. */
const graceOver = () => new Promise((resolve) => setTimeout(resolve, 250));

beforeEach(() => {
  asked = [];
  vi.stubGlobal(
    "fetch",
    (url: string, { signal }: { signal: AbortSignal }) =>
      new Promise<Response>((resolve, reject) => {
        signal.throwIfAborted();
        signal.addEventListener("abort", () => reject(signal.reason));
        asked.push({
          url,
          signal,
          answer: (body, init) => resolve(new Response(body, init)),
          drop: () => reject(new TypeError("Failed to fetch")),
        });
      }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a street tile that several screen tiles need", () => {
  it("is downloaded once, and each request gets a buffer of its own", async () => {
    const url = newTile();
    const both = Promise.all([tile(url), tile(url)]);
    await settled();
    expect(asked.map((a) => a.url)).toEqual([url]);

    asked[0].answer(bytes(1, 2, 3));
    const [first, second] = await both;
    // What a transfer to the worker does: this buffer is empty now.
    structuredClone(first, { transfer: [first] });
    expect(new Uint8Array(second)).toEqual(bytes(1, 2, 3));

    expect(new Uint8Array(await tile(url))).toEqual(bytes(1, 2, 3));
    expect(asked).toHaveLength(1);
  });

  it("still comes when one of two requests is aborted", async () => {
    const url = newTile();
    const abort = new AbortController();
    void tile(url, abort);
    const wanted = tile(url);
    await settled();
    abort.abort();

    expect(asked[0].signal.aborted).toBe(false);
    asked[0].answer(bytes(1));
    expect(new Uint8Array(await wanted)).toEqual(bytes(1));
  });

  it("stops when every request is aborted, and the next one downloads it", async () => {
    const url = newTile();
    const aborts = [new AbortController(), new AbortController()];
    const dropped = Promise.allSettled(aborts.map((a) => tile(url, a)));
    await settled();
    aborts.forEach((a) => a.abort());
    await vi.waitFor(() => expect(asked[0].signal.aborted).toBe(true));

    // At once, before the browser has reported the stop.
    const again = tile(url);
    await dropped;
    const joined = tile(url);
    await settled();
    expect(asked).toHaveLength(2);
    asked[1].answer(bytes(1));
    expect(new Uint8Array(await again)).toEqual(bytes(1));
    expect(new Uint8Array(await joined)).toEqual(bytes(1));
  });

  // No browser tells the worker, which would download the tile to the end.
  it("tells the page's service worker when it stops", async () => {
    const postMessage = vi.fn();
    vi.stubGlobal("navigator", {
      serviceWorker: { controller: { postMessage } },
    });
    const url = newTile();
    const abort = new AbortController();
    const dropped = Promise.allSettled([tile(url, abort)]);
    await settled();
    expect(postMessage).not.toHaveBeenCalled();
    abort.abort();
    await dropped;
    expect(postMessage.mock.calls).toEqual([
      [{ stop: url, at: expect.any(Number) }],
    ]);
  });

  // MapLibre does this at each zoom level past 14.
  it("goes on when it is dropped and asked for again at once", async () => {
    const url = newTile();
    const abort = new AbortController();
    const dropped = Promise.allSettled([tile(url, abort)]);
    await settled();
    abort.abort();
    const wanted = tile(url);
    await graceOver();
    expect(asked).toHaveLength(1);
    expect(asked[0].signal.aborted).toBe(false);

    asked[0].answer(bytes(1));
    expect(new Uint8Array(await wanted)).toEqual(bytes(1));
    await dropped;
  });

  it.each([404, 503])(
    "fails with status %i, then is asked for again",
    async (status) => {
      const url = newTile();
      const both = Promise.allSettled([tile(url), tile(url)]);
      await settled();
      asked[0].answer(null, { status });
      // MapLibre reads the status: 404 is an empty tile, not an error.
      for (const result of await both) {
        expect(result).toMatchObject({
          status: "rejected",
          reason: { status },
        });
      }

      const again = tile(url);
      await settled();
      asked[1].answer(bytes(1));
      expect(new Uint8Array(await again)).toEqual(bytes(1));
    },
  );

  it("names the tile when the connection is lost, then is asked for again", async () => {
    const url = newTile();
    const lost = tile(url);
    await settled();
    asked[0].drop();
    await expect(lost).rejects.toThrow(`Failed to fetch (0): ${url}`);

    const again = tile(url);
    await settled();
    asked[1].answer(bytes(1));
    expect(new Uint8Array(await again)).toEqual(bytes(1));
  });
});

describe("a street tile that the page asked for early", () => {
  it("is not downloaded again by the map", async () => {
    const url = newTile();
    askEarly(url);
    const both = Promise.all([tile(url), tile(url)]);
    await settled();
    expect(asked.map((a) => a.url)).toEqual([url]);

    asked[0].answer(bytes(1, 2, 3));
    for (const data of await both) {
      expect(new Uint8Array(data)).toEqual(bytes(1, 2, 3));
    }
    expect(asked).toHaveLength(1);
  });

  it("is not downloaded again when the page was to ask after the map", async () => {
    const url = newTile();
    let free!: () => void;
    void askEarly(url, new Promise<void>((resolve) => (free = resolve)));
    const wanted = tile(url);
    await settled();
    expect(asked).toHaveLength(1);

    free();
    await settled();
    expect(asked).toHaveLength(1);
    asked[0].answer(bytes(1));
    expect(new Uint8Array(await wanted)).toEqual(bytes(1));
  });

  it("leaves another tile alone", async () => {
    const [guess, url] = [newTile(), newTile()];
    askEarly(guess);
    const wanted = tile(url);
    await settled();
    expect(asked.map((a) => a.url)).toEqual([guess, url]);
    asked[1].answer(bytes(1));
    expect(new Uint8Array(await wanted)).toEqual(bytes(1));
  });

  it.each([
    ["is refused", () => asked[0].answer(null, { status: 503 })],
    ["loses its connection", () => asked[0].drop()],
  ])("is asked for by the map when it %s", async (_name, fail) => {
    const url = newTile();
    askEarly(url);
    fail();
    const wanted = tile(url);
    await settled();
    asked[1].answer(bytes(1));
    expect(new Uint8Array(await wanted)).toEqual(bytes(1));
  });

  it("stays an empty tile when the host does not have it", async () => {
    const url = newTile();
    askEarly(url);
    asked[0].answer(null, { status: 404 });
    const wanted = expect(tile(url)).rejects.toMatchObject({ status: 404 });
    await settled();
    asked[1].answer(null, { status: 404 });
    await wanted;
  });

  it("stops when the map drops it, and the next request starts again", async () => {
    const url = newTile();
    askEarly(url);
    const abort = new AbortController();
    const dropped = Promise.allSettled([tile(url, abort)]);
    await settled();
    abort.abort();
    await dropped;
    expect(asked[0].signal.aborted).toBe(true);

    const again = tile(url);
    await settled();
    asked[1].answer(bytes(1));
    expect(new Uint8Array(await again)).toEqual(bytes(1));
  });
});

describe("the street tile of a place that the user may go to", () => {
  const LISBON = { lng: -9.1393, lat: 38.7139, zoom: 16 };
  const mapWith = (sources: maplibregl.StyleSpecification["sources"]) =>
    ({ getStyle: () => ({ sources }) } as unknown as maplibregl.Map);
  /** A host of its own for each test, as with newTile. */
  const streets = () => {
    const host = `${HOST}/${column++}`;
    const map = mapWith({
      relief: {
        type: "raster",
        tiles: ["https://example.org/{z}/{x}/{y}.png"],
      },
      streets: {
        type: "vector",
        tiles: [`${host}/{z}/{x}/{y}.pbf`],
        maxzoom: 14,
      },
    });
    return { map, url: `${host}/14/7776/6278.pbf` };
  };

  it("is the one the map then asks for, and is downloaded once", async () => {
    const { map, url } = streets();
    askForPlace(map, LISBON);
    const wanted = tile(url);
    await settled();
    expect(asked.map((a) => a.url)).toEqual([url]);
    asked[0].answer(bytes(1, 2));
    expect(new Uint8Array(await wanted)).toEqual(bytes(1, 2));
  });

  it("is asked for by the map when it fails", async () => {
    const { map, url } = streets();
    askForPlace(map, LISBON);
    await settled();
    asked[0].drop();
    await settled();
    const again = tile(url);
    await settled();
    asked[1].answer(bytes(1));
    expect(new Uint8Array(await again)).toEqual(bytes(1));
  });

  it("stops when the user goes elsewhere, but not when the map wants it", async () => {
    const [left, joined] = [streets(), streets()];
    const leave = askForPlace(left.map, LISBON);
    await settled();
    leave();
    await vi.waitFor(() => expect(asked[0].signal.aborted).toBe(true));

    const stop = askForPlace(joined.map, LISBON);
    void tile(joined.url);
    await settled();
    stop();
    await graceOver();
    expect(asked[1].signal.aborted).toBe(false);
  });

  it("is not asked for when one deep tile does not show the place", async () => {
    askForPlace(streets().map, { ...LISBON, zoom: 11 });
    await settled();
    expect(asked).toEqual([]);
  });

  it.each([
    [
      "the offline basemap",
      mapWith({ world: { type: "vector", url: "pmtiles:///w" } }),
    ],
    [
      "a map of pictures",
      mapWith({
        osm: { type: "raster", tiles: ["https://example.org/{z}/{x}/{y}.png"] },
      }),
    ],
    [
      "a map with no style yet",
      { getStyle: () => undefined } as unknown as maplibregl.Map,
    ],
  ])("is not asked for on %s", async (_name, map) => {
    askForPlace(map, LISBON);
    await settled();
    expect(asked).toEqual([]);
  });
});

describe("a street tile whose host goes silent", () => {
  const SILENT = "No bytes for 15 s";

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const wait = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);

  /** Answer a request now, and send the body part by part. */
  const open = ({ signal, answer }: Asked) => {
    const body = new TransformStream<Uint8Array, Uint8Array>();
    const writer = body.writable.getWriter();
    signal.addEventListener("abort", () => void writer.abort(signal.reason));
    answer(body.readable);
    return writer;
  };

  describe.each([
    ["the map asks for it", () => {}],
    ["the page asked for it early", askEarly],
  ])("when %s", (_name, before) => {
    it("is given up after 15 s, then is asked for again", async () => {
      const url = newTile();
      before(url);
      const lost = Promise.allSettled([tile(url), tile(url)]);
      await wait(14);
      expect(asked[0].signal.aborted).toBe(false);
      await wait(1);
      expect(asked[0].signal.aborted).toBe(true);
      // The status of a lost connection: the app asks for the tile again.
      for (const result of await lost) {
        const { reason } = result as PromiseRejectedResult;
        expect(reason.status).toBe(0);
        expect(reason.message).toContain(`${SILENT} (0): ${url}`);
      }

      const again = tile(url);
      await wait(0);
      expect(asked).toHaveLength(2);
      asked[1].answer(bytes(1));
      expect(new Uint8Array(await again)).toEqual(bytes(1));
    });

    it("is given up 15 s after its last bytes", async () => {
      const url = newTile();
      before(url);
      const lost = expect(tile(url)).rejects.toThrow(SILENT);
      await wait(10);
      const body = open(asked[0]);
      await wait(10);
      void body.write(bytes(1));
      await wait(14);
      expect(asked[0].signal.aborted).toBe(false);
      await wait(1);
      expect(asked[0].signal.aborted).toBe(true);
      await lost;
    });

    it("is never given up while bytes still come", async () => {
      const url = newTile();
      before(url);
      const slow = tile(url);
      await wait(14);
      const body = open(asked[0]);
      for (const part of [1, 2, 3, 4, 5, 6]) {
        await wait(14);
        void body.write(bytes(part, part));
      }
      await wait(14);
      void body.close();
      expect(new Uint8Array(await slow)).toEqual(
        bytes(1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6),
      );
      expect(asked).toHaveLength(1);
      expect(asked[0].signal.aborted).toBe(false);
    });
  });

  it("has 15 s of its own when the early request fails late", async () => {
    const url = newTile();
    askEarly(url);
    const wanted = tile(url);
    await wait(10);
    asked[0].answer(null, { status: 503 });
    await wait(10);
    expect(asked[1].signal.aborted).toBe(false);
    asked[1].answer(bytes(1));
    expect(new Uint8Array(await wanted)).toEqual(bytes(1));
  });

  it("has the whole grace again each time the map drops it", async () => {
    const url = newTile();
    const drop = async () => {
      const abort = new AbortController();
      void tile(url, abort).catch(() => {});
      await wait(0);
      abort.abort();
    };
    await drop();
    await wait(0.15);
    await drop();
    await wait(0.15);
    expect(asked[0].signal.aborted).toBe(false);
    await wait(0.05);
    expect(asked[0].signal.aborted).toBe(true);
    expect(asked).toHaveLength(1);
  });

  it("leaves no timer when the tile came, failed or was dropped", async () => {
    const abort = new AbortController();
    const all = Promise.allSettled([
      tile(newTile()),
      tile(newTile()),
      tile(newTile(), abort),
    ]);
    await wait(0);
    expect(vi.getTimerCount()).toBe(3);
    asked[0].answer(bytes(1));
    asked[1].answer(null, { status: 404 });
    abort.abort();
    await wait(0.2);
    await all;
    expect(vi.getTimerCount()).toBe(0);
  });
});

it("accepts an answer with no body as an empty tile", async () => {
  const wanted = tile(newTile());
  await settled();
  asked[0].answer(null, { status: 204 });
  expect((await wanted).byteLength).toBe(0);
});

it("keeps a few megabytes at most: the oldest tile goes first", async () => {
  const get = async (url: string) => {
    const before = asked.length;
    const wanted = tile(url);
    await settled();
    asked[before]?.answer(new Uint8Array(1.5 * 2 ** 20));
    await wanted;
  };
  const [first, second, third] = [newTile(), newTile(), newTile()];
  await get(first);
  await get(second);
  // A tile on its way holds no bytes yet, and is not dropped for the others.
  const slow = newTile();
  void tile(slow);
  await settled();
  await get(third);
  void tile(slow);
  await settled();
  expect(asked).toHaveLength(4);

  await get(second);
  await get(third);
  expect(asked).toHaveLength(4);
  await get(first);
  expect(asked).toHaveLength(5);
});

it.each([
  ["a raster tile", `${HOST}/14/1/1.png`, "Tile"],
  ["a list of tiles", "https://tiles.example.org/planet", "Source"],
  ["a tile of the offline basemap", "pmtiles:///basemap/world/1/0/0", "Tile"],
  ["a file of letters", "https://example.org/fonts/Noto/0-255.pbf", "Glyphs"],
])("leaves %s to MapLibre", async (_name, url, type) => {
  expect(
    await shareTiles(url, type as maplibregl.ResourceType),
  ).toBeUndefined();
});
