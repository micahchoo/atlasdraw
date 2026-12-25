/**
 * Pins and notes that every reader can read: a pin is a dot of one size at
 * every zoom and always has its name, and a note too small to read is a label.
 *
 * The unit tests hold the gestures (atlasMapMarks.test.tsx) and what the map
 * is asked to draw (pinPlaces.test.ts). Only a browser shows what the map
 * then places, and that the drawing and the map leave no word out or double.
 */

import { expect, test, type Page } from "@playwright/test";

import { openEditor, setTool, shareLink } from "./helpers/atlas";

interface Hook {
  map: {
    getContainer(): HTMLElement;
    getZoom(): number;
    easeTo(o: { zoom: number; around: unknown; duration: 0 }): void;
    project(at: [number, number]): { x: number; y: number };
    unproject(at: [number, number]): { lng: number; lat: number };
    getLayer(id: string): unknown;
    queryRenderedFeatures(
      at: unknown,
      o?: { layers: string[] },
    ): { properties: { title: string } }[];
  };
  excalidrawAPI: {
    getSceneElements(): {
      id: string;
      type: string;
      x: number;
      y: number;
      width: number;
      height: number;
    }[];
    getAppState(): { selectedElementIds: Record<string, boolean> };
  };
  frame(): unknown;
  toLngLat(
    f: unknown,
    p: { x: number; y: number },
  ): { lng: number; lat: number };
}

const TITLES = "atlasdraw:pins:title";
const NOTES = "atlasdraw:pins:note";

/** The words the map shows in one of its layers. */
const shown = (page: Page, layer: string) =>
  page.evaluate((id) => {
    const { map } = (window as unknown as { __atlasdraw__: Hook })
      .__atlasdraw__;
    const words = map.getLayer(id)
      ? map
          .queryRenderedFeatures(undefined, { layers: [id] })
          .map((f) => f.properties.title)
      : [];
    return [...new Set(words)].sort();
  }, layer);

/** The width, height and middle of the ink of the drawing, in page px. */
const ink = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      ".excalidraw canvas.static",
    )!;
    const { width, height } = canvas;
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
    const rect = canvas.getBoundingClientRect();
    const scale = rect.width / width;
    let [x0, y0, x1, y1] = [width, height, -1, -1];
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 0) {
        const p = (i - 3) / 4;
        x0 = Math.min(x0, p % width);
        x1 = Math.max(x1, p % width);
        y0 = Math.min(y0, Math.floor(p / width));
        y1 = Math.max(y1, Math.floor(p / width));
      }
    }
    return x1 < 0
      ? null
      : {
          width: (x1 - x0 + 1) * scale,
          height: (y1 - y0 + 1) * scale,
          x: rect.left + ((x0 + x1 + 1) / 2) * scale,
          y: rect.top + ((y0 + y1 + 1) / 2) * scale,
        };
  });

/** Where the first element of the drawing is, in page px. */
const middleOf = (page: Page) =>
  page.evaluate(() => {
    const { map, excalidrawAPI, frame, toLngLat } = (
      window as unknown as { __atlasdraw__: Hook }
    ).__atlasdraw__;
    const [el] = excalidrawAPI.getSceneElements();
    const { lng, lat } = toLngLat(frame(), {
      x: el.x + el.width / 2,
      y: el.y + el.height / 2,
    });
    const plate = map.getContainer().getBoundingClientRect();
    const { x, y } = map.project([lng, lat]);
    return { x: plate.left + x, y: plate.top + y };
  });

/** Zoom by `by` levels about a point of the page. */
const zoomAbout = (page: Page, by: number, x: number, y: number) =>
  page.evaluate(
    ([dz, px, py]) => {
      const { map } = (window as unknown as { __atlasdraw__: Hook })
        .__atlasdraw__;
      const plate = map.getContainer().getBoundingClientRect();
      const around = map.unproject([px - plate.left, py - plate.top]);
      map.easeTo({ zoom: map.getZoom() + dz, around, duration: 0 });
    },
    [by, x, y],
  );

async function dropPin(page: Page, x: number, y: number, title: string) {
  await page.getByTestId("pin-tool-button").click();
  await page.mouse.click(x, y);
  await page.getByTestId("pin-details-title").fill(title);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("pin-details-dialog")).toHaveCount(0);
}

async function writeNote(page: Page, x: number, y: number, text: string) {
  await setTool(page, "text");
  await page.mouse.click(x, y);
  await page.keyboard.type(text);
  await page.keyboard.press("Escape");
  await setTool(page, "selection");
  await page.mouse.click(1100, 700);
}

/** Open the link as the friend on a phone. */
async function onPhone(page: Page) {
  const url = await shareLink(page);
  const phone = await page
    .context()
    .browser()!
    .newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
  const view = await phone.newPage();
  await view.goto(url);
  await view.locator(".excalidraw canvas.static").waitFor({ timeout: 60_000 });
  return { view, phone };
}

