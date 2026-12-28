// SPDX-License-Identifier: AGPL-3.0-only
import { deflateRawSync } from "node:zlib";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveStyle } from "@atlasdraw/basemap";

import {
  savedDocument,
  savedManifest,
} from "../state/__tests__/fixtures/documentWorld";
import { V2_WALK } from "../state/__tests__/fixtures/oldLinks";

import type { AtlasdrawDocument } from "@atlasdraw/data";

import { makeShareLink } from "./shareLink";
import { warmBasemap } from "./warmBasemap";

const TILES = "https://tiles.openfreemap.org/planet/20261220_pt";
const answerIndex = async (_url: string) =>
  Response.json({ tiles: [`${TILES}/{z}/{x}/{y}.pbf`], maxzoom: 14 });
const fetchMock = vi.fn(answerIndex);

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  // jsdom has no canvas. The room for titles is in firstView.test.ts.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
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
  scene = savedDocument().scene,
): Promise<string> {
  const link = await makeShareLink(
    savedDocument({
      files,
      scene,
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
const lisbonHash = (
  zoom: number,
  basemap = "openfreemap-bright",
  scene?: AtlasdrawDocument["scene"],
  files?: Map<string, Blob>,
) =>
  linkHash(
    basemap,
    "A map",
    files,
    {
      center: [-9.1468269, 38.7061547],
      zoom,
      bearing: 0,
      pitch: 0,
    },
    scene,
  );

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
  search = "",
): Promise<string[]> {
  await warmBasemap({ embedEnabled }, { pathname, search, hash });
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

  it("asks for a coarser tile when the map opens further out", async () => {
    expect(await asked("/m", await lisbonHash(12.9, undefined, []))).toEqual([
      "https://tiles.openfreemap.org/planet",
      `${TILES}/12/1943/1569.pbf`,
    ]);
  });

  describe("on a phone, for a map at zoom 17", () => {
    /** Scene units in one screen pixel at zoom 17. */
    const PX = 2 ** (22 - 17);
    const INDEX = "https://tiles.openfreemap.org/planet";
    const TILE = `${TILES}/14/7775/6278.pbf`;

    beforeEach(() => {
      vi.stubGlobal("matchMedia", () => ({ matches: innerWidth < 689 }));
      vi.stubGlobal("innerWidth", 390);
      vi.stubGlobal("innerHeight", 844);
    });

    const LISBON = {
      x: (-9.1468269 / 180) * 2 ** 30,
      y:
        (-Math.asinh(Math.tan((38.7061547 * Math.PI) / 180)) / Math.PI) *
        2 ** 30,
    };

    /** An element, in screen pixels at zoom 17 from the middle of the map. */
    const element = (
      type: string,
      x: number,
      y: number,
      { width = 16, height = 16, ...rest }: Record<string, unknown> = {},
    ) => ({
      id: `${type}${x},${y}`,
      type,
      x: LISBON.x + x * PX,
      y: LISBON.y + y * PX,
      width: (width as number) * PX,
      height: (height as number) * PX,
      angle: 0,
      customData: { atlas: { unit: PX } },
      ...rest,
    });
    const pin = (x: number, y: number) =>
      element("ellipse", x, y, {
        customData: { atlas: { unit: PX }, tool: "pin" },
      });
    const line = (...points: [number, number][]) =>
      element("line", 0, 0, {
        points: points.map(([x, y]) => [x * PX, y * PX]),
      });
    const hashOf = (scene: unknown[], files?: Map<string, Blob>) =>
      lisbonHash(17, undefined, scene as AtlasdrawDocument["scene"], files);

    // 350 px of a 390 px screen hold the pins. 5,200 px need 3.9 levels, and
    // the middle is then 2,600 px west of the saved one.
    const FAR = [pin(0, 0), pin(-5200, 100)];
    const TILE_OF_FAR = `${TILES}/13/3887/3139.pbf`;

    it.each([
      ["pins far apart", FAR, "13/3887/3139"],
      ["from north to south", [pin(0, 0), pin(0, 10_000)], "13/3887/3140"],
      [
        "a line that goes far",
        [line([0, 0], [-2600, 9], [-5200, 0])],
        "13/3887/3139",
      ],
      [
        "a wide shape",
        [element("rectangle", -200, 0, { width: 5000 })],
        "13/3888/3139",
      ],
    ])(
      "asks for the tile of the view that shows all: %s",
      async (_, all, at) => {
        const urls = await asked("/m", await hashOf(all));
        expect(urls).toEqual([INDEX, `${TILES}/${at}.pbf`]);
      },
    );

    it.each([
      ["pins far apart", FAR, []],
      ["pins close together", [pin(0, 0), pin(600, 300)], [TILE]],
    ])("with a turned shape it is not sure: %s", async (_, pins, tiles) => {
      const turned = { ...element("rectangle", 0, 0), angle: 0.4 };
      const hash = await hashOf([...pins, turned]);
      expect(await asked("/m", hash)).toEqual([INDEX, ...tiles]);
    });

    it.each([
      ["pins close together", [pin(0, 0), pin(600, 300)]],
      ["a line that comes back", [line([0, 0], [600, 9], [0, 0], [600, 9])]],
      [
        "a cropped image",
        [
          pin(0, 0),
          element("image", 20, 0, {
            width: 200,
            height: 100,
            crop: {
              x: 90_000_000,
              y: 0,
              width: 10,
              height: 10,
              naturalWidth: 100,
              naturalHeight: 100,
            },
          }),
        ],
      ],
    ])("asks for the tile that the screen shows: %s", async (_, all) => {
      expect(await asked("/m", await hashOf(all))).toEqual([INDEX, TILE]);
    });

    it("asks for the tile when the page keeps the author's view", async () => {
      const hash = await hashOf(FAR);
      expect(await asked("/embed", hash, true, "?view=saved")).toContain(TILE);
      fetchMock.mockClear();
      localStorage.clear();
      expect(await asked("/embed", hash)).toEqual([INDEX, TILE_OF_FAR]);
    });

    it("asks for the tile on a wide screen that shows the same map", async () => {
      vi.stubGlobal("innerWidth", 1440);
      expect(await asked("/m", await hashOf(FAR))).toEqual([INDEX, TILE]);
    });

    it("sees the pins of a map with a photo, whose link is cut", async () => {
      const hash = await hashOf(FAR, photo());
      expect(hash.length).toBeGreaterThan(200_000);
      expect(await asked("/m", hash)).toEqual([INDEX, TILE_OF_FAR]);
    });

    it("sees the first pins of a map with too many to read", async () => {
      // Titles that do not compress, so the link is long.
      const many = (step: number) =>
        Array.from({ length: 1000 }, (_, i) => ({
          ...pin(i * step, 0),
          customData: {
            atlas: { unit: PX },
            tool: "pin",
            pin: {
              title: Math.imul(i + 1, 2654435761)
                .toString(36)
                .repeat(3),
            },
          },
        }));
      const far = await hashOf(many(100));
      expect(far.length).toBeGreaterThan(8_000);
      expect(await asked("/m", far)).toEqual([INDEX]);
      fetchMock.mockClear();
      localStorage.clear();
      expect(await asked("/m", await hashOf(many(0.1)))).toEqual([INDEX, TILE]);
    });

    it("asks for the tile when the map has a world of its own", async () => {
      const text = JSON.stringify({
        camera: [-9.1468269, 38.7061547, 17],
        world: { z0: 25, origin: { x: 0, y: 0 } },
        elements: [
          { kind: "pin", x: 0, y: 0 },
          { kind: "pin", x: 2500 * PX, y: 0 },
        ],
      });
      const hash = `#v3:${deflateRawSync(text).toString("base64url")}`;
      expect(await asked("/m", hash)).toEqual([INDEX, TILE]);
    });

    it.each([
      ["null", null],
      ["no list", 7],
      ["empty", []],
      ["elements without a place", [null, { kind: "pin" }]],
      ["steps that are no list", [{ kind: "line", x: 0, y: 0, points: 5 }]],
      [
        "places that are text",
        [
          { x: "a", y: "b" },
          { x: "c", y: "d" },
        ],
      ],
    ])("asks for the tile when the elements are strange: %s", async (_, el) => {
      const text = JSON.stringify({
        camera: [-9.1468269, 38.7061547, 17],
        elements: el,
      });
      const hash = `#v3:${deflateRawSync(text).toString("base64url")}`;
      expect(await asked("/m", hash)).toEqual([INDEX, TILE]);
    });
  });

  it.each([
    ["shapes", "elements"],
    ["a data layer", "layers"],
  ])(
    "asks for no tile when the link is too long to see all %s",
    async (_, list) => {
      // Numbers that do not compress. The list ends past the start of the link.
      const place = (i: number) => (Math.imul(i, 2654435761) % 1e6) / 1e7;
      const items = Array.from({ length: 4000 }, (_, i) =>
        list === "elements"
          ? { kind: "pin", x: place(i) * 1e7, y: place(i + 7) * 1e7 }
          : { geometry: { coordinates: [place(i), place(i + 7)] } },
      );
      const text = JSON.stringify({
        camera: [-9.1468269, 38.7061547, 12.5],
        [list]:
          list === "elements"
            ? items
            : [{ kind: "data", visible: true, data: { features: items } }],
      });
      const hash = `#v3:${deflateRawSync(text).toString("base64url")}`;
      expect(hash.length).toBeGreaterThan(8_000);
      expect(await asked("/m", hash)).toHaveLength(1);
    },
  );

  it("asks for no tile when the map shows most of the world", async () => {
    // MapLibre zooms in until the world fills the height of the screen.
    expect(await asked("/m", await lisbonHash(1.9, undefined, []))).toEqual([
      "https://tiles.openfreemap.org/planet",
    ]);
  });

  it("asks for no tile when a data layer holds a group of shapes", async () => {
    const place = { type: "Point", coordinates: [20, 40] };
    const group = { type: "GeometryCollection", geometries: [place] };
    const text = JSON.stringify({
      camera: [-9.1468269, 38.7061547, 12.5],
      layers: [
        {
          kind: "data",
          visible: true,
          data: { features: [{ geometry: group }] },
        },
      ],
    });
    const hash = `#v3:${deflateRawSync(text).toString("base64url")}`;
    expect(await asked("/m", hash)).toHaveLength(1);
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

  describe("the title for the boot shell", () => {
    /** The CSS string that index.html shows in the shell's head bar. */
    async function shellTitle(pathname: string, hash: string) {
      await asked(pathname, hash);
      return document.documentElement.style.getPropertyValue("--map-title");
    }

    it.each(["openfreemap-bright", "osm"])(
      "is the map's title on /m, over the %s basemap",
      async (basemap) => {
        const hash = await linkHash(basemap, "Walk to the station");
        expect(await shellTitle("/m", hash)).toBe('"Walk to the station"');
      },
    );

    it("is one CSS string, whatever the title holds", async () => {
      const title = 'a "b" \\ c\nd</style><b>यात्रा';
      const hash = await linkHash("openfreemap-bright", title);
      expect(await shellTitle("/m", hash)).toBe(
        '"a \\22 b\\22  \\5c  c\\a d</style><b>यात्रा"',
      );
    });

    it("is not set on /embed, which has no head bar", async () => {
      const hash = await linkHash("openfreemap-bright");
      expect(await shellTitle("/embed", hash)).toBe("");
    });

    it("is not set for a map without a name", async () => {
      const hash = await linkHash("openfreemap-bright", "Untitled map");
      expect(await shellTitle("/m", hash)).toBe("");
    });

    it("is not set for an older form of link", async () => {
      expect(await shellTitle("/m", `#${V2_WALK}`)).toBe("");
    });
  });

  describe("in a build, whose last script is lib-1a.js", () => {
    const TILE = `${TILES}/14/7775/6278.pbf`;

    /** A page whose first byte took `wait` ms, and what arrives on it. */
    function pageThatWaited(wait: number) {
      vi.stubGlobal("performance", {
        getEntriesByType: () => [
          { requestStart: 40, responseStart: 40 + wait },
        ],
      });
      let tell = (_file: string) => {};
      vi.stubGlobal(
        "PerformanceObserver",
        class {
          constructor(
            seen: (
              list: { getEntries: () => { name: string }[] },
              observer: { disconnect: () => void },
            ) => void,
          ) {
            tell = (file) =>
              seen(
                { getEntries: () => [{ name: `https://a.example/${file}` }] },
                this,
              );
          }
          observe() {}
          disconnect() {}
        },
      );
      return { arrives: (file: string) => tell(file) };
    }

    /** Opens the link and gives what it asked for before any script came. */
    async function open() {
      const hash = await lisbonHash(17);
      fetchMock.mockClear();
      void warmBasemap(
        { embedEnabled: true, lastCode: "lib-1a.js" },
        { pathname: "/m", hash },
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
      return askedNow();
    }
    const askedNow = () => fetchMock.mock.calls.map(([url]) => url);

    it("asks for the tile when that script is here", async () => {
      const page = pageThatWaited(300);
      expect(await open()).toEqual(["https://tiles.openfreemap.org/planet"]);

      page.arrives("lib-2b.js");
      await Promise.resolve();
      expect(askedNow()).toHaveLength(1);

      page.arrives("lib-1a.js");
      await vi.waitFor(() => expect(askedNow()).toContain(TILE));
    });

    it("asks for the tile at once on a long round trip", async () => {
      pageThatWaited(301);
      expect(await open()).toContain(TILE);
    });

    it("asks for the tile at once on a later visit", async () => {
      await asked("/m", await lisbonHash(17));
      pageThatWaited(100);
      expect(await open()).toEqual([TILE]);
    });

    it("asks for the tile at once when the page has no times", async () => {
      vi.stubGlobal("performance", { getEntriesByType: () => [] });
      expect(await open()).toContain(TILE);
    });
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
