// SPDX-License-Identifier: MPL-2.0
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as maplibregl from "maplibre-gl";

import { askEarly } from "../early-tile";
import { shareTiles } from "../shared-tiles";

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
    expect(asked[0].signal.aborted).toBe(true);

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
