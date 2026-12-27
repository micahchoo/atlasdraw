/**
 * What the reader of a shared map has: a key of the colors and the sizes, a
 * way back to what the author drew, their own position, a pin's position to
 * paste in another app, and the units they know. An embed is a part of
 * someone else's page and has none of the buttons.
 */

import { expect, test, type Browser, type Page } from "@playwright/test";

import { drawRectangle, openEditor, setTool, shareLink } from "./helpers/atlas";

const SIZES = [
  { width: 390, height: 844 },
  { width: 1366, height: 768 },
];
const isPhone = ({ height, width }: { height: number; width: number }) =>
  Math.min(height, width) < 600;

async function openLink(browser: Browser, url: string, size = SIZES[0]) {
  const context = await browser.newContext({
    viewport: size,
    hasTouch: isPhone(size),
    isMobile: isPhone(size),
  });
  await context.grantPermissions([
    "geolocation",
    "clipboard-read",
    "clipboard-write",
  ]);
  await context.setGeolocation({ longitude: 10, latitude: 50, accuracy: 15 });
  const view = await context.newPage();
  await view.goto(url);
  await view.locator(".excalidraw canvas.static").waitFor({ timeout: 60_000 });
  return view;
}

const CSV = [
  "name,kind,visitors,lat,lon",
  "School 1,school,120,-1.31,36.71",
  "School 2,school,1900,-1.35,36.80",
  "Library 1,library,800,-1.28,36.75",
  "Clinic 1,clinic,40,-1.30,36.88",
  "School 3,school,900,-1.22,36.86",
].join("\n");

/** A table of places, colored by kind and sized by visitors. */
async function shareTable(page: Page): Promise<string> {
  await openEditor(page);
  await page.evaluate((text) => {
    const data = new DataTransfer();
    data.items.add(new File([text], "places.csv"));
    document.querySelector('[data-testid="map-editor-root"]')!.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: data,
      }),
    );
  }, CSV);
  await page
    .locator('[data-testid^="layer-disclosure-dl:"]')
    .click({ timeout: 30_000 });
  await page.getByTestId("style-tab-categorical").click();
  await page.getByTestId("cat-property").selectOption("kind");
  await page.getByTestId("size-property").selectOption("visitors");
  // A shape nobody named has nothing to say in a key.
  await drawRectangle(page, { x0: 560, y0: 330, x1: 640, y1: 400 });
  await setTool(page, "selection");
  return shareLink(page);
}

test("the shared view explains colors and dot sizes by itself", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(240_000);
  const url = await shareTable(page);
  for (const size of SIZES) {
    const view = await openLink(browser, url, size);
    const key = view.getByTestId("embed-legend");
    await expect(key).toBeVisible({ timeout: 60_000 });
    const name = `${size.width}x${size.height}`;
    if (isPhone(size)) {
      await expect(key.getByRole("listitem").first()).toBeHidden();
      const button = (await key.boundingBox())!;
      expect(button.height).toBeGreaterThanOrEqual(40);
      expect(button.width * button.height).toBeLessThan(5_000);
      await view.waitForTimeout(1500);
      await view.screenshot({ path: info.outputPath(`key-${name}.png`) });
      await key.getByText("Key", { exact: true }).tap();
    }
    for (const word of ["school", "library", "clinic"]) {
      await expect(key.getByText(word, { exact: true })).toBeVisible();
    }
    await expect(view.getByTestId("legend-size")).toHaveText(
      "Dot size: visitors40–1,900",
    );
    await expect(key).not.toContainText("Rectangle");
    await view.waitForTimeout(1500);
    await view.screenshot({ path: info.outputPath(`key-open-${name}.png`) });
    await view.context().close();
  }
});

async function sharePins(page: Page): Promise<string> {
  await openEditor(page);
  for (const [x, y, title] of [
    [520, 420, "Hotel"],
    [700, 500, "Lunch"],
  ] as const) {
    await page.getByTestId("pin-tool-button").click();
    await page.mouse.click(x, y);
    await page.getByTestId("pin-details-title").fill(title);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("pin-details-dialog")).toHaveCount(0);
  }
  return shareLink(page);
}

/** The middle of the pin farthest west, in page pixels. */
const westDot = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      ".excalidraw canvas.static",
    )!;
    const { width, height } = canvas;
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
    const rect = canvas.getBoundingClientRect();
    const scale = rect.width / width;
    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) {
        if (data[(y * width + x) * 4 + 3] > 0) {
          return { x: rect.left + x * scale, y: rect.top + y * scale };
        }
      }
    }
    return null;
  });

