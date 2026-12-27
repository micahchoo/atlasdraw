/**
 * With every other host refused, a new map draws the bundled basemap and its
 * labels. The app asks only whether the remote basemap answers, and nothing
 * else leaves this origin.
 *
 * MapLibre places a label only when it has the letters of its text. The device
 * draws them, so no font file is fetched: a map waited for each one. When
 * the letters came from protomaps.github.io, this page drew roads and water
 * and no place name, and said so only in the console.
 */

import { test, expect } from "@playwright/test";

import { openEditor, shareLink } from "./helpers/atlas";

const REMOTE_BASEMAP = "https://tiles.openfreemap.org";

interface LabelMap {
  jumpTo(o: { center: [number, number]; zoom: number }): void;
  once(type: "idle", fn: () => void): void;
  getStyle(): { layers: Array<{ id: string; type: string }> };
  queryRenderedFeatures(o: { layers: string[] }): unknown[];
}

test("a new map draws labels with no other host reachable", async ({
  page,
}) => {
  const own = new URL(test.info().project.use.baseURL ?? "").origin;
  const refused: string[] = [];
  await page.route(
    (url) => url.origin !== own,
    (route) => {
      refused.push(route.request().url());
      return route.abort();
    },
  );
  const fonts: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/basemap/fonts/")) {
      fonts.push(r.url());
    }
  });

  await openEditor(page);

  // Europe at zoom 4: the bundled world archive has country and city names.
  const labels = await page.evaluate(async () => {
    const map = (window as unknown as { __atlasdraw__: { map: LabelMap } })
      .__atlasdraw__.map;
    await new Promise<void>((resolve) => {
      map.once("idle", resolve);
      map.jumpTo({ center: [10, 50], zoom: 4 });
    });
    const symbols = map
      .getStyle()
      .layers.filter((l) => l.type === "symbol")
      .map((l) => l.id);
    return map.queryRenderedFeatures({ layers: symbols }).length;
  });

  expect(labels).toBeGreaterThan(0);
  expect(fonts).toEqual([]);
  expect(new Set(refused)).toEqual(
    new Set(["https://tiles.openfreemap.org/planet"]),
  );
});

/**
 * The editor starts on a blank document, whose basemap is the remote
 * "Bright", while it reads the saved map. It must not draw that one: the
 * host would get the place the saved map shows
 * (docs/architecture/adr/0006-telemetry.md).
 */
test("a saved map on the bundled basemap asks no remote basemap when it opens", async ({
  page,
}) => {
  await openEditor(page);
  await page.getByTestId("sheet-rail-layers").click();
  await page.getByTestId("layer-basemap-toggle").click();
  await page.getByTestId("basemap-option-protomaps-light").click();
  await expect(page.getByTestId("status-bar")).toContainText("Not saved");
  await expect(page.getByTestId("status-bar")).not.toContainText("Not saved", {
    timeout: 15_000,
  });

  const remote: string[] = [];
  page.on("request", (r) => {
    if (r.url().startsWith(REMOTE_BASEMAP)) {
      remote.push(r.url());
    }
  });
  const tiles = page.waitForResponse((r) => r.url().includes(".pmtiles"));
  await page.reload();
  // The saved map's own basemap is on the map: the reload got that far.
  await tiles;

  expect(remote).toEqual([]);
});

/** A vector tile with one square of water. */
const WATER_TILE = Buffer.from([
  // layers[0]: 32 bytes, version 2, name "water"
  0x1a, 32, 0x78, 2, 0x0a, 5, 0x77, 0x61, 0x74, 0x65, 0x72,
  // features[0]: 18 bytes, a polygon, 14 bytes of geometry
  0x12, 18, 0x18, 3, 0x22, 14,
  // move to 0,0; three lines of 4096 (zigzag 8192); close
  9, 0, 0, 26, 0x80, 0x40, 0, 0, 0x80, 0x40, 0xff, 0x3f, 0, 15,
  // extent 4096
  0x28, 0x80, 0x20,
]);

