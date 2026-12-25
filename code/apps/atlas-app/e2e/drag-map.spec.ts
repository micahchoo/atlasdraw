/**
 * A drag on empty map moves the map, with the tool the editor starts with.
 *
 * Needs a browser: the press lands on Excalidraw's canvas, and the pan is
 * MapLibre's own, inertia included. A finger needs CDP touch events, so
 * chromium only for that test.
 */

import { expect, test, type Page } from "@playwright/test";

import {
  drawRectangle,
  openEditor,
  readCamera,
  setTool,
  type AtlasdrawHook,
} from "./helpers/atlas";

interface Point {
  x: number;
  y: number;
}

const BOX = { x0: 500, y0: 300, x1: 600, y1: 380 };
const EMPTY = { x: 760, y: 560 };

const scene = (page: Page) =>
  page.evaluate(() => {
    const api = (window as unknown as { __atlasdraw__: AtlasdrawHook })
      .__atlasdraw__.excalidrawAPI;
    const state = api.getAppState();
    return {
      elements: JSON.stringify(api.getSceneElements()),
      tool: state.activeTool.type,
      selected: Object.keys(state.selectedElementIds).filter(
        (id) => state.selectedElementIds[id],
      ).length,
    };
  });

/** Where the place that is now at `p` (page pixels) is after `act`. */
async function movedBy(page: Page, p: Point, act: () => Promise<void>) {
  const place = await page.evaluate(({ x, y }) => {
    const { map } = (
      window as unknown as {
        __atlasdraw__: {
          map: { unproject: (q: [number, number]) => { toArray(): number[] } };
        };
      }
    ).__atlasdraw__;
    const r = document
      .querySelector(".maplibregl-canvas")!
      .getBoundingClientRect();
    return map.unproject([x - r.left, y - r.top]).toArray();
  }, p);
  await act();
  return page.evaluate(
    ({ place, p }) => {
      const { map } = (window as unknown as { __atlasdraw__: AtlasdrawHook })
        .__atlasdraw__;
      const r = document
        .querySelector(".maplibregl-canvas")!
        .getBoundingClientRect();
      const q = map.project(place as [number, number]);
      return { x: q.x + r.left - p.x, y: q.y + r.top - p.y };
    },
    { place, p },
  );
}

/** Drag and hold still before the release, so that no inertia follows. */
async function drag(page: Page, from: Point, by: Point) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 10 });
  await page.waitForTimeout(400);
  await page.mouse.up();
  await page.waitForTimeout(200);
}

const cursor = (page: Page) =>
  page
    .locator("canvas.excalidraw__canvas.interactive")
    .evaluate((c) => getComputedStyle(c).cursor);

const expectMoved = (got: Point, want: Point) => {
  // MapLibre swallows up to its 3 px click tolerance at the start.
  expect(Math.abs(got.x - want.x), `x ${got.x}`).toBeLessThan(5);
  expect(Math.abs(got.y - want.y), `y ${got.y}`).toBeLessThan(5);
};

