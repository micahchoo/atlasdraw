/**
 * The drawing surface holds still: nothing slides the drawing off the map, a
 * finger that drags opens no menu, the right-click menu fits, and the keys
 * work again when a dialog has closed.
 */

import { test, expect } from "@playwright/test";

import { drawRectangle, openEditor, setTool } from "./helpers/atlas";

import type { Page } from "@playwright/test";

const elements = (page: Page) =>
  page.evaluate(() =>
    (
      window as unknown as {
        __atlasdraw__: {
          excalidrawAPI: {
            getSceneElements(): { type: string; x: number; y: number }[];
          };
        };
      }
    ).__atlasdraw__.excalidrawAPI
      .getSceneElements()
      .map(({ type, x, y }) => ({ type, x, y })),
  );

/** How far the drawing's canvas is from the map under it, in pixels. */
const drawingOffset = (page: Page) =>
  page.evaluate(() => {
    const map = document
      .querySelector(".maplibregl-map")!
      .getBoundingClientRect();
    const drawing = document
      .querySelector("canvas.excalidraw__canvas.static")!
      .getBoundingClientRect();
    return { x: drawing.x - map.x, y: drawing.y - map.y };
  });

const menu = (page: Page) => page.locator(".context-menu-popover");

/** The menu's box is inside the map's box. */
async function expectMenuInMap(page: Page): Promise<void> {
  await expect(menu(page)).toBeVisible();
  const box = (await menu(page).boundingBox())!;
  const map = (await page.getByTestId("map-editor-root").boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(map.x);
  expect(box.y).toBeGreaterThanOrEqual(map.y);
  expect(box.x + box.width).toBeLessThanOrEqual(map.x + map.width);
  expect(box.y + box.height).toBeLessThanOrEqual(map.y + map.height);
}

for (const size of [
  { width: 1366, height: 768 },
  { width: 844, height: 390 },
]) {
  test(`${size.width}x${size.height}: a right-click near the corner opens a menu that fits, and the drawing stays on the map`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openEditor(page);
    const map = (await page.getByTestId("map-editor-root").boundingBox())!;
    const right = map.x + map.width;
    const bottom = map.y + map.height;
    await drawRectangle(page, {
      x0: right - 400,
      y0: bottom - 140,
      x1: right - 260,
      y1: bottom - 60,
    });
    const before = await drawingOffset(page);
    // Once to learn its size, then where it has 20 px too little room.
    const press = { x: right - 330, y: bottom - 100 };
    await page.mouse.click(press.x, press.y, { button: "right" });
    await expect(menu(page)).toBeVisible();
    const full = (await menu(page).boundingBox())!;
    await page.keyboard.press("Escape");
    const corner = {
      x: right - full.width + 20,
      // Below the plate with the shape's measurements, which is as wide as
      // the fonts of the machine make it.
      y: Math.max(map.y + 100, bottom - full.height + 20),
    };
    await page.evaluate(
      ([dx, dy]) =>
        (
          window as unknown as {
            __atlasdraw__: {
              map: { panBy(by: [number, number], o: object): void };
            };
          }
        ).__atlasdraw__.map.panBy([dx, dy], { duration: 0 }),
      [press.x - corner.x, press.y - corner.y] as [number, number],
    );
    await page.mouse.click(corner.x, corner.y, { button: "right" });
    await expectMenuInMap(page);
    await expect(menu(page).getByText("Delete").first()).toBeAttached();
    expect(await drawingOffset(page)).toEqual(before);
  });
}

test("the right-click menu is above the shape's measurements", async ({
  page,
}) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openEditor(page);
  await drawRectangle(page, { x0: 350, y0: 225, x1: 450, y1: 265 });
  const chip = (await page.getByTestId("measure-area").boundingBox())!;
  await page.mouse.click(400, 225, { button: "right" });
  await expectMenuInMap(page);
  const box = (await menu(page).boundingBox())!;
  // A point that both cover, or the test shows nothing.
  const x = Math.max(box.x, chip.x) + 4;
  const y = chip.y + chip.height / 2;
  expect(x).toBeLessThan(Math.min(box.x + box.width, chip.x + chip.width));
  expect(
    await page.evaluate(
      ([px, py]) =>
        !!document.elementFromPoint(px, py)!.closest(".context-menu-popover"),
      [x, y] as [number, number],
    ),
  ).toBe(true);
});

test("a field past the edge of the map takes the focus, and the drawing does not slide", async ({
  page,
}) => {
  await openEditor(page);
  const before = await drawingOffset(page);
  await page.evaluate(() => {
    const field = document.createElement("textarea");
    field.style.cssText = "position: absolute; left: 140%; top: 140%";
    document.querySelector(".excalidraw-container")!.append(field);
    field.focus();
  });
  expect(await drawingOffset(page)).toEqual(before);
});

test("after Share closes, Ctrl+Z and Delete work on the map at once", async ({
  page,
}) => {
  await openEditor(page);
  await drawRectangle(page, { x0: 400, y0: 300, x1: 550, y1: 400 });
  await drawRectangle(page, { x0: 600, y0: 300, x1: 750, y1: 400 });
  const share = page.getByRole("button", { name: "Share", exact: true });

  await share.click();
  await page.getByTestId("share-dialog-url").waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await elements(page)).length).toBe(1);

  await share.click();
  await page.getByTestId("share-dialog-url").waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await elements(page)).length).toBe(2);
});

test.describe("touch", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });

  for (const [name, step] of [
    ["slow", 2],
    ["very slow", 1],
  ] as const) {
    test(`a ${name} drag moves the pin and leaves no menu open`, async ({
      page,
      browserName,
    }) => {
      test.skip(browserName !== "chromium", "touch needs CDP");
      await openEditor(page);
      await page.getByTestId("pin-tool-button").tap();
      await page.touchscreen.tap(200, 350);
      await page.getByTestId("pin-details-save").tap();
      const [from] = await elements(page);
      const cdp = await page.context().newCDPSession(page);
      const at = (x: number) => [{ x, y: 350 }];
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: at(200),
      });
      for (let i = 1; i <= 30; i++) {
        await page.waitForTimeout(50);
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: at(200 + i * step),
        });
        // A finger that has moved less than 5 px still counts as resting.
        if (i * step >= 5) {
          await expect(menu(page), `menu at step ${i}`).toHaveCount(0, {
            timeout: 1000,
          });
        }
      }
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await expect(menu(page)).toHaveCount(0);
      expect((await elements(page))[0]!.x).toBeGreaterThan(from!.x);
    });
  }
});
