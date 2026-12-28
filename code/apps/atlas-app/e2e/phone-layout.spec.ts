/**
 * What has room and what lies over what: on a phone, on its side, and on a
 * small laptop. Only a browser lays this out and paints it in order.
 */

import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
} from "@playwright/test";

import {
  drawRectangle,
  openEditor,
  rectangleGeography,
  setTool,
  shareLink,
  type AtlasdrawHook,
} from "./helpers/atlas";

const UPRIGHT = { width: 390, height: 844 };
const SIDEWAYS = { width: 844, height: 390 };

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  }
};

async function phonePage(
  browser: Browser,
  viewport: { width: number; height: number },
): Promise<Page> {
  const context = await browser.newContext({
    viewport,
    hasTouch: true,
    isMobile: true,
  });
  return context.newPage();
}

async function phone(
  browser: Browser,
  viewport: { width: number; height: number },
): Promise<Page> {
  const page = await phonePage(browser, viewport);
  await openEditor(page);
  return page;
}

const boxOf = async (target: Locator) => (await target.boundingBox())!;

const plateOf = (page: Page) => boxOf(page.getByTestId("map-editor-root"));

/** A tap in the middle of `target` reaches it. */
const uncovered = (target: Locator) =>
  target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(
      document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
    );
  });

const overlap = (
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) =>
  a.x < b.x + b.width - 0.5 &&
  b.x < a.x + a.width - 0.5 &&
  a.y < b.y + b.height - 0.5 &&
  b.y < a.y + a.height - 0.5;

/** A selected box in the upper half of the plate, clear of the bars. */
async function selectedBox(page: Page) {
  const plate = await plateOf(page);
  const y = plate.y + plate.height * 0.4;
  await drawRectangle(page, {
    x0: plate.x + plate.width * 0.4,
    y0: y,
    x1: plate.x + plate.width * 0.6,
    y1: y + 30,
  });
}