test.describe("a drag on empty map with the selection tool", () => {
  test("moves the map under the pointer and changes no element", async ({
    page,
  }) => {
    await openEditor(page);
    await drawRectangle(page, BOX);
    const before = await scene(page);
    expect(before).toMatchObject({ tool: "selection", selected: 1 });

    const by = { x: -140, y: 90 };
    expectMoved(await movedBy(page, EMPTY, () => drag(page, EMPTY, by)), by);

    // The same elements to the byte, and the selection is still there: the
    // hand tool keeps it too.
    expect(await scene(page)).toEqual(before);
  });

  // The flick after a release needs a frame rate that CI does not have. It
  // belongs to MapLibre's drag handler, so the test is that the handler ran.
  test("is the map's own drag, as with the hand tool", async ({ page }) => {
    await openEditor(page);
    for (const tool of ["selection", "hand"]) {
      await setTool(page, tool);
      await page.evaluate(() => {
        const w = window as unknown as {
          drags: string[];
          __atlasdraw__: {
            map: { once(type: string, listener: () => void): void };
          };
        };
        w.drags = [];
        for (const type of ["dragstart", "dragend"]) {
          w.__atlasdraw__.map.once(type, () => w.drags.push(type));
        }
      });
      await drag(page, EMPTY, { x: -80, y: 0 });
      const drags = () =>
        page.evaluate(() => (window as unknown as { drags: string[] }).drags);
      await expect.poll(drags, tool).toEqual(["dragstart", "dragend"]);
    }
  });

  test("Shift+drag selects in a box and leaves the camera", async ({
    page,
  }) => {
    await openEditor(page);
    await drawRectangle(page, BOX);
    await page.mouse.click(EMPTY.x, EMPTY.y);
    expect((await scene(page)).selected).toBe(0);
    const before = await readCamera(page);

    await page.keyboard.down("Shift");
    await drag(page, { x: 460, y: 260 }, { x: 200, y: 180 });
    await page.keyboard.up("Shift");

    expect((await scene(page)).selected).toBe(1);
    expect(await readCamera(page)).toEqual(before);
  });

  test("a drag on a shape or its handle changes the shape, not the camera", async ({
    page,
  }) => {
    await openEditor(page);
    await drawRectangle(page, BOX);
    const camera = await readCamera(page);
    const drawn = await scene(page);

    // Inside the bounding box of the selection.
    await drag(page, { x: 550, y: 340 }, { x: 40, y: 0 });
    const moved = await scene(page);
    expect(moved.elements).not.toBe(drawn.elements);
    expect(moved.selected).toBe(1);

    // Its south-east corner handle.
    const width = (s: { elements: string }) =>
      (JSON.parse(s.elements) as Array<{ width: number }>)[0].width;
    await drag(page, { x: 645, y: 385 }, { x: 50, y: 40 });
    expect(width(await scene(page))).toBeGreaterThan(width(moved) * 1.2);

    expect(await readCamera(page)).toEqual(camera);
  });

  test("a click with a small slip of the hand deselects and moves nothing", async ({
    page,
  }) => {
    await openEditor(page);
    await drawRectangle(page, BOX);
    const camera = await readCamera(page);
    await page.mouse.move(EMPTY.x, EMPTY.y);
    await page.mouse.down();
    await page.mouse.move(EMPTY.x + 1, EMPTY.y + 1);
    await page.mouse.up();
    await expect.poll(async () => (await scene(page)).selected).toBe(0);
    expect(await readCamera(page)).toEqual(camera);
  });

  test("the pointer is a hand over empty map, and closes during the drag", async ({
    page,
  }) => {
    await openEditor(page);
    await drawRectangle(page, BOX);
    await page.mouse.move(EMPTY.x, EMPTY.y, { steps: 3 });
    expect(await cursor(page)).toBe("grab");
    await page.mouse.down();
    await page.mouse.move(EMPTY.x + 60, EMPTY.y, { steps: 4 });
    expect(await cursor(page)).toBe("grabbing");
    await page.mouse.up();
    expect(await cursor(page)).toBe("grab");

    await page.mouse.move(610, 340, { steps: 3 });
    expect(await cursor(page)).toBe("move");
  });

  test("moves a turned map too", async ({ page }) => {
    await openEditor(page);
    await page.evaluate(() =>
      (
        window as unknown as {
          __atlasdraw__: { map: { jumpTo(o: object): void } };
        }
      ).__atlasdraw__.map.jumpTo({ bearing: 40 }),
    );
    await expect(page.getByTestId("map-editor-root")).toHaveAttribute(
      "data-drawing-blocked",
      "true",
    );
    const by = { x: -120, y: 60 };
    expectMoved(await movedBy(page, EMPTY, () => drag(page, EMPTY, by)), by);
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test.skip(
    ({ browserName }) => browserName !== "chromium",
    "a finger drag needs CDP Input.dispatchTouchEvent",
  );

  test("one finger moves the map, with the tool it starts with", async ({
    page,
  }) => {
    await openEditor(page);
    const before = await scene(page);
    const cdp = await page.context().newCDPSession(page);
    const from = { x: 200, y: 400 };
    const by = { x: -90, y: 120 };
    const touch = (type: string, points: Point[]) =>
      cdp.send("Input.dispatchTouchEvent", {
        type: type as "touchStart",
        touchPoints: points,
      });

    const got = await movedBy(page, from, async () => {
      await touch("touchStart", [from]);
      for (let i = 1; i <= 12; i++) {
        await touch("touchMove", [
          { x: from.x + (by.x * i) / 12, y: from.y + (by.y * i) / 12 },
        ]);
        await page.waitForTimeout(16);
      }
      await page.waitForTimeout(400);
      await touch("touchEnd", []);
      await page.waitForTimeout(200);
    });

    // The browser itself holds back the first pixels of a finger's drag.
    expect(Math.abs(got.x - by.x), `x ${got.x}`).toBeLessThan(20);
    expect(Math.abs(got.y - by.y), `y ${got.y}`).toBeLessThan(20);
    expect(await scene(page)).toEqual(before);
  });
});
