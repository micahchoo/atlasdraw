/**
 * One history (R4): the drawing and the document share one undo order, and
 * "unsaved" is the history's position against the last save.
 *
 * A unit test holds each half against a fake. Only a browser shows that the
 * real keys reach the one history through the drawing (`historyHost`), and
 * that opening a map in a real editor is not an edit.
 */

import { test, expect, type Page } from "@playwright/test";

import {
  drawRectangle,
  getRectangle,
  openEditor,
  setTool,
  type AtlasdrawHook,
} from "./helpers/atlas";

type Overlay = {
  id: string;
  kind: string;
  style?: { strokeWidth?: number };
};

type Hook = AtlasdrawHook & {
  isDirty: () => boolean;
  session: {
    store: {
      getState: () => {
        doc: { snapshot: () => { overlays: Overlay[] } };
      };
    };
    persistence: {
      getState: () => { forceSave: () => Promise<void> };
    };
    history: { subscribe: (listener: () => void) => () => void };
  };
  excalidrawAPI: AtlasdrawHook["excalidrawAPI"] & {
    toggleSidebar: (opts: { name: string; tab: string }) => void;
  };
};

const hook = (page: Page) =>
  page.evaluateHandle(
    () => (window as unknown as { __atlasdraw__: Hook }).__atlasdraw__,
  );

const overlays = (page: Page): Promise<Overlay[]> =>
  page.evaluate(() =>
    (window as unknown as { __atlasdraw__: Hook }).__atlasdraw__.session.store
      .getState()
      .doc.snapshot()
      .overlays.map((e) => ({
        id: e.id,
        kind: e.kind,
        style: e.style ? { strokeWidth: e.style.strokeWidth } : undefined,
      })),
  );

const isDirty = (page: Page): Promise<boolean> =>
  page.evaluate(() =>
    (window as unknown as { __atlasdraw__: Hook }).__atlasdraw__.isDirty(),
  );

/**
 * Do `step`; true when the map was dirty at any moment of it. The autosave
 * runs a second after an edit, so on a slow machine a look afterwards can find
 * the map saved again.
 */
async function dirtyDuring(
  page: Page,
  step: () => Promise<void>,
): Promise<boolean> {
  const watch = await page.evaluateHandle(() => {
    const h = (window as unknown as { __atlasdraw__: Hook }).__atlasdraw__;
    const seen = { dirty: false, stop: () => {} };
    seen.stop = h.session.history.subscribe(() => {
      seen.dirty ||= h.isDirty();
    });
    return seen;
  });
  await step();
  return watch.evaluate((seen) => {
    seen.stop();
    return seen.dirty;
  });
}

const shapes = (page: Page): Promise<number> =>
  page.evaluate(
    () =>
      (
        window as unknown as { __atlasdraw__: Hook }
      ).__atlasdraw__.excalidrawAPI.getSceneElements().length,
  );

/** Drop a file on the editor root, the way useDataFileImport listens. */
async function dropFile(page: Page, name: string, text: string) {
  await page.evaluate(
    ({ name, text }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], name));
      document.querySelector('[data-testid="map-editor-root"]')!.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
    },
    { name, text },
  );
}

/**
 * A key the drawing hears. In a text field Ctrl+Z is the field's own undo,
 * so focus goes to the drawing first, as a click on the map would.
 */
async function press(page: Page, key: string) {
  await page.evaluate(() =>
    document.querySelector<HTMLElement>(".excalidraw-container")?.focus(),
  );
  await page.keyboard.press(key);
}

test("import a layer, restyle it, undo twice, redo", async ({ page }) => {
  await openEditor(page);
  const c = await page.evaluate(() =>
    (
      window as unknown as { __atlasdraw__: Hook }
    ).__atlasdraw__.map.getCenter(),
  );
  const ring = [
    [c.lng - 5, c.lat - 5],
    [c.lng + 5, c.lat - 5],
    [c.lng + 5, c.lat + 5],
    [c.lng - 5, c.lat + 5],
    [c.lng - 5, c.lat - 5],
  ];
  await dropFile(
    page,
    "parcels.geojson",
    JSON.stringify({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { name: "Parcel 7" },
          geometry: { type: "Polygon", coordinates: [ring] },
        },
      ],
    }),
  );
  await expect.poll(() => overlays(page)).toHaveLength(1);
  const [{ id, style }] = await overlays(page);
  const width = style?.strokeWidth;

  // Restyle in the Layers panel, as a user does. An import may open it.
  if ((await page.getByTestId("layer-panel-body").count()) === 0) {
    await (
      await hook(page)
    ).evaluate((h) =>
      h.excalidrawAPI.toggleSidebar({ name: "default", tab: "layers" }),
    );
  }
  await page.getByTestId(`layer-disclosure-${id}`).click();
  await page.getByTestId(`layer-width-${id}`).fill("7");
  await expect
    .poll(async () => (await overlays(page))[0]?.style?.strokeWidth)
    .toBe(7);

  await press(page, "Control+z");
  await expect
    .poll(async () => (await overlays(page))[0]?.style?.strokeWidth)
    .toBe(width);

  await press(page, "Control+z");
  await expect.poll(() => overlays(page)).toHaveLength(0);

  await press(page, "Control+Shift+z");
  await expect.poll(() => overlays(page)).toHaveLength(1);
  expect((await overlays(page))[0].id).toBe(id);
});

