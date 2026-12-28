/**
 * The read-only viewer on a share link (/m): the map, the drawing in place,
 * the map's title, and "Open in Atlasdraw", which opens a copy in the editor.
 * A small map takes hash mode (`/m#v3:<base64url>`), which needs no storage
 * server.
 */

import { test, expect, type Page } from "@playwright/test";

import {
  drawRectangle,
  getRectangle,
  openEditor,
  setTool,
  shareLink,
  type AtlasdrawHook,
} from "./helpers/atlas";
// The page's entry script: on the dev server, and in a build (CI).
const ENTRY_SCRIPT = /\/src\/main\.tsx|\/assets\/index-[^/]*\.js$/;

const RECT = { x0: 560, y0: 330, x1: 720, y1: 450 };

async function shareRectangle(page: Page): Promise<string> {
  await openEditor(page);
  await drawRectangle(page, RECT);
  await setTool(page, "selection");
  return shareLink(page);
}

/** The painted box on Excalidraw's static canvas, in CSS pixels; null if blank. */
async function paintedBox(page: Page) {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      "canvas.excalidraw__canvas.static",
    );
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) {
      return null;
    }
    const { width, height, data } = ctx.getImageData(
      0,
      0,
      canvas.width,
      canvas.height,
    );
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] !== 0) {
          x0 = Math.min(x0, x);
          y0 = Math.min(y0, y);
          x1 = Math.max(x1, x);
          y1 = Math.max(y1, y);
        }
      }
    }
    if (x1 < 0) {
      return null;
    }
    const scale = canvas.width / canvas.getBoundingClientRect().width;
    return {
      width: (x1 - x0) / scale,
      height: (y1 - y0) / scale,
    };
  });
}

test("a share link shows the map, the drawing and the map's title", async ({
  page,
}) => {
  const url = await shareRectangle(page);
  const viewer = await page.context().newPage();
  await viewer.goto(url.slice(url.indexOf("/m#")));

  await expect(viewer.getByTestId("viewer-head")).toContainText("Untitled map");
  await expect(viewer.locator("canvas.maplibregl-canvas")).toHaveCount(1, {
    timeout: 15_000,
  });
  // The camera bridge sets the viewport once the drawing has mounted.
  await viewer.waitForTimeout(1500);
  const box = await paintedBox(viewer);
  // The viewer opens at the saved camera, so the rectangle has the size it
  // had in the editor.
  expect(box, "the rectangle is drawn").not.toBeNull();
  expect(box!.width).toBeGreaterThan(RECT.x1 - RECT.x0 - 8);
  expect(box!.width).toBeLessThan(RECT.x1 - RECT.x0 + 8);
  expect(box!.height).toBeGreaterThan(RECT.y1 - RECT.y0 - 8);
  expect(box!.height).toBeLessThan(RECT.y1 - RECT.y0 + 8);
});

test("a share link opens after a chat changed its colon or its end", async ({
  page,
}) => {
  const url = await shareRectangle(page);
  const link = url.slice(url.indexOf("/m#"));
  // A browser refuses the added characters; Node's decoder skips them.
  for (const changed of [
    `${link}.`,
    `${link}&fbclid=IwAR0x`,
    link.replace("#v3:", "#v3%3A"),
  ]) {
    const viewer = await page.context().newPage();
    await viewer.goto(changed);
    await expect(viewer.getByTestId("viewer-head")).toContainText(
      "Untitled map",
    );
    await expect(
      viewer.locator("canvas.excalidraw__canvas.static"),
    ).toHaveCount(1, { timeout: 15_000 });
    await viewer.close();
  }
});

/** Put a frame with a name, an image in its corner, and Chinese text on the map. */
async function drawFrameImageAndText(page: Page): Promise<void> {
  await page.evaluate(() => {
    const api = (
      window as unknown as {
        __atlasdraw__: {
          excalidrawAPI: {
            getAppState: () => {
              zoom: { value: number };
              scrollX: number;
              scrollY: number;
            };
            updateScene: (scene: { elements: unknown[] }) => void;
            addFiles: (files: unknown[]) => void;
          };
        };
      }
    ).__atlasdraw__.excalidrawAPI;
    const { zoom, scrollX, scrollY } = api.getAppState();
    // Sizes and places in CSS pixels of the editor's canvas.
    const px = (n: number) => n / zoom.value;
    const element = (
      type: string,
      [x, y, width, height]: number[],
      rest: object,
    ) => ({
      id: type,
      type,
      x: px(x) - scrollX,
      y: px(y) - scrollY,
      width: px(width),
      height: px(height),
      angle: 0,
      strokeColor: "#1e1e1e",
      backgroundColor: "transparent",
      fillStyle: "solid",
      strokeWidth: px(2),
      strokeStyle: "solid",
      roughness: 0,
      opacity: 100,
      groupIds: [],
      frameId: null,
      index: null,
      roundness: null,
      seed: 1,
      version: 1,
      versionNonce: 1,
      isDeleted: false,
      boundElements: null,
      updated: 1,
      link: null,
      locked: false,
      ...rest,
    });
    const paint = document.createElement("canvas");
    paint.width = 80;
    paint.height = 60;
    const ink = paint.getContext("2d")!;
    ink.fillStyle = "#ff0000";
    ink.fillRect(0, 0, 80, 60);

    api.updateScene({
      elements: [
        element("image", [400, 300, 80, 60], {
          fileId: "red",
          status: "saved",
          scale: [1, 1],
          crop: null,
          frameId: "frame",
        }),
        element("text", [520, 320, 120, 50], {
          strokeColor: "#0000ff",
          text: "地图",
          originalText: "地图",
          fontSize: px(40),
          fontFamily: 5,
          textAlign: "left",
          verticalAlign: "top",
          containerId: null,
          autoResize: true,
          lineHeight: 1.25,
          frameId: "frame",
        }),
        element("frame", [400, 300, 300, 200], { name: "Plan A" }),
      ],
    });
    api.addFiles([
      {
        id: "red",
        mimeType: "image/png",
        dataURL: paint.toDataURL("image/png"),
        created: 1,
      },
    ]);
  });
  await page.waitForTimeout(500);
}

