/**
 * A layer's ⋯ menu paints above the rows below it, and is whole.
 *
 * An expanded row pins its header (`.rowTopSticky`, z-index 2). That header is
 * a stacking context, and so is the next one, so a menu that opened downward
 * from one row went under the next row's pinned header. A click on its lower
 * items landed on the other layer. CI found it on 2026-10-02, when the menu
 * grew a seventh item ("Show table").
 *
 * The panel also cut off a menu that opened near its bottom edge: Delete was
 * there, but nothing showed it (a reader's test, 2026-12-25).
 *
 * Only a browser lays the rows out, so this is an e2e test: it asks the page
 * which element is on top at the centre of every item.
 */

import { test, expect, type Locator, type Page } from "@playwright/test";

import { openEditor } from "./helpers/atlas";

async function dropFile(page: Page, name: string, text: string) {
  await page.evaluate(
    ({ name, text }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], name));
      document.querySelector('[data-testid="map-editor-root"]')!.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
    },
    { name, text },
  );
}

/** The items of a menu that something else covers, or that nothing shows. */
const covered = (menu: Locator) =>
  menu.evaluate((list) =>
    Array.from(list.querySelectorAll('[role="menuitem"]'))
      .filter((item) => {
        const r = item.getBoundingClientRect();
        return [r.top + 2, r.bottom - 2].some((y) => {
          const top = document.elementFromPoint(r.left + r.width / 2, y);
          return !top || !item.contains(top);
        });
      })
      .map((item) => item.textContent),
  );

const POINTS_CSV = ["name,lat,lng", "A,48.85,2.35", "B,48.86,2.36"].join("\n");

test("the ⋯ menu of a row is on top of the expanded row below it", async ({
  page,
}) => {
  await openEditor(page);
  await dropFile(page, "first.csv", POINTS_CSV);
  await expect(
    page.locator('[data-testid^="layer-disclosure-dl:"]'),
  ).toHaveCount(1, {
    timeout: 15_000,
  });
  await dropFile(page, "second.csv", POINTS_CSV);
  const rows = page.locator('[data-testid^="layer-disclosure-dl:"]');
  await expect(rows).toHaveCount(2, { timeout: 15_000 });
  const [upper, lower] = (
    await rows.evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-testid")!),
    )
  ).map((t) => t.replace("layer-disclosure-", ""));

  // The lower row expanded pins its header; the upper row's menu opens over it.
  await page.getByTestId(`layer-disclosure-${lower}`).click();
  await page.getByTestId(`layer-menu-${upper}`).click();
  const menu = page.getByTestId(`layer-menu-list-${upper}`);
  await expect(menu).toBeVisible();

  expect(await covered(menu)).toEqual([]);
});

for (const [width, height, phone] of [
  [390, 844, true],
  [844, 390, true],
  [1366, 768, false],
  [1920, 1080, false],
] as const) {
  test(`the ⋯ menu of the last row is whole at ${width}x${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await openEditor(page);
    await dropFile(page, "first.csv", POINTS_CSV);
    if (phone) {
      // On a phone an import leaves the panel closed.
      await expect(page.getByText(/places imported/)).toBeVisible();
      await page.getByTestId("sheet-rail-layers").click();
    }
    const rows = page.locator('[data-testid^="layer-disclosure-dl:"]');
    await expect(rows).toHaveCount(1, { timeout: 15_000 });
    await dropFile(page, "second.csv", POINTS_CSV);
    await expect(rows).toHaveCount(2, { timeout: 15_000 });
    await rows.first().click();
    const last = page.locator('[data-testid^="layer-menu-dl:"]').last();
    // The row's menu button at the bottom edge of the panel.
    await last.evaluate((el) => el.scrollIntoView({ block: "end" }));
    await last.click();
    const menu = page.locator('[data-testid^="layer-menu-list-"]');
    await expect(menu.getByText("Delete…")).toBeVisible();
    expect(await covered(menu)).toEqual([]);
    await menu.getByText("Delete…").click();
    await expect(menu.getByText("Cancel")).toBeFocused();
    expect(await covered(menu)).toEqual([]);
  });
}
