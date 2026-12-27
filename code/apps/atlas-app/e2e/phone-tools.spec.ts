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

/**
 * Two taps 100 ms apart. `touchscreen.tap` waits until the page has handled
 * the first one, so on a slow machine the second comes too late.
 */
async function doubleTap(page: Page, at: { x: number; y: number }) {
  const cdp = await page.context().newCDPSession(page);
  const start = Date.now() / 1000;
  await Promise.all(
    [0, 0.1].flatMap((after) => [
      cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [at],
        timestamp: start + after,
      }),
      cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
        timestamp: start + after + 0.03,
      }),
    ]),
  );
  await cdp.detach();
}

const activeTool = (page: Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as { __atlasdraw__: AtlasdrawHook }
      ).__atlasdraw__.excalidrawAPI.getAppState().activeTool.type,
  );

for (const size of [SIZES[0], SIZES[2]]) {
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

test("with the Pin on, the toolbar still answers, and a pinch or a swipe places nothing", async ({
  browser,
}) => {
  const page = await phone(browser, SIZES[1]);
  const at = await plateCentre(page);
  const pin = page.getByTestId("pin-tool-button");
  const overlay = page.getByTestId("atlas-tool-overlay");
  const dialog = page.getByTestId("pin-details-dialog");

  // A phone has no Escape: a second tap turns the Pin off.
  await pin.tap();
  await expect(overlay).toBeVisible();
  const box = (await pin.boundingBox())!;
  await page.touchscreen.tap(box.x + 20, box.y + 20);
  await expect(overlay).toHaveCount(0);
  await expect(dialog).toHaveCount(0);

  await pin.tap();
  const cdp = await page.context().newCDPSession(page);
  const touch = (
    type: "touchStart" | "touchMove" | "touchEnd",
    points: [number, number][],
  ) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id })),
    });
  const gesture = async (points: (step: number) => [number, number][]) => {
    await touch("touchStart", points(0));
    for (let step = 1; step <= 8; step++) {
      await touch("touchMove", points(step));
    }
    await touch("touchEnd", []);
  };
  await gesture((step) => [
    [at.x - 20 - step * 8, at.y],
    [at.x + 20 + step * 8, at.y],
  ]);
  await gesture((step) => [[at.x, at.y + step * 8]]);
  await page.waitForTimeout(400);
  // The page itself did not zoom: that would push the toolbar off the screen.
  expect(await page.evaluate(() => window.visualViewport!.scale)).toBe(1);
  await expect(dialog).toHaveCount(0);
  await expect(overlay).toBeVisible();

  await page.touchscreen.tap(at.x, at.y);
  await expect(page.getByTestId("pin-details-title")).toBeFocused();
  await page.context().close();
});

test("844x390: the compass does not cover a pin's words", async ({
  browser,
}) => {
  const page = await phone(browser, SIZES[2]);
  const compass = (await page.getByTestId("map-compass").boundingBox())!;
  // Just under the compass: the words open over the pin.
  const at = { x: compass.x + 8, y: compass.y + compass.height + 16 };
  await page.getByTestId("pin-tool-button").tap();
  await page.touchscreen.tap(at.x, at.y);
  await page.getByTestId("pin-details-title").fill("Gate 3");
  await page.getByTestId("pin-details-description").fill("Open until nine");
  await page.getByTestId("pin-details-save").tap();
  await page.touchscreen.tap(at.x, at.y);

  const popup = page.getByTestId("feature-popup");
  await expect(popup).toBeVisible();
  const box = (await popup.boundingBox())!;
  const x = Math.max(box.x, compass.x) + 8;
  const y =
    (Math.max(box.y, compass.y) +
      Math.min(box.y + box.height, compass.y + compass.height)) /
    2;
  // They do meet here, or the check below says nothing.
  expect(y).toBeLessThan(box.y + box.height);
  expect(y).toBeGreaterThan(compass.y);
  expect(x).toBeLessThan(compass.x + compass.width);
  expect(
    await popup.evaluate(
      (el, [px, py]) => el.contains(document.elementFromPoint(px, py)),
      [x, y],
    ),
  ).toBe(true);
  await page.context().close();
});

test("a double tap on a pin opens its details, and they stay open", async ({
  browser,
}) => {
  const page = await phone(browser, SIZES[1]);
  const at = await plateCentre(page);
  await page.getByTestId("pin-tool-button").tap();
  await page.touchscreen.tap(at.x, at.y);
  const title = page.getByTestId("pin-details-title");
  await title.fill("Gate 3");
  await page.getByTestId("pin-details-save").tap();
  await expect(title).toHaveCount(0);

  await doubleTap(page, at);
  await expect(title).toHaveValue("Gate 3");
  // The mouse events of the second tap would press the dialog's scrim.
  await page.waitForTimeout(400);
  await expect(title).toBeVisible();
  await page.getByTestId("pin-details-cancel").tap();
  await expect(page.getByTestId("feature-popup")).toHaveCount(0);
  await page.context().close();
});
