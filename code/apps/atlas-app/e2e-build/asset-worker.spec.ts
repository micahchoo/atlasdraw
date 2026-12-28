/**
 * The asset worker (public/sw.js): a later visit takes the build's hashed
 * files from the browser's cache and asks the server for none of them.
 *
 * Each test puts a small server in front of the one that serves the build. It
 * counts the requests and changes the answers, because page.route() turns the
 * browser's cache off. Every answer is stale at once, and the build's server
 * never says 304. That is a visit to Pages more than 10 minutes later, when
 * the answer comes from the other copy of the site.
 */

import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { test, expect, type BrowserContext, type Page } from "@playwright/test";

import { V2_WALK } from "../src/state/__tests__/fixtures/oldLinks";

test.use({
  serviceWorkers: "allow",
  // A trace turns the cache off for what the worker asks for.
  trace: "off",
  // No other host. Not page.route(), see above.
  launchOptions: {
    args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost"],
  },
});

interface Answer {
  status?: number;
  type?: string;
  maxAge?: number;
  body: string;
  /** The server takes the request and sends nothing. */
  never?: boolean;
}

let server: Server;
let base: string;
/** The hashed files that the server was asked for, in order. */
let asked: string[];
/** Answers that replace those of the build, by path. */
let replaced: Map<RegExp, Answer>;

test.beforeEach(async () => {
  asked = [];
  replaced = new Map();
  const build = new URL(test.info().project.use.baseURL ?? "");
  server = createServer((req, res) => {
    const { pathname } = new URL(req.url ?? "/", build);
    if (pathname.includes("/assets/")) {
      asked.push(pathname);
    }
    for (const [path, answer] of replaced) {
      if (path.test(pathname)) {
        if (answer.never) {
          return;
        }
        res.writeHead(answer.status ?? 200, {
          "Content-Type": answer.type ?? "text/javascript",
          "Cache-Control": `max-age=${answer.maxAge ?? 0}`,
        });
        res.end(answer.body);
        return;
      }
    }
    const { range } = req.headers;
    request(
      new URL(req.url ?? "/", build),
      { headers: range ? { range } : {} },
      (from) => {
        res.writeHead(from.statusCode ?? 500, {
          ...from.headers,
          "cache-control": "max-age=0",
        });
        from.pipe(res);
      },
    ).end();
  });
  await new Promise<void>((done) => server.listen(0, done));
  const { port } = server.address() as AddressInfo;
  base = `http://localhost:${port}${build.pathname}`;
});

test.afterEach(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
});

/** Open a shared map in a new tab. `asked` then holds this visit only. */
async function visit(context: BrowserContext): Promise<Page> {
  asked = [];
  const page = await context.newPage();
  await page.goto(`${base}m#${V2_WALK}`, { waitUntil: "networkidle" });
  return page;
}

/** The first visit: the browser stores the files and installs the worker. */
async function firstVisit(context: BrowserContext): Promise<string[]> {
  const page = await visit(context);
  await page.evaluate(async () => {
    const { active } = await navigator.serviceWorker.ready;
    while (active?.state !== "activated") {
      await new Promise((done) => setTimeout(done, 20));
    }
  });
  await page.close();
  return asked;
}

const hasWorker = (page: Page) =>
  page.evaluate(() => navigator.serviceWorker.controller !== null);

const theMap = (page: Page) => page.locator("canvas.maplibregl-canvas");

test("a second visit asks for no hashed file again", async ({ context }) => {
  const stored = await firstVisit(context);
  expect(stored.length).toBeGreaterThan(5);

  const page = await visit(context);
  await expect(theMap(page)).toBeVisible();
  expect(asked.filter((path) => stored.includes(path))).toEqual([]);
});

// In WebKit, a file that the worker leaves to the browser is downloaded again
// on each visit. CI has no WebKit, so this checks who gives the answer.
test("the worker answers for a street tile, and stops when the page does", async ({
  context,
}) => {
  await firstVisit(context);
  const page = await visit(context);
  replaced.set(/\/here\.pbf$/, { body: "streets" });
  const here = page.waitForResponse(/\/here\.pbf$/);
  await page.evaluate((url) => fetch(url), `${base}here.pbf`);
  expect((await here).fromServiceWorker()).toBe(true);

  // A tile that the server does not begin to send.
  let connection: "none" | "open" | "closed" = "none";
  server.prependListener("request", (req, res) => {
    if (req.url?.endsWith("/slow.pbf")) {
      connection = "open";
      res.on("close", () => (connection = "closed"));
    }
  });
  replaced.set(/\/slow\.pbf$/, { body: "", never: true });
  await page.evaluate((url) => {
    fetch(url).catch(() => {});
  }, `${base}slow.pbf`);
  await expect.poll(() => connection).toBe("open");
  // The message that shared-tiles.ts sends for a tile that nobody wants.
  await page.evaluate(
    (stop) =>
      navigator.serviceWorker.controller?.postMessage({ stop, at: Date.now() }),
    `${base}slow.pbf`,
  );
  await expect.poll(() => connection).toBe("closed");
});

test("a visitor with the worker gets a new deploy on the next visit", async ({
  context,
  request: get,
}) => {
  await firstVisit(context);
  const html = await (await get.get(`${base}m`)).text();
  const old = /index-[\w-]+\.css/.exec(html)![0];
  const css = await (await get.get(`${base}assets/${old}`)).text();
  replaced.set(/\/m$/, {
    type: "text/html",
    body: html.replaceAll(old, "index-deploy2.css"),
  });
  replaced.set(/index-deploy2\.css$/, { type: "text/css", body: css });

  const page = await visit(context);
  expect(await hasWorker(page)).toBe(true);
  await expect(theMap(page)).toBeVisible();
  expect(asked.filter((path) => path.endsWith(".css"))).toEqual([
    `${new URL(base).pathname}assets/index-deploy2.css`,
  ]);
});

test("a file that was missing in a deploy loads when it is back", async ({
  context,
}) => {
  // The browser stores the 404 too, for 10 minutes, as from Pages.
  replaced.set(/\/EmbedView-[^/]*\.js$/, {
    status: 404,
    maxAge: 600,
    body: "",
  });
  await firstVisit(context);
  replaced.clear();

  const page = await visit(context);
  expect(await hasWorker(page)).toBe(true);
  await expect(theMap(page)).toBeVisible();
});

test("the worker can be removed: a sw.js that unregisters itself", async ({
  context,
}) => {
  const stored = await firstVisit(context);
  // The text in .claude/rules/static-serving-cache-policy.md.
  replaced.set(/\/sw\.js$/, {
    body: `
      self.addEventListener("install", () => self.skipWaiting());
      self.addEventListener("activate", (event) =>
        event.waitUntil(self.registration.unregister()),
      );`,
  });
  // The release that removes the worker does not register one.
  await context.addInitScript(() => {
    navigator.serviceWorker.register = () => new Promise(() => {});
  });

  const last = await visit(context);
  await expect
    .poll(() =>
      last.evaluate(
        async () => (await navigator.serviceWorker.getRegistrations()).length,
      ),
    )
    .toBe(0);
  await last.close();

  const page = await visit(context);
  expect(await hasWorker(page)).toBe(false);
  await expect(theMap(page)).toBeVisible();
  expect(asked.filter((path) => stored.includes(path))).not.toEqual([]);
});
