// SPDX-License-Identifier: AGPL-3.0-only
//
// Find a place and mark it, as a person does it: type, pick, see the mark,
// put a pin there. The outside search service is answered here, from what it
// said on 2026-12-25; the position is the test browser's.

import { expect, test, type Page } from "@playwright/test";

import {
  openEditor,
  readCamera,
  setTool,
  shareLink,
  type AtlasdrawHook,
} from "./helpers/atlas";

const feature = (
  lng: number,
  lat: number,
  name: string,
  osm_key: string,
  osm_value: string,
  city = "Lisboa",
  country = "Portugal",
) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [lng, lat] },
  properties: {
    name,
    osm_key,
    osm_value,
    type: "house",
    street: "Rua Ivens",
    city,
    country,
  },
});

const ANSWER = {
  type: "FeatureCollection",
  features: [
    feature(-9.14016, 38.71034, "Baixa-Chiado", "railway", "station"),
    feature(-9.13977, 38.7098, "Baixa-Chiado", "amenity", "parking"),
    feature(-9.14037, 38.71049, "Baixa-Chiado", "railway", "platform"),
    feature(-9.14027, 38.71041, "Baixa-Chiado", "railway", "stop"),
    feature(-9.1391, 38.7106, "Baixa-Chiado", "railway", "subway_entrance"),
    feature(-9.1419, 38.7107, "Baixa-Chiado", "highway", "bus_stop"),
  ],
};

/** Answer the outside service here; returns what it was asked. */
async function answerSearch(page: Page): Promise<URL[]> {
  const asked: URL[] = [];
  await page.route("https://photon.komoot.io/**", (route) => {
    asked.push(new URL(route.request().url()));
    return route.fulfill({ json: ANSWER });
  });
  return asked;
}

const pins = (page: Page) =>
  page.evaluate(() =>
    (
      window as unknown as { __atlasdraw__: AtlasdrawHook }
    ).__atlasdraw__.excalidrawAPI
      .getSceneElements()
      .filter((e) => e.customData?.tool === "pin")
      .map((e) => (e.customData?.pin as { title?: string })?.title),
  );

/** Search for `name`, take the first row, and put the pin; no mouse. */
async function putPinByKeyboard(page: Page, name: string): Promise<void> {
  await page.getByTestId("geo-search-input").focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(name);
  await expect(page.getByTestId("geo-search-result").first()).toContainText(
    name,
  );
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Put a pin here" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
}

const SIZES = {
  phone: { width: 390, height: 844 },
  "phone on its side": { width: 844, height: 390 },
  laptop: { width: 1366, height: 768 },
};

