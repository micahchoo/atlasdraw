/**
 * Playwright tests of the CORRECT behaviour for hazards that once failed.
 * Each was seen to fail for its stated reason before the fix. A new known-red
 * case is marked `test.fail(true, ...)` so the suite stays green while the
 * defect stands; Playwright reports "unexpectedly passed" when a fix lands,
 * which is the signal to delete the `test.fail` line.
 */

import { test, expect } from "@playwright/test";

import {
  drawRectangle,
  openEditor,
  readCamera,
  rectangleGeography,
  setTool,
  type AtlasdrawHook,
} from "./helpers/atlas";

/** A rectangle well inside the 1280x800 plate, clear of the collar chrome. */
const RECT = { x0: 560, y0: 330, x1: 720, y1: 450 };

test.describe("known-red", () => {
  test("clicking a shape with the selection tool leaves the camera alone", async ({
    page,
  }) => {
    await openEditor(page);
    await drawRectangle(page, RECT);
    await setTool(page, "selection");
    // Deselect by clicking empty canvas, so the next click is a fresh select.
    await page.mouse.click(300, 650);
    await page.waitForTimeout(300);

    const before = await readCamera(page);
    // Click the rectangle's left edge (a transparent fill selects on stroke).
    await page.mouse.click(RECT.x0, (RECT.y0 + RECT.y1) / 2);
    await page.waitForTimeout(800);
    const after = await readCamera(page);

    const selected = await page.evaluate(
      () =>
        Object.keys(
          (
            window as unknown as { __atlasdraw__: AtlasdrawHook }
          ).__atlasdraw__.excalidrawAPI.getAppState().selectedElementIds,
        ).length,
    );
    expect(selected, "the click selected the rectangle").toBe(1);
    expect(after.zoom, `zoom ${before.zoom} -> ${after.zoom}`).toBeCloseTo(
      before.zoom,
      3,
    );
    expect(after.lng, `centre lng ${before.lng} -> ${after.lng}`).toBeCloseTo(
      before.lng,
      4,
    );
    expect(after.lat, `centre lat ${before.lat} -> ${after.lat}`).toBeCloseTo(
      before.lat,
      4,
    );
  });

  test("undo after a pan restores the shape's original geography", async ({
    page,
  }) => {
    await openEditor(page);
    await drawRectangle(page, RECT);
    // The rectangle's place on Earth: its scene coordinates through the
    // world frame (docs/architecture/adr/0015-world-coordinates-gate.md). No
    // anchor is stored.
    const anchor = await rectangleGeography(page);
    expect(anchor, "rectangle is geo-anchored").toBeDefined();

    // The new rectangle is selected; drag it by its interior.
    await setTool(page, "selection");
    const cx = (RECT.x0 + RECT.x1) / 2;
    const cy = (RECT.y0 + RECT.y1) / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 60, cy + 40, { steps: 8 });
    await page.mouse.move(cx + 120, cy + 80, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    const moved = await rectangleGeography(page);
    expect(moved, "the drag moved the anchor").not.toEqual(anchor);

    await page.evaluate(() => {
      (
        window as unknown as { __atlasdraw__: AtlasdrawHook }
      ).__atlasdraw__.map.panBy([150, 90], { duration: 0 });
    });
    await page.waitForTimeout(400);

    await page.keyboard.press("Control+z");
    await page.waitForTimeout(500);

    const undone = await rectangleGeography(page);
    expect(
      undone,
      `undo restores the pre-drag anchor (after the drag it was ` +
        `${JSON.stringify(moved)})`,
    ).toEqual(anchor);
  });
});
