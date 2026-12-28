/**
 * Leaving the page right after an edit, in a real browser. A save makes a
 * zip first and the page is gone before it is ready, so the store keeps the
 * map as it is and the next visit saves it (state/persistence.ts#keep).
 * What a kept map may never do is replace newer work.
 */

import { test, expect, type BrowserContext, type Page } from "@playwright/test";

import { drawRectangle, openEditor, type AtlasdrawHook } from "./helpers/atlas";

interface Doc {
  manifest: { id: string; title: string; updatedAt: string };
  scene: {
    type: string;
    customData?: { pin?: { title?: string; description?: string } };
  }[];
  files: ReadonlyMap<string, unknown>;
}
interface Store {
  list(): Promise<{ id: string; title: string }[]>;
  read(id: string): Promise<Doc | null>;
  keep(doc: Doc): void;
}
type Hook = AtlasdrawHook & {
  session: {
    persistence: { getState: () => { persistenceStore: Store } };
    store: { getState: () => { doc: { id: string } } };
  };
  isDirty: () => boolean;
};
type HookWindow = { __atlasdraw__: Hook };

/** The three boxes a test draws, apart from each other. */
const BOXES = [0, 1, 2].map((i) => ({
  x0: 300 + i * 200,
  y0: 300,
  x1: 420 + i * 200,
  y1: 400,
}));

const saved = (page: Page) =>
  expect
    .poll(
      () =>
        page.evaluate(() =>
          (window as unknown as HookWindow).__atlasdraw__.isDirty(),
        ),
      { timeout: 15_000 },
    )
    .toBe(false);

/** The number of shapes in the open map, once it is open. */
const expectShapes = (page: Page, count: number) =>
  expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as HookWindow
          ).__atlasdraw__.excalidrawAPI.getSceneElements().length,
      ),
    )
    .toBe(count);

/** My maps, as title and number of shapes, in the order of the titles. */
const myMaps = (page: Page) =>
  page.evaluate(async () => {
    const store = (
      window as unknown as HookWindow
    ).__atlasdraw__.session.persistence.getState().persistenceStore;
    const rows: string[] = [];
    for (const { id, title } of await store.list()) {
      rows.push(`${title}: ${(await store.read(id))?.scene.length}`);
    }
    return rows.sort();
  });

/** The keys of the kept maps in the browser's database. */
const keptKeys = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open("atlasdraw-autosave");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const keys = open.result
            .transaction("state")
            .objectStore("state")
            .getAllKeys();
          keys.onsuccess = () => {
            open.result.close();
            resolve(
              keys.result.map(String).filter((k) => k.startsWith("pending:")),
            );
          };
        };
      }),
  );

/** Close the tab as a person does: its leave handlers run. */
async function closeTab(page: Page): Promise<void> {
  const closed = page.waitForEvent("close");
  await page.close({ runBeforeUnload: true });
  await closed;
}

async function newTab(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await openEditor(page);
  return page;
}

test("the last edit before a reload is kept, and My maps has no extra map", async ({
  page,
}) => {
  await openEditor(page);
  await drawRectangle(page, BOXES[0]);
  await saved(page);
  await drawRectangle(page, BOXES[1]);
  await page.reload();

  await openEditor(page);
  await expectShapes(page, 2);
  expect(await myMaps(page)).toEqual(["Untitled map: 2"]);
  expect(await keptKeys(page)).toEqual([]);
});

test("the browser drops the database write of the page that goes away: the drawing is there", async ({
  page,
  context,
}) => {
  // What a slow computer does now and then. Only the write on leave commits.
  await context.addInitScript(() => {
    IDBTransaction.prototype.commit = function () {
      this.abort();
    };
  });
  await openEditor(page);
  await drawRectangle(page, BOXES[0]);
  await closeTab(page);

  const next = await newTab(context);
  await expectShapes(next, 1);
  expect(await myMaps(next)).toEqual(["Untitled map: 1"]);
  expect(await keptKeys(next)).toEqual([]);
});