/** The box, on the page, of the canvas ink of one pure color; null if none. */
async function inkBox(page: Page, color: "red" | "blue") {
  return page.evaluate((c) => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      "canvas.excalidraw__canvas.static",
    )!;
    const { width, height, data } = canvas
      .getContext("2d")!
      .getImageData(0, 0, canvas.width, canvas.height);
    const [high, low] = c === "red" ? [0, 2] : [2, 0];
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < width * height; i++) {
      const at = i * 4;
      if (data[at + 3] > 200 && data[at + high] > 200 && data[at + low] < 60) {
        xs.push(i % width);
        ys.push(Math.floor(i / width));
      }
    }
    if (xs.length === 0) {
      return null;
    }
    const rect = canvas.getBoundingClientRect();
    const scale = canvas.width / rect.width;
    const least = (ns: number[]) => ns.reduce((a, b) => Math.min(a, b));
    return {
      pixels: xs.length,
      left: rect.left + least(xs) / scale,
      top: rect.top + least(ys) / scale,
    };
  }, color);
}

test("a share link shows a frame's name, an image and Chinese text", async ({
  page,
}) => {
  await openEditor(page);
  await drawFrameImageAndText(page);
  const url = await shareLink(page);
  const viewer = await page.context().newPage();
  await viewer.goto(url.slice(url.indexOf("/m#")));
  await expect(viewer.locator("canvas.excalidraw__canvas.static")).toHaveCount(
    1,
    { timeout: 15_000 },
  );

  await expect
    .poll(async () => (await inkBox(viewer, "red"))?.pixels ?? 0)
    .toBeGreaterThan(1000);
  await expect
    .poll(async () => (await inkBox(viewer, "blue"))?.pixels ?? 0)
    .toBeGreaterThan(100);
  // The text has its own font, not one of the system's.
  await expect
    .poll(() =>
      viewer.evaluate(() =>
        [...document.fonts].some(
          (f) => f.family.includes("Xiaolai") && f.status === "loaded",
        ),
      ),
    )
    .toBe(true);

  // The name is over the frame's top left corner, where the image is.
  const name = viewer.getByText("Plan A", { exact: true });
  await expect(name).toBeVisible();
  const nameBox = (await name.boundingBox())!;
  const image = (await inkBox(viewer, "red"))!;
  expect(Math.abs(nameBox.x - image.left)).toBeLessThan(4);
  const gap = image.top - (nameBox.y + nameBox.height);
  expect(gap).toBeGreaterThan(0);
  expect(gap).toBeLessThan(12);
});

/** Fill the first shape red and the second blue; put `link` on the first. */
async function dressShapes(page: Page, link: string | null): Promise<void> {
  await page.evaluate((url) => {
    const { excalidrawAPI: api } = (
      window as unknown as {
        __atlasdraw__: {
          excalidrawAPI: {
            getSceneElements: () => object[];
            updateScene: (scene: { elements: object[] }) => void;
          };
        };
      }
    ).__atlasdraw__;
    api.updateScene({
      elements: api.getSceneElements().map((element, i) => ({
        ...element,
        strokeColor: ["#ff0000", "#0000ff"][i],
        backgroundColor: ["#ff0000", "#0000ff"][i],
        fillStyle: "solid",
        roughness: 0,
        link: i === 0 ? url : null,
      })),
    });
  }, link);
  await page.waitForTimeout(500);
}

