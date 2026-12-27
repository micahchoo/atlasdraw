/**
 * An embed below the fold of an article on another site. The browser loads
 * its page early (loading="lazy") but gives it no animation frames until the
 * reader scrolls to it. The map must be drawn by then, and must do no work
 * after that while nobody sees it.
 */

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { test, expect } from "@playwright/test";

import { V3_WALK } from "../src/state/__tests__/fixtures/oldLinks";

let article: Server;

// A real server: Chromium takes a page that page.route() answers for one on
// the internet, and lets no such page embed one from this machine.
test.beforeAll(async ({ baseURL }) => {
  // The iframe as the Share dialog writes it (src/lib/embed.ts).
  const page = `<!doctype html><div style="height:1400px">Text</div>
    <iframe src="${baseURL}embed#${V3_WALK}" style="width:100%;aspect-ratio:16 / 10;border:0" loading="lazy" title="Atlasdraw map"></iframe>
    <div style="height:1400px">Text</div>`;
  article = createServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "text/html" }).end(page);
  });
  await new Promise<void>((resolve) => article.listen(0, "127.0.0.1", resolve));
});

test.afterAll(() => {
  article.close();
});

test("an embed below the fold draws its map before the reader gets there, then rests", async ({
  page,
  baseURL,
}) => {
  const foreign = new Set<string>();
  const tiles: string[] = [];
  await page.route(/^https:/, (route) => {
    const url = route.request().url();
    // The app itself, when E2E_BUILD_URL is the live site.
    if (url.startsWith(baseURL!)) {
      return route.continue();
    }
    foreign.add(new URL(url).host);
    if (url.endsWith("/planet")) {
      return route.fulfill({
        json: {
          tilejson: "3.0.0",
          tiles: ["https://tiles.openfreemap.org/planet/{z}/{x}/{y}.pbf"],
          minzoom: 0,
          maxzoom: 14,
        },
      });
    }
    if (url.endsWith(".pbf")) {
      tiles.push(url);
      return route.fulfill({ status: 200, body: "" });
    }
    return route.abort();
  });
  await page.addInitScript(() => {
    const counted = window as unknown as { draws: number };
    counted.draws = 0;
    const { drawElements } = WebGL2RenderingContext.prototype;
    WebGL2RenderingContext.prototype.drawElements = function (...args) {
      counted.draws++;
      return drawElements.apply(this, args);
    };
  });

  // 127.0.0.1 is another site than localhost.
  await page.goto(
    `http://127.0.0.1:${(article.address() as AddressInfo).port}/`,
  );
  // The embed's page is here, and has asked for the tile index.
  await expect.poll(() => foreign.size).toBe(1);
  await expect.poll(() => tiles.length).toBeGreaterThan(0);

  const map = page.frame({ url: /\/embed#/ })!;
  const draws = () =>
    map.evaluate(() => (window as unknown as { draws: number }).draws);
  await expect.poll(draws).toBeGreaterThan(0);
  await expect
    .poll(
      async () => {
        const before = await draws();
        await page.waitForTimeout(2000);
        return (await draws()) - before;
      },
      { timeout: 25_000 },
    )
    .toBe(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect([...foreign]).toEqual(["tiles.openfreemap.org"]);
});
