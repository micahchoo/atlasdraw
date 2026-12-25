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
  expect((await inkBox(view)).right).toBeLessThan(380);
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
