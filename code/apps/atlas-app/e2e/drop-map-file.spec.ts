/**
 * A map file (.atlasdraw) dropped on the map, in a real browser.
 *
 * - It opens, also where the browser gives no file handle.
 * - It asks what Open asks: about unsaved work, and about a newer copy of the
 *   same map in this browser.
 * - Save then writes to the dropped file, also after a reload, and never to
 *   the file that the map had before. The files are real file handles, in the
 *   browser's private folder; only the save dialog and the drag are made here.
 */

import { test, expect, type Page } from "@playwright/test";

import { drawRectangle, openEditor, setTool } from "./helpers/atlas";

/** Save's dialog gives `mine.atlasdraw`; `window.picks` counts the dialogs. */
const fakeSaveDialog = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as {
      picks: number;
      showSaveFilePicker: () => Promise<FileSystemFileHandle>;
    };
    w.picks = 0;
    w.showSaveFilePicker = async () => {
      w.picks += 1;
      const dir = await navigator.storage.getDirectory();
      return dir.getFileHandle("mine.atlasdraw", { create: true });
    };
  });

const picks = (page: Page) =>
  page.evaluate(() => (window as unknown as { picks: number }).picks);

/** A file's bytes as text, to compare; "" when it is not there. */
const contentOf = (page: Page, name: string) =>
  page.evaluate(async (fileName) => {
    const dir = await navigator.storage.getDirectory();
    try {
      const file = await (await dir.getFileHandle(fileName)).getFile();
      return Array.from(new Uint8Array(await file.arrayBuffer())).join();
    } catch {
      return "";
    }
  }, name);

/** Drop `name` with these bytes on the drawing, with a handle or without. */
const drop = (page: Page, name: string, content: string, handle: boolean) =>
  page.evaluate(
    async ({ name, content, handle }) => {
      const bytes = new Uint8Array(content.split(",").map(Number));
      let fileHandle: FileSystemFileHandle | null = null;
      if (handle) {
        const dir = await navigator.storage.getDirectory();
        fileHandle = await dir.getFileHandle(name, { create: true });
        const out = await fileHandle.createWritable();
        await out.write(bytes);
        await out.close();
      }
      Object.assign(DataTransferItem.prototype, {
        getAsFileSystemHandle: async () => fileHandle,
      });
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], name));
      document
        .querySelector("canvas.excalidraw__canvas.interactive")!
        .dispatchEvent(
          new DragEvent("drop", {
            bubbles: true,
            cancelable: true,
            clientX: 600,
            clientY: 400,
            dataTransfer: dt,
          }),
        );
    },
    { name, content, handle },
  );

/**
 * Save, and give the new content of the file it wrote. The file is watched,
 * not the message: the message of the save before can still be on screen.
 */
async function save(page: Page, name: string) {
  const before = await contentOf(page, name);
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => contentOf(page, name)).not.toBe(before);
  return contentOf(page, name);
}

const opened = (page: Page) => page.getByText(/^Opened "/).last();
const question = (page: Page) => page.getByTestId("confirm-dialog");

test("a dropped copy of the open map opens, and Save leaves the map's own file alone", async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "Only Chromium gives a dropped file's handle.",
  );
  await fakeSaveDialog(page);
  await openEditor(page);
  await drawRectangle(page, { x0: 560, y0: 330, x1: 720, y1: 450 });
  await setTool(page, "selection");
  const copy = await save(page, "mine.atlasdraw");

  // Later work, saved to the map's own file; and work that is in no file.
  await page.waitForTimeout(1100);
  await drawRectangle(page, { x0: 400, y0: 200, x1: 480, y1: 260 });
  await setTool(page, "selection");
  const mine = await save(page, "mine.atlasdraw");
  await drawRectangle(page, { x0: 800, y0: 200, x1: 880, y1: 260 });
  await setTool(page, "selection");

  await drop(page, "theirs.atlasdraw", copy, true);
  await expect(question(page)).toContainText("Open another map?");
  await page.getByTestId("confirm-dialog-confirm").click();
  await expect(question(page)).toContainText(
    "A newer copy of this map is in this browser",
  );
  await page.getByTestId("confirm-dialog-confirm").click();
  await expect(opened(page)).toBeVisible();

  // The same map, after a reload: only the browser's storage has the handle.
  await openEditor(page);
  await drawRectangle(page, { x0: 400, y0: 500, x1: 480, y1: 560 });
  await setTool(page, "selection");
  await save(page, "theirs.atlasdraw");

  expect(await contentOf(page, "mine.atlasdraw")).toBe(mine);
  expect(await picks(page)).toBe(0);
});

test("a drop without a file handle opens, and a damaged file says so", async ({
  page,
}) => {
  await fakeSaveDialog(page);
  await openEditor(page);
  const copy = await save(page, "mine.atlasdraw");

  await drop(page, "bad.atlasdraw", "1,2,3", false);
  await expect(page.getByText(/^Couldn't open the file/)).toBeVisible();

  await drop(page, "copy.atlasdraw", copy, false);
  await expect(opened(page)).toBeVisible();
  await expect(page.getByText("Couldn't load invalid file")).toHaveCount(0);

  // Save asks for a file: the map's earlier one is forgotten.
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => picks(page)).toBe(2);
});
