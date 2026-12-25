/**
 * A text note looks the same while it is typed and after it is finished.
 *
 * The note's font size is in scene units, tens of thousands of them at a
 * city's zoom, and the browser clamps a CSS font at 10000px. Only a real
 * browser clamps, and only its pixels show it, so this compares the ink.
 */

import { expect, test, type Page } from "@playwright/test";

import { openEditor, setTool } from "./helpers/atlas";

const AREA = { x: 300, y: 250, width: 700, height: 160 };
const START = { x: 340, y: 320 };

interface Ink {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Dark pixels: letters on top of each other have fewer. */
  dark: number;
}

/** The box and the amount of dark ink in AREA. */
async function ink(page: Page): Promise<Ink> {
  const png = await page.screenshot({ clip: AREA });
  return page.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    let [left, top, right, bottom, dark] = [Infinity, Infinity, -1, -1, 0];
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] + data[i + 1] + data[i + 2] < 300) {
        const x = (i / 4) % image.width;
        const y = Math.floor(i / 4 / image.width);
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
        dark++;
      }
    }
    return { left, top, width: right - left, height: bottom - top, dark };
  }, `data:image/png;base64,${png.toString("base64")}`);
}

function expectSameInk(typing: Ink, done: Ink) {
  for (const side of ["left", "top", "width", "height"] as const) {
    expect(Math.abs(typing[side] - done[side]), side).toBeLessThanOrEqual(3);
  }
  expect(typing.dark / done.dark).toBeGreaterThan(0.8);
  expect(typing.dark / done.dark).toBeLessThan(1.25);
}

test("a note keeps its size and spacing when it is finished, and a new font size shows at once", async ({
  page,
}) => {
  await openEditor(page);
  // A city's zoom: 20 px of text is about 29,000 scene units.
  await page.evaluate(() =>
    (
      window as unknown as {
        __atlasdraw__: { map: { jumpTo: (o: object) => void } };
      }
    ).__atlasdraw__.map.jumpTo({ center: [77.6, 12.98], zoom: 11.5 }),
  );
  // Only the note's ink: no map under it and no caret in it.
  await page.addStyleTag({
    content:
      ".maplibregl-canvas { visibility: hidden; } textarea { caret-color: transparent; }",
  });
  await setTool(page, "text");
  await page.mouse.click(START.x, START.y);
  const editor = page.locator("textarea.excalidraw-wysiwyg");
  await editor.pressSequentially("Fires near the centre");
  await page.waitForTimeout(300);
  const medium = await ink(page);

  await page.locator("label:has([data-testid=fontSize-veryLarge])").click();
  await page.waitForTimeout(300);
  const large = await ink(page);
  await expect(editor).toBeVisible();
  expect(large.width).toBeGreaterThan(medium.width * 1.5);

  await page.mouse.click(600, 650);
  await expect(editor).toHaveCount(0);
  // The click made the note; one more lets go of it.
  await page.mouse.click(600, 650);
  await page.waitForTimeout(300);
  const done = await ink(page);
  expectSameInk(large, done);

  // A click on the selected note puts the caret where it was pressed.
  await setTool(page, "selection");
  const x = AREA.x + done.left + done.width / 2;
  const y = AREA.y + done.top + done.height / 2;
  await page.mouse.click(x, y);
  await page.waitForTimeout(700); // Two clicks, not a double-click.
  await page.mouse.click(x, y);
  const middle = "Fires near the centre".length / 2;
  await expect
    .poll(() =>
      editor.evaluate(
        (el, at) => Math.abs((el as HTMLTextAreaElement).selectionStart - at),
        middle,
      ),
    )
    .toBeLessThan(3);
});
