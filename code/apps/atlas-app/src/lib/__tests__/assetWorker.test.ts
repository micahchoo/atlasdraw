// The asset worker (public/sw.js): which requests it answers, and what it does
// when the browser's cache gives no good answer. The production e2e
// (e2e-build/asset-worker.spec.ts) runs it in a browser.

import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

const SCOPE = "https://maps.example/atlasdraw/";
const ASSET = `${SCOPE}assets/index-abc.js`;
const code = readFileSync(
  path.resolve(__dirname, "../../../public/sw.js"),
  "utf8",
);

type Fetch = (request: unknown, init?: RequestInit) => Promise<unknown>;

/** Start the worker. `send` gives null when it leaves a request alone. */
function start(fetch: Fetch) {
  const on: Record<string, (event: unknown) => void> = {};
  const self = {
    registration: { scope: SCOPE },
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      on[type] = listener;
    },
  };
  new Function("self", "fetch", code)(self, fetch);
  return {
    send(
      request: { url: string; method?: string; mode?: string },
      clientId = "a page",
    ): Promise<unknown> | null {
      let answer: Promise<unknown> | null = null;
      on.fetch({
        request: { method: "GET", mode: "cors", ...request },
        clientId,
        respondWith: (a: Promise<unknown>) => (answer = a),
      });
      return answer;
    },
    /** What a page says when it dropped a street tile. */
    stop: (url: string, at: number, page = "a page") =>
      on.message({ data: { stop: url, at }, source: { id: page } }),
  };
}

describe("the asset worker", () => {
  it.each([
    ["the page", { url: `${SCOPE}m`, mode: "navigate" }],
    ["an asset opened as a page", { url: ASSET, mode: "navigate" }],
    ["the basemap", { url: `${SCOPE}data/world-low-zoom.pmtiles` }],
    ["another host", { url: "https://tiles.example/assets/index-abc.js" }],
    ["a raster tile", { url: "https://tiles.example/14/1/2.png" }],
    ["a POST", { url: ASSET, method: "POST" }],
  ])("leaves %s to the browser", (_, request) => {
    const fetch = vi.fn();
    expect(start(fetch).send(request)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("gives the plain network answer when the cache request fails", async () => {
    const fetch = vi.fn(async (_: unknown, init?: RequestInit) => {
      if (init) {
        throw new TypeError("cache failure");
      }
      return "from the network";
    });
    expect(await start(fetch).send({ url: ASSET })).toBe("from the network");
  });

  it("stops the street tile that a page dropped, and no other", async () => {
    vi.useFakeTimers({ now: 1000 });
    const signals: AbortSignal[] = [];
    const { send, stop } = start((_, init) => {
      signals.push(init!.signal!);
      return new Promise(() => {});
    });
    const url = "https://tiles.example/14/1/2.pbf";
    void send({ url });
    void send({ url }, "another page");
    void send({ url: "https://tiles.example/14/1/3.pbf" });
    vi.setSystemTime(2000);
    // The page can ask for the tile again before the worker reads the message.
    void send({ url });
    stop(url, 2000);
    vi.useRealTimers();
    expect(signals.map((signal) => signal.aborted)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });
});