for (const size of [UPRIGHT, SIDEWAYS]) {
  const name = `${size.width}x${size.height}`;

  test(`${name}: the main menu is over every bar, and inside the map`, async ({
    browser,
  }) => {
    const page = await phone(browser, size);
    await selectedBox(page);
    await expect(page.getByTestId("measure-readout")).toBeVisible();
    await page.getByTestId("main-menu-trigger").tap();
    const menu = page.getByTestId("dropdown-menu");
    await expect(menu).toBeVisible();
    await shot(page, `menu-${name}`);

    const plate = await plateOf(page);
    const box = await boxOf(menu);
    expect(box.y + box.height).toBeLessThanOrEqual(plate.y + plate.height);
    for (const item of await menu.locator(".dropdown-menu-item").all()) {
      await item.scrollIntoViewIfNeeded();
      expect(await uncovered(item), await item.innerText()).toBe(true);
    }
    await page.context().close();
  });

  test(`${name}: nothing floats over the Layers panel`, async ({ browser }) => {
    const page = await phone(browser, size);
    await selectedBox(page);
    const compass = await boxOf(page.getByTestId("map-compass"));
    const readout = await boxOf(page.getByTestId("measure-readout"));
    await page.getByTestId("sheet-rail-layers").tap();
    const panel = page.getByTestId("layer-panel-body");
    await expect(panel).toBeVisible();
    await shot(page, `layers-${name}`);
    const side = page.locator(".sidebar");
    const box = await boxOf(side);
    let met = 0;
    for (const bar of [compass, readout]) {
      if (!overlap(box, bar)) {
        continue;
      }
      met++;
      const x = Math.max(box.x + 4, bar.x + bar.width / 2);
      const y = bar.y + bar.height / 2;
      expect(
        await side.evaluate(
          (el, [px, py]) => el.contains(document.elementFromPoint(px, py)),
          [x, y],
        ),
      ).toBe(true);
    }
    // They do meet, or the check above says nothing.
    expect(met).toBeGreaterThan(0);
    await page.context().close();
  });

  test(`${name}: an import shows the places, not the Layers panel over them`, async ({
    browser,
  }) => {
    const page = await phone(browser, size);
    await page.getByTestId("main-menu-trigger").tap();
    const chooser = page.waitForEvent("filechooser");
    await page.getByText("Import data…").tap();
    await (
      await chooser
    ).setFiles({
      name: "wells.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("name,lat,lng\nA,48.85,2.35\nB,48.86,2.36"),
    });
    await expect(page.getByText(/places imported/)).toBeVisible();
    // The camera is on the places: the panel had its time to open.
    const plate = await plateOf(page);
    await expect
      .poll(() =>
        page.evaluate(({ width, height }) => {
          const { map } = (
            window as unknown as { __atlasdraw__: AtlasdrawHook }
          ).__atlasdraw__;
          const inView = ([lng, lat]: [number, number]) => {
            const { x, y } = map.project([lng, lat]);
            return x > 0 && x < width && y > 0 && y < height;
          };
          return (
            map.getZoom() > 12 && inView([2.35, 48.85]) && inView([2.36, 48.86])
          );
        }, plate),
      )
      .toBe(true);
    await shot(page, `import-${name}`);
    await expect(page.locator(".sidebar")).toBeHidden();
    expect(await uncovered(page.getByTestId("map-editor-root"))).toBe(true);
    // The new layer is one tap away.
    await page.getByTestId("sheet-rail-layers").tap();
    await expect(
      page.locator('[data-testid^="layer-disclosure-dl:"]'),
    ).toHaveCount(1);
    await page.context().close();
  });

  test(`${name}: the delete button shows when a shape is selected`, async ({
    browser,
  }) => {
    const page = await phone(browser, size);
    await selectedBox(page);
    await shot(page, `selected-${name}`);
    const plate = await plateOf(page);
    const row = page.locator(".mobile-shape-actions button");
    let end = plate.x;
    for (const button of await row.all()) {
      const box = await boxOf(button);
      expect(box.height).toBeGreaterThanOrEqual(40);
      expect(box.width).toBeGreaterThanOrEqual(39.9);
      expect(box.x).toBeGreaterThanOrEqual(end);
      end = box.x + box.width;
      expect(box.x + box.width).toBeLessThanOrEqual(plate.x + plate.width);
    }
    // One row: a second one takes the map from under the hand.
    const bar = await boxOf(page.locator(".mobile-shape-actions"));
    expect(bar.height).toBeLessThanOrEqual(44);
    const bin = page.locator(".mobile-shape-actions").getByRole("button", {
      name: "Delete",
    });
    expect((await boxOf(bin)).height).toBeGreaterThanOrEqual(40);
    await bin.tap();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as { __atlasdraw__: AtlasdrawHook }
            ).__atlasdraw__.excalidrawAPI.getSceneElements().length,
        ),
      )
      .toBe(0);
    await page.context().close();
  });

  test(`${name}: Measure is in the toolbar's menu, and measures`, async ({
    browser,
  }) => {
    const page = await phone(browser, size);
    await page
      .locator(".mobile-toolbar")
      .getByTestId("dropdown-menu-button")
      .tap();
    const measure = page.getByTestId("measure-tool-item");
    expect((await boxOf(measure)).height).toBeGreaterThanOrEqual(40);
    await shot(page, `more-${name}`);
    await measure.tap();
    const plate = await plateOf(page);
    await page.touchscreen.tap(plate.x + 80, plate.y + plate.height * 0.5);
    await page.waitForTimeout(400);
    await page.touchscreen.tap(plate.x + 180, plate.y + plate.height * 0.5);
    await expect(page.getByTestId("measure-distance")).toHaveText(/\d/);
    await shot(page, `measure-${name}`);
    await page.context().close();
  });

  // The second pin is just over the row of actions.
  for (const place of ["in the middle", "at the bottom"]) {
    test(`${name}: the note of a pin ${place} leaves the bars free`, async ({
      browser,
    }) => {
      const page = await phone(browser, size);
      const plate = await plateOf(page);
      const at = {
        x: plate.x + plate.width / 2,
        y:
          place === "in the middle"
            ? plate.y + plate.height * 0.45
            : plate.y + plate.height - 100,
      };
      await page.getByTestId("pin-tool-button").tap();
      await page.touchscreen.tap(at.x, at.y);
      await page.getByTestId("pin-details-title").fill("I wait here");
      await page
        .getByTestId("pin-details-description")
        .fill("Blue door next to the bakery. I am here at 18:00, call me.");
      await page.getByTestId("pin-details-save").tap();
      await page.touchscreen.tap(at.x, at.y);
      const popup = page.getByTestId("feature-popup");
      await expect(popup).toBeVisible();
      await shot(page, `pin-${place.slice(-6)}-${name}`);
      const note = await boxOf(popup);
      expect(note.y).toBeGreaterThanOrEqual(plate.y);
      expect(overlap(note, await boxOf(page.locator(".mobile-toolbar")))).toBe(
        false,
      );
      expect(
        overlap(note, await boxOf(page.locator(".mobile-shape-actions"))),
      ).toBe(false);
      await page.context().close();
    });
  }
}

