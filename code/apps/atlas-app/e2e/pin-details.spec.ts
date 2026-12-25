/**
 * Pin details in a real editor: a dropped pin asks for its words, a click on
 * a pin shows them with an Edit button, and Ctrl+Z takes an edit back as one
 * step while the pin stays.
 *
 * The unit tests hold the write (state/pinDetails.ts) and the form
 * (PinDetailsDialog) against a fake. Only a browser shows that the edit
 * reaches the drawing's real history through the one undo (historyHost).
 */

import { test, expect, type Page } from "@playwright/test";

import { openEditor, setTool, type AtlasdrawHook } from "./helpers/atlas";

const MOD = process.platform === "darwin" ? "Meta" : "Control";

/** The pins in the scene, with their details. */
async function pins(page: Page) {
  return page.evaluate(() =>
    (
      window as unknown as {
        __atlasdraw__: {
          excalidrawAPI: {
            getSceneElements: () => Array<{
              id: string;
              customData?: { tool?: string; pin?: { title?: string } };
            }>;
          };
        };
      }
    ).__atlasdraw__.excalidrawAPI
      .getSceneElements()
      .filter((e) => e.customData?.tool === "pin")
      .map((e) => ({ id: e.id, title: e.customData?.pin?.title ?? null })),
  );
}

/** Arm the Pin and drop one; its details open. */
async function dropPin(page: Page, x = 640, y = 400) {
  await page.getByTestId("pin-tool-button").click();
  await expect(page.getByTestId("atlas-tool-overlay")).toBeVisible();
  await page.mouse.click(x, y);
  await expect(page.getByTestId("pin-details-title")).toBeFocused();
}

test("a dropped pin asks for its title; Enter saves it, and undo takes the title, then the pin", async ({
  page,
}) => {
  await openEditor(page);
  await dropPin(page);
  // The row with Save covers no field when the dialog has room.
  const photo = await page.getByTestId("pin-details-photo-pick").boundingBox();
  const save = await page.getByTestId("pin-details-save").boundingBox();
  expect(save!.y).toBeGreaterThanOrEqual(photo!.y + photo!.height + 8);
  await page.keyboard.type("Gate 3");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("pin-details-dialog")).toHaveCount(0);
  await expect
    .poll(async () => (await pins(page)).map((p) => p.title))
    .toEqual(["Gate 3"]);

  await page.keyboard.press(`${MOD}+z`);
  await expect
    .poll(async () => (await pins(page)).map((p) => p.title))
    .toEqual([null]);
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(() => pins(page)).toEqual([]);
});

test("Enter with nothing typed keeps the bare pin, and one undo removes it", async ({
  page,
}) => {
  await openEditor(page);
  await dropPin(page);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("pin-details-dialog")).toHaveCount(0);
  await expect
    .poll(async () => (await pins(page)).map((p) => p.title))
    .toEqual([null]);

  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(() => pins(page)).toEqual([]);
});

const cancels: Record<string, (page: Page) => Promise<void>> = {
  Escape: (page) => page.keyboard.press("Escape"),
  Cancel: (page) => page.getByTestId("pin-details-cancel").click(),
};
for (const [name, cancel] of Object.entries(cancels)) {
  test(`${name} on a dropped pin leaves no pin, and undo and redo skip it`, async ({
    page,
  }) => {
    await openEditor(page);
    await dropPin(page, 500, 400);
    await page.keyboard.type("Gate 3");
    await page.keyboard.press("Enter");
    await dropPin(page, 800, 420);
    await page.keyboard.type("no");
    await cancel(page);
    await expect(page.getByTestId("pin-details-dialog")).toHaveCount(0);
    const titles = async () => (await pins(page)).map((p) => p.title);
    await expect.poll(titles).toEqual(["Gate 3"]);

    await page.keyboard.press(`${MOD}+Shift+z`);
    await expect.poll(titles).toEqual(["Gate 3"]);
    await page.keyboard.press(`${MOD}+z`);
    await expect.poll(titles).toEqual([null]);
    await page.keyboard.press(`${MOD}+z`);
    await expect.poll(titles).toEqual([]);
  });
}