test("the chosen basemap comes back by itself when the network does", async ({
  page,
}) => {
  let up = { index: false, tiles: false };
  let lostTiles = 0;
  await page.route(`${REMOTE_BASEMAP}/**`, (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/planet" && up.index) {
      return route.fulfill({
        json: {
          tilejson: "3.0.0",
          tiles: [`${REMOTE_BASEMAP}/test/{z}/{x}/{y}.pbf`],
          minzoom: 0,
          maxzoom: 14,
        },
      });
    }
    if (pathname.startsWith("/test/")) {
      if (up.tiles) {
        return route.fulfill({
          contentType: "application/x-protobuf",
          body: WATER_TILE,
        });
      }
      lostTiles++;
    }
    return route.abort();
  });
  /** How many shapes the map draws of the remote basemap, and of the file. */
  const drawn = () =>
    page.evaluate(() => {
      const { map } = (
        window as unknown as {
          __atlasdraw__: {
            map: {
              queryRenderedFeatures(): Array<{
                source: string;
                properties: { name?: string };
              }>;
            };
          };
        }
      ).__atlasdraw__;
      const shapes = map.queryRenderedFeatures();
      return {
        basemap: shapes.filter((f) => f.source === "openmaptiles").length,
        wells: shapes.filter((f) => f.properties.name === "Well").length,
      };
    });

  await openEditor(page);
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(["name,lat,lon\nWell,12.97,77.59"], "wells.csv"));
    document.querySelector('[data-testid="map-editor-root"]')!.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: data,
      }),
    );
  });
  await expect.poll(async () => (await drawn()).wells).toBeGreaterThan(0);

  up = { index: true, tiles: false };
  await expect.poll(() => lostTiles, { timeout: 30_000 }).toBeGreaterThan(0);
  expect((await drawn()).basemap).toBe(0);

  up = { index: true, tiles: true };
  await expect
    .poll(async () => (await drawn()).basemap, { timeout: 20_000 })
    .toBeGreaterThan(0);
  // The new style dropped the user's data; it must be on the map again.
  await expect.poll(async () => (await drawn()).wells).toBeGreaterThan(0);
});

/**
 * A phone that sleeps can take the map's WebGL context away. MapLibre then
 * loads the style again on wake, often before the network is back.
 */
test("the basemap comes back after a lost WebGL context with no network", async ({
  page,
}) => {
  let up = true;
  await page.route(`${REMOTE_BASEMAP}/**`, (route) => {
    const { pathname } = new URL(route.request().url());
    if (up && pathname === "/planet") {
      return route.fulfill({
        json: {
          tilejson: "3.0.0",
          tiles: [`${REMOTE_BASEMAP}/test/{z}/{x}/{y}.pbf`],
          minzoom: 0,
          maxzoom: 14,
        },
      });
    }
    if (up && pathname.startsWith("/test/")) {
      return route.fulfill({
        contentType: "application/x-protobuf",
        body: WATER_TILE,
      });
    }
    return route.abort();
  });
  const water = () =>
    page.evaluate(
      () =>
        (
          window as unknown as {
            __atlasdraw__: {
              map: {
                queryRenderedFeatures(): Array<{ sourceLayer?: string }>;
              };
            };
          }
        ).__atlasdraw__.map
          .queryRenderedFeatures()
          .filter((f) => f.sourceLayer === "water").length,
    );
  await openEditor(page);
  await expect.poll(water).toBeGreaterThan(0);

  up = false;
  const context = await page.evaluateHandle(
    () =>
      document
        .querySelector<HTMLCanvasElement>("canvas.maplibregl-canvas")!
        .getContext("webgl2")!
        .getExtension("WEBGL_lose_context")!,
  );
  await context.evaluate((c) => c.loseContext());
  await expect.poll(water).toBe(0);
  await context.evaluate((c) => c.restoreContext());
  await expect.poll(water).toBeGreaterThan(0);
});