test("390x844: files picked together are all in view", async ({ browser }) => {
  const page = await phone(browser, { width: 390, height: 844 });
  await page.getByTestId("main-menu-trigger").tap();
  const chooser = page.waitForEvent("filechooser");
  await page.getByText("Import data…").tap();
  const places: Array<[string, number, number]> = [
    ["innsbruck", 11.4, 47.2],
    ["berlin", 13.4, 52.5],
    ["rome", 12.5, 41.9],
  ];
  await (
    await chooser
  ).setFiles(
    places.map(([name, lng, lat]) => ({
      name: `${name}.csv`,
      mimeType: "text/csv",
      buffer: Buffer.from(`name,lat,lng\n${name},${lat},${lng}`),
    })),
  );
  await expect(page.getByText(/1 place imported/)).toHaveCount(3);
  const plate = await plateOf(page);
  await expect
    .poll(() =>
      page.evaluate(
        ({ places, width, height }) => {
          const { map } = (
            window as unknown as { __atlasdraw__: AtlasdrawHook }
          ).__atlasdraw__;
          const seen = places.filter(([, lng, lat]) => {
            const { x, y } = map.project([lng, lat]);
            return x > 0 && x < width && y > 0 && y < height;
          });
          // Zoomed in on the three, not still on the whole world.
          return map.getZoom() > 3 ? seen.length : 0;
        },
        { places, width: plate.width, height: plate.height },
      ),
    )
    .toBe(3);
  await page.context().close();
});

test('390x844: "Open in Atlasdraw" shows what the shared view showed', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await openEditor(page);
  // Wider than a phone: the author's camera cuts it off there.
  await drawRectangle(page, { x0: 200, y0: 330, x1: 1100, y1: 450 });
  await setTool(page, "selection");
  const url = await shareLink(page);

  const view = await phonePage(browser, UPRIGHT);
  await view.goto(url);
  await expect(view.getByTestId("viewer-canvas")).toBeVisible();
  await view.getByRole("link", { name: "Open in Atlasdraw" }).tap();
  await expect
    .poll(() => rectangleGeography(view).catch(() => undefined), {
      timeout: 60_000,
    })
    .toBeDefined();
  const box = (await rectangleGeography(view))!;
  const inView = () =>
    view.evaluate((b) => {
      const { map } = (window as unknown as { __atlasdraw__: AtlasdrawHook })
        .__atlasdraw__;
      const root = document.querySelector('[data-testid="map-editor-root"]')!;
      const nw = map.project([b.west, b.north]);
      const se = map.project([b.east, b.south]);
      return (
        nw.x > 0 &&
        nw.y > 0 &&
        se.x < root.clientWidth &&
        se.y < root.clientHeight
      );
    }, box);
  await expect.poll(inView, { timeout: 20_000 }).toBe(true);
  await shot(view, "opened-390x844");

  // From then on it is this person's map: their own view comes back.
  await view.evaluate(() =>
    (
      window as unknown as { __atlasdraw__: AtlasdrawHook }
    ).__atlasdraw__.map.panBy([2000, 0], { duration: 0 }),
  );
  await selectedBox(view);
  await expect(view.getByTestId("status-bar-saved")).toHaveText("Saved", {
    timeout: 20_000,
  });
  await view.reload();
  await expect
    .poll(() => rectangleGeography(view).catch(() => undefined), {
      timeout: 60_000,
    })
    .toBeDefined();
  expect(await inView()).toBe(false);
  await view.context().close();
});

