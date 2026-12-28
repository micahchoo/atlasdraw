// @vitest-environment node
// SPDX-License-Identifier: AGPL-3.0-only
import { deflateRawSync } from "node:zlib";

import { afterEach, describe, expect, it, vi } from "vitest";

import { earlyBasemapScript } from "./earlyBasemapScript";

const TILE_INDEX = "https://tiles.openfreemap.org/planet";
const HASH = `#v3:${deflateRawSync(
  JSON.stringify({ camera: [-9.1468, 38.7062, 12] }),
).toString("base64url")}`;

afterEach(() => {
  vi.unstubAllGlobals();
});

/** What the script asks for on a page. */
async function asked(script: string | null, pathname: string) {
  const fetchMock = vi.fn((_url: string) => new Promise(() => {}));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("window", { location: { pathname, hash: HASH } });
  new Function(script ?? "")();
  await new Promise((resolve) => setTimeout(resolve, 50));
  return fetchMock.mock.calls.map(([url]) => url);
}

describe("earlyBasemapScript", () => {
  it("asks for the tile index of a shared map under the build's base path", async () => {
    const script = await earlyBasemapScript({ env: {}, base: "/maps/" });

    expect(await asked(script, "/maps/m")).toEqual([TILE_INDEX]);
    expect(await asked(script, "/maps/embed")).toEqual([TILE_INDEX]);
    expect(await asked(script, "/maps/")).toEqual([]);
    expect(await asked(script, "/m")).toEqual([]);
  });

  it("leaves /embed alone when the build has no embed", async () => {
    const script = await earlyBasemapScript({
      env: { VITE_EMBED_ENABLED: "false" },
      base: "/",
    });

    expect(await asked(script, "/embed")).toEqual([]);
    expect(await asked(script, "/m")).toEqual([TILE_INDEX]);
  });

  it("is not in a build that allows no remote basemap", async () => {
    const env = { VITE_ALLOW_REMOTE_BASEMAPS: "false" };

    expect(await earlyBasemapScript({ env, base: "/" })).toBeNull();
  });

  // Every visitor downloads it, and the boot-size gate does not see the page.
  it("stays small", async () => {
    const script = await earlyBasemapScript({ env: {}, base: "/" });

    expect(script!.length).toBeLessThan(4_900);
  });
});
