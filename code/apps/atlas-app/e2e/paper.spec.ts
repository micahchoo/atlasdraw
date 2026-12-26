/**
 * The map on paper and in a file: the picture has the colors of the screen,
 * Ctrl+P opens the PDF, and a print of the shared page is the map, its pins
 * and their notes, with no buttons.
 *
 * A browser shows each of these and jsdom cannot: the colors are real pixels,
 * and the print is the page's own print style over a copy of the canvases.
 */

import { readFileSync } from "fs";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { openEditor, shareLink, type AtlasdrawHook } from "./helpers/atlas";

const MOD = process.platform === "darwin" ? "Meta" : "Control";

async function dropPin(
  page: Page,
  at: { x: number; y: number },
  title: string,
  note: string,
) {
  await page.getByTestId("pin-tool-button").click();
  await page.mouse.click(at.x, at.y);
  await page.getByTestId("pin-details-title").fill(title);
  await page.getByTestId("pin-details-description").fill(note);
  await page.getByTestId("pin-details-save").click();
  await expect(page.getByTestId("pin-details-dialog")).toHaveCount(0);
}

/**
 * Wait for the tiles and the fade of the labels. A map that is already idle
 * does not say so again, so ask it for one more frame.
 */
function mapIsDrawn(page: Page) {
  return page.evaluate(() => {
    const { map } = (window as unknown as { __atlasdraw__: AtlasdrawHook })
      .__atlasdraw__;
    return new Promise<void>((resolve) => {
      map.once("idle", () => resolve());
      map.triggerRepaint();
    });
  });
}

/** The mean color of a part of an image, 0 to 255 for each channel. */
function meanColor(
  page: Page,
  bytes: Buffer,
  part: { x: number; y: number; width: number; height: number },
) {
  return page.evaluate(
    async ({ b64, part }) => {
      const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([raw]));
      const ctx = new OffscreenCanvas(part.width, part.height).getContext(
        "2d",
      )!;
      ctx.drawImage(bitmap, -part.x, -part.y);
      const { data } = ctx.getImageData(0, 0, part.width, part.height);
      const sum = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4) {
        sum.forEach((_, c) => (sum[c] += data[i + c]));
      }
      return sum.map((s) => s / (data.length / 4));
    },
    { b64: bytes.toString("base64"), part },
  );
}

/** How much of a canvas is painted, and how many colors it has. */
function paint(canvas: Locator) {
  return canvas.evaluate((el: HTMLCanvasElement) => {
    const { data } = el
      .getContext("2d")!
      .getImageData(0, 0, el.width, el.height);
    const colors = new Set<number>();
    let painted = 0;
    for (let i = 0; i < data.length; i += 4) {
      painted += data[i + 3] === 255 ? 1 : 0;
      colors.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    }
    return { share: painted / (data.length / 4), colors: colors.size };
  });
}

test("the exported picture has the colors of the screen and the map's name", async ({
  page,
}) => {
  await openEditor(page);
  await page.getByTestId("collar-sheet-name").click();
  await page.keyboard.type("Our day in Kyoto");
  await page.keyboard.press("Enter");

  const map = (await page
    .locator("canvas.maplibregl-canvas")
    .first()
    .boundingBox())!;
  await mapIsDrawn(page);
  const shot = await page.screenshot({ clip: map });
  await page.getByTestId("main-menu-trigger").click();
  await page.getByTestId("main-menu-export").click();
  await page.getByTestId("export-png-pixel-ratio").selectOption("1");
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 45_000 }),
    page.getByTestId("export-dialog-export").click(),
  ]);
  expect(download.suggestedFilename()).toBe("Our day in Kyoto@1x.png");

  // The middle of the map: no control lies over it.
  const part = {
    x: Math.round(map.width / 4),
    y: Math.round(map.height / 4),
    width: Math.round(map.width / 2),
    height: Math.round(map.height / 2),
  };
  const screen = await meanColor(page, shot, part);
  const file = await meanColor(
    page,
    readFileSync((await download.path())!),
    part,
  );
  for (const c of [0, 1, 2]) {
    expect(Math.abs(screen[c] - file[c]), `${screen} / ${file}`).toBeLessThan(
      1.5,
    );
  }
});

test(`${MOD}+P opens Export at the PDF, also from the name field`, async ({
  page,
}) => {
  await openEditor(page);
  await page.keyboard.press(`${MOD}+p`);
  await expect(page.getByTestId("export-pdf-page-size")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("collar-sheet-name").click();
  await page.keyboard.press(`${MOD}+p`);
  await expect(page.getByTestId("export-pdf-page-size")).toBeVisible();
});

test("a print of the shared page is the map, its pins and their notes", async ({
  page,
}) => {
  await openEditor(page);
  await dropPin(page, { x: 560, y: 380 }, "1 Hotel", "Ask for Mrs Ito.");
  await dropPin(page, { x: 760, y: 460 }, "2 Tea house", "Shoes off");
  const url = await shareLink(page);

  const viewer = await page.context().newPage();
  await viewer.goto(url.slice(url.indexOf("/m#")));
  await expect(viewer.locator("canvas.maplibregl-canvas")).toHaveCount(1, {
    timeout: 15_000,
  });
  await viewer.waitForTimeout(1500);
  const head = viewer.getByTestId("viewer-head");
  const paper = viewer.getByTestId("print-page");
  await expect(paper).toHaveCount(0);

  // The browser says that it prints, then lays the page out for paper.
  await viewer.emulateMedia({ media: "print" });
  await viewer.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await expect(paper).toBeVisible();
  await expect(head).toBeHidden();
  await expect(paper.getByRole("heading", { level: 1 })).toHaveText(
    "Untitled map",
  );
  await expect(paper).toContainText("Ask for Mrs Ito.");
  await expect(paper).toContainText("2 Tea house");
  await expect(paper).toContainText("OpenStreetMap");
  const picture = await paint(paper.locator("canvas"));
  expect(picture.share, "the map fills the picture").toBeGreaterThan(0.99);
  expect(picture.colors, "it is a map, not one color").toBeGreaterThan(20);

  await viewer.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await viewer.emulateMedia({ media: "screen" });
  await expect(paper).toHaveCount(0);
  await expect(head).toBeVisible();

  // The browser's own print, on real paper sizes.
  const pdf = await viewer.pdf({ format: "A4" });
  expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
});