test("the same, for a map with a photo: the drawing and the photo are there", async ({
  page,
  context,
}) => {
  await openEditor(page);
  await dropPin(page);
  await page.getByTestId("pin-details-photo-input").setInputFiles({
    name: "gate.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
  await expect(page.getByTestId("pin-details-photo")).toBeVisible();
  await page.getByTestId("pin-details-save").click();
  await saved(page);
  await page.evaluate(() => {
    IDBTransaction.prototype.commit = function () {
      this.abort();
    };
  });
  await drawRectangle(page, BOXES[0]);
  await page.reload();

  await openEditor(page);
  await expectShapes(page, 2);
  expect(await myMaps(page)).toEqual(["Untitled map: 2"]);
  const photos = await page.evaluate(async () => {
    const store = (
      window as unknown as HookWindow
    ).__atlasdraw__.session.persistence.getState().persistenceStore;
    const [{ id }] = await store.list();
    return (await store.read(id))?.files.size;
  });
  expect(photos).toBe(1);
  expect(await keptKeys(page)).toEqual([]);
});

test("two tabs: a stale tab's last edit becomes a copy, and the newer work stays", async ({
  page,
  context,
}) => {
  // A browser without Web Locks: the one way two tabs can edit one map.
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "locks", {
      get: () => undefined,
    });
  });
  await openEditor(page);
  await drawRectangle(page, BOXES[0]);
  await saved(page);

  const other = await newTab(context);
  await expectShapes(other, 1);
  await drawRectangle(other, BOXES[1]);
  await drawRectangle(other, BOXES[2]);
  await saved(other);
  await closeTab(other);

  // The first tab has not seen that, and has one shape of its own to add.
  await page.bringToFront();
  await drawRectangle(page, BOXES[1]);
  await closeTab(page);

  const next = await newTab(context);
  await expectShapes(next, 3);
  expect(await myMaps(next)).toEqual(["Untitled map 2: 2", "Untitled map: 3"]);
  expect(await keptKeys(next)).toEqual([]);
});

/** Drop a pin; the dialog that asks for its words is open. */
async function dropPin(page: Page): Promise<void> {
  await page.getByTestId("pin-tool-button").click();
  await expect(page.getByTestId("atlas-tool-overlay")).toBeVisible();
  await page.mouse.click(700, 500);
  await expect(page.getByTestId("pin-details-title")).toBeFocused();
}

/** The words of each pin in the saved maps. */
const savedPins = (page: Page) =>
  page.evaluate(async () => {
    const store = (
      window as unknown as HookWindow
    ).__atlasdraw__.session.persistence.getState().persistenceStore;
    const pins: unknown[] = [];
    for (const { id } of await store.list()) {
      for (const el of (await store.read(id))?.scene ?? []) {
        if (el.type === "ellipse") {
          pins.push(el.customData?.pin ?? null);
        }
      }
    }
    return pins;
  });

/** Another app or tab covers the page, or the page is back. */
const setHidden = (page: Page, hidden: boolean) =>
  page.evaluate((h) => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => (h ? "hidden" : "visible"),
    });
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  }, hidden);

test("words typed for a new pin are there after the tab was closed before Save", async ({
  page,
  context,
}) => {
  await openEditor(page);
  await dropPin(page);
  await page.keyboard.type("Gate 3");
  await page.getByTestId("pin-details-description").fill("Not gate 2.");
  // A link that Save would refuse does not take the words with it.
  await page.getByTestId("pin-details-link").fill("example");
  await closeTab(page);

  const next = await newTab(context);
  await expectShapes(next, 1);
  expect(await savedPins(next)).toEqual([
    { title: "Gate 3", description: "Not gate 2." },
  ]);
});

test("a pin that is canceled after the page was hidden does not come back", async ({
  page,
}) => {
  await openEditor(page);
  await drawRectangle(page, BOXES[0]);
  await saved(page);
  await dropPin(page);
  await page.keyboard.type("Gate 3");
  await setHidden(page, true);
  await expect.poll(() => savedPins(page)).toEqual([{ title: "Gate 3" }]);
  await setHidden(page, false);

  // The form is still open, with its words, for the person who comes back.
  await expect(page.getByTestId("pin-details-title")).toHaveValue("Gate 3");
  await page.getByTestId("pin-details-cancel").click();
  await expectShapes(page, 1);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expectShapes(page, 1);
  await page.reload();

  await openEditor(page);
  await expectShapes(page, 1);
  expect(await savedPins(page)).toEqual([]);
  expect(await keptKeys(page)).toEqual([]);
});

test("a map name typed right before a reload is kept", async ({ page }) => {
  await openEditor(page);
  await drawRectangle(page, BOXES[0]);
  await saved(page);
  await page.getByTestId("collar-sheet-name").click();
  await page.getByTestId("collar-sheet-name-input").fill("Sunday walk");
  await page.reload();

  await openEditor(page);
  await expectShapes(page, 1);
  await expect(page.getByTestId("collar-sheet-name")).toHaveText("Sunday walk");
  expect(await myMaps(page)).toEqual(["Sunday walk: 1"]);
});