for (const name of ["phone", "laptop"] as const) {
  const viewport = SIZES[name];
  const touch = name === "phone";

  test.describe(name, () => {
    test.use({ viewport, hasTouch: touch, isMobile: touch });

    test("search, pick, and put a pin there", async ({ page }, info) => {
      const asked = await answerSearch(page);
      await openEditor(page);
      const press = (target: ReturnType<Page["locator"]>) =>
        touch ? target.tap() : target.click();
      const shot = (step: string) =>
        page.screenshot({ path: info.outputPath(`${step}.png`) });
      await shot("0-start");

      const box = page.getByTestId("geo-search-input");
      await press(box);
      await box.pressSequentially("Baixa-Chiado");
      await expect(page.getByTestId("geo-search-streets")).toBeVisible();
      await expect(box).toHaveValue("Baixa-Chiado");
      await shot("1-typed");
      expect(asked).toEqual([]);

      await box.press("Enter");
      const rows = page.getByTestId("geo-search-result");
      await expect(rows).toHaveCount(5);
      await expect(rows.first()).toContainText("station · Rua Ivens");
      await expect(rows.first()).toBeInViewport({ ratio: 1 });
      expect(asked).toHaveLength(1);
      await shot("2-results");

      await press(rows.first());
      const mark = page.getByTestId("place-mark");
      const pinHere = page.getByRole("button", { name: "Put a pin here" });
      await expect(mark).toContainText("Baixa-Chiado");
      await expect
        .poll(async () => (await readCamera(page)).zoom, { timeout: 30_000 })
        .toBe(17);
      await expect(pinHere).toBeInViewport({ ratio: 1 });
      if (touch) {
        expect((await pinHere.boundingBox())!.height).toBeGreaterThanOrEqual(
          40,
        );
      }
      await shot("3-mark");

      await press(pinHere);
      await expect(mark).toHaveCount(0);
      await expect.poll(() => pins(page)).toEqual(["Baixa-Chiado"]);
      await expect(page.getByTestId("pin-details-title")).toHaveCount(0);
      await shot("4-pin");
      if (!touch) {
        await page.keyboard.press("ControlOrMeta+z");
        await expect.poll(() => pins(page)).toEqual([]);
      }
    });

    // One size for a finger and one for a mouse.
    if (name !== "phone" && name !== "laptop") {
      return;
    }

    test("after a wrong pick, the right row is one press away", async ({
      page,
    }) => {
      const asked = await answerSearch(page);
      await openEditor(page);
      const press = (target: ReturnType<Page["locator"]>) =>
        touch ? target.tap() : target.click();
      const box = page.getByTestId("geo-search-input");
      const rows = page.getByTestId("geo-search-result");
      const lng = async () => (await readCamera(page)).lng;

      await press(box);
      await box.pressSequentially("Baixa-Chiado");
      await box.press("Enter");
      await press(rows.first());
      await expect(rows).toHaveCount(0);
      await expect.poll(lng, { timeout: 30_000 }).toBeCloseTo(-9.14016, 5);

      await press(box);
      await press(rows.nth(1));
      await expect.poll(lng, { timeout: 30_000 }).toBeCloseTo(-9.13977, 5);
      expect(asked).toHaveLength(1);

      // New words take the place of the old ones.
      await press(box);
      await page.keyboard.type("Porto");
      await expect(box).toHaveValue("Porto");

      // A press in a box in use puts the caret there, and selects nothing.
      await press(box);
      await page.keyboard.type("!");
      await expect(box).toHaveValue("Porto!");
    });
  });
}

test("Enter on the mark puts the pin; the keyboard needs no mouse", async ({
  page,
}) => {
  await answerSearch(page);
  await openEditor(page);
  await page.getByTestId("geo-search-input").focus();
  await page.keyboard.type("Lisbon");
  await expect(page.getByTestId("geo-search-result").first()).toContainText(
    "Lisbon",
  );
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Put a pin here" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => pins(page)).toEqual(["Lisbon"]);
});

test("each pin put by keyboard is selected: a reader hears it, and Enter opens its details", async ({
  page,
}) => {
  await answerSearch(page);
  await openEditor(page);
  await putPinByKeyboard(page, "Innsbruck");
  await expect(page.getByTestId("aria-announcer")).toContainText(
    "Selected: Innsbruck",
  );
  await putPinByKeyboard(page, "Salzburg");
  await expect.poll(() => pins(page)).toEqual(["Innsbruck", "Salzburg"]);

  await page.keyboard.press("Enter");
  const title = page.getByTestId("pin-details-title");
  await expect(title).toHaveValue("Salzburg");
  await page.keyboard.press("Escape");
  await expect(title).toHaveCount(0);

  // The selection is no step of its own: one undo takes the pin back.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => pins(page)).toEqual(["Innsbruck"]);
});

test("a pin put while the points of a line are edited ends that edit", async ({
  page,
}) => {
  await answerSearch(page);
  await openEditor(page);
  await setTool(page, "line");
  await page.mouse.move(500, 400);
  await page.mouse.down();
  await page.mouse.move(700, 500, { steps: 5 });
  await page.mouse.up();
  const line = () =>
    page.evaluate(
      () =>
        (
          window as unknown as {
            __atlasdraw__: {
              excalidrawAPI: {
                getAppState: () => {
                  selectedLinearElement: { isEditing: boolean } | null;
                };
              };
            };
          }
        ).__atlasdraw__.excalidrawAPI.getAppState().selectedLinearElement,
    );
  await expect.poll(line).toMatchObject({ isEditing: false });
  await page.keyboard.press("Enter");
  await expect.poll(line).toMatchObject({ isEditing: true });

  await putPinByKeyboard(page, "Innsbruck");
  await expect.poll(() => pins(page)).toEqual(["Innsbruck"]);
  expect(await line()).toBeNull();

  // An edit that never ends takes the keys from the search box.
  const box = page.getByTestId("geo-search-input");
  await box.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Salzburg", { delay: 30 });
  await expect(box).toHaveValue("Salzburg");
});