/**
 * The browser keeps the tile index between visits, and MapLibre reports a 404
 * as a tile that came. So if the host takes a release away, the map is blank
 * with no error, unless the app sees that the tile is empty. A safeguard: in
 * December 2026 OpenFreeMap answered for old releases with its present tiles.
 */
test("a later visit draws the streets when the host took the old tiles away", async ({
  page,
}) => {
  let release = "old";
  let indexes = 0;
  await page.route(`${REMOTE_BASEMAP}/**`, (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/planet") {
      indexes++;
      return route.fulfill({
        json: {
          tilejson: "3.0.0",
          tiles: [`${REMOTE_BASEMAP}/${release}/{z}/{x}/{y}.pbf`],
          minzoom: 0,
          maxzoom: 14,
        },
      });
    }
    if (pathname.startsWith(`/${release}/`)) {
      return route.fulfill({
        contentType: "application/x-protobuf",
        body: WATER_TILE,
      });
    }
    return pathname.endsWith(".pbf")
      ? route.fulfill({ status: 404 })
      : route.abort();
  });
  const water = () =>
    page.evaluate(
      () =>
        (
          window as unknown as {
            __atlasdraw__: {
              map: {
                queryRenderedFeatures(): Array<{ sourceLayer?: string }>;
              };
            };
          }
        ).__atlasdraw__.map
          .queryRenderedFeatures()
          .filter((f) => f.sourceLayer === "water").length,
    );
  await openEditor(page);
  await expect.poll(water).toBeGreaterThan(0);

  // The old release is still there: no new index.
  indexes = 0;
  await page.reload();
  await page.waitForFunction(() => "__atlasdraw__" in window);
  await expect.poll(water).toBeGreaterThan(0);
  expect(indexes).toBe(0);

  release = "new";
  await page.reload();
  await page.waitForFunction(() => "__atlasdraw__" in window);
  await expect.poll(water).toBeGreaterThan(0);
  expect(indexes).toBe(1);
});

/** The same square of water, and a bus stop, whose icon is in the sprite. */
const BUS_STOP_TILE = Buffer.concat([
  WATER_TILE,
  Buffer.from([
    // layers[1]: 39 bytes, version 2, name "poi"
    0x1a, 39, 0x78, 2, 0x0a, 3, 0x70, 0x6f, 0x69,
    // features[0]: 13 bytes, tags 0:0, a point in the middle of the tile
    0x12, 13, 0x12, 2, 0, 0, 0x18, 1, 0x22, 5, 9, 0x80, 0x20, 0x80, 0x20,
    // keys[0] "class", values[0] "bus"
    0x1a, 5, 0x63, 0x6c, 0x61, 0x73, 0x73, 0x22, 5, 0x0a, 3, 0x62, 0x75, 0x73,
    // extent 4096
    0x28, 0x80, 0x20,
  ]),
]);

