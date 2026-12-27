/**
 * A browser that cannot store the map, in a real browser: the page says so
 * until the map is stored, tries again by itself, and asks before it closes.
 */

import { test, expect, type Page } from "@playwright/test";

import {
  drawRectangle,
  openEditor,
  setTool,
  shareLink,
  type AtlasdrawHook,
} from "./helpers/atlas";

type FullWindow = { storageIsFull?: boolean };
type HookWindow = { __atlasdraw__: AtlasdrawHook };

const BOX = { x0: 300, y0: 300, x1: 420, y1: 400 };
const OTHER_BOX = { x0: 500, y0: 300, x1: 620, y1: 400 };

/** Every write to IndexedDB fails while `window.storageIsFull` is true. */
const breakableStorage = (page: Page, full = false) =>
  page.addInitScript((startFull) => {
    const w = window as unknown as FullWindow;
    w.storageIsFull = startFull;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (w.storageIsFull) {
        throw new DOMException("no space", "QuotaExceededError");
      }
      return put.apply(this, args);
    };
  }, full);

const setStorageFull = (page: Page, full: boolean) =>
  page.evaluate((f) => {
    (window as unknown as FullWindow).storageIsFull = f;
  }, full);

const shapes = (page: Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as HookWindow
      ).__atlasdraw__.excalidrawAPI.getSceneElements().length,
  );

const warning = (page: Page) =>
  page
    .getByTestId("toast-error")
    .filter({ hasText: "could not save your map" });

const footer = (page: Page) => page.getByTestId("status-bar-saved");

test("a map that could not be saved says so until it is saved, and asks before the tab closes", async ({
  page,
}) => {
  await breakableStorage(page);
  await openEditor(page);
  await drawRectangle(page, BOX);
  await expect(footer(page)).toHaveText("Saved");

  await setStorageFull(page, true);
  await drawRectangle(page, OTHER_BOX);
  await expect(warning(page)).toBeVisible();
  // Longer than any other message stays.
  await page.waitForTimeout(6000);
  await expect(warning(page)).toHaveCount(1);
  await expect(
    warning(page).getByRole("button", { name: "Save as a file" }),
  ).toBeVisible();

  const asked = page.waitForEvent("dialog", { timeout: 10_000 });
  await page.close({ runBeforeUnload: true });
  const question = await asked;
  expect(question.type()).toBe("beforeunload");
  await question.dismiss();

  // There is space again: no edit is needed.
  await setStorageFull(page, false);
  await expect(footer(page)).toHaveText("Saved", { timeout: 30_000 });
  await expect(warning(page)).toHaveCount(0);

  let questions = 0;
  page.on("dialog", (dialog) => {
    questions++;
    void dialog.accept();
  });
  await page.reload();
  await openEditor(page);
  await expect.poll(() => shapes(page)).toBe(2);
  expect(questions).toBe(0);
});

test("a copy of a shared map keeps its link in the address until the copy is saved", async ({
  page,
  browser,
}) => {
  const author = await browser.newPage();
  await openEditor(author);
  await drawRectangle(author, BOX);
  await setTool(author, "selection");
  const hash = new URL(await shareLink(author)).hash.slice(1);
  await author.context().close();

  await breakableStorage(page, true);
  await page.goto(`/#open:${hash}`);
  await expect(warning(page)).toBeVisible({ timeout: 30_000 });
  expect(new URL(page.url()).hash).toBe(`#open:${hash}`);

  await setStorageFull(page, false);
  await expect
    .poll(() => new URL(page.url()).hash, { timeout: 30_000 })
    .toBe("");
  await expect(warning(page)).toHaveCount(0);
  await openEditor(page);
  await expect.poll(() => shapes(page)).toBe(1);
});