test("a line that is not finished goes on after a pin is put", async ({
  page,
}) => {
  await answerSearch(page);
  await openEditor(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await setTool(page, "line");
  await page.mouse.click(500, 400);
  await page.mouse.move(600, 450);
  await page.mouse.click(600, 450);
  const points = () =>
    page.evaluate(
      () =>
        (
          (
            window as unknown as { __atlasdraw__: AtlasdrawHook }
          ).__atlasdraw__.excalidrawAPI
            .getSceneElements()
            .find((e) => e.type === "line") as { points?: unknown[] }
        )?.points?.length ?? 0,
    );
  await expect.poll(points).toBeGreaterThan(1);
  await putPinByKeyboard(page, "Innsbruck");
  await expect.poll(() => pins(page)).toEqual(["Innsbruck"]);
  // Selected too, the pin would go with the line when the user deletes that.
  const selected = await page.evaluate(() => {
    const { excalidrawAPI: api } = (
      window as unknown as { __atlasdraw__: AtlasdrawHook }
    ).__atlasdraw__;
    const ids = api.getAppState().selectedElementIds;
    return api
      .getSceneElements()
      .filter((e) => ids[e.id])
      .map((e) => e.type);
  });
  expect(selected).not.toContain("ellipse");
  const before = await points();

  for (const [x, y] of [
    [700, 380],
    [780, 460],
  ]) {
    await page.mouse.move(x, y, { steps: 3 });
    await page.mouse.click(x, y);
  }
  await expect.poll(points).toBeGreaterThan(before);
  expect(errors).toEqual([]);
});

test("Enter held down on the mark puts the pin and opens nothing", async ({
  page,
}) => {
  await answerSearch(page);
  await openEditor(page);
  await page.getByTestId("geo-search-input").focus();
  await page.keyboard.type("Innsbruck");
  await expect(page.getByTestId("geo-search-result").first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Put a pin here" }),
  ).toBeFocused();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.down("Enter");
    await page.waitForTimeout(40);
  }
  await page.keyboard.up("Enter");
  await expect.poll(() => pins(page)).toEqual(["Innsbruck"]);
  await expect(page.getByTestId("pin-details-title")).toHaveCount(0);

  await page.keyboard.press("Enter");
  await expect(page.getByTestId("pin-details-title")).toHaveValue("Innsbruck");
});