/** MapLibre holds a whole tile back until its icons are here. */
test("the map draws before its icons are here, and gets them later", async ({
  page,
}) => {
  let sendIcons = () => {};
  const iconsSent = new Promise<void>((resolve) => {
    sendIcons = resolve;
  });
  await page.route(`${REMOTE_BASEMAP}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/planet") {
      return route.fulfill({
        json: {
          tilejson: "3.0.0",
          tiles: [`${REMOTE_BASEMAP}/test/{z}/{x}/{y}.pbf`],
          minzoom: 0,
          maxzoom: 14,
        },
      });
    }
    if (pathname.startsWith("/test/")) {
      return route.fulfill({
        contentType: "application/x-protobuf",
        body: BUS_STOP_TILE,
      });
    }
    await iconsSent;
    if (pathname.endsWith(".json")) {
      const box = { x: 0, y: 0, width: 1, height: 1, pixelRatio: 1 };
      return route.fulfill({ json: { bus: box } });
    }
    return route.fulfill({
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      ),
    });
  });
  const drawn = (sourceLayer: string) =>
    page.evaluate((name) => {
      const hook = (
        window as unknown as {
          __atlasdraw__?: {
            map: {
              queryRenderedFeatures(): Array<{ sourceLayer?: string }>;
            };
          };
        }
      ).__atlasdraw__;
      return (hook?.map.queryRenderedFeatures() ?? []).filter(
        (f) => f.sourceLayer === name,
      ).length;
    }, sourceLayer);

  // Not openEditor: it waits for the icons too.
  await page.goto("/");
  await expect
    .poll(() => drawn("water"), { timeout: 20_000 })
    .toBeGreaterThan(0);
  expect(await drawn("poi")).toBe(0);

  sendIcons();
  await expect.poll(() => drawn("poi")).toBeGreaterThan(0);
});

/**
 * MapLibre draws names at once until its first "idle", and after that with a
 * wait and a fade. The empty map that waits for its style must not use that up.
 */
test("the empty map does not go idle, and the drawn one rests", async ({
  page,
}) => {
  let sendIndex = () => {};
  const indexSent = new Promise<void>((resolve) => {
    sendIndex = resolve;
  });
  await page.route(`${REMOTE_BASEMAP}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/planet") {
      await indexSent;
      return route.fulfill({
        json: {
          tilejson: "3.0.0",
          tiles: [`${REMOTE_BASEMAP}/test/{z}/{x}/{y}.pbf`],
          minzoom: 0,
          maxzoom: 14,
        },
      });
    }
    if (pathname.startsWith("/test/")) {
      return route.fulfill({
        contentType: "application/x-protobuf",
        body: WATER_TILE,
      });
    }
    return route.abort();
  });
  await page.goto("/");
  await page.waitForFunction(() => "__atlasdraw__" in window);

  const seen = await page.evaluateHandle(() => {
    const { map } = (
      window as unknown as {
        __atlasdraw__: {
          map: {
            on(type: "idle" | "render", fn: () => void): void;
            getStyle(): { sources: object };
            triggerRepaint(): void;
          };
        };
      }
    ).__atlasdraw__;
    const counts = { emptyIdles: 0, drawnIdles: 0, frames: 0 };
    map.on("render", () => counts.frames++);
    map.on("idle", () => {
      if ("openmaptiles" in map.getStyle().sources) {
        counts.drawnIdles++;
      } else {
        counts.emptyIdles++;
      }
    });
    map.triggerRepaint();
    return counts;
  });
  await expect
    .poll(() => seen.evaluate((s) => s.emptyIdles > 0 || s.frames > 3))
    .toBe(true);
  expect(await seen.evaluate((s) => s.emptyIdles)).toBe(0);

  sendIndex();
  await expect
    .poll(() => seen.evaluate((s) => s.drawnIdles))
    .toBeGreaterThan(0);
  const framesInHalfASecond = () =>
    seen.evaluate(async (s) => {
      const before = s.frames;
      await new Promise((resolve) => setTimeout(resolve, 500));
      return s.frames - before;
    });
  await expect.poll(framesInHalfASecond).toBe(0);
});

/**
 * A pin is on the empty map in bold, a font that the bundled basemap does not
 * have. Its tile can ask for its letters after the bundled style is on the map,
 * and that style's glyphs URL then answered 404. The test holds the request
 * back until then, because by itself it is late only now and then. The style
 * has that URL only in a browser that gives false pixels back
 * (canDrawLetters.ts), so the viewer is one.
 */
