/**
 * A table of incidents, colored, filtered and explained, in a real browser.
 *
 * The unit tests prove each part. What only a browser settles: the real
 * MapLibre draws the colors the panel chose, hides exactly the rows the
 * panel counts, and one undo takes back one change.
 */

import { expect, test, type Page } from "@playwright/test";

import { openEditor } from "./helpers/atlas";

const CSV = [
  "type,severity,address,lat,lon",
  "burglary,4,1 Brigade Rd,12.97,77.59",
  "fire,3,2 Brigade Rd,12.98,77.56",
  "fire,5,3 Brigade Rd,12.94,77.64",
  "noise,2,4 Brigade Rd,12.99,77.63",
].join("\n");

/** Each drawn point's type and the color MapLibre gave it. */
async function drawn(page: Page, id: string) {
  return page.evaluate((layer) => {
    const { map } = (
      window as unknown as {
        __atlasdraw__: {
          map: {
            queryRenderedFeatures: (o: { layers: string[] }) => Array<{
              properties: Record<string, unknown>;
              layer: { paint: Record<string, { toString(): string }> };
            }>;
          };
        };
      }
    ).__atlasdraw__;
    return map
      .queryRenderedFeatures({ layers: [layer] })
      .map((f) => ({
        columns: Object.keys(f.properties),
        type: String(f.properties.type),
        color: String(f.layer.paint["circle-color"]),
      }))
      .sort((a, b) => a.type.localeCompare(b.type));
  }, id);
}

test("a column colors the points at once, a filter counts what it shows, and undo takes one step", async ({
  page,
}) => {
  await openEditor(page);
  await page.evaluate((text) => {
    const data = new DataTransfer();
    data.items.add(new File([text], "sites.csv"));
    document.querySelector('[data-testid="map-editor-root"]')!.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: data,
      }),
    );
  }, CSV);
  const disclosure = page.locator('[data-testid^="layer-disclosure-dl:"]');
  const id = (await disclosure.getAttribute("data-testid", {
    timeout: 30_000,
  }))!.replace("layer-disclosure-", "");
  await expect.poll(async () => (await drawn(page, id)).length).toBe(4);
  expect((await drawn(page, id))[0].columns).toEqual([
    "type",
    "severity",
    "address",
  ]);
  const oneColor = (await drawn(page, id))[0].color;

  await disclosure.click();
  await page.getByTestId("style-tab-categorical").click();
  await expect(page.getByTestId("cat-property")).toHaveValue("type");
  const colors = async () =>
    new Map((await drawn(page, id)).map((f) => [f.type, f.color]));
  await expect
    .poll(async () => new Set((await colors()).values()).size)
    .toBe(3);
  expect([...(await colors()).values()]).not.toContain(oneColor);

  await page.getByTestId("filter-property").selectOption("severity");
  await page.getByTestId("filter-op").selectOption(">");
  await page.getByTestId("filter-value").fill("3");
  await expect.poll(async () => (await drawn(page, id)).length).toBe(2);
  await disclosure.click();
  await expect(page.getByTestId(`layer-count-${id}`)).toHaveText("2 of 4");

  // The panel records nothing for a choice that changed nothing yet, so the
  // two steps are the filter and the colors.
  const undo = page.getByRole("button", { name: "Undo" });
  await undo.click();
  await expect.poll(async () => (await drawn(page, id)).length).toBe(4);
  await expect
    .poll(async () => new Set((await colors()).values()).size)
    .toBe(3);
  await undo.click();
  await expect
    .poll(async () => [...new Set((await colors()).values())])
    .toEqual([oneColor]);
});
