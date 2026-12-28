/**
 * The Layers panel beside the map. The first import opens it. Where the
 * window has room, it takes a column of its own and stays while the user
 * works on the map; the imported places stay on the part of the map that is
 * left. Only a browser lays the panel and the map out.
 */

import { expect, test, type Page } from "@playwright/test";

import {
  drawRectangle,
  openEditor,
  readCamera,
  setTool,
  type AtlasdrawHook,
} from "./helpers/atlas";

type LiveMap = AtlasdrawHook["map"] & {
  queryRenderedFeatures: {
    (o: { layers: string[] }): unknown[];
    (
      box: [[number, number], [number, number]],
      o: { layers: string[] },
    ): unknown[];
  };
};

/** Drop three places, far apart from west to east; returns the layer's id. */
async function importPlaces(page: Page): Promise<string> {
  const { lng, lat } = await readCamera(page);
  await page.evaluate((text) => {
    const dt = new DataTransfer();
    dt.items.add(new File([text], "places.csv"));
    document.querySelector('[data-testid="map-editor-root"]')!.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
      }),
    );
  }, ["name,lat,lng", ...[-1, 0, 1].map((d) => `Place ${d},${lat},${lng + d}`)].join("\n"));
  const row = page.locator('[data-testid^="layer-disclosure-dl:"]');
  return (await row.getAttribute("data-testid", { timeout: 15_000 }))!.replace(
    "layer-disclosure-",
    "",
  );
}

const placesOnMap = (page: Page, id: string) =>
  page.evaluate(
    (layer) =>
      (
        window as unknown as { __atlasdraw__: { map: LiveMap } }
      ).__atlasdraw__.map.queryRenderedFeatures({ layers: [layer] }).length,
    id,
  );

/** The places at the left of the open panel: it hides none of these. */
const placesBesidePanel = (page: Page, id: string) =>
  page.evaluate((layer) => {
    const { map } = (window as unknown as { __atlasdraw__: { map: LiveMap } })
      .__atlasdraw__;
    const canvas = document
      .querySelector(".maplibregl-canvas")!
      .getBoundingClientRect();
    const panel = document.querySelector(".sidebar")!.getBoundingClientRect();
    return map.queryRenderedFeatures(
      [
        [0, 0],
        [panel.left - canvas.left, canvas.height],
      ],
      { layers: [layer] },
    ).length;
  }, id);

const panelButton = (page: Page) => page.getByTestId("sheet-rail-layers");

async function dragMap(page: Page): Promise<void> {
  await page.mouse.move(500, 500);
  await page.mouse.down();
  await page.mouse.move(420, 460, { steps: 6 });
  await page.mouse.up();
}

/** One finger, by the DevTools protocol: `page.touchscreen` can only tap. */
async function swipeMap(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: string, touchPoints: { x: number; y: number }[]) =>
    cdp.send("Input.dispatchTouchEvent", {
      type: type as "touchStart",
      touchPoints,
    });
  await touch("touchStart", [{ x: 500, y: 500 }]);
  for (let step = 1; step <= 8; step++) {
    await touch("touchMove", [{ x: 500 - step * 10, y: 500 - step * 5 }]);
  }
  await touch("touchEnd", []);
  await cdp.detach();
}

test.describe("1280x800", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the open layer stays open while the user works on the map", async ({
    page,
  }) => {
    await openEditor(page);
    const id = await importPlaces(page);
    const row = page.getByTestId(`layer-disclosure-${id}`);
    await row.click();
    await expect(row).toHaveAttribute("aria-expanded", "true");

    await page.mouse.click(400, 600);
    await expect(row).toHaveAttribute("aria-expanded", "true");
    await dragMap(page);
    await expect(row).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(row).toHaveAttribute("aria-expanded", "true");
    await drawRectangle(page, { x0: 300, y0: 300, x1: 400, y1: 380 });
    await expect(row).toHaveAttribute("aria-expanded", "true");
  });
});

test.describe("1366x768", () => {
  test.use({ viewport: { width: 1366, height: 768 } });

  test("the panel that the first import opens hides none of its places", async ({
    page,
  }) => {
    await openEditor(page);
    const id = await importPlaces(page);
    await expect.poll(() => placesOnMap(page, id)).toBe(3);
  });
});

for (const viewport of [
  { width: 1024, height: 768 },
  { width: 1180, height: 820 },
]) {
  test.describe(`a tablet, ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    test("the panel hides no imported place, and the open layer stays open while a finger moves the map", async ({
      page,
    }) => {
      await openEditor(page);
      const id = await importPlaces(page);
      await expect.poll(() => placesBesidePanel(page, id)).toBe(3);
      const row = page.getByTestId(`layer-disclosure-${id}`);
      await row.tap();
      await expect(row).toHaveAttribute("aria-expanded", "true");

      const before = await readCamera(page);
      await swipeMap(page);
      await expect
        .poll(async () => (await readCamera(page)).lng)
        .not.toBeCloseTo(before.lng, 3);
      await expect(row).toHaveAttribute("aria-expanded", "true");
    });

    test("beside the open panel, the size of a new circle does not cover its colors", async ({
      page,
    }) => {
      await openEditor(page);
      await importPlaces(page);
      await setTool(page, "ellipse");
      await page.mouse.move(150, 400);
      await page.mouse.down();
      await page.mouse.move(300, 500, { steps: 5 });
      await page.mouse.up();
      await expect(page.getByTestId("measure-radius")).toBeVisible();
      await expect(page.locator(".sidebar")).toBeVisible();
      const readout = (await page
        .getByTestId("measure-readout")
        .boundingBox())!;
      const colors = (await page.getByTestId("collar-legend").boundingBox())!;
      expect(readout.x + readout.width).toBeLessThanOrEqual(colors.x);
    });
  });
}

test.describe("1010x800", () => {
  test.use({ viewport: { width: 1010, height: 800 } });

  test("with no room for a column, a press on the map closes the panel, and a view that the user chose stays", async ({
    page,
  }) => {
    await openEditor(page);
    await importPlaces(page);
    await expect(panelButton(page)).toHaveAttribute("aria-expanded", "true");

    await dragMap(page);
    await expect(panelButton(page)).toHaveAttribute("aria-expanded", "false");
    await page.mouse.move(500, 400);
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(1000);
    const chosen = await readCamera(page);

    // Now the panel gets a column, long after the import.
    await page.setViewportSize({ width: 1400, height: 800 });
    await panelButton(page).click();
    await expect(panelButton(page)).toHaveAttribute("aria-expanded", "true");
    await page.waitForTimeout(1000);
    const now = await readCamera(page);
    expect(now.zoom).toBeCloseTo(chosen.zoom, 3);
    expect(now.lng).toBeCloseTo(chosen.lng, 3);
    expect(now.lat).toBeCloseTo(chosen.lat, 3);
  });
});