test("a pin of the empty map does not ask the bundled basemap for its font", async ({
  page,
}) => {
  await openEditor(page);
  await page.getByTestId("pin-tool-button").click();
  await page.mouse.click(640, 400);
  await page.getByTestId("pin-details-save").click();
  const url = await shareLink(page);

  const viewer = await page.context().newPage();
  const fonts: string[] = [];
  viewer.on("request", (r) => {
    if (r.url().includes("/basemap/fonts/")) {
      fonts.push(decodeURI(r.url()));
    }
  });
  let failIndex = () => {};
  const indexFailed = new Promise<void>((resolve) => {
    failIndex = resolve;
  });
  await viewer.route(`${REMOTE_BASEMAP}/**`, async (route) => {
    await indexFailed;
    await route.abort();
  });
  // "GG" is MapLibre's name for a worker's request for glyphs.
  await viewer.addInitScript(() => {
    OffscreenCanvasRenderingContext2D.prototype.getImageData = (_x, _y, w, h) =>
      new ImageData(w, h);
    const open = new Set<string>();
    const late: Array<() => void> = [];
    let hold = true;
    const { postMessage, addEventListener } = Worker.prototype;
    Worker.prototype.addEventListener = function (
      this: Worker,
      type: string,
      listener: (e: MessageEvent) => void,
    ) {
      addEventListener.call(this, type, (e) => {
        const { data } = e as MessageEvent;
        if (hold && data?.type === "GG") {
          open.add(data.id);
          late.push(() => listener(e as MessageEvent));
        } else {
          listener(e as MessageEvent);
        }
      });
    } as typeof addEventListener;
    Worker.prototype.postMessage = function (
      this: Worker,
      message: { type?: string; id: string },
      options?: StructuredSerializeOptions,
    ) {
      if (message.type === "<response>") {
        open.delete(message.id);
      }
      postMessage.call(this, message, options);
    } as typeof postMessage;
    const send = () => {
      hold = false;
      late.forEach((give) => give());
    };
    Object.assign(window, { __glyphs: { open, send } });
  });
  const openRequests = () =>
    viewer.evaluate(
      () =>
        (window as unknown as { __glyphs: { open: Set<string> } }).__glyphs.open
          .size,
    );

  await viewer.goto(url);
  await expect.poll(openRequests).toBeGreaterThan(0);
  const styled = viewer.waitForRequest((r) => r.url().includes("/sprites/"));
  failIndex();
  await styled;
  await viewer.evaluate(() =>
    (window as unknown as { __glyphs: { send(): void } }).__glyphs.send(),
  );
  await expect.poll(openRequests).toBe(0);
  // The pin has its name in the new basemap's own font.
  await expect.poll(() => fonts.join()).toContain("Noto Sans Medium");
  expect(fonts.join()).not.toContain("Noto Sans Bold");
});

/** Without streets, the place in a shared map cannot be recognized. */
test("the editor, the viewer and the embed say that the streets are missing, until they are back", async ({
  page,
}) => {
  let up = false;
  await page.context().route(`${REMOTE_BASEMAP}/**`, (route) => {
    const { pathname } = new URL(route.request().url());
    if (up && pathname === "/planet") {
      return route.fulfill({
        json: {
          tilejson: "3.0.0",
          tiles: [`${REMOTE_BASEMAP}/test/{z}/{x}/{y}.pbf`],
          minzoom: 0,
          maxzoom: 14,
        },
      });
    }
    if (up && pathname.startsWith("/test/")) {
      return route.fulfill({
        contentType: "application/x-protobuf",
        body: WATER_TILE,
      });
    }
    return route.abort();
  });
  const words = /The street map did not load/;

  await openEditor(page);
  await expect(page.getByText(words)).toBeVisible({ timeout: 20_000 });
  const hash = new URL(await shareLink(page)).hash;

  const viewer = await page.context().newPage();
  await viewer.setViewportSize({ width: 390, height: 800 });
  await viewer.goto(`/m${hash}`);
  await expect(viewer.getByText(words)).toBeVisible({ timeout: 20_000 });
  await viewer.screenshot({ path: test.info().outputPath("viewer.png") });

  const embed = await page.context().newPage();
  await embed.goto(`/embed${hash}`);
  await expect(embed.getByText(words)).toBeVisible({ timeout: 20_000 });

  up = true;
  for (const each of [page, viewer, embed]) {
    await each.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(each.getByText(words)).toHaveCount(0, { timeout: 20_000 });
  }
});
