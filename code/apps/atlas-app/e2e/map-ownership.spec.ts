/**
 * Who may write a map (audit2-03 F1, F2), in a real browser:
 *
 * - An older .atlasdraw file of the open map does not overwrite the newer
 *   browser copy. The user is asked, and "Keep both" keeps both.
 * - One tab per map: a second tab that opens the same map is asked, and
 *   "Take over" leaves the first tab read-only.
 * - The question can wait while the first tab is drawn on. The answer shows
 *   the map as it is then, and the first tab's last edit is saved.
 * - A map deleted in one tab does not come back when another tab that has it
 *   open draws on it. That tab asks what to do with the work.
 * - A read-only tab takes no edit: not a name, not a file, not a layer.
 */

import { readFileSync } from "fs";

import { test, expect, type Page } from "@playwright/test";

import {
  drawRectangle,
  openEditor,
  setTool,
  type AtlasdrawHook,
} from "./helpers/atlas";

type Hook = AtlasdrawHook & {
  session: {
    store: { getState: () => { doc: { id: string } } };
    persistence: { getState: () => { readOnly: boolean } };
  };
  isDirty: () => boolean;
};

const docId = (page: Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as { __atlasdraw__: Hook }
      ).__atlasdraw__.session.store.getState().doc.id,
  );
const elementCount = (page: Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as { __atlasdraw__: Hook }
      ).__atlasdraw__.excalidrawAPI.getSceneElements().length,
  );
const readOnly = (page: Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as { __atlasdraw__: Hook }
      ).__atlasdraw__.session.persistence.getState().readOnly,
  );
const saved = async (page: Page) =>
  expect
    .poll(
      () =>
        page.evaluate(() =>
          (
            window as unknown as { __atlasdraw__: Hook }
          ).__atlasdraw__.isDirty(),
        ),
      { timeout: 15_000 },
    )
    .toBe(false);

/** `atOnce`: the file is opened before the autosave of the later edit. */
async function openOlderFile(page: Page, { atOnce = false } = {}) {
  await openEditor(page);
  // No File System Access: Save downloads and Open uses a file input, both
  // of which Playwright can drive.
  await page.evaluate(() => {
    delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker;
  });

  await drawRectangle(page, { x0: 560, y0: 330, x1: 720, y1: 450 });
  await setTool(page, "selection");
  const id = await docId(page);

  // The file, with one rectangle.
  const download = page.waitForEvent("download");
  await page.keyboard.press("ControlOrMeta+s");
  const file = await (await download).path();
  const oldBytes = readFileSync(file!);

  // A later edit: the browser copy is newer, at the latest when Open saves it.
  await page.waitForTimeout(1100);
  if (atOnce) {
    await saved(page);
    await holdAutosave(page);
  }
  await drawRectangle(page, { x0: 400, y0: 200, x1: 480, y1: 260 });
  await setTool(page, "selection");
  if (!atOnce) {
    await saved(page);
  }
  expect(await elementCount(page)).toBe(2);

  // Open the older file.
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("ControlOrMeta+o");
  // The open map is in a file only as it was before the second rectangle.
  await page.getByTestId("confirm-dialog-confirm").click();
  await (
    await chooser
  ).setFiles({
    name: "plan.atlasdraw",
    mimeType: "application/vnd.atlasdraw+zip",
    buffer: oldBytes,
  });

  // The newer copy is in this browser: the user is asked. Keep both.
  await expect(page.getByTestId("confirm-dialog")).toContainText(
    "A newer copy of this map is in this browser",
  );
  await page.getByTestId("confirm-dialog-cancel").click();
  await expect.poll(() => docId(page)).not.toBe(id);
  expect(await elementCount(page)).toBe(1);
  await saved(page);

  // The newer copy is intact in My maps.
  await page.getByTestId("main-menu-trigger").click();
  await page.getByTestId("main-menu-my-maps").click();
  const dialog = page.getByRole("dialog", { name: "My maps" });
  await expect(dialog.getByTestId("my-maps-row")).toHaveCount(2);
  await dialog.locator('[data-testid="my-maps-open"]:not([disabled])').click();
  await expect.poll(() => docId(page)).toBe(id);
  expect(await elementCount(page)).toBe(2);
}

