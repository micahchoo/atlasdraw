/**
 * A map link pasted into a tab that already shows Atlasdraw. Only the hash of
 * the address changes, so the browser does not load the page again by itself.
 */

import { test, expect, type Browser, type Page } from "@playwright/test";

import {
  drawRectangle,
  openEditor,
  setTool,
  shareLink,
  type AtlasdrawHook,
  type Box,
} from "./helpers/atlas";

const WIDE = { x0: 460, y0: 340, x1: 820, y1: 440 };
const TALL = { x0: 590, y0: 240, x1: 690, y1: 600 };

/** The hash of a link to a map with one box, made in a browser of its own. */
async function linkHash(browser: Browser, box: Box): Promise<string> {
  const author = await browser.newPage();
  await openEditor(author);
  await drawRectangle(author, box);
  await setTool(author, "selection");
  const url = await shareLink(author);
  await author.context().close();
  return new URL(url).hash.slice(1);
}

/** The shape of the drawing on the screen: which of the two maps is open. */
const drawing = (page: Page) =>
  page.evaluate(paintedShape).catch((err: Error) => {
    // The page went away under the question: ask the next one.
    if (/context was destroyed|navigat/i.test(err.message)) {
      return "loading";
    }
    throw err;
  });

function paintedShape(): string {
  const canvas = document.querySelector<HTMLCanvasElement>(
    "canvas.excalidraw__canvas.static",
  );
  const ctx = canvas?.getContext("2d");
  if (!canvas?.width || !canvas.height || !ctx) {
    return "none";
  }
  const { width, height } = canvas;
  const { data } = ctx.getImageData(0, 0, width, height);
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 0) {
      xs.push(((i - 3) / 4) % width);
      ys.push(Math.floor((i - 3) / 4 / width));
    }
  }
  if (xs.length === 0) {
    return "none";
  }
  const span = (of: number[]) =>
    of.reduce((a, b) => Math.max(a, b)) - of.reduce((a, b) => Math.min(a, b));
  return span(xs) > span(ys) ? "wide" : "tall";
}

const expectDrawing = (page: Page, shape: "wide" | "tall") =>
  expect.poll(() => drawing(page), { timeout: 20_000 }).toBe(shape);

/** Count the page's loads from now on. */
function countLoads(page: Page): () => number {
  let loads = 0;
  page.on("domcontentloaded", () => loads++);
  return () => loads;
}

for (const path of ["/m", "/embed"]) {
  test(`${path}: a second link shows its map, and Back and Forward follow`, async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    const wide = `${path}#${await linkHash(browser, WIDE)}`;
    const tall = `${path}#${await linkHash(browser, TALL)}`;
    await page.goto(wide);
    await expectDrawing(page, "wide");
    const loads = countLoads(page);

    await page.goto(tall);
    await expectDrawing(page, "tall");
    await page.goBack();
    await expectDrawing(page, "wide");
    await page.goForward();
    await expectDrawing(page, "tall");
    expect(loads(), "one load for each link").toBe(3);

    // A hash that names no map changes nothing.
    await page.goto(`${path}#notes`);
    await page.waitForTimeout(1000);
    expect(await drawing(page)).toBe("tall");
    expect(loads()).toBe(3);
  });
}

test("the editor opens a copy, and keeps the edit made just before", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const tall = await linkHash(browser, TALL);
  const shapes = () =>
    page.evaluate(
      () =>
        (
          window as unknown as { __atlasdraw__?: AtlasdrawHook }
        ).__atlasdraw__?.excalidrawAPI.getSceneElements().length,
    );
  await openEditor(page);
  const loads = countLoads(page);
  await drawRectangle(page, { x0: 300, y0: 300, x1: 420, y1: 400 });
  await drawRectangle(page, { x0: 500, y0: 300, x1: 620, y1: 400 });

  await page.goto(`/#open:${tall}`);
  await expect(page.getByText('Opened a copy of "Untitled map"')).toBeVisible({
    timeout: 20_000,
  });
  await expectDrawing(page, "tall");
  expect(await shapes()).toBe(1);
  // The app takes the link out of the address once the copy is stored; that
  // is no reason to load.
  await expect.poll(() => new URL(page.url()).hash).toBe("");
  await page.waitForTimeout(1000);
  expect(loads()).toBe(1);

  await page.getByTestId("main-menu-trigger").click();
  await page.getByTestId("main-menu-my-maps").click();
  const maps = page.getByRole("dialog", { name: "My maps" });
  await expect(maps.getByTestId("my-maps-row")).toHaveCount(2);
  await maps
    .getByRole("button", { name: "Open Untitled map", exact: true })
    .click();
  await expect.poll(shapes).toBe(2);
});
