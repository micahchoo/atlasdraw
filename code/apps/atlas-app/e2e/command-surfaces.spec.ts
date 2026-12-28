/**
 * The command surfaces in a real browser: the ⌘K palette, a command's key,
 * the shortcuts panel and the main menu all come from one command list
 * (src/commands/commands.ts). The keys are the browser's to route, so this
 * is where "the key works" is measured.
 */

import { test, expect, type Page } from "@playwright/test";

import { drawRectangle, openEditor, setTool } from "./helpers/atlas";

const MOD = process.platform === "darwin" ? "Meta" : "Control";

/** The Measure tool on the toolbar, as a screen reader hears it. */
const measureButton = (page: Page) =>
  page.getByRole("button", { name: /measure/i }).first();

/** Put the focus in the drawing, as a user does by clicking it. */
async function focusDrawing(page: Page): Promise<void> {
  await setTool(page, "selection");
  await page.mouse.click(300, 650);
}

test("Ctrl+K opens the palette even with a shape selected (the drawing's link key loses)", async ({
  page,
}) => {
  await openEditor(page);
  await drawRectangle(page, { x0: 560, y0: 330, x1: 720, y1: 450 });

  await page.keyboard.press(`${MOD}+k`);

  await expect(page.getByTestId("quick-actions-panel")).toBeVisible();
  await expect(page.locator(".excalidraw-hyperlinkContainer")).toHaveCount(0);
});

test("the palette's first row stays active under a mouse that does not move", async ({
  page,
}) => {
  await openEditor(page);
  const rows = page.getByRole("option");
  const active = page.getByRole("option", { selected: true });
  await page.keyboard.press(`${MOD}+k`);
  const place = (await rows.nth(3).boundingBox())!;
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(0);

  // Park the mouse where the fourth row comes.
  const x = place.x + place.width / 2;
  const y = place.y + place.height / 2;
  await page.mouse.move(x, y);
  await page.keyboard.press(`${MOD}+k`);
  // The browser looks again at what is under the mouse after a layout.
  await page.waitForTimeout(300);
  await expect(active).toHaveAttribute("data-action-index", "0");

  // The list scrolls under the mouse, and each press still moves one row.
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(50);
  }
  await expect(active).toHaveAttribute("data-action-index", "14");

  await page.mouse.move(x + 5, y, { steps: 2 });
  await expect(active).not.toHaveAttribute("data-action-index", "14");
});

test("a command's key works from the drawing, and the shortcuts panel lists it", async ({
  page,
}) => {
  await openEditor(page);
  await focusDrawing(page);

  await page.keyboard.press("m");
  await expect(measureButton(page)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(measureButton(page)).toHaveAttribute("aria-pressed", "false");

  await page.keyboard.press("Shift+?");
  const panel = page.getByTestId("keyboard-shortcuts-panel");
  await expect(panel).toBeVisible();
  await expect(
    panel.getByTestId("shortcut-row-Measure distance"),
  ).toContainText("M");
  await expect(panel.getByTestId("shortcut-row-Search actions")).toContainText(
    "K",
  );
  // One help surface: the drawing's own help dialog stays closed.
  await expect(page.locator(".HelpDialog")).toHaveCount(0);
});

test("Ctrl+Arrow on a selected shape adds no flowchart node", async ({
  page,
}) => {
  await openEditor(page);
  await drawRectangle(page, { x0: 560, y0: 330, x1: 720, y1: 450 });
  const count = () =>
    page.evaluate(
      () =>
        (
          window as unknown as {
            __atlasdraw__: {
              excalidrawAPI: { getSceneElements: () => unknown[] };
            };
          }
        ).__atlasdraw__.excalidrawAPI.getSceneElements().length,
    );
  expect(await count()).toBe(1);

  await page.keyboard.down(MOD);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.up(MOD);
  await page.waitForTimeout(300);

  expect(await count()).toBe(1);
});