test("an older file of the open map does not overwrite the newer copy", ({
  page,
}) => openOlderFile(page));

test("an older file that is opened right after an edit does not overwrite it", ({
  page,
}) => openOlderFile(page, { atOnce: true }));

test("a second tab on the same map is asked; taking over makes the first tab read-only", async ({
  page,
  context,
}) => {
  await openEditor(page);
  await drawRectangle(page, { x0: 560, y0: 330, x1: 720, y1: 450 });
  await setTool(page, "selection");
  await saved(page);
  const id = await docId(page);

  // A fresh tab opens the map saved last in this browser: the same one.
  const second = await context.newPage();
  await second.goto("/");
  await expect(second.getByTestId("confirm-dialog")).toContainText(
    "This map is open in another tab",
  );
  await second.getByTestId("confirm-dialog-confirm").click();
  expect(await docId(second)).toBe(id);
  await expect.poll(() => readOnly(second)).toBe(false);

  // The first tab lost the map and says so.
  await expect.poll(() => readOnly(page)).toBe(true);
  await expect(page.getByText(/opened in another tab/)).toBeVisible();
});

/** The first tab with one saved rectangle, and a second that asks. */
async function twoTabs(first: Page): Promise<Page> {
  await openEditor(first);
  await drawRectangle(first, { x0: 560, y0: 330, x1: 720, y1: 450 });
  await saved(first);
  const second = await first.context().newPage();
  await second.goto("/");
  await expect(second.getByTestId("confirm-dialog")).toContainText(
    "This map is open in another tab",
  );
  return second;
}

test("taking over shows what the first tab saved while the question waited", async ({
  page,
}) => {
  const second = await twoTabs(page);
  await page.bringToFront();
  await drawRectangle(page, { x0: 400, y0: 200, x1: 480, y1: 260 });
  await drawRectangle(page, { x0: 800, y0: 200, x1: 880, y1: 260 });
  await saved(page);

  await second.bringToFront();
  await second.getByTestId("confirm-dialog-confirm").click();
  await expect.poll(() => elementCount(second)).toBe(3);
  await expect.poll(() => readOnly(second)).toBe(false);

  // It is the newest copy: an edit saves with no question.
  await drawRectangle(second, { x0: 560, y0: 560, x1: 640, y1: 620 });
  expect(await elementCount(second)).toBe(4);
  await saved(second);
  await expect(second.getByTestId("confirm-dialog")).toHaveCount(0);
});

test("opening read-only shows what the first tab saved while the question waited", async ({
  page,
}) => {
  const second = await twoTabs(page);
  await page.bringToFront();
  await drawRectangle(page, { x0: 400, y0: 200, x1: 480, y1: 260 });
  await saved(page);

  await second.bringToFront();
  await second.getByTestId("confirm-dialog-cancel").click();
  await expect.poll(() => elementCount(second)).toBe(2);
  expect(await readOnly(second)).toBe(true);
});

/** From here the autosave's timers (1 s and 5 s) take a minute. */
const holdAutosave = (page: Page) =>
  page.evaluate(() => {
    const real = window.setTimeout.bind(window);
    window.setTimeout = ((run: () => void, ms?: number) =>
      real(run, ms === 1000 || ms === 5000 ? 60_000 : ms)) as never;
  });

test("the edit made just before another tab takes the map over is saved", async ({
  page,
}) => {
  const second = await twoTabs(page);
  // The autosave must still be waiting when the map is taken, on a slow
  // machine too.
  await holdAutosave(page);
  await drawRectangle(page, { x0: 400, y0: 200, x1: 480, y1: 260 });
  await second.getByTestId("confirm-dialog-confirm").click();

  await expect.poll(() => readOnly(page)).toBe(true);
  await saved(page);
  await openEditor(page);
  await expect.poll(() => elementCount(page)).toBe(2);
});

/**
 * The map is open in both tabs and deleted in the second; then the first tab
 * draws on it. Gives the second tab, with My maps open. `hideAtOnce`: the
 * first tab is hidden before its autosave runs.
 */
