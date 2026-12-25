// SPDX-License-Identifier: AGPL-3.0-only
//
// What a stranger gets in a fresh browser, with no flag set.

import { expect, test } from "@playwright/test";

import { drawRectangle, getRectangle, openEditor } from "./helpers/atlas";

test("the map is ready to use: nothing covers it, and Share is on screen", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();
  // The drawing's own canvas takes the first press: no scrim, no tour.
  await expect(page.locator("canvas.interactive")).toBeVisible();
  const top = await page.evaluate(
    () => document.elementFromPoint(640, 400)?.className ?? "",
  );
  expect(top).toContain("interactive");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Share this map");
});

test("on a phone the compass and the map credit are clear of everything else", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await page.goto("/");
  const compass = await page.getByTestId("map-compass").boundingBox();
  const tools = await page.locator(".mobile-toolbar").boundingBox();
  expect(compass!.y + compass!.height).toBeLessThanOrEqual(tools!.y);
  const credit = await page.getByTestId("status-bar-attribution").boundingBox();
  expect(credit!.x + credit!.width).toBeLessThanOrEqual(390);
  await context.close();
});

for (const [width, height] of [
  [390, 844],
  [844, 390],
  [1366, 768],
  [1920, 1080],
]) {
  test(`the first look is the whole world at ${width}x${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    // The far ends of the land: Alaska, Cape Horn, New Zealand, Chukotka and
    // the north of Greenland.
    const ENDS: Array<[number, number]> = [
      [-166, 65],
      [-67, -55],
      [178, -38],
      [179, 67],
      [-35, 78],
    ];
    const offScreen = () =>
      page.evaluate((ends) => {
        const { map } = (
          window as unknown as {
            __atlasdraw__?: {
              map: {
                project: (at: [number, number]) => { x: number; y: number };
                getContainer: () => HTMLElement;
              };
            };
          }
        ).__atlasdraw__!;
        const { clientWidth, clientHeight } = map.getContainer();
        return ends.filter((at) => {
          const { x, y } = map.project(at);
          return x < 0 || y < 0 || x > clientWidth || y > clientHeight;
        });
      }, ENDS);
    await page.waitForFunction(() => "__atlasdraw__" in window);
    await expect.poll(offScreen).toEqual([]);
  });
}

test("a shape drawn two seconds before a reload is still there", async ({
  page,
}) => {
  await openEditor(page);
  await drawRectangle(page, { x0: 560, y0: 330, x1: 720, y1: 450 });
  await page.waitForTimeout(2000);
  await openEditor(page); // the same address again: a reload
  await expect.poll(() => getRectangle(page)).toBeTruthy();
});

test("the PDF exports with its first settings, whatever the window's size", async ({
  page,
}) => {
  await openEditor(page);
  // One of these heights rounds up at the PDF's pixel ratio, one down.
  for (const height of [768, 769, 770]) {
    await page.setViewportSize({ width: 1366, height });
    await page.getByTestId("main-menu-trigger").click();
    await page.getByTestId("main-menu-export").click();
    await page.getByTestId("export-format-pdf").click();
    const download = page.waitForEvent("download", { timeout: 20_000 });
    await page.getByTestId("export-dialog-export").click();
    expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});