/** Where the map draws the title of a pin, in page pixels: its middle. */
async function titlePoint(page: Page, right = 40) {
  return page.evaluate((dx) => {
    const { map } = (
      window as unknown as {
        __atlasdraw__: {
          map: {
            getContainer(): HTMLElement;
            queryRenderedFeatures(
              box: [[number, number], [number, number]],
              o: { layers: string[] },
            ): unknown[];
          };
        };
      }
    ).__atlasdraw__;
    const plate = map.getContainer().getBoundingClientRect();
    const hits = (x: number, y: number) =>
      map.queryRenderedFeatures(
        [
          [x, y],
          [x, y],
        ],
        { layers: ["atlasdraw:pins:title"] },
      ).length > 0;
    const y = 400 - plate.top;
    for (let x = 640 - plate.left; x < 1100 - plate.left; x += 2) {
      if (hits(x, y)) {
        return { x: plate.left + x + dx, y: 400 };
      }
    }
    return null;
  }, right);
}

const pinBox = (page: Page) =>
  page.evaluate(() => {
    const [el] = (
      window as unknown as { __atlasdraw__: AtlasdrawHook }
    ).__atlasdraw__.excalidrawAPI.getSceneElements();
    return [el.x, el.y, el.width, el.height];
  });

test("a double-click on a pin or on its title, and Enter, edit its details and draw nothing", async ({
  page,
}) => {
  await openEditor(page);
  await dropPin(page);
  await page.keyboard.type("Meet here 10:00");
  await page.keyboard.press("Enter");
  await setTool(page, "selection");
  await expect.poll(() => titlePoint(page)).not.toBeNull();
  const before = await pinBox(page);
  const title = page.getByTestId("pin-details-title");
  const count = () =>
    page.evaluate(
      () =>
        (
          window as unknown as { __atlasdraw__: AtlasdrawHook }
        ).__atlasdraw__.excalidrawAPI.getSceneElements().length,
    );

  const onTitle = (await titlePoint(page))!;
  for (const open of [
    () => page.mouse.dblclick(640, 400),
    () => page.mouse.dblclick(onTitle.x, onTitle.y),
    async () => {
      await page.mouse.click(640, 400);
      await page.keyboard.press("Enter");
    },
  ]) {
    await open();
    await expect(title).toBeFocused();
    await expect(title).toHaveValue("Meet here 10:00");
    await page.keyboard.press("Escape");
    await expect(title).toHaveCount(0);
    expect(await pinBox(page)).toEqual(before);
    expect(await count()).toBe(1);
  }
});

test("a click on a pin's title opens the pin", async ({ page }) => {
  await openEditor(page);
  await dropPin(page);
  await page.keyboard.type("Meet here 10:00");
  await page.keyboard.press("Enter");
  await setTool(page, "selection");
  await expect.poll(() => titlePoint(page)).not.toBeNull();
  const at = (await titlePoint(page))!;
  await page.mouse.click(at.x, at.y);
  await expect(page.getByTestId("feature-popup")).toContainText(
    "Meet here 10:00",
  );
});

test("the armed Pin says what to do next", async ({ page }) => {
  await openEditor(page);
  await page.getByTestId("pin-tool-button").click();
  await expect(page.getByTestId("tool-options-bar")).toContainText(
    "Click the map to place a pin",
  );
});

for (const tool of ["selection", "hand"]) {
  test(`${tool} tool: a click on a pin shows its words, and Edit changes them`, async ({
    page,
  }) => {
    await openEditor(page);
    await dropPin(page);
    await page.keyboard.type("Gate 3");
    await page.keyboard.press("Enter");

    await setTool(page, tool);
    await page.mouse.click(640, 400);
    const popup = page.getByTestId("feature-popup");
    await expect(popup).toContainText("Gate 3");

    await popup.getByRole("button", { name: "Edit" }).click();
    await expect(popup).toHaveCount(0);
    const title = page.getByTestId("pin-details-title");
    await expect(title).toBeFocused();
    await expect(title).toHaveValue("Gate 3");
    await title.fill("Gate 4");
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => (await pins(page)).map((p) => p.title))
      .toEqual(["Gate 4"]);

    // The keys are the drawing's again, though the Edit button is gone.
    await page.keyboard.press(`${MOD}+z`);
    await expect
      .poll(async () => (await pins(page)).map((p) => p.title))
      .toEqual(["Gate 3"]);
  });
}

test("a pin's popup goes when the pin moves, and leaves the plate with its place", async ({
  page,
}) => {
  await openEditor(page);
  await dropPin(page);
  await page.keyboard.press("Enter");
  await setTool(page, "selection");
  const popup = page.getByTestId("feature-popup");
  const panBy = (x: number) =>
    page.evaluate(
      (dx) =>
        (
          window as unknown as { __atlasdraw__: AtlasdrawHook }
        ).__atlasdraw__.map.panBy([dx, 0], { duration: 0 }),
      x,
    );
  await page.mouse.click(640, 400);
  await expect(popup).toBeInViewport();

  await panBy(2000);
  await expect(popup).not.toBeInViewport();
  await panBy(-2000);
  await expect(popup).toBeInViewport();

  await page.keyboard.press("ArrowRight");
  await expect(popup).toHaveCount(0);
});