async function deletedElsewhere(page: Page, { hideAtOnce = false } = {}) {
  const second = await twoTabs(page);
  const id = await docId(page);
  await second.bringToFront();
  await second.getByTestId("confirm-dialog-cancel").click();
  await expect.poll(() => readOnly(second)).toBe(true);
  const openMyMaps = async () => {
    await second.getByTestId("main-menu-trigger").click();
    await second.getByTestId("main-menu-my-maps").click();
  };
  await openMyMaps();
  await second.getByTestId("my-maps-new").click();
  await expect.poll(() => docId(second)).not.toBe(id);
  await openMyMaps();
  await second
    .locator(`[data-map-id="${id}"]`)
    .getByTestId("my-maps-delete")
    .click();
  await second.getByTestId("confirm-dialog-confirm").click();
  await expect(second.getByTestId("my-maps-row")).toHaveCount(1);

  await page.bringToFront();
  if (hideAtOnce) {
    await holdAutosave(page);
  }
  await drawRectangle(page, { x0: 400, y0: 200, x1: 480, y1: 260 });
  if (hideAtOnce) {
    // Playwright cannot hide a tab.
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        value: "hidden",
        configurable: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
  }
  await expect(page.getByTestId("confirm-dialog")).toContainText(
    "This map is not saved in this browser now",
  );
  return { id, second, openMyMaps };
}

/** The ids My maps lists in the second tab, read again. */
async function listed(second: Page, openMyMaps: () => Promise<void>) {
  await second.bringToFront();
  await second.getByTestId("my-maps-close").click();
  await openMyMaps();
  const rows = second.getByTestId("my-maps-row");
  await expect(rows).toHaveCount(2);
  return rows.evaluateAll((all) =>
    all.map((row) => row.getAttribute("data-map-id")),
  );
}

for (const hideAtOnce of [false, true]) {
  test(`a map deleted in another tab is kept only as a new map${
    hideAtOnce ? ", also when the tab is hidden right after the edit" : ""
  }`, async ({ page }) => {
    const { id, second, openMyMaps } = await deletedElsewhere(page, {
      hideAtOnce,
    });

    await page.getByTestId("confirm-dialog-cancel").click();
    await expect.poll(() => docId(page)).not.toBe(id);
    expect(await elementCount(page)).toBe(2);
    await saved(page);

    const ids = await listed(second, openMyMaps);
    expect(ids).toContain(await docId(page));
    expect(ids).not.toContain(id);
  });
}

test("a map deleted in another tab stays deleted, and a blank map opens", async ({
  page,
}) => {
  const { id, second, openMyMaps } = await deletedElsewhere(page);

  await page.getByTestId("confirm-dialog-confirm").click();
  await expect.poll(() => docId(page)).not.toBe(id);
  expect(await elementCount(page)).toBe(0);
  await expect(page.getByTestId("confirm-dialog")).toHaveCount(0);

  expect(await listed(second, openMyMaps)).not.toContain(id);
});

test("the tab that lost the map takes no edit, and can still open another", async ({
  page,
}) => {
  const second = await twoTabs(page);
  await second.getByTestId("confirm-dialog-confirm").click();
  await expect.poll(() => readOnly(page)).toBe(true);
  await page.bringToFront();
  const id = await docId(page);

  await expect(page.getByTestId("collar-sheet-name")).toBeDisabled();

  await page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(
      new File(['{"type":"Point","coordinates":[78,22]}'], "stops.geojson"),
    );
    document.querySelector('[data-testid="map-editor-root"]')!.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      }),
    );
  });
  await expect(page.getByText(/stops\.geojson was not imported/)).toBeVisible();

  await page.getByTestId("sheet-rail-layers").click();
  const panel = page.getByTestId("layer-panel-body");
  await expect(panel).toContainText("This tab is read-only");
  await expect(
    panel.getByRole("button", { name: "Hide Rectangle" }),
  ).toBeDisabled();

  await page.getByTestId("main-menu-trigger").click();
  await expect(page.getByTestId("main-menu-save")).toBeVisible();
  await expect(page.getByTestId("main-menu-import")).toHaveCount(0);
  await expect(page.getByTestId("main-menu-clear")).toHaveCount(0);
  await page.getByTestId("main-menu-my-maps").click();
  await page.getByTestId("my-maps-new").click();
  await expect.poll(() => docId(page)).not.toBe(id);
  expect(await readOnly(page)).toBe(false);
  await expect(page.getByTestId("collar-sheet-name")).toBeEnabled();
});