test("a mark is not in the map: Escape removes it, and no link holds it", async ({
  page,
}) => {
  await answerSearch(page);
  await openEditor(page);
  const box = page.getByTestId("geo-search-input");
  await box.fill("Baixa-Chiado");
  await box.press("Enter");
  await page.getByTestId("geo-search-result").first().click();
  const mark = page.getByTestId("place-mark");
  await expect(mark).toContainText("Baixa-Chiado");

  const link = await shareLink(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(mark).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(mark).toHaveCount(0);

  const reader = await page.context().newPage();
  await reader.goto(link);
  await expect(reader.locator("canvas.maplibregl-canvas")).toBeVisible({
    timeout: 30_000,
  });
  await expect(reader.getByText("Baixa-Chiado")).toHaveCount(0);
  await expect(reader.getByTestId("where-i-am")).toHaveCount(0);
});

test("a press on the map closes the list and keeps the words", async ({
  page,
}) => {
  await answerSearch(page);
  await openEditor(page);
  const box = page.getByTestId("geo-search-input");
  await box.fill("Baixa");
  await expect(page.getByTestId("geo-search-popover")).toBeVisible();
  await page.mouse.click(400, 500);
  await expect(page.getByTestId("geo-search-popover")).toHaveCount(0);
  await expect(box).toHaveValue("Baixa");
});

test.describe("Show where I am", () => {
  test.use({ viewport: SIZES.phone, hasTouch: true, isMobile: true });

  test("asks on a press only, marks the place, and puts a pin there", async ({
    page,
    context,
  }, info) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({
      longitude: -9.14,
      latitude: 38.71,
      accuracy: 15,
    });
    await page.addInitScript(() => {
      const w = window as unknown as { asks: number };
      w.asks = 0;
      const { geolocation } = navigator;
      const ask = geolocation.getCurrentPosition.bind(geolocation);
      geolocation.getCurrentPosition = (...args) => {
        w.asks++;
        ask(...args);
      };
    });
    await openEditor(page);
    const asks = () =>
      page.evaluate(() => (window as unknown as { asks: number }).asks);
    expect(await asks()).toBe(0);

    await page.getByRole("button", { name: "Show where I am" }).tap();
    await expect(page.getByTestId("place-mark")).toContainText("I am here");
    expect(await asks()).toBe(1);
    await expect
      .poll(async () => (await readCamera(page)).zoom, { timeout: 30_000 })
      .toBe(16);
    await page.screenshot({ path: info.outputPath("where-i-am.png") });

    // The menu and the open panel lie over the map, and over the mark.
    const pinHere = page.getByRole("button", { name: "Put a pin here" });
    await page.getByTestId("main-menu-trigger").tap();
    const covered = await pinHere.evaluate((button) => {
      const { x, y, width, height } = button.getBoundingClientRect();
      const top = document.elementFromPoint(x + width / 2, y + height / 2);
      return !button.contains(top);
    });
    expect(covered).toBe(true);
    await page.getByTestId("main-menu-trigger").tap();
    await expect(pinHere).toBeVisible();
    await page.getByTestId("sheet-rail-layers").tap();
    await expect(page.getByTestId("place-mark")).toHaveCount(0);
    await page.getByRole("button", { name: "Close", exact: true }).tap();

    await pinHere.tap();
    await expect.poll(() => pins(page)).toEqual(["I am here"]);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: info.outputPath("pin.png") });
  });

  test("a rough position on a phone on its side: the whole card is on the map", async ({
    page,
    context,
  }, info) => {
    await page.setViewportSize(SIZES["phone on its side"]);
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({
      longitude: -9.14,
      latitude: 38.71,
      accuracy: 4200,
    });
    await openEditor(page);
    await page.getByTestId("where-i-am").tap();
    const mark = page.getByTestId("place-mark");
    await expect(mark).toContainText(/Within about \d (km|mi) of here/);
    await expect
      .poll(async () => (await readCamera(page)).lat, { timeout: 30_000 })
      .toBeCloseTo(38.71, 3);
    const boxOf = async (target: ReturnType<Page["locator"]>) =>
      (await target.boundingBox())!;
    const plate = await boxOf(page.getByTestId("collar-plate"));
    const tools = await boxOf(page.locator(".mobile-toolbar"));
    const close = await boxOf(mark.getByLabel("Remove this mark"));
    const pinHere = await boxOf(mark.getByText("Put a pin here"));
    // "I am here" and its button are in reach of the thumb, over the toolbar.
    const here = await boxOf(page.getByTestId("where-i-am"));
    const compass = await boxOf(page.getByTestId("map-compass"));
    expect(compass.y - (here.y + here.height)).toBeLessThan(16);
    // The bar above the toolbar cuts nothing off the card.
    const card = mark.locator("div").first();
    const foot = await card.evaluate((el) => {
      const { x, width, bottom } = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(x + width / 2, bottom - 3));
    });
    expect(foot).toBe(true);
    expect(close.y).toBeGreaterThan(plate.y);
    expect(pinHere.y + pinHere.height).toBeLessThan(tools.y);
    await page.screenshot({ path: info.outputPath("rough.png") });
  });

  test("says what to do when the browser refuses", async ({ page }, info) => {
    await openEditor(page);
    await page.getByRole("button", { name: "Show where I am" }).tap();
    await expect(page.getByRole("alert")).toContainText("blocks your position");
    await page.screenshot({ path: info.outputPath("refused.png") });
    await expect(page.getByTestId("place-mark")).toHaveCount(0);
  });
});
