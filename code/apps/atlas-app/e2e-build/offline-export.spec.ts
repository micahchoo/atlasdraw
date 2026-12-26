/**
 * An export of a map that is already drawn needs no connection. It draws the
 * view again in a second map, and in Chrome on Windows the browser's cache
 * does not answer for the basemap's tiles (packages/basemap,
 * pmtiles-protocol.ts), so they must still be in memory.
 */

import { readFile } from "node:fs/promises";

import { test, expect } from "@playwright/test";

test.use({
  // Chrome on Windows: the pmtiles library reads this text.
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  // The export is at 2x. A screen at 1x has not loaded the 2x icons yet.
  deviceScaleFactor: 1.5,
  // No other host, so the map is the bundled one. Not page.route(): that turns
  // off the cache, which has to answer for the letters and the icons.
  launchOptions: {
    args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost"],
  },
});

test("a drawn map is exported after the connection is lost", async ({
  page,
  context,
}) => {
  const loaded: string[] = [];
  page.on("response", (r) => loaded.push(r.url()));
  await page.goto("./");
  await expect(page.locator("#boot-shell")).toHaveCount(0);
  await page.getByTestId("main-menu-trigger").click();
  await page.getByTestId("main-menu-export").click();
  await page.getByTestId("export-format-png").click();
  // The map is drawn: its tiles and letters came, and nothing more comes.
  await expect(async () => {
    const before = loaded.length;
    await page.waitForTimeout(1000);
    expect(loaded.length).toBe(before);
    expect(loaded.join("\n")).toMatch(/\.pmtiles\n[^]*\.pbf/);
  }).toPass();

  await context.setOffline(true);
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 20_000 }),
    page.getByTestId("export-dialog-export").click(),
  ]);
  const png = await readFile(await download.path());
  expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
});