test("844x390: the bars leave the map its height", async ({ browser }) => {
  const page = await phone(browser, SIDEWAYS);
  const plate = await plateOf(page);
  expect(plate.height).toBeGreaterThanOrEqual(290);
  await expect(page.getByTestId("collar-tools")).toBeHidden();
  await expect(page.locator(".mobile-toolbar")).toBeVisible();
  await page.context().close();
});

test("390x844: the map's name is not cut", async ({ browser }) => {
  const page = await phone(browser, UPRIGHT);
  const name = page.getByTestId("collar-sheet-name");
  await name.tap();
  await page.getByTestId("collar-sheet-name-input").fill("Meet me at Rossio");
  await page.keyboard.press("Enter");
  await expect(name).toHaveText("Meet me at Rossio");
  await shot(page, "name-390x844");
  expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  expect(
    (await boxOf(page.getByRole("button", { name: "Share" }))).x,
  ).toBeGreaterThan(300);
  await page.context().close();
});

for (const size of [UPRIGHT, SIDEWAYS]) {
  test(`${size.width}x${size.height}: the shared view has a scale, clear of the credit`, async ({
    page,
    browser,
  }) => {
    await openEditor(page);
    await drawRectangle(page, { x0: 500, y0: 330, x1: 700, y1: 450 });
    const url = await shareLink(page);
    const context = await browser.newContext({ viewport: size });
    const view = await context.newPage();
    await view.goto(url);
    const scale = view.getByTestId("scale-bar");
    await expect(scale).toHaveText(/^[\d,.]+ (ft|mi)$/);
    await shot(view, `viewer-${size.width}x${size.height}`);
    expect(
      overlap(
        await boxOf(scale),
        await boxOf(view.getByTestId("viewer-credit")),
      ),
    ).toBe(false);
    await context.close();
  });
}

test.describe("1366x768", () => {
  test.use({ viewport: { width: 1366, height: 768 } });

  for (const tool of ["rectangle", "arrow", "text"]) {
    test(`the shape panel shows all of its controls: ${tool}`, async ({
      page,
    }) => {
      await openEditor(page);
      const at = { x: 500, y: 300 };
      await setTool(page, tool);
      if (tool === "text") {
        await page.mouse.click(at.x, at.y);
        await page.keyboard.type("Avoid");
      } else {
        await page.mouse.move(at.x, at.y);
        await page.mouse.down();
        await page.mouse.move(at.x + 150, at.y + 80, { steps: 5 });
        await page.mouse.up();
      }
      await page.keyboard.press("Escape");
      // Every shape, selected by the key: a click must hit a thin line.
      await setTool(page, "selection");
      await page.keyboard.press("ControlOrMeta+a");
      const panel = page.getByTestId("collar-legend");
      const bin = panel.getByRole("button", { name: "Delete" });
      await expect(bin).toBeAttached();
      await shot(page, `shape-${tool}`);
      const cut = await panel.locator(".App-menu__left").evaluate((el) => ({
        x: el.scrollWidth - el.clientWidth,
        y: el.scrollHeight - el.clientHeight,
      }));
      expect(cut).toEqual({ x: 0, y: 0 });
      const box = await boxOf(panel);
      const plate = await plateOf(page);
      expect(box.y + box.height).toBeLessThanOrEqual(plate.y + plate.height);
    });
  }

  test("the rail's label does not cover the open panel's close button", async ({
    page,
  }) => {
    await openEditor(page);
    const rail = page.getByTestId("sheet-rail-layers");
    await rail.click();
    // The mouse is still on the rail button.
    const close = page.getByTestId("sidebar-close");
    await expect(close).toBeVisible();
    await shot(page, "layers-1366x768");
    const label = rail.locator("xpath=following-sibling::span");
    await expect(label).toBeHidden();
    await expect(page.locator(".sidebar__title")).toHaveText("Layers");
  });
});
