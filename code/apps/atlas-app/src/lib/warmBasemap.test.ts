// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveStyle } from "@atlasdraw/basemap";

import {
  savedDocument,
  savedManifest,
} from "../state/__tests__/fixtures/documentWorld";

import { makeShareLink } from "./shareLink";
import { warmBasemap } from "./warmBasemap";

const TILES = "https://tiles.openfreemap.org/planet/20261220_pt";
const answerIndex = async (_url: string) =>
  Response.json({ tiles: [`${TILES}/{z}/{x}/{y}.pbf`], maxzoom: 14 });
const fetchMock = vi.fn(answerIndex);

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The fragment of a link that the Share dialog makes. */
async function linkHash(
  basemap: string,
  title = "A map",
  files = new Map<string, Blob>(),
  camera = savedManifest().camera,
): Promise<string> {
  const link = await makeShareLink(
    savedDocument({
      files,
      manifest: {
        ...savedManifest(),
        title,
        camera,
        basemap: { type: "registry", id: basemap },
      },
    }),
  );
  return new URL(link!.url).hash;
}

/** The same, at the Belem Tower in Lisbon. */
const lisbonHash = (zoom: number, basemap = "openfreemap-bright") =>
  linkHash(basemap, "A map", undefined, {
    center: [-9.1468269, 38.7061547],
    zoom,
    bearing: 0,
    pitch: 0,
  });

/** A photo of a phone's size, for a pin. It does not compress. */
function photo(): Map<string, Blob> {
  let n = 1;
  const noise = Uint8Array.from({ length: 200_000 }, () => {
    n = (n * 48271) % 2147483647;
    return n % 256;
  });
  return new Map([["img-1", new Blob([noise], { type: "image/jpeg" })]]);
}

async function asked(
  pathname: string,
  hash: string,
  embedEnabled = true,
): Promise<string[]> {
  await warmBasemap({ embedEnabled }, { pathname, hash });
  return fetchMock.mock.calls.map(([url]) => url);
}

describe("warmBasemap", () => {
  it.each(["/m", "/embed"])(
    "asks for the tile index of the default basemap on %s",
    async (path) => {
      const style = await resolveStyle("openfreemap-bright", {
        allowRemote: true,
        pmtilesPath: "",
        assetsPath: "",
      });
      const indexes = Object.values(style.sources).flatMap((s) =>
        "url" in s ? [s.url] : [],
      );

      expect(await asked(path, await linkHash("openfreemap-bright"))).toEqual(
        indexes,
      );
    },
  );

  it.each([16, 17.5])(
    "asks for the tile under the middle of a map at zoom %d",
    async (zoom) => {
      expect(await asked("/m", await lisbonHash(zoom))).toEqual([
        "https://tiles.openfreemap.org/planet",
        `${TILES}/14/7775/6278.pbf`,
      ]);
    },
  );

  it("asks for no tile when a phone may show another one", async () => {
    expect(await asked("/m", await lisbonHash(15.9))).toHaveLength(1);
  });

  it("asks for no tile when the map shows another basemap", async () => {
    expect(await asked("/m", await lisbonHash(17, "osm"))).toEqual([]);
  });

  it("asks for the tile index when the link holds a photo", async () => {
    const hash = await linkHash("openfreemap-bright", "A map", photo());

    expect(hash.length).toBeGreaterThan(200_000);
    expect(await asked("/m", hash)).toHaveLength(1);
  });

  it("asks for nothing when a link with a photo shows another basemap", async () => {
    const hash = await linkHash("osm", "A map", photo());

    expect(await asked("/m", hash)).toEqual([]);
  });

  it("asks for nothing when the map shows the bundled basemap", async () => {
    expect(await asked("/m", await linkHash("protomaps-light"))).toEqual([]);
  });

  it("asks for nothing in the editor", async () => {
    const hash = await linkHash("openfreemap-bright");

    expect(await asked("/", `#open:${hash.slice(1)}`)).toEqual([]);
  });

  it("asks for nothing on /embed when the build has no embed", async () => {
    const hash = await linkHash("openfreemap-bright");

    expect(await asked("/embed", hash, false)).toEqual([]);
  });

  it("asks for nothing when the title hides the basemap's name", async () => {
    const noise = Array.from({ length: 3000 }, (_, i) =>
      Math.imul(i + 1, 2654435761).toString(36),
    ).join("");
    const hash = await linkHash("openfreemap-bright", noise);

    expect(hash.length).toBeGreaterThan(8_000);
    expect(await asked("/m", hash)).toEqual([]);
  });

  it.each(["", "#v3:", "#v3:AAAA", "#v3:%%%", "#v1:AAAA"])(
    "is quiet on a link it cannot read: %j",
    async (hash) => {
      expect(await asked("/m", hash)).toEqual([]);
    },
  );

  it("is quiet when the tile host does not answer", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    expect(
      await asked("/m", await linkHash("openfreemap-bright")),
    ).toHaveLength(1);
  });

  describe("on a later visit", () => {
    const INDEX = "https://tiles.openfreemap.org/planet";
    const NEXT = `${INDEX}/20261227_pt`;
    const DAY = 24 * 60 * 60 * 1000;

    /** What a visit asks for, `days` after the host answered the last one. */
    async function askedAfter(days: number, prepare = () => {}) {
      const hash = await lisbonHash(17);
      await asked("/m", hash);
      fetchMock.mockClear();
      // The host made a new release, which renames every tile.
      fetchMock.mockResolvedValueOnce(
        Response.json({ tiles: [`${NEXT}/{z}/{x}/{y}.pbf`], maxzoom: 14 }),
      );
      prepare();
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + days * DAY });
      const urls = await asked("/m", hash);
      fetchMock.mockReset().mockImplementation(answerIndex);
      return urls;
    }

    it("asks for the tile that the browser has, and for no index", async () => {
      expect(await askedAfter(13.9)).toEqual([`${TILES}/14/7775/6278.pbf`]);
    });

    it.each([
      ["the index is 14 days old", 14, () => {}],
      ["the device's clock was wrong", -1, () => {}],
      [
        "the kept index is damaged",
        1,
        () => {
          for (const key of Object.keys(localStorage)) {
            localStorage.setItem(key, "{");
          }
        },
      ],
      [
        "the browser refuses storage",
        1,
        () =>
          vi.stubGlobal("localStorage", {
            getItem() {
              throw new DOMException("denied", "SecurityError");
            },
          }),
      ],
    ])("asks the host when %s", async (_, days, prepare) => {
      expect(await askedAfter(days, prepare)).toEqual([
        INDEX,
        `${NEXT}/14/7775/6278.pbf`,
      ]);
    });

    it.each(["<html>", "{}"])(
      "keeps no answer that is not an index: %s",
      async (body) => {
        const hash = await lisbonHash(17);
        fetchMock.mockResolvedValueOnce(new Response(body));
        expect(await asked("/m", hash)).toEqual([INDEX]);
        expect(await asked("/m", hash)).toEqual([
          INDEX,
          INDEX,
          `${TILES}/14/7775/6278.pbf`,
        ]);
      },
    );
  });
});