test("open a map: clean; edit: dirty; save: clean; undo past the save: dirty", async ({
  page,
}) => {
  await openEditor(page);
  await drawRectangle(page, { x0: 560, y0: 300, x1: 700, y1: 380 });
  await setTool(page, "selection");
  await expect.poll(() => isDirty(page), { timeout: 15_000 }).toBe(false);

  // Opening the saved map (a reload) is not an edit.
  await page.reload();
  await page.waitForFunction(
    () =>
      (
        window as unknown as { __atlasdraw__?: Hook }
      ).__atlasdraw__?.excalidrawAPI.getSceneElements().length === 1,
    undefined,
    { timeout: 30_000 },
  );
  await page.waitForTimeout(500);
  expect(await isDirty(page)).toBe(false);

  // An edit.
  const edited = await dirtyDuring(page, async () => {
    await drawRectangle(page, { x0: 560, y0: 450, x1: 700, y1: 530 });
    await setTool(page, "selection");
    expect(await shapes(page)).toBe(2);
  });
  expect(edited).toBe(true);

  // A save.
  await (
    await hook(page)
  ).evaluate((h) => h.session.persistence.getState().forceSave());
  expect(await isDirty(page)).toBe(false);

  // Undo past the save, through the drawing's own key.
  const undone = await dirtyDuring(page, async () => {
    await press(page, "Control+z");
    await expect.poll(() => shapes(page)).toBe(1);
  });
  expect(undone).toBe(true);

  // And redo back to it.
  await press(page, "Control+Shift+z");
  await expect.poll(() => shapes(page)).toBe(2);
  await expect.poll(() => isDirty(page)).toBe(false);
});

test("a move made with the arrow keys is saved, and is there after a reload", async ({
  page,
}) => {
  await openEditor(page);
  await drawRectangle(page, { x0: 560, y0: 300, x1: 700, y1: 380 });
  await setTool(page, "selection");
  await expect.poll(() => isDirty(page), { timeout: 15_000 }).toBe(false);
  const before = (await getRectangle(page))!.x;

  const edited = await dirtyDuring(page, async () => {
    for (let i = 0; i < 10; i += 1) {
      await press(page, "ArrowRight");
    }
  });
  expect(edited).toBe(true);
  const moved = (await getRectangle(page))!.x;
  expect(moved).toBeGreaterThan(before);
  await expect.poll(() => isDirty(page), { timeout: 15_000 }).toBe(false);

  await page.reload();
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (
              window as unknown as { __atlasdraw__?: Hook }
            ).__atlasdraw__?.excalidrawAPI.getSceneElements()[0]?.x,
        ),
      { timeout: 30_000 },
    )
    .toBe(moved);
});

test("Delete after hiding a shape leaves it; one undo shows it again", async ({
  page,
}) => {
  await openEditor(page);
  await drawRectangle(page, { x0: 560, y0: 330, x1: 720, y1: 450 });
  await setTool(page, "selection");
  await (
    await hook(page)
  ).evaluate((h) =>
    h.excalidrawAPI.toggleSidebar({ name: "default", tab: "layers" }),
  );

  // The shape just drawn is selected.
  await page.getByRole("button", { name: "Hide Rectangle" }).click();
  await page.keyboard.press("Delete");
  await expect(
    page.getByRole("button", { name: "Show Rectangle" }),
  ).toHaveCount(1);
  expect(await shapes(page)).toBe(1);

  await page.locator(".excalidraw").first().focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(
    page.getByRole("button", { name: "Hide Rectangle" }),
  ).toHaveCount(1);
  expect(await shapes(page)).toBe(1);
});
