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
  scene: { type: string }[];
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

test("a first map drawn and left at once is there on the next visit", async ({
  page,
  context,
}) => {
  await openEditor(page);
  await drawRectangle(page, BOXES[0]);
  await closeTab(page);

  const next = await newTab(context);
  await expectShapes(next, 1);
  expect(await myMaps(next)).toEqual(["Untitled map: 1"]);
  expect(await keptKeys(next)).toEqual([]);
});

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

test("a map that is open in another tab is left to that tab", async ({
  page,
  context,
}) => {
  await openEditor(page);
  await drawRectangle(page, BOXES[0]);
  await saved(page);
  // What a hidden tab holds between the leave and its save.
  const id = await page.evaluate(async () => {
    const { session } = (window as unknown as HookWindow).__atlasdraw__;
    const store = session.persistence.getState().persistenceStore;
    const doc = (await store.read(session.store.getState().doc.id))!;
    store.keep({
      ...doc,
      scene: [],
      manifest: { ...doc.manifest, updatedAt: new Date().toISOString() },
    });
    return doc.manifest.id;
  });

  const other = await newTab(context);
  await expect(other.getByTestId("confirm-dialog")).toContainText(
    "This map is open in another tab",
  );
  await expectShapes(other, 1);
  expect(await keptKeys(other)).toEqual([`pending:${id}`]);
});

test("a tab stuck while it saves kept maps: another tab opens the saved map, and keeps what is drawn", async ({
  page,
  context,
}) => {
  await openEditor(page);
  await drawRectangle(page, BOXES[0]);
  await saved(page);
  // A tab that holds the lock for good, and an edit that waits to be saved.
  const stuck = await context.newPage();
  await stuck.goto("/");
  await stuck.evaluate(() => {
    void navigator.locks.request(
      "atlasdraw:settle",
      () => new Promise(() => {}),
    );
  });
  await drawRectangle(page, BOXES[1]);
  await closeTab(page);

  // Drawn and left while the page still waits.
  const waiting = await context.newPage();
  await waiting.goto("/");
  await expect(waiting.locator(".excalidraw canvas").first()).toBeVisible();
  await drawRectangle(waiting, BOXES[0]);
  await closeTab(waiting);
  expect(await keptKeys(stuck)).toHaveLength(2);

  // The limit is 8 s. The map without its last edit, which is still kept.
  const next = await newTab(context);
  await expect
    .poll(() => myMaps(next), { timeout: 15_000 })
    .toEqual(["Untitled map: 1"]);
  await closeTab(next);

  // The stuck tab goes: nothing was lost.
  await stuck.close();
  const last = await newTab(context);
  await expect.poll(() => myMaps(last)).toHaveLength(2);
  expect((await myMaps(last)).map((row) => row.slice(-1)).sort()).toEqual([
    "1",
    "2",
  ]);
  expect(await keptKeys(last)).toEqual([]);
});