test("a web link on a shape shows its icon and moves no other shape", async ({
  page,
}) => {
  await openEditor(page);
  await drawRectangle(page, { x0: 440, y0: 330, x1: 560, y1: 430 });
  await drawRectangle(page, { x0: 640, y0: 330, x1: 760, y1: 430 });
  await setTool(page, "selection");

  const look = async (path: string, link: string | null) => {
    await dressShapes(page, link);
    const url = await shareLink(page);
    await page.keyboard.press("Escape");
    const viewer = await page.context().newPage();
    const errors: string[] = [];
    viewer.on("console", (message) => {
      if (message.text().includes("drawImage")) {
        errors.push(message.text());
      }
    });
    await viewer.goto(path + url.slice(url.indexOf("#")));
    await viewer
      .locator("canvas.excalidraw__canvas.static")
      .waitFor({ timeout: 15_000 });
    await expect
      .poll(async () => (await inkBox(viewer, "red"))?.pixels ?? 0)
      .toBeGreaterThan(1000);
    // The camera bridge sets the viewport once the drawing has mounted.
    await viewer.waitForTimeout(1500);
    const seen = {
      linked: await inkBox(viewer, "red"),
      after: await inkBox(viewer, "blue"),
      height: (await paintedBox(viewer))!.height,
      errors,
    };
    await viewer.close();
    return seen;
  };

  for (const path of ["/m", "/embed?view=saved"]) {
    const plain = await look(path, null);
    const linked = await look(path, "https://example.com/");
    expect(plain.after, path).not.toBeNull();
    expect(linked.linked, path).toEqual(plain.linked);
    expect(linked.after, path).toEqual(plain.after);
    expect(linked.errors, path).toEqual([]);
    // The icon, 12 pixels high, is just above the shape's corner.
    const above = linked.height - plain.height;
    expect(above, path).toBeGreaterThan(8);
    expect(above, path).toBeLessThan(16);
  }
});

test("Open in Atlasdraw opens a copy of the shared map in the editor", async ({
  page,
}) => {
  const url = await shareRectangle(page);
  const visitor = await page.context().browser()!.newContext();
  const viewer = await visitor.newPage();
  await viewer.goto(new URL(url).pathname + new URL(url).hash);
  await viewer.getByRole("link", { name: "Open in Atlasdraw" }).click();

  await viewer.waitForFunction(
    () => {
      const w = window as unknown as { __atlasdraw__?: AtlasdrawHook };
      return Boolean(w.__atlasdraw__?.excalidrawAPI);
    },
    undefined,
    { timeout: 30_000 },
  );
  await expect
    .poll(() => getRectangle(viewer), { timeout: 10_000 })
    .toBeDefined();
  await expect.poll(() => new URL(viewer.url()).hash).toBe("");
  await visitor.close();
});

for (const { place, zoom, tile, shown } of [
  { place: "a street", zoom: 17, tile: "/planet/14/7775/6278.pbf", shown: 1 },
  // The rectangle is a dot at this zoom, so the map opens on the saved view.
  { place: "a town", zoom: 12.6, tile: "/planet/12/1943/1569.pbf", shown: 4 },
]) {
  test(`a share link to ${place}, opened again, asks for the tile in its middle before its scripts arrive, and once`, async ({
    page,
  }) => {
    await openEditor(page);
    const jumpTo = (to: number) =>
      page.evaluate(
        (z) =>
          (
            window as unknown as {
              __atlasdraw__: { map: { jumpTo: (o: object) => void } };
            }
          ).__atlasdraw__.map.jumpTo({ center: [-9.1468, 38.7062], zoom: z }),
        to,
      );
    await jumpTo(17);
    await drawRectangle(page, RECT);
    await jumpTo(zoom);
    const url = await shareLink(page);

    const viewer = await page.context().newPage();
    const tiles: string[] = [];
    await viewer.route("https://tiles.openfreemap.org/planet", (route) =>
      route.fulfill({
        json: {
          tilejson: "3.0.0",
          tiles: ["https://tiles.openfreemap.org/planet/{z}/{x}/{y}.pbf"],
          maxzoom: 14,
        },
      }),
    );
    await viewer.route(/\/planet\/.*\.pbf$/, (route) => {
      tiles.push(new URL(route.request().url()).pathname);
      return route.fulfill({ status: 200, body: "" });
    });
    const link = url.slice(url.indexOf("/m#"));
    // The first visit keeps the tile index, and its tile waits for the code.
    await viewer.goto(link);
    await expect.poll(() => tiles).toContain(tile);
    await viewer.goto("about:blank");
    tiles.length = 0;

    // The entry script waits, so only the page itself can ask.
    let sendCode!: () => void;
    const held = new Promise<void>((resolve) => (sendCode = resolve));
    await viewer.route(ENTRY_SCRIPT, async (route) => {
      await held;
      await route.continue();
    });
    await viewer.goto(link, { waitUntil: "commit" });
    await expect.poll(() => tiles).toEqual([tile]);

    sendCode();
    await expect(viewer.locator("canvas.maplibregl-canvas")).toHaveCount(1, {
      timeout: 15_000,
    });
    await viewer.waitForTimeout(1500);
    // Each tile that this screen shows once, and no other one.
    expect(tiles).toHaveLength(shown);
    expect(new Set(tiles).size).toBe(shown);
  });
}
