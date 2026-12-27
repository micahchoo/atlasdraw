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

/** Send one request to the worker. `null`: it leaves it to the browser. */
function send(
  request: { url: string; method?: string; mode?: string },
  fetch: (request: unknown, init?: RequestInit) => Promise<unknown>,
): Promise<unknown> | null {
  let answer: Promise<unknown> | null = null;
  const self = {
    registration: { scope: SCOPE },
    addEventListener: (_: "fetch", listener: (event: unknown) => void) =>
      listener({
        request: { method: "GET", mode: "cors", ...request },
        respondWith: (a: Promise<unknown>) => (answer = a),
      }),
  };
  new Function("self", "fetch", code)(self, fetch);
  return answer;
}

describe("the asset worker", () => {
  it.each([
    ["the page", { url: `${SCOPE}m`, mode: "navigate" }],
    ["an asset opened as a page", { url: ASSET, mode: "navigate" }],
    ["the basemap", { url: `${SCOPE}data/world-low-zoom.pmtiles` }],
    ["another host", { url: "https://tiles.example/assets/index-abc.js" }],
    ["a POST", { url: ASSET, method: "POST" }],
  ])("leaves %s to the browser", (_, request) => {
    const fetch = vi.fn();
    expect(send(request, fetch)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("gives the plain network answer when the cache request fails", async () => {
    const fetch = vi.fn(async (_: unknown, init?: RequestInit) => {
      if (init) {
        throw new TypeError("cache failure");
      }
      return "from the network";
    });
    expect(await send({ url: ASSET }, fetch)).toBe("from the network");
  });
});