for (const size of SIZES) {
  test(`${size.width}x${size.height}: the reader finds the way back, and their own place`, async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(120_000);
    const view = await openLink(browser, await sharePins(page), size);
    await expect.poll(() => westDot(view), { timeout: 30_000 }).not.toBeNull();
    const first = await westDot(view);
    const back = view.getByRole("button", { name: "Show the whole map" });
    await expect(back).toHaveCount(0);

    // Away with the mouse, as far as the screen is wide.
    const middle = size.height / 2;
    await view.mouse.move(size.width - 50, middle);
    await view.mouse.down();
    await view.mouse.move(40, middle, { steps: 10 });
    await view.mouse.up();
    await expect(back).toBeVisible();
    await expect(view.getByText("Scroll back to content")).toBeHidden();
    await view.screenshot({ path: info.outputPath("away.png") });
    const box = (await back.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(40);
    await back.click();
    await expect(back).toHaveCount(0);
    await expect
      .poll(async () => Math.abs((await westDot(view))!.x - first!.x))
      .toBeLessThan(2);

    await view.getByRole("button", { name: "Show where I am" }).click();
    const mark = view.getByTestId("place-mark");
    await expect(mark).toContainText("You are here");
    await expect(mark.getByRole("button")).toHaveCount(1);
    // Their place is away from the map of the author.
    await expect(back).toBeVisible({ timeout: 30_000 });
    await view.waitForTimeout(1000);
    await view.screenshot({ path: info.outputPath("here.png") });
    await view.keyboard.press("Escape");
    await expect(mark).toHaveCount(0);
    await back.click();
    await expect(back).toHaveCount(0);
    await view.context().close();
  });
}

/** Each place on the screen where the mark is, frame by frame, from now on. */
async function watchMark(view: Page): Promise<() => Promise<string[]>> {
  const seen = await view.evaluateHandle(() => {
    const places = new Set<string>();
    const look = () => {
      const mark = document.querySelector<HTMLElement>(
        '[data-testid="place-mark"]',
      );
      if (mark) {
        const { left, top } = mark.style;
        places.add(`${parseInt(left, 10)},${parseInt(top, 10)}`);
      }
      requestAnimationFrame(look);
    };
    look();
    return places;
  });
  return () => seen.evaluate((places) => [...places]);
}

test("the reader's place: a far one is there at once, a near one is a glide", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const view = await openLink(browser, await sharePins(page), SIZES[1]);
  const here = view.getByRole("button", { name: "Show where I am" });
  const back = view.getByRole("button", { name: "Show the whole map" });

  const farPlaces = await watchMark(view);
  await here.click();
  await expect(back).toBeVisible({ timeout: 30_000 });
  expect(await farPlaces()).toHaveLength(1);
  const [arrived] = await farPlaces();

  // A little away, with the place still on the screen.
  await view.mouse.move(900, 600);
  await view.mouse.down();
  await view.mouse.move(700, 500, { steps: 5 });
  await view.mouse.up();
  await expect.poll(async () => (await farPlaces()).length).toBeGreaterThan(1);
  await view.waitForTimeout(1000);
  const nearPlaces = await watchMark(view);
  expect(await nearPlaces()).not.toContain(arrived);
  await here.click();
  await expect.poll(nearPlaces, { timeout: 30_000 }).toContain(arrived);
  // A jump has two: before it and after it.
  expect((await nearPlaces()).length).toBeGreaterThan(2);
  await view.context().close();
});

test("a pin's card copies the position, and the scale changes its units for good", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(120_000);
  const view = await openLink(browser, await sharePins(page));
  const copy = view.getByRole("button", { name: "Copy position" });
  await expect(async () => {
    const dot = (await westDot(view))!;
    await view.touchscreen.tap(dot.x + 4, dot.y);
    await expect(copy).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 60_000 });
  await view.screenshot({ path: info.outputPath("card.png") });
  await copy.tap();
  await expect(view.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await view.evaluate(() => navigator.clipboard.readText())).toMatch(
    /^-?\d+\.\d{4}, -?\d+\.\d{4}$/,
  );
  await view.getByTestId("feature-popup-close").tap();

  const scale = view.getByTestId("scale-bar");
  await expect(scale).toHaveText(/ (ft|mi)$/);
  await scale.tap();
  await expect(scale).toHaveText(/ (m|km)$/);
  await view.reload();
  await expect(scale).toHaveText(/ (m|km)$/, { timeout: 60_000 });
  await view.context().close();
});

test("an embed has no buttons over its map", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const url = (await shareTable(page)).replace("/m#", "/embed#");
  const view = await openLink(browser, url);
  await expect(view.getByTestId("scale-bar")).toBeVisible();
  await view.waitForTimeout(1500);
  await expect(view.getByRole("button")).toHaveCount(0);
  await expect(view.getByTestId("embed-legend")).toHaveCount(0);
  await view.context().close();
});