test("a clicked pin is still selected: Delete removes it, and its words go", async ({
  page,
}) => {
  await openEditor(page);
  await dropPin(page);
  await page.keyboard.press("Enter");
  await setTool(page, "selection");
  await page.mouse.click(640, 400);
  await page.keyboard.press("Delete");
  await expect.poll(() => pins(page)).toEqual([]);
  await expect(page.getByTestId("feature-popup")).toHaveCount(0);
});

test("Delete removes a clicked pin after its popup is closed", async ({
  page,
}) => {
  await openEditor(page);
  await dropPin(page);
  await page.keyboard.press("Enter");
  await setTool(page, "selection");
  await page.mouse.click(640, 400);
  await page.getByTestId("feature-popup-close").click();
  await page.keyboard.press("Delete");
  await expect.poll(() => pins(page)).toEqual([]);
});

test("edit a pin's details from the palette; undo takes the edit back", async ({
  page,
}) => {
  await openEditor(page);

  await dropPin(page);
  await page.keyboard.press("Enter");
  await expect.poll(() => pins(page)).toHaveLength(1);

  // Select the pin as a user does: the selection tool, a click on it.
  await setTool(page, "selection");
  await page.mouse.click(640, 400);

  await page.keyboard.press(`${MOD}+k`);
  await page.getByTestId("quick-actions-search").fill("pin details");
  await page.keyboard.press("Enter");

  const title = page.getByTestId("pin-details-title");
  await expect(title).toBeFocused();
  await title.fill("Well 4");
  await page.getByTestId("pin-details-save").click();
  await expect(page.getByTestId("pin-details-dialog")).toHaveCount(0);
  await expect.poll(async () => (await pins(page))[0]?.title).toBe("Well 4");

  await page.evaluate(() =>
    document.querySelector<HTMLElement>(".excalidraw-container")?.focus(),
  );
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(async () => (await pins(page))[0]?.title).toBeNull();
  expect(await pins(page)).toHaveLength(1);

  await page.keyboard.press(`${MOD}+Shift+z`);
  await expect.poll(async () => (await pins(page))[0]?.title).toBe("Well 4");
});

/** The titles the map draws: rendered symbols, not only data. */
const shownTitles = (page: Page) =>
  page.evaluate(() => {
    const layer = "atlasdraw:pins:title";
    const { map } = (
      window as unknown as {
        __atlasdraw__: {
          map: {
            getLayer(id: string): unknown;
            queryRenderedFeatures(o: { layers: string[] }): {
              properties: { title: string };
            }[];
          };
        };
      }
    ).__atlasdraw__;
    return map.getLayer(layer)
      ? map
          .queryRenderedFeatures({ layers: [layer] })
          .map((f) => f.properties.title)
          .sort()
      : [];
  });

test("the map says what a pin is; undo takes the words off it", async ({
  page,
}) => {
  await openEditor(page);
  await dropPin(page, 500, 400);
  await page.keyboard.type("Gate 3");
  await page.keyboard.press("Enter");
  await dropPin(page, 800, 420);
  await page.keyboard.type("Parking");
  await page.keyboard.press("Enter");
  await expect.poll(() => shownTitles(page)).toEqual(["Gate 3", "Parking"]);

  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(() => shownTitles(page)).toEqual(["Gate 3"]);
});

test("on a phone, the menu button never covers the title of a long card", async ({
  browser,
}, info) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await openEditor(page);
  await page.getByTestId("pin-tool-button").click();
  await page.mouse.click(195, 402);
  await page.getByTestId("pin-details-title").fill("Park here");
  await page
    .getByTestId("pin-details-description")
    .fill(
      "Free after 6 pm. Behind the station, near the blue gate.\n".repeat(6),
    );
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("pin-details-dialog")).toHaveCount(0);
  await page.mouse.click(195, 402);
  const card = page.getByTestId("feature-popup");
  await expect(card).toBeVisible();
  await page.screenshot({ path: info.outputPath("long-card.png") });
  const menu = (await page.getByTestId("main-menu-trigger").boundingBox())!;
  expect((await card.boundingBox())!.y).toBeGreaterThanOrEqual(
    menu.y + menu.height,
  );
  await context.close();
});
