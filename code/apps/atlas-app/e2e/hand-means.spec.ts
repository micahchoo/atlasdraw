/**
 * The tools do what the hand means: an armed tool can press every place on
 * the map, a panel in the way folds, and a pinch brings back no selection.
 * Only a browser lays the panel over the map and sends real touches.
 */

import { expect, test, type Page } from "@playwright/test";

import {
  drawRectangle,
  openEditor,
  setTool,
  shareLink,
  type AtlasdrawHook,
} from "./helpers/atlas";

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  }
};

const selected = (page: Page) =>
  page.evaluate(() =>
    Object.keys(
      (
        window as unknown as { __atlasdraw__: AtlasdrawHook }
      ).__atlasdraw__.excalidrawAPI.getAppState().selectedElementIds,
    ),
  );

const BOX = { x0: 300, y0: 300, x1: 450, y1: 400 };

test.describe("1366x768", () => {
  test.use({ viewport: { width: 1366, height: 768 } });

  for (const tool of ["Pin to map", "Measure distance"]) {
    test(`${tool}: a place that the shape panel covered can be pressed`, async ({
      page,
    }) => {
      await openEditor(page);
      await drawRectangle(page, BOX);
      const panel = page.getByTestId("collar-legend");
      const box = (await panel.boundingBox())!;

      await page.getByRole("button", { name: tool }).first().click();

      await expect(panel).toHaveCount(0);
      await page.mouse.click(box.x + 60, box.y + 200);
      if (tool === "Pin to map") {
        await page.getByTestId("pin-details-save").click();
        await expect(page.getByTestId("pin-details-save")).toHaveCount(0);
        await page.mouse.click(box.x + 60, box.y + 200);
        await expect(panel).toBeVisible();
        await shot(page, "pin-panel");
      } else {
        await expect(page.getByTestId("measure-distance")).toHaveText("0 ft");
        await shot(page, "measure-armed");
      }
    });
  }

  test("the shape panel folds, and an arrow can end where it was", async ({
    page,
  }) => {
    await openEditor(page);
    await drawRectangle(page, BOX);
    const panel = page.getByTestId("collar-legend");
    const box = (await panel.boundingBox())!;
    const end = { x: box.x + 60, y: box.y + 200 };
    await shot(page, "panel-open");
    await panel.getByRole("button", { name: "Shape properties" }).click();
    await setTool(page, "arrow");
    await page.mouse.move(500, 500);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 6 });
    await page.mouse.up();
    expect(await selected(page)).toHaveLength(1);
    const folded = (await panel.boundingBox())!;
    expect(folded.width).toBeGreaterThanOrEqual(40);
    expect(folded.width).toBeLessThan(50);
    await shot(page, "panel-folded");
  });

  test("the Share window is set in the letters of the app", async ({
    page,
  }) => {
    await openEditor(page);
    await shareLink(page);
    const fontOf = (testId: string) =>
      page
        .getByTestId(testId)
        .evaluate((el) => getComputedStyle(el).fontFamily);
    expect(await fontOf("share-dialog-panel")).toBe(
      await fontOf("share-dialog-copy"),
    );
    await shot(page, "share-1366");
  });
});

test.describe("touch", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  test.skip(({ browserName }) => browserName !== "chromium", "touch needs CDP");

  test("a pinch with the pencil leaves an earlier shape alone", async ({
    page,
  }) => {
    await openEditor(page);
    await drawRectangle(page, { x0: 120, y0: 200, x1: 220, y1: 260 });
    expect(await selected(page)).toHaveLength(1);
    await page.touchscreen.tap(200, 450);
    await expect.poll(() => selected(page)).toEqual([]);
    await page.getByTestId("toolbar-freedraw").locator("..").tap();

    const cdp = await page.context().newCDPSession(page);
    const fingers = (gap: number) => [
      { x: 200 - gap, y: 450, id: 1 },
      { x: 200 + gap, y: 450, id: 2 },
    ];
    const send = (
      type: "touchStart" | "touchMove" | "touchEnd",
      touchPoints: { x: number; y: number; id: number }[],
    ) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    // As a hand does it: one finger lands first, and one lifts first.
    await send("touchStart", fingers(40).slice(0, 1));
    await send("touchStart", fingers(40));
    for (let gap = 45; gap <= 90; gap += 5) {
      await send("touchMove", fingers(gap));
      await page.waitForTimeout(16);
    }
    await send("touchEnd", fingers(90).slice(0, 1));
    await send("touchEnd", []);
    await page.waitForTimeout(300);

    expect(await selected(page)).toEqual([]);
    await shot(page, "pinch-390");
    await page.getByRole("button", { name: "More tools" }).tap();
    await page.getByTestId("measure-tool-item").tap();
    await expect(page.getByTestId("measure-distance")).toHaveText(
      "Tap the map to start",
    );
    await shot(page, "measure-390");
  });
});
