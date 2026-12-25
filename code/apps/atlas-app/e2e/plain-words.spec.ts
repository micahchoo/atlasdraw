/**
 * The words and signs a stranger reads: units that agree, no control that
 * does nothing, no key named on a device without keys, one magnifier, and a
 * palette that finds places. Measured in the browser because each depends on
 * layout, the pointer type or the real drawing editor.
 */

import { expect, test, type Page } from "@playwright/test";

import {
  drawRectangle,
  openEditor,
  readCamera,
  setTool,
  shareLink,
} from "./helpers/atlas";

const RECT = { x0: 560, y0: 330, x1: 720, y1: 450 };
const PHONE = { width: 390, height: 844 };

test("one unit choice drives the shape's size and the scale bar", async ({
  page,
}) => {
  await openEditor(page);
  await drawRectangle(page, RECT);
  await setTool(page, "selection");
  const units = page.getByTestId("measure-units-button");
  const scale = page.getByTestId("status-bar-scalebar");
  // The test browser is en-US.
  await expect(units).toHaveText("ft, mi");
  await expect(scale).toHaveText(/ (ft|mi)$/);
  await units.click();
  await expect(units).toHaveText("m, km");
  await expect(scale).toHaveText(/ (m|km)$/);
});

test.describe("the viewer on a phone", () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test("has no menu and no pencil", async ({ page, browser }) => {
    const author = await browser.newPage();
    await openEditor(author);
    await drawRectangle(author, RECT);
    const url = new URL(await shareLink(author));
    await author.close();

    await page.goto(`/m${url.hash}`);
    await expect(page.locator(".excalidraw canvas").first()).toBeVisible();
    await expect(page.getByTestId("viewer-credit")).toBeVisible();
    // Every button left on the page is the viewer's own link.
    await expect(page.locator(".excalidraw button:visible")).toHaveCount(0);
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test("the footer shows the scale, the saved state in words and the credit", async ({
    page,
  }) => {
    await openEditor(page);
    await expect(page.getByTestId("status-bar-scalebar")).toBeVisible();
    await expect(page.getByTestId("status-bar-saved")).toHaveText("Saved");
    await expect(page.getByTestId("status-bar-coords")).toBeHidden();
    await expect(page.getByTestId("status-bar-zoom")).toBeHidden();
    const foot = page.getByTestId("status-bar");
    expect(
      await foot.evaluate((el) => el.scrollWidth <= el.clientWidth),
      "nothing is cut off",
    ).toBe(true);
  });
});

test.describe("on a narrow phone", () => {
  test.use({
    viewport: { width: 360, height: 640 },
    hasTouch: true,
    isMobile: true,
  });

  test("the footer never cuts off the map credit", async ({ page }) => {
    await openEditor(page);
    // Offline is the fullest footer: scale, credit, "Offline" and "Saved".
    await page.context().setOffline(true);
    await expect(page.getByTestId("status-bar-offline")).toBeVisible();
    const credit = page.getByText(/OpenStreetMap/);
    // The bar's length runs through its whole range in one doubling.
    for (const zoom of [3, 3.25, 3.5, 3.75, 4]) {
      await page.evaluate(
        (z) =>
          (
            window as unknown as {
              __atlasdraw__: { map: { jumpTo: (o: object) => void } };
            }
          ).__atlasdraw__.map.jumpTo({ zoom: z }),
        zoom,
      );
      await page.waitForTimeout(100);
      const lines = await credit.evaluate((el) => {
        const foot = document
          .querySelector('[data-testid="status-bar"]')!
          .getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(el);
        const text = range.getBoundingClientRect();
        // A line box is taller than its letters: 2 px each side is no ink.
        return text.top >= foot.top - 2 && text.bottom <= foot.bottom + 2;
      });
      expect(lines, `zoom ${zoom}`).toBe(true);
    }
  });
});

test.describe("on a tablet", () => {
  test.use({
    viewport: { width: 1024, height: 768 },
    hasTouch: true,
    isMobile: true,
  });

  test("the action search is named, without keys, and a tap opens it", async ({
    page,
  }) => {
    await openEditor(page);
    const search = page.getByTestId("collar-tools").getByRole("button", {
      name: "Search actions",
    });
    await expect(search).toBeVisible();
    await expect(search.locator("kbd")).toBeHidden();
    await search.tap();
    await expect(page.getByTestId("quick-actions-panel")).toBeVisible();
  });
});

const visibleMagnifiers = (page: Page) =>
  page.evaluate(() => {
    const box = (el: Element) => el.getBoundingClientRect().width > 0;
    const place = document.querySelector(
      '[data-testid="geo-search-button"] svg',
    )!;
    return [...document.querySelectorAll("svg")].filter(
      (svg) => box(svg) && svg.innerHTML === place.innerHTML,
    ).length;
  });

test("one magnifier is on the page, and the drawing's text search is a command", async ({
  page,
}) => {
  await openEditor(page);
  await expect(page.getByTestId("sheet-rail-layers")).toBeVisible();
  expect(await visibleMagnifiers(page)).toBe(1);

  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("quick-actions-search").fill("find");
  await page.getByTestId("quick-action-view.find").click();
  await expect(page.locator(".layer-ui__search")).toBeVisible();
});

test("the palette finds a city and goes there, and asks no other host", async ({
  page,
}) => {
  await openEditor(page);
  const elsewhere: string[] = [];
  page.on("request", (r) => {
    const { hostname, protocol } = new URL(r.url());
    // The remote basemap asks for its tiles on every camera move.
    if (
      protocol.startsWith("http") &&
      hostname !== "localhost" &&
      hostname !== "tiles.openfreemap.org"
    ) {
      elsewhere.push(r.url());
    }
  });
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("quick-actions-search").fill("Lisbon");
  await expect(
    page.getByRole("option", { name: "Go to Lisbon" }),
  ).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("quick-actions-panel")).toHaveCount(0);
  await expect
    .poll(async () => Math.round((await readCamera(page)).lng), {
      timeout: 15_000,
    })
    .toBe(-9);
  expect(elsewhere).toEqual([]);
});
