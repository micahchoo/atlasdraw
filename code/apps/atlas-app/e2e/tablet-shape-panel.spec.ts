/**
 * The Shape properties panel on a tablet: a color is one press, on a swatch
 * that a finger can hit, and the readout of the shape's size does not lie on
 * it. The tool strip above stays the compact one. Only a browser lays the
 * panel, the strip and the readout out.
 */

import { expect, test, type Page } from "@playwright/test";

import { drawRectangle, openEditor, setTool } from "./helpers/atlas";

const RED = "#e03131";

const strokeColors = (page: Page) =>
  page.evaluate(() =>
    (
      window as unknown as {
        __atlasdraw__: {
          excalidrawAPI: {
            getSceneElements: () => readonly { strokeColor: string }[];
          };
        };
      }
    ).__atlasdraw__.excalidrawAPI
      .getSceneElements()
      .map((el) => el.strokeColor),
  );

/** The empty width between the readout and the panel at its right. */
async function gapToPanel(page: Page): Promise<number> {
  const readout = (await page.getByTestId("measure-readout").boundingBox())!;
  const panel = (await page.getByTestId("collar-legend").boundingBox())!;
  return panel.x - (readout.x + readout.width);
}

for (const viewport of [
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
]) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    test("one tap gives a shape another color", async ({ page }) => {
      await openEditor(page);
      await drawRectangle(page, { x0: 150, y0: 400, x1: 300, y1: 500 });
      const red = page
        .getByTestId("collar-legend")
        .getByTestId(`color-top-pick-${RED}`)
        .first();
      const swatch = (await red.boundingBox())!;
      expect(swatch.width).toBeGreaterThanOrEqual(30);
      expect(swatch.height).toBeGreaterThanOrEqual(30);
      await red.tap();
      expect(await strokeColors(page)).toEqual([RED]);
    });

    test("the size of a circle does not cover the panel", async ({ page }) => {
      await openEditor(page);
      await setTool(page, "ellipse");
      await page.mouse.move(150, 400);
      await page.mouse.down();
      await page.mouse.move(300, 500, { steps: 5 });
      await page.mouse.up();
      await expect(page.getByTestId("measure-radius")).toBeVisible();
      expect(await gapToPanel(page)).toBeGreaterThanOrEqual(0);
    });

    test("the tool strip names no keys, and its first button also offers the lasso", async ({
      page,
    }) => {
      await openEditor(page);
      await expect(
        page.locator(".App-toolbar .ToolIcon__keybinding:visible"),
      ).toHaveCount(0);
      const selection = page.getByTestId("toolbar-selection").locator("..");
      await selection.tap();
      await expect(page.getByTestId("toolbar-lasso")).toBeAttached();
    });
  });
}
