/**
 * The person who gets a link, on a phone. They see all of what was drawn,
 * and one finger moves the map, as on every other map they know.
 */

import { test, expect } from "@playwright/test";

import { drawRectangle, openEditor, setTool, shareLink } from "./helpers/atlas";

import type { Page } from "@playwright/test";

/** The left, right, top and bottom of what is drawn, in CSS px. */
async function inkBox(page: Page) {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      ".excalidraw canvas.static",
    )!;
    const { width, height } = canvas;
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
    const scale = canvas.getBoundingClientRect().width / width;
    const box = { left: Infinity, right: -1, top: Infinity, bottom: -1 };
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] > 0) {
          box.left = Math.min(box.left, x * scale);
          box.right = Math.max(box.right, x * scale);
          box.top = Math.min(box.top, y * scale);
          box.bottom = Math.max(box.bottom, y * scale);
        }
      }
    }
    return box;
  });
}

async function openOnPhone(page: Page, x0: number, x1: number) {
  await openEditor(page);
  await drawRectangle(page, { x0, y0: 330, x1, y1: 450 });
  await setTool(page, "selection");
  const url = await shareLink(page);
  const phone = await page
    .context()
    .browser()!
    .newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const view = await phone.newPage();
  await view.goto(url);
  await view.locator(".excalidraw canvas.static").waitFor({ timeout: 30_000 });
  await expect
    .poll(async () => (await inkBox(view)).right, { timeout: 30_000 })
    .toBeGreaterThan(0);
  return { view, phone };
}

test("a phone shows all of a drawing that is wider than its screen", async ({
  page,
}) => {
  const { view, phone } = await openOnPhone(page, 300, 1000);
  await expect.poll(async () => (await inkBox(view)).left).toBeGreaterThan(10);
  const shown = await inkBox(view);
  expect(shown.right).toBeLessThan(380);
  // It fills the width.
  expect(shown.right - shown.left).toBeGreaterThan(330);

  // The editor frames its copy by the same rule, on its narrower map.
  await view.getByRole("link", { name: "Open in Atlasdraw" }).tap();
  const plate = view.getByTestId("collar-plate");
  await expect(plate).toBeVisible({ timeout: 60_000 });
  await expect(async () => {
    const { width } = (await plate.boundingBox())!;
    const { left, right } = await inkBox(view);
    expect(right - left).toBeGreaterThan(width - 60);
    expect(right - left).toBeLessThan(width - 20);
  }).toPass({ timeout: 60_000 });
  await view.screenshot({ path: test.info().outputPath("editor.png") });
  await phone.close();
});

test("one finger moves a shared map", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "touch needs CDP");
  const { view, phone } = await openOnPhone(page, 600, 700);
  const before = await inkBox(view);
  const cdp = await phone.newCDPSession(view);
  const send = (type: string, x?: number) =>
    cdp.send("Input.dispatchTouchEvent", {
      type: type as "touchStart",
      touchPoints: x === undefined ? [] : [{ x, y: 600, id: 1 }],
    });
  await send("touchStart", 300);
  for (let x = 290; x >= 200; x -= 10) {
    await send("touchMove", x);
  }
  await send("touchEnd");
  await expect
    .poll(async () => before.left - (await inkBox(view)).left)
    .toBeGreaterThan(50);
  await phone.close();
});

/** The middle of the pin farthest east, in page pixels. */
async function eastDot(page: Page) {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      ".excalidraw canvas.static",
    )!;
    const { width, height } = canvas;
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
    const rect = canvas.getBoundingClientRect();
    const scale = rect.width / width;
    const column = (x: number) => {
      const ys = [];
      for (let y = 0; y < height; y++) {
        if (data[(y * width + x) * 4 + 3] > 0) {
          ys.push(y);
        }
      }
      return ys;
    };
    let right = width - 1;
    while (right >= 0 && column(right).length === 0) {
      right--;
    }
    if (right < 0) {
      return null;
    }
    let left = right;
    while (left > 0 && column(left - 1).length > 0) {
      left--;
    }
    const middle = Math.round((left + right) / 2);
    const ys = column(middle);
    return {
      x: rect.left + middle * scale,
      y: rect.top + ((ys[0] + ys[ys.length - 1]) / 2) * scale,
    };
  });
}

/** Drop a pin with a title in the editor. */
async function dropPin(page: Page, x: number, y: number, title: string) {
  await page.getByTestId("pin-tool-button").click();
  await page.mouse.click(x, y);
  await page.getByTestId("pin-details-title").fill(title);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("pin-details-dialog")).toHaveCount(0);
}

for (const size of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
]) {
  test(`${size.width}x${size.height}: every pin's title is on the screen, and a tap on it opens the pin`, async ({
    page,
  }) => {
    await openEditor(page);
    await dropPin(page, 420, 420, "Meet here 10:00");
    await dropPin(page, 700, 500, "Lunch");
    await dropPin(page, 900, 380, "Parking");
    const url = await shareLink(page);
    const phone = await page
      .context()
      .browser()!
      .newContext({ viewport: size, hasTouch: true, isMobile: true });
    const view = await phone.newPage();
    await view.goto(url);
    await view
      .locator(".excalidraw canvas.static")
      .waitFor({ timeout: 60_000 });
    const parking = view.getByTestId("feature-popup").getByText("Parking");
    // The title is drawn when its font has come: tap until it answers.
    await expect(async () => {
      const dot = (await eastDot(view))!;
      // "Parking" is 58 px wide and starts 11 px from the middle of its dot.
      expect(dot.x + 11 + 58).toBeLessThan(size.width);
      await view.touchscreen.tap(dot.x + 40, dot.y);
      await expect(parking).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 60_000 });
    await view.getByTestId("feature-popup-close").tap();
    await expect(parking).toHaveCount(0);
    await view.screenshot({
      path: test.info().outputPath(`titles-${size.width}.png`),
    });

    // A finger that lands 18 px below the dot means the dot.
    const dot = (await eastDot(view))!;
    await view.touchscreen.tap(dot.x, dot.y + 18);
    await expect(parking).toBeVisible();
    await phone.close();
  });
}
