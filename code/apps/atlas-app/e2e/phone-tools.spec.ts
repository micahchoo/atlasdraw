/**
 * The phone: its toolbar holds the Pin and a line at a thumb's size, and the
 * pin's words can be typed with the keyboard open.
 *
 * Only a browser lays the toolbar out, and only a real tap shows that the
 * mouse events after it do not press the new dialog's scrim shut.
 */

import { test, expect, type Browser, type Page } from "@playwright/test";

import { openEditor, type AtlasdrawHook } from "./helpers/atlas";

const SIZES = [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 844, height: 390 },
];

/** The iPhone keyboard covers about this much of a 844 px high screen. */
const KEYBOARD = 336;

async function phone(
  browser: Browser,
  viewport: { width: number; height: number },
): Promise<Page> {
  const context = await browser.newContext({
    viewport,
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await openEditor(page);
  return page;
}

/** The middle of the plate, clear of the toolbar and the compass. */
async function plateCentre(page: Page) {
  const box = (await page.getByTestId("map-editor-root").boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height * 0.4 };
}

const activeTool = (page: Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as { __atlasdraw__: AtlasdrawHook }
      ).__atlasdraw__.excalidrawAPI.getAppState().activeTool.type,
  );

for (const size of SIZES) {
  test(`${size.width}x${size.height}: every tool is whole, clear of the others and 40 px`, async ({
    browser,
  }) => {
    const page = await phone(browser, size);
    const plate = (await page.getByTestId("map-editor-root").boundingBox())!;
    const targets = page.locator(
      ".mobile-toolbar > .ToolIcon, .mobile-toolbar button",
    );
    // A wrong selector must not pass as "nothing overlaps".
    expect(await targets.count()).toBeGreaterThanOrEqual(6);

    let right = plate.x;
    for (const target of await targets.all()) {
      const box = (await target.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(40);
      expect(box.height).toBeGreaterThanOrEqual(40);
      expect(box.x).toBeGreaterThanOrEqual(right - 0.5);
      right = box.x + box.width;
      // Uncovered: a tap in its middle reaches it.
      expect(
        await target.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return el.contains(
            document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
          );
        }),
      ).toBe(true);
    }
    expect(right).toBeLessThanOrEqual(plate.x + plate.width);

    // Two taps to a line.
    await page
      .locator(".ToolIcon", { has: page.getByTestId("toolbar-arrow") })
      .tap();
    const line = page.locator(".ToolIcon", {
      has: page.getByTestId("toolbar-line"),
    });
    const lineBox = (await line.boundingBox())!;
    expect(lineBox.width).toBeGreaterThanOrEqual(40);
    expect(lineBox.x + lineBox.width).toBeLessThanOrEqual(size.width);
    await line.tap();
    expect(await activeTool(page)).toBe("line");
    await page.context().close();
  });
}

test("360x640: a tool with no room is in the overflow", async ({ browser }) => {
  const page = await phone(browser, SIZES[0]);
  const plate = (await page.getByTestId("map-editor-root").boundingBox())!;
  await page
    .locator(".mobile-toolbar")
    .getByTestId("dropdown-menu-button")
    .tap();
  for (const tool of ["rectangle", "text", "eraser", "image"]) {
    const box = (await page.getByTestId(`toolbar-${tool}`).boundingBox())!;
    expect(box.x, tool).toBeGreaterThanOrEqual(plate.x);
    expect(box.x + box.width, tool).toBeLessThanOrEqual(plate.x + plate.width);
    expect(box.height, tool).toBeGreaterThanOrEqual(40);
  }
  await page.getByTestId("toolbar-text").tap();
  expect(await activeTool(page)).toBe("text");
  await page.context().close();
});

test("844x390: Save is in view with no scroll", async ({ browser }) => {
  const page = await phone(browser, SIZES[2]);
  const at = await plateCentre(page);
  await page.getByTestId("pin-tool-button").tap();
  await page.touchscreen.tap(at.x, at.y);
  const save = (await page.getByTestId("pin-details-save").boundingBox())!;
  expect(save.y + save.height).toBeLessThanOrEqual(390);
  await expect(page.getByTestId("pin-details-save")).toBeInViewport({
    ratio: 1,
  });
  await page.context().close();
});

test("tap Pin, tap the map, type: the pin has its title, and a tap shows it with Edit", async ({
  browser,
}) => {
  const page = await phone(browser, SIZES[1]);
  const at = await plateCentre(page);
  await page.getByTestId("pin-tool-button").tap();
  await page.touchscreen.tap(at.x, at.y);

  const title = page.getByTestId("pin-details-title");
  await expect(title).toBeFocused();
  // The tap's own mouse events are over: the dialog is still there.
  await page.waitForTimeout(400);
  await expect(title).toBeFocused();

  // Under 16 px a phone zooms the page into the field.
  for (const field of ["title", "description", "link"]) {
    const px = await page
      .getByTestId(`pin-details-${field}`)
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(px, field).toBeGreaterThanOrEqual(16);
  }
  // Save is above the keyboard.
  const save = (await page.getByTestId("pin-details-save").boundingBox())!;
  expect(save.y + save.height).toBeLessThanOrEqual(844 - KEYBOARD);
  expect(save.height).toBeGreaterThanOrEqual(40);

  await title.fill("Gate 3");
  await page.getByTestId("pin-details-save").tap();
  await expect(page.getByTestId("pin-details-dialog")).toHaveCount(0);

  await page.touchscreen.tap(at.x, at.y);
  const popup = page.getByTestId("feature-popup");
  await expect(popup).toContainText("Gate 3");
  // The popup is whole, and the selected pin's actions clear the compass.
  const plate = (await page.getByTestId("map-editor-root").boundingBox())!;
  const box = (await popup.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(plate.x);
  expect(box.x + box.width).toBeLessThanOrEqual(plate.x + plate.width);
  const compass = (await page.getByTestId("map-compass").boundingBox())!;
  const actions = (await page.locator(".mobile-shape-actions").boundingBox())!;
  expect(compass.y + compass.height).toBeLessThanOrEqual(actions.y);
  await popup.getByRole("button", { name: "Edit" }).tap();
  await expect(title).toHaveValue("Gate 3");
  await page.context().close();
});