const picture = (name: string) => ({
  path: test.info().outputPath(`${name}.png`),
});

test("a pin is a dot of one size at every zoom, and a drag on it when selected moves it", async ({
  page,
}) => {
  await openEditor(page);
  await dropPin(page, 640, 400, "Park here");
  await setTool(page, "selection");
  await page.mouse.click(1100, 700);
  for (const by of [0, -3, 7]) {
    const { x, y } = await middleOf(page);
    await zoomAbout(page, by, x, y);
    await expect.poll(async () => (await ink(page))?.width).toBeCloseTo(16, -1);
    const { width, height } = (await ink(page))!;
    expect(width).toBeLessThanOrEqual(18);
    expect(height).toBeLessThanOrEqual(18);
  }
  await page.screenshot(picture("near"));

  const at = (await ink(page))!;
  await page.mouse.click(at.x, at.y);
  await page.screenshot(picture("selected"));
  // From the corner of its selection, where the handles were.
  await page.mouse.move(at.x - 9, at.y - 9);
  await page.mouse.down();
  await page.mouse.move(at.x + 40, at.y + 30, { steps: 5 });
  await page.mouse.move(at.x + 91, at.y + 71, { steps: 5 });
  await page.mouse.up();
  const moved = (await ink(page))!;
  expect(moved.width).toBeLessThanOrEqual(18);
  expect(moved.x - at.x).toBeCloseTo(100, -1);
  expect(moved.y - at.y).toBeCloseTo(80, -1);
});

test("near pins each keep a name on a phone, and no name lies over a dot", async ({
  page,
}) => {
  await openEditor(page);
  const names = [
    ["1 Hotel", 420, 400],
    ["2 Tea house", 600, 480],
    ["3 Night market", 700, 482],
    ["Coffee Yoshida", 716, 484],
    ["BUS STOP Curtatone", 900, 300],
  ] as const;
  for (const [name, x, y] of names) {
    await dropPin(page, x, y, name);
  }
  // As far out as a link to these pins opens on a phone. The middle of the
  // map stays in the middle when the window changes.
  await zoomAbout(page, -1.5, 643, 433);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() => shown(page, TITLES))
    .toEqual(names.map(([name]) => name).sort());
  await page.waitForTimeout(500);
  await page.screenshot(picture("phone"));
  const covered = await page.evaluate((layer) => {
    const { map, excalidrawAPI, frame, toLngLat } = (
      window as unknown as { __atlasdraw__: Hook }
    ).__atlasdraw__;
    return excalidrawAPI.getSceneElements().flatMap((el) => {
      const { lng, lat } = toLngLat(frame(), {
        x: el.x + el.width / 2,
        y: el.y + el.height / 2,
      });
      const { x, y } = map.project([lng, lat]);
      return map
        .queryRenderedFeatures([x, y], { layers: [layer] })
        .map((f) => f.properties.title);
    });
  }, TITLES);
  expect(covered).toEqual([]);
});

test("a note too small to read is a label, on the phone and in the editor, and never both", async ({
  page,
}) => {
  // Too long for a phone's width in letters of a readable size.
  const QUESTION =
    "Which school here has the most visitors on a weekday, and why is that so?";
  await openEditor(page);
  await writeNote(page, 500, 300, QUESTION);
  await expect.poll(async () => (await ink(page))?.width).toBeGreaterThan(200);
  expect(await shown(page, NOTES)).toEqual([]);

  // As far out as the friend's phone shows it.
  const { view, phone } = await onPhone(page);
  await view.waitForTimeout(1000);
  expect(await ink(view)).toBeNull();
  await view.screenshot(picture("phone"));
  await phone.close();
  await page.keyboard.press("Escape");

  await zoomAbout(page, -3, 640, 400);
  await expect.poll(() => shown(page, NOTES)).toEqual([QUESTION]);
  await expect.poll(() => ink(page)).toBeNull();
  await page.waitForTimeout(400);
  await page.screenshot(picture("editor-far"));

  // A click on the label, beside the small text itself, selects the note.
  const id = await page.evaluate(() => {
    const { excalidrawAPI } = (window as unknown as { __atlasdraw__: Hook })
      .__atlasdraw__;
    return excalidrawAPI.getSceneElements()[0].id;
  });
  const at = await middleOf(page);
  await page.mouse.click(at.x + 80, at.y - 8);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const { excalidrawAPI } = (window as unknown as { __atlasdraw__: Hook })
          .__atlasdraw__;
        return Object.keys(excalidrawAPI.getAppState().selectedElementIds);
      }),
    )
    .toEqual([id]);
  await page.screenshot(picture("note-selected"));

  await zoomAbout(page, 3, at.x, at.y);
  await expect.poll(async () => (await ink(page))?.width).toBeGreaterThan(200);
  await expect.poll(() => shown(page, NOTES)).toEqual([]);
});
