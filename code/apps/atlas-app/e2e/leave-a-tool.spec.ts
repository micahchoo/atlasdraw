/**
 * Every tool can be left the way a person tries to leave it: by taking
 * another tool, with a button, or by letting go.
 */

import { test, expect } from "@playwright/test";

import { drawRectangle, openEditor, setTool } from "./helpers/atlas";

import type { Page } from "@playwright/test";

const types = (page: Page) =>
  page.evaluate(() =>
    (
      window as unknown as {
        __atlasdraw__: {
          excalidrawAPI: { getSceneElements(): { type: string }[] };
        };
      }
    ).__atlasdraw__.excalidrawAPI
      .getSceneElements()
      .map((el) => el.type),
  );

const takeTool = (page: Page, name: string) =>
  page.getByTestId(`toolbar-${name}`).locator("..").click();

for (const tool of ["Pin to map", "Measure distance"]) {
  test(`${tool}: taking the rectangle leaves it, and a drag draws`, async ({
    page,
  }) => {
    await openEditor(page);
    await page.getByRole("button", { name: tool }).first().click();
    await expect(
      page.getByRole("button", { name: tool }).first(),
    ).toHaveAttribute("aria-pressed", "true");
    await takeTool(page, "rectangle");
    await page.mouse.move(500, 330);
    await page.mouse.down();
    await page.mouse.move(650, 440, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => types(page)).toEqual(["rectangle"]);
  });

  test(`${tool}: its bar has a button to leave, and only its own button is lit`, async ({
    page,
  }) => {
    await openEditor(page);
    const button = page.getByRole("button", { name: tool }).first();
    const arrow = page.getByTestId("toolbar-selection");
    await setTool(page, "selection");
    await expect(arrow).toBeChecked();
    await button.click();
    await expect(arrow).not.toBeChecked();
    await page.getByTestId("tool-exit").click();
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await expect(arrow).toBeChecked();
  });
}

test("undo works after the hand tool moved the map", async ({ page }) => {
  await openEditor(page);
  await drawRectangle(page, { x0: 500, y0: 330, x1: 650, y1: 440 });
  await setTool(page, "hand");
  await page.mouse.move(700, 500);
  await page.mouse.down();
  await page.mouse.move(760, 520, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => types(page)).toEqual([]);
});

test.describe("touch", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });

  test("a long press opens the menu, and letting go picks nothing", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "touch needs CDP");
    await openEditor(page);
    await page.getByTestId("pin-tool-button").tap();
    await page.touchscreen.tap(200, 350);
    await page.getByTestId("pin-details-save").tap();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: 200, y: 350 }],
    });
    await expect(page.locator(".context-menu")).toBeVisible();
    // The finger rests on the menu that opened under it.
    await page.waitForTimeout(400);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await page.waitForTimeout(500);
    expect(await types(page)).toEqual(["ellipse"]);
    await expect(page.locator(".context-menu")).toBeVisible();
    // A tap of its own still picks.
    await page.locator(".context-menu").getByText("Delete").first().tap();
    await expect.poll(() => types(page)).toEqual([]);
  });

  test("Measure leaves the phone's toolbar free, and its bar fits", async ({
    page,
  }) => {
    await openEditor(page);
    await page.keyboard.press("m");
    const bar = page.getByTestId("measure-tool-bar");
    const box = (await bar.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await page.getByTestId("pin-tool-button").tap({ timeout: 5_000 });
    await expect(bar).toHaveCount(0);
    await expect(page.getByTestId("atlas-tool-overlay")).toBeVisible();
  });
});
