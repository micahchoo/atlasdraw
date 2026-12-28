/**
 * The production smoke suite: what a visitor does first, on the build that
 * ships, under its base path (/atlasdraw/ on Pages).
 *
 * Only the UI drives it. A production build has no development hook, and
 * the first test proves that. Every test also proves that the page broke
 * no content security policy rule, logged no error, and asked other hosts
 * only for what its own policy names (the basemap's tiles and icons). Other
 * hosts get an empty answer here, so the suite needs no network; a CDN
 * the policy does not name, such as a font fallback, fails it.
 */

import { readFile } from "node:fs/promises";
import { deflateRawSync, inflateRawSync } from "node:zlib";

import { test, expect, type Page, type Response } from "@playwright/test";

import { V2_WALK } from "../src/state/__tests__/fixtures/oldLinks";

const RECT = { x0: 560, y0: 330, x1: 720, y1: 450 };

/**
 * Console errors that are not the app's: the GPU driver's notes, and the
 * browser's line for a failed response, which carries no URL. Failed
 * responses are recorded with their URL instead (watch).
 */
const NOT_OURS = [/GL Driver Message/, /^Failed to load resource/];

interface Seen {
  errors: string[];
  foreign: string[];
}

/**
 * Watch one page: policy violations (read from the page at the end), console
 * errors and uncaught exceptions, and requests to any other origin, which
 * get an empty 200.
 */
async function watch(page: Page): Promise<Seen> {
  const seen: Seen = { errors: [], foreign: [] };
  const own = new URL(test.info().project.use.baseURL ?? "").origin;
  await page.addInitScript(() => {
    const w = window as unknown as { __violations: string[] };
    w.__violations = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      w.__violations.push(`${e.effectiveDirective} ${e.blockedURI}`);
    });
    // An editor page of the same test can keep the real one, and this page
    // would then not take the test's answer.
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("atlasdraw:tile-index:")) {
        localStorage.removeItem(key);
      }
    }
  });
  page.on("console", (m) => {
    if (m.type() === "error" && !NOT_OURS.some((r) => r.test(m.text()))) {
      seen.errors.push(m.text().slice(0, 300));
    }
  });
  page.on("pageerror", (e) => seen.errors.push(`pageerror: ${e.message}`));
  page.on("response", (r) => {
    // Also the page itself: a chat app takes a link that answers 404 for a
    // dead one, although the map opens from Pages' 404.html.
    if (r.status() >= 400) {
      seen.errors.push(`HTTP ${r.status()} ${r.url()}`);
    }
  });
  await page.route(
    (url) => url.origin !== own,
    (route) => {
      seen.foreign.push(route.request().url());
      return route.fulfill({ status: 200, body: "" });
    },
  );
  return seen;
}

async function expectClean(page: Page, seen: Seen): Promise<void> {
  const violations = await page.evaluate(
    () => (window as unknown as { __violations: string[] }).__violations,
  );
  expect(violations, "content security policy violations").toEqual([]);
  expect(seen.errors, "console errors").toEqual([]);
  const policy =
    (await page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .getAttribute("content")) ?? "";
  const named = seen.foreign.filter((u) => policy.includes(new URL(u).origin));
  expect(seen.foreign, "requests to hosts the policy does not name").toEqual(
    named,
  );
}

/** Open the editor at the base path and wait for the map and the canvas. */
async function openEditor(page: Page): Promise<void> {
  await page.goto("./");
  await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible();
  await expect(page.getByTestId("main-menu-trigger")).toBeVisible();
  await expect(page.locator("#boot-shell")).toHaveCount(0);
}

/** Pick a tool on the toolbar: its radio sits under the icon, so click the label. */
async function tool(page: Page, name: string): Promise<void> {
  await page.getByTestId(`toolbar-${name}`).locator("..").click();
}

/** Pick the rectangle on the toolbar and drag one out, then go back to select. */
async function drawRectangle(page: Page): Promise<void> {
  await tool(page, "rectangle");
  await page.mouse.move(RECT.x0, RECT.y0);
  await page.mouse.down();
  await page.mouse.move(RECT.x1, RECT.y1, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.press("Escape");
}

/** The painted box on Excalidraw's static canvas, in CSS pixels; null if blank. */
function paintedBox(page: Page) {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      "canvas.excalidraw__canvas.static",
    );
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) {
      return null;
    }
    const { width, height, data } = ctx.getImageData(
      0,
      0,
      canvas.width,
      canvas.height,
    );
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] !== 0) {
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
        }
      }
    }
    if (x1 < 0) {
      return null;
    }
    const plate = canvas.getBoundingClientRect();
    const scale = canvas.width / plate.width;
    return {
      width: (x1 - x0) / scale,
      height: (y1 - y0) / scale,
      middle: {
        x: plate.left + (x0 + x1) / 2 / scale,
        y: plate.top + (y0 + y1) / 2 / scale,
      },
    };
  });
}

/** The drawing is painted; at the size it was drawn unless `anySize`. */
async function expectRectangle(page: Page, anySize = false): Promise<void> {
  await expect
    .poll(() => paintedBox(page), {
      message: "the rectangle is drawn",
      // A saved map was painted up to 25 s late on an overloaded computer.
      timeout: 45_000,
    })
    .not.toBeNull();
  if (anySize) {
    return;
  }
  const box = (await paintedBox(page))!;
  expect(box.width).toBeGreaterThan(RECT.x1 - RECT.x0 - 8);
  expect(box.width).toBeLessThan(RECT.x1 - RECT.x0 + 8);
}

/** Draw, then take the link from the Share dialog. */
async function shareLink(page: Page): Promise<string> {
  await openEditor(page);
  await drawRectangle(page);
  await page.getByTestId("main-menu-trigger").click();
  await page.getByTestId("main-menu-share").click();
  return page.getByTestId("share-dialog-url").inputValue();
}

test("the editor boots under its base path, without the development hook", async ({
  page,
}) => {
  const seen = await watch(page);
  await openEditor(page);
  expect(await page.evaluate(() => "__atlasdraw__" in window)).toBe(false);
  // MapLibre's worker loads from the build (lib/maplibreWorker.ts); a wrong
  // worker URL logs "Worker failed to load" and the map paints no tiles.
  await page.waitForTimeout(1500);
  await expectClean(page, seen);
});

test("the page preloads the two large scripts that both routes load, and fetches each once", async ({
  page,
}) => {
  const visit = async (route: string) => {
    // The page as it was served: at run time Vite adds preload links too.
    const html = (await (await page.goto(route))?.text()) ?? "";
    await expect(page.locator("#boot-shell")).toHaveCount(0);
    const scripts = await page.evaluate(() =>
      (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
        .map((e) => ({
          path: new URL(e.name).pathname,
          size: e.decodedBodySize,
        }))
        .filter((e) => e.path.endsWith(".js"))
        .sort((a, b) => b.size - a.size),
    );
    const preloads = html.match(/<link rel="modulepreload"[^>]*>/g) ?? [];
    return { scripts, preloads: preloads.join("\n") };
  };
  const editor = await visit("./");
  const viewer = await visit("./m");
  // Not the editor's own code: a reader of a shared map never needs it.
  const shared = editor.scripts
    .map(({ path }) => path)
    .filter((path) => viewer.scripts.some((e) => e.path === path));
  // MapLibre's code by its name (stableChunks in vite.config.ts), without the
  // part that its worker also loads, which a script of the page names.
  const maplibre = shared.find((path) =>
    /\/maplibre-(?!gl-shared-)[^/]+$/.test(path),
  );
  expect(maplibre).toBeDefined();
  for (const large of [shared[0], maplibre]) {
    for (const { scripts, preloads } of [editor, viewer]) {
      expect(preloads).toContain(`href="${large}"`);
      expect(scripts.filter((e) => e.path === large)).toHaveLength(1);
    }
  }
});

test("the page asks for the code of its own route before the entry script runs, and fetches each file once", async ({
  context,
}) => {
  const visit = async (route: string) => {
    const page = await context.newPage();
    const seen = await watch(page);
    const asked: string[] = [];
    page.on("request", (r) => {
      if (/\/assets\/[^/]+\.(js|css)$/.test(r.url())) {
        asked.push(r.url().split("/").pop()!);
      }
    });
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let entry = "";
    await page.route(/\/assets\/index-[^/]*\.js$/, async (r) => {
      // The drawing engine's chunk has the same name; the entry comes first.
      entry ||= r.request().url();
      if (r.request().url() === entry) {
        await held;
      }
      await r.continue();
    });
    await page.goto(route, { waitUntil: "commit" });
    const root = route === "./" ? "MapEditor" : "EmbedView";
    await expect
      .poll(() => asked.map((file) => file.replace(/-[\w-]{8}\./, ".")))
      .toEqual(
        expect.arrayContaining([
          `${root}.js`,
          `${root}.css`,
          "maplibre-gl-shared.js",
          "fonts.js",
          "fonts.css",
        ]),
      );
    const early = [...asked];
    release();
    await expect(page.locator("#boot-shell")).toHaveCount(0);
    await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();
    await expectClean(page, seen);
    // The map's worker asks for MapLibre's shared chunk too, and page.route
    // turns off the cache that answers it.
    const fetched = await page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .map((e) => e.name.split("/").pop()!),
    );
    for (const file of early.filter((f) => !/^maplibre-gl-shared/.test(f))) {
      expect(fetched.filter((f) => f === file)).toEqual([file]);
    }
    await page.close();
    return early;
  };
  const editor = await visit("./");
  const map = `v3:${deflateRawSync(
    JSON.stringify({ camera: [-9.1468, 38.7062, 12], elements: [] }),
  ).toString("base64url")}`;
  const viewer = await visit(`./m#${map}`);
  const embed = await visit(`./embed#${map}`);

  expect(editor.filter((file) => file.startsWith("EmbedView"))).toEqual([]);
  // The engine and the fork's editor: a reader never needs them.
  expect(editor.filter((file) => /^index-.*\.js$/.test(file))).toHaveLength(2);
  for (const reader of [viewer, embed]) {
    expect(
      reader.filter((file) => /^(MapEditor|atlasdraw)-/.test(file)),
    ).toEqual([]);
    expect(reader.filter((file) => /^index-.*\.js$/.test(file))).toHaveLength(
      1,
    );
  }
});

test("a drawing is saved and is there after a reload", async ({ page }) => {
  const seen = await watch(page);
  await openEditor(page);
  await drawRectangle(page);
  await expect(page.getByTestId("status-bar-saved")).toHaveText("Saved", {
    timeout: 20_000,
  });

  await page.reload();
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible();
  await expectRectangle(page);
  await expectClean(page, seen);
});

test("a drawing made just before a reload is there after it", async ({
  page,
}) => {
  test.slow();
  const seen = await watch(page);
  await openEditor(page);
  // A first visit: nothing is saved yet, and the autosave waits a second.
  await drawRectangle(page);
  await page.reload();

  await expect(page.locator(".excalidraw canvas").first()).toBeVisible();
  await expectRectangle(page);
  await expectClean(page, seen);
});

/** The colour most painted pixels of the drawing have, as "r,g,b". */
function inkColour(page: Page) {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      "canvas.excalidraw__canvas.static",
    )!;
    const { data } = canvas
      .getContext("2d")!
      .getImageData(0, 0, canvas.width, canvas.height);
    const count = new Map<string, number>();
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 255) {
        const ink = `${data[i]},${data[i + 1]},${data[i + 2]}`;
        count.set(ink, (count.get(ink) ?? 0) + 1);
      }
    }
    return [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
  });
}

test("the next visit draws in the style that was chosen last", async ({
  context,
}) => {
  let page = await context.newPage();
  let seen = await watch(page);
  const wide = () => page.getByTestId("strokeWidth-extraBold");
  const dashed = () => page.getByTitle("Dashed").locator("input");
  const elbow = () => page.getByTestId("elbow-arrow");
  const endHead = () => page.getByRole("button", { name: "arrowhead_end" });
  const noHead = () => page.getByRole("button", { name: "None", exact: true });

  await openEditor(page);
  await tool(page, "arrow");
  await elbow().locator("..").click();
  await endHead().click();
  await noHead().click();
  await tool(page, "rectangle");
  await page.getByTestId("color-top-pick-#e03131").click();
  await wide().locator("..").click();
  await dashed().locator("..").click();
  await expect(dashed()).toBeChecked();
  // At once: a visit can end right after the last press.
  await page.reload();
  await expect(page.locator("#boot-shell")).toHaveCount(0);
  await tool(page, "rectangle");
  await expect(wide()).toBeChecked();
  await expect(dashed()).toBeChecked();
  await tool(page, "arrow");
  await expect(elbow()).toBeChecked();
  // The list opens with the focus on the head in use.
  await endHead().click();
  await expect(noHead()).toBeFocused();
  await expectClean(page, seen);
  await page.close();

  page = await context.newPage();
  seen = await watch(page);
  await openEditor(page);
  await tool(page, "rectangle");
  await expect(wide()).toBeChecked();
  await expect(dashed()).toBeChecked();
  await drawRectangle(page);
  await expectRectangle(page);
  expect(await inkColour(page)).toBe("224,49,49");
  await expectClean(page, seen);
});

test("a share link opens the drawing in the viewer, under the base path", async ({
  page,
}) => {
  const seen = await watch(page);
  const url = await shareLink(page);
  const base = test.info().project.use.baseURL ?? "";
  expect(url.startsWith(`${base}m#v3:`), url).toBe(true);

  const viewer = await page.context().newPage();
  const viewerSeen = await watch(viewer);
  await viewer.goto(url);
  await expect(viewer.getByTestId("viewer-head")).toBeVisible();
  await expect(viewer.locator("canvas.maplibregl-canvas")).toBeVisible();
  await expectRectangle(viewer);
  await expectClean(page, seen);
  await expectClean(viewer, viewerSeen);
});

test("a link from before v3 opens, and is not called damaged when its zip reader does not load", async ({
  page,
}) => {
  await watch(page);
  // The one link form that is a zip, so the one that fetches the reader.
  const [reader] = await Promise.all([
    page.waitForResponse(/\/atlasdraw-[^/]*\.js$/),
    page.goto(`./m#${V2_WALK}`),
  ]);
  await expect(page.getByTestId("viewer-head")).toBeVisible();
  await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();

  const offline = await page.context().newPage();
  await watch(offline);
  await offline.route(reader.url(), (route) => route.abort());
  await offline.goto(`./m#${V2_WALK}`);
  await expect(offline.getByTestId("viewer-error")).toContainText(
    "A part of Atlasdraw did not load. Check your connection, then reload.",
  );
  await expect(offline.getByTestId("viewer-error")).not.toContainText(
    "damaged",
  );
});

for (const [route, root] of [
  ["./", "MapEditor"],
  [`./m#${V2_WALK}`, "EmbedView"],
]) {
  test(`when the code of ${root} does not load, the page names the connection, not saved changes, and Reload opens the map`, async ({
    page,
  }) => {
    await watch(page);
    const code = `**/${root}-*.js`;
    await page.route(code, (r) => r.abort());
    await page.goto(route);
    const screen = page.getByTestId("error-boundary");
    await expect(screen).toContainText(
      "A part of Atlasdraw did not load. Check your connection, then reload.",
    );
    await expect(screen).not.toContainText("Your changes");

    await page.unroute(code);
    await screen.getByRole("button", { name: "Reload Atlasdraw" }).click();
    await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();
    await expect(screen).toHaveCount(0);
  });
}

test("when the code of a page arrives but throws, the crash screen shows where", async ({
  page,
}) => {
  await page.route("**/EmbedView-*.js", (r) =>
    r.fulfill({
      contentType: "text/javascript",
      body: 'function startsBadly() { throw new Error("boom"); } startsBadly();',
    }),
  );
  await page.goto(`./m#${V2_WALK}`);
  const details = page.getByTestId("error-boundary").locator("pre");
  await expect(details).toContainText("boom");
  await expect(details).toContainText("startsBadly");
});

test("an embed link shows the drawing without the editor, under the base path", async ({
  page,
}) => {
  const seen = await watch(page);
  const url = await shareLink(page);
  const embedUrl = url.replace("/m#", "/embed#");
  // Embeds are on by default (VITE_EMBED_ENABLED): the dialog offers the
  // snippet for this same URL.
  await expect(page.getByTestId("embed-snippet")).toHaveValue(
    new RegExp(`src="${embedUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`),
  );

  const embed = await page.context().newPage();
  const embedSeen = await watch(embed);
  await embed.goto(embedUrl);
  await expect(embed.locator("canvas.maplibregl-canvas")).toBeVisible();
  // The embed frames the drawing itself (hooks/useEmbedCamera.ts), so its
  // size on screen is the embed's choice.
  await expectRectangle(embed, true);
  await expect(embed.getByRole("radio", { name: "Rectangle" })).toHaveCount(0);
  await expect(embed.getByTestId("viewer-head")).toHaveCount(0);
  await expectClean(page, seen);
  await expectClean(embed, embedSeen);
});

test("text takes the drawing font from the page's own origin", async ({
  page,
}) => {
  const seen = await watch(page);
  const fonts: string[] = [];
  page.on("request", (r) => {
    if (r.resourceType() === "font") {
      fonts.push(r.url());
    }
  });
  await openEditor(page);
  await tool(page, "text");
  await page.mouse.click(600, 400);
  await page.keyboard.type("Atlas");
  await page.keyboard.press("Escape");

  await expect
    .poll(() => page.evaluate(() => document.fonts.check("20px Excalifont")))
    .toBe(true);
  const own = new URL(test.info().project.use.baseURL ?? "").origin;
  expect(fonts.length, "a font was fetched").toBeGreaterThan(0);
  expect(fonts.filter((f) => !f.startsWith(own))).toEqual([]);
  await expectClean(page, seen);
});

/**
 * Write a Japanese note, then take the link from the Share dialog. CI's system
 * font has these two characters only. If you change them, make the font again
 * (noto-sans-jp-two-characters.LICENSE.txt) and change the fc-list line in ci.yml.
 */
async function shareJapaneseNote(page: Page): Promise<string> {
  await openEditor(page);
  await tool(page, "text");
  await page.mouse.click(600, 400);
  await page.keyboard.insertText("日本");
  await page.keyboard.press("Escape");
  await page.getByTestId("main-menu-trigger").click();
  await page.getByTestId("main-menu-share").click();
  return page.getByTestId("share-dialog-url").inputValue();
}

/** A link to the same map after `edit`. */
function editLink(url: string, edit: (map: any) => object): string {
  const [page, packed] = url.split("v3:");
  const map = JSON.parse(
    inflateRawSync(Buffer.from(packed, "base64url")).toString(),
  );
  const bytes = deflateRawSync(JSON.stringify(edit(map)));
  return `${page}v3:${bytes.toString("base64url")}`;
}

/** The same map with its note 8 pixels high. */
function withSmallNote(url: string): string {
  return editLink(url, (map) => {
    const [note] = map.elements;
    note.fontSize = 8 * note.unit;
    return map;
  });
}

/** How many faces of the CJK font the page knows, and how many it has. */
function cjkFaces(page: Page) {
  return page.evaluate(() => {
    const faces = [...document.fonts].filter((f) => f.family === "Xiaolai");
    const asked = faces.filter((f) => f.status !== "unloaded");
    const loaded = faces.filter((f) => f.status === "loaded");
    return {
      known: faces.length,
      asked: asked.length,
      loaded: loaded.length,
    };
  });
}

/** The basemap's tiles, which answer only when `answer` is called. */
async function holdTiles(page: Page) {
  let answer!: () => void;
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("https://tiles.openfreemap.org/planet", (route) =>
    route.fulfill({
      json: {
        tilejson: "3.0.0",
        tiles: ["https://tiles.openfreemap.org/planet/{z}/{x}/{y}.pbf"],
        minzoom: 0,
        maxzoom: 14,
      },
    }),
  );
  // The icons do not come; an empty answer would be an error of its own.
  await page.route(/openfreemap\.org\/sprites\//, (route) => route.abort());
  await page.route(/openfreemap\.org\/planet\/.*\.pbf$/, async (route) => {
    await held;
    await route.fulfill({ status: 200, body: "" });
  });
  return answer;
}

const ENTRY = /\/assets\/index-[^/]*\.js$/;
/** MapLibre's code, without the part that its worker also loads. */
const MAPLIBRE = /\/assets\/maplibre-(?!gl-)[^/]*\.js$/;
/** The viewer's last big script, which the early tile waits for. */
const LAST_CODE = /\/assets\/maplibre-gl-shared-[^/]*\.js$/;

/** Hold a script back until `send` is called. */
async function holdScript(page: Page, script: RegExp) {
  let send!: () => void;
  const held = new Promise<void>((resolve) => (send = resolve));
  await page.route(script, async (route) => {
    await held;
    await route.continue();
  });
  return send;
}

/**
 * The map's one rectangle at the Belem Tower in Lisbon, at street zoom, on the
 * default basemap or another one.
 */
function atStreetZoom(url: string, basemap?: string): string {
  const [lng, lat, zoom] = [-9.1468, 38.7062, 17];
  // The drawing's coordinates: Web Mercator, with 2^31 units round the Earth.
  const north = Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI);
  const unit = 2 ** (22 - zoom);
  return editLink(url, ({ elements: [rectangle] }) => ({
    ...(basemap ? { basemap } : {}),
    camera: [lng, lat, zoom],
    elements: [
      {
        ...rectangle,
        unit,
        x: Math.round((lng / 360) * 2 ** 31),
        y: Math.round(-north * 2 ** 31),
        width: 160 * unit,
        height: 120 * unit,
      },
    ],
  }));
}

test("a shared street map asks for its tile when the viewer's code is here, and once", async ({
  page,
}) => {
  await openEditor(page);
  await drawRectangle(page);
  const url = atStreetZoom(await shareLink(page));
  const viewer = await page.context().newPage();
  const seen = await watch(viewer);
  (await holdTiles(viewer))();
  const tiles: string[] = [];
  viewer.on("request", (r) => {
    if (r.url().endsWith(".pbf")) {
      tiles.push(new URL(r.url()).pathname);
    }
  });
  // After a first byte that took long the page does not wait, and a busy
  // machine can be that slow.
  await viewer.addInitScript(() =>
    Object.defineProperty(
      PerformanceNavigationTiming.prototype,
      "responseStart",
      {
        get(this: PerformanceNavigationTiming) {
          return this.requestStart;
        },
      },
    ),
  );
  const sendLastCode = await holdScript(viewer, LAST_CODE);
  const sendMapLibre = await holdScript(viewer, MAPLIBRE);
  const index = viewer.waitForRequest(/\/planet$/);
  await viewer.goto(url, { waitUntil: "commit" });
  await index;
  await viewer.waitForTimeout(500);
  expect(tiles).toEqual([]);

  // No map can run without MapLibre: this is the page's own request.
  sendLastCode();
  await expect.poll(() => tiles).toEqual(["/planet/14/7775/6278.pbf"]);

  sendMapLibre();
  await expect.poll(() => paintedBox(viewer)).not.toBeNull();
  await viewer.waitForTimeout(1500);
  expect(tiles).toEqual(["/planet/14/7775/6278.pbf"]);
  await expectClean(viewer, seen);
});

test("the editor, and a link with another basemap, ask no tile host before the scripts arrive", async ({
  page,
}) => {
  await openEditor(page);
  await drawRectangle(page);
  const url = await shareLink(page);
  const own = new URL(url).origin;
  for (const address of [
    atStreetZoom(url).replace("/m#", "/#open:"),
    atStreetZoom(url, "osm"),
  ]) {
    const visitor = await page.context().newPage();
    const foreign: string[] = [];
    visitor.on("request", (r) => {
      if (r.url().startsWith("http") && !r.url().startsWith(own)) {
        foreign.push(r.url());
      }
    });
    await holdScript(visitor, ENTRY);
    await visitor.goto(address, { waitUntil: "commit" });
    await expect(visitor.locator("#boot-shell")).toBeVisible();
    await visitor.waitForTimeout(1000);
    expect(foreign, address).toEqual([]);
    await visitor.close();
  }
});

test("a shared map with Japanese text shows it at once, and loads its font after the map's tiles", async ({
  page,
}) => {
  const url = await shareJapaneseNote(page);
  const viewer = await page.context().newPage();
  const seen = await watch(viewer);
  const answerTiles = await holdTiles(viewer);
  let sendFont!: () => void;
  const fontHeld = new Promise<void>((resolve) => (sendFont = resolve));
  await viewer.route(/Xiaolai.*\.woff2/, async (route) => {
    await fontHeld;
    await route.continue();
  });
  const tile = viewer.waitForRequest(/\.pbf$/);
  await viewer.goto(url);
  await tile;
  await expect.poll(() => paintedBox(viewer)).not.toBeNull();
  await viewer.waitForTimeout(2000);
  expect((await cjkFaces(viewer)).known).toBe(0);

  answerTiles();
  await expect
    .poll(async () => (await cjkFaces(viewer)).asked)
    .toBeGreaterThan(0);
  // A system font still shows the text while its own font downloads.
  expect(await paintedBox(viewer)).not.toBeNull();
  sendFont();
  await expect
    .poll(async () => (await cjkFaces(viewer)).loaded)
    .toBeGreaterThan(0);
  expect(await paintedBox(viewer)).not.toBeNull();
  await expectClean(viewer, seen);
});

test("a shared map with Japanese text gets its font when the tiles never answer", async ({
  page,
}) => {
  const url = await shareJapaneseNote(page);
  const viewer = await page.context().newPage();
  const seen = await watch(viewer);
  await holdTiles(viewer);
  await viewer.goto(url);
  await expect
    .poll(async () => (await cjkFaces(viewer)).loaded, { timeout: 25_000 })
    .toBeGreaterThan(0);
  await expectClean(viewer, seen);
});

test("a Japanese note too small to draw downloads no font until the reader zooms in", async ({
  page,
}) => {
  const url = await shareJapaneseNote(page);
  const viewer = await page.context().newPage();
  const seen = await watch(viewer);
  await viewer.goto(withSmallNote(url));
  await expect.poll(async () => (await cjkFaces(viewer)).known).toBe(209);
  await viewer.waitForTimeout(1500);
  expect((await cjkFaces(viewer)).asked).toBe(0);
  expect(await paintedBox(viewer)).toBeNull();

  await viewer.mouse.move(640, 400);
  await viewer.mouse.wheel(0, -1500);
  await expect
    .poll(async () => (await cjkFaces(viewer)).loaded)
    .toBeGreaterThan(0);
  await expectClean(viewer, seen);
});

test("a rare character fetches its part of the drawing font when it is typed", async ({
  page,
}) => {
  const seen = await watch(page);
  await openEditor(page);
  await tool(page, "text");
  await page.mouse.click(600, 400);
  await page.keyboard.type("Atlas");
  await expect
    .poll(() => page.evaluate(() => document.fonts.check("20px Excalifont")))
    .toBe(true);

  // The sum sign is in a part of Excalifont that is under Vite's 4 KB inline
  // limit. Inlined, every visitor downloads it and no request shows here.
  const [font] = await Promise.all([
    page.waitForResponse(/Excalifont.*\.woff2/),
    page.keyboard.type("\u2211"),
  ]);
  const own = new URL(test.info().project.use.baseURL ?? "").origin;
  expect(new URL(font.url()).origin).toBe(own);
  expect((await font.body()).length).toBeLessThan(4096);
  await expect
    .poll(() =>
      page.evaluate(() => document.fonts.check("20px Excalifont", "\u2211")),
    )
    .toBe(true);
  await expectClean(page, seen);
});

test("place search finds a city in the shipped build", async ({ page }) => {
  const seen = await watch(page);
  await openEditor(page);
  await page.getByTestId("geo-search-input").fill("Bengaluru");
  await expect(page.getByTestId("geo-search-result").first()).toContainText(
    /Bengaluru/i,
  );
  await expectClean(page, seen);
});

/** Open the Export dialog from the menu, at one of its formats. */
async function openExport(page: Page, format: "png" | "pdf"): Promise<void> {
  await page.getByTestId("main-menu-trigger").click();
  await page.getByTestId("main-menu-export").click();
  await page.getByTestId(`export-format-${format}`).click();
}

test("Export and About open after a new deploy has removed their files", async ({
  page,
}) => {
  // What each dialog needs, loaded without a click.
  const loaded = Promise.all(
    [
      /ExportDialog.*\.js$/,
      /ExportDialog.*\.css$/,
      /AboutDialog.*\.js$/,
      /AttributeTable.*\.js$/,
      /AttributeTable.*\.css$/,
    ].map((file) =>
      page.waitForResponse(file).then((response) => response.finished()),
    ),
  );
  await openEditor(page);
  await loaded;
  await page.route("**/assets/**", (route) => route.fulfill({ status: 404 }));

  await openExport(page, "png");
  await expect(page.getByTestId("export-dialog-export")).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.getByTestId("main-menu-trigger").click();
  await page.getByTestId("main-menu-about").click();
  await expect(page.getByTestId("about-dialog-overlay")).toBeVisible();
});

test("a dialog whose code did not load leaves the map open and says so", async ({
  page,
}) => {
  await page.route("**/ExportDialog*.js", (route) => route.abort());
  await openEditor(page);
  await drawRectangle(page);
  // Twice: the menu must work again after the first failure.
  for (let i = 1; i <= 2; i++) {
    await page.getByTestId("main-menu-trigger").click();
    await page.getByTestId("main-menu-export").click();
    await expect(page.getByTestId("toast-error")).toHaveCount(i);
  }
  await expect(page.getByTestId("toast-error").first()).toContainText(
    "This window did not load. Check your connection, then reload the page.",
  );
  await expectRectangle(page);
  await expect(page.getByTestId("main-menu-trigger")).toBeFocused();
});

for (const route of ["editor", "viewer", "embed"] as const) {
  test(`${route}: when the first script does not load, the page says so and Reload opens the map`, async ({
    page,
  }) => {
    const link = await shareLink(page);
    const url = {
      editor: "./",
      viewer: link,
      embed: link.replace("/m#", "/embed#"),
    }[route];
    // The same file on all three pages.
    const entry = await page
      .locator('script[type="module"][src]')
      .getAttribute("src");
    expect(entry).toMatch(/\.js$/);

    const opened = await page.context().newPage();
    const seen = await watch(opened);
    await opened.route(`**${entry}`, (r) => r.abort());
    await opened.goto(url);
    await expect(opened.getByRole("alert")).toContainText(
      "Atlasdraw did not load. Check your connection, then reload.",
    );
    await expectClean(opened, seen);

    const before = opened.url();
    await opened.unroute(`**${entry}`);
    await opened.getByRole("button", { name: "Reload" }).click();
    await expect(opened.locator("canvas.maplibregl-canvas")).toBeVisible();
    await expect(opened.locator("#boot-shell")).toHaveCount(0);
    expect(opened.url()).toBe(before);
    if (route !== "editor") {
      await expectRectangle(opened, route === "embed");
    }
    await expectClean(opened, seen);
  });
}

/** Press Export and return the bytes of the file that downloads. */
async function exportFile(page: Page): Promise<Buffer> {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("export-dialog-export").click(),
  ]);
  return readFile(await download.path());
}

test("a PNG export does not download the PDF writer; a PDF export does", async ({
  page,
}) => {
  const seen = await watch(page);
  await openEditor(page);
  await drawRectangle(page);
  // The CJK font table (114 KB of script) loads when the browser is idle.
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.fonts].some((f) => f.family === "Xiaolai"),
      ),
    )
    .toBe(true);
  const scripts: Response[] = [];
  page.on("response", (r) => {
    if (r.request().resourceType() === "script") {
      scripts.push(r);
    }
  });
  // The decoded size: the same whether or not the server compresses.
  const scriptBytes = async () => {
    const bodies = await Promise.all(scripts.map((r) => r.body()));
    return bodies.reduce((sum, body) => sum + body.length, 0);
  };

  await openExport(page, "png");
  const png = await exportFile(page);
  expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
  // The dialogs are about 15 KB of script, and may have loaded already when
  // the browser was idle; the PDF writer is over 500 KB.
  expect(await scriptBytes()).toBeLessThan(50_000);

  await openExport(page, "pdf");
  const pdf = await exportFile(page);
  expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  expect(await scriptBytes()).toBeGreaterThan(400_000);
  await expectClean(page, seen);
});

test("the PDF writer downloads when PDF is chosen, before the press, and not for a PNG", async ({
  page,
}) => {
  const seen = await watch(page);
  await openEditor(page);
  const writers: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/print-pdf")) {
      writers.push(r.url());
    }
  });
  await openExport(page, "png");
  await expect(page.getByTestId("export-png-pixel-ratio")).toBeVisible();
  expect(writers).toEqual([]);

  await page.getByTestId("export-format-pdf").click();
  await expect.poll(() => writers.length).toBe(1);
  // The press must ask for the same file, or the early download is wasted.
  await exportFile(page);
  expect(new Set(writers).size).toBe(1);
  await expectClean(page, seen);
});

test("the next print, also after a reload, has the paper of the last PDF", async ({
  page,
}) => {
  const seen = await watch(page);
  const size = page.getByTestId("export-pdf-page-size");
  const turn = page.getByTestId("export-pdf-orientation");
  await openEditor(page);
  await openExport(page, "pdf");
  // The test browser is en-US.
  await expect(size).toHaveValue("letter");
  await expect(turn).toHaveValue("landscape");
  await size.selectOption("a4");
  await turn.selectOption("portrait");
  await exportFile(page);
  await expect(size).toHaveCount(0);

  await openExport(page, "pdf");
  await expect(size).toHaveValue("a4");
  await expect(turn).toHaveValue("portrait");
  await page.reload();
  await expect(page.locator("#boot-shell")).toHaveCount(0);
  await openExport(page, "pdf");
  await expect(size).toHaveValue("a4");
  await expect(turn).toHaveValue("portrait");
  await expectClean(page, seen);
});

test("a PDF is made when the connection was lost as the dialog opened and is back at the press", async ({
  page,
  context,
}) => {
  await watch(page);
  await openEditor(page);
  await openExport(page, "png");
  await context.setOffline(true);
  const failed = page.waitForEvent("requestfailed", (r) =>
    r.url().includes("/print-pdf"),
  );
  await page.getByTestId("export-format-pdf").click();
  await failed;
  await context.setOffline(false);

  const pdf = await exportFile(page);
  expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
});

/** Drop one of the fork's image fixtures on the canvas. Both hold a scene. */
async function dropSceneImage(page: Page, ext: "svg" | "png"): Promise<void> {
  const name = `smiley_embedded_v2.${ext}`;
  const base64 = await readFile(
    `../../packages/excalidraw/tests/fixtures/${name}`,
    "base64",
  );
  await page.evaluate(
    ([base64, name, type]) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], name, { type }));
      document.querySelector(".excalidraw canvas.interactive")!.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
    },
    [base64, name, ext === "svg" ? "image/svg+xml" : "image/png"],
  );
}

test("a dropped SVG opens its scene; the code that unpacks it loads at the drop", async ({
  page,
}) => {
  const seen = await watch(page);
  await openEditor(page);
  const scripts: string[] = [];
  page.on("request", (r) => {
    if (r.resourceType() === "script") {
      scripts.push(r.url());
    }
  });

  await dropSceneImage(page, "svg");

  await expect(page.getByTestId("toast-success")).toContainText("Opened");
  await expectRectangle(page, true);
  // None: the unpacker is back in what every visitor downloads at boot.
  expect(scripts.filter((url) => url.includes("/pako"))).not.toEqual([]);
  await expectClean(page, seen);
});

for (const ext of ["svg", "png"] as const) {
  test(`a dropped ${ext} scene is not placed as a picture when its unpacker did not load`, async ({
    page,
  }) => {
    await watch(page);
    await openEditor(page);
    await page.route("**/pako*.js", (route) => route.abort());
    await dropSceneImage(page, ext);
    await expect(page.getByRole("dialog")).toContainText(
      "The code that reads this file did not load. Check your connection, save the map, then reload the page.",
    );
    expect(await paintedBox(page)).toBeNull();
  });
}

test("a PDF export says in plain words that its code did not load", async ({
  page,
}) => {
  await watch(page);
  await openEditor(page);
  await openExport(page, "pdf");
  await page.route("**/*.js", (route) => route.abort());
  await page.getByTestId("export-dialog-export").click();
  await expect(page.getByTestId("export-pdf-error")).toHaveText(
    "The PDF writer did not load. Check your connection, save the map, then reload the page.",
  );
  await expect(page.getByTestId("export-dialog-export")).toBeEnabled();
});

test("an import says that the importer did not load, and does not blame the file", async ({
  page,
}) => {
  await watch(page);
  await openEditor(page);
  const drop = () =>
    page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(["name,lat,lng\nParis,48.9,2.4\n"], "s.csv"));
      document.querySelector('[data-testid="map-editor-root"]')!.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
    });
  // As after a deploy that changed the importer.
  await page.route("**/import.worker*.js", (r) => r.fulfill({ status: 404 }));
  await drop();
  await expect(page.getByTestId("toast-error")).toContainText(
    "The importer did not load. Check your connection, then reload the page.",
  );

  // An importer that loads and then crashes is not a connection fault.
  await page.route("**/import.worker*.js", (r) =>
    r.fulfill({
      contentType: "text/javascript",
      body: "onmessage = () => { throw new Error('crash'); };",
    }),
  );
  await drop();
  await expect(page.getByTestId("toast-error").last()).toContainText(
    "s.csv: import failed unexpectedly",
  );
});

test("the editor, the viewer and the embed say that the map did not load when its style file did not come", async ({
  page,
}) => {
  const context = page.context();
  await context.route("**/openfreemap-bright*.js", (route) => route.abort());
  const words =
    "The map did not load. Check your connection, then reload the page.";
  await watch(page);
  await openEditor(page);
  await expect(page.getByText(words)).toBeVisible();
  await drawRectangle(page);
  const url = await shareLink(page);

  for (const address of [url, url.replace("/m#", "/embed#")]) {
    const reader = await context.newPage();
    await watch(reader);
    await reader.goto(address);
    await expect(reader.getByText(words)).toBeVisible();
    await expect.poll(() => paintedBox(reader)).not.toBeNull();
  }
});

/** A picture made in the page: noise of a camera's size, or a PNG with a hole. */
async function madePhoto(
  page: Page,
  type: "image/jpeg" | "image/png",
): Promise<Buffer> {
  const base64 = await page.evaluate(async (type) => {
    const c = document.createElement("canvas");
    [c.width, c.height] = type === "image/jpeg" ? [4032, 3024] : [1600, 800];
    const ctx = c.getContext("2d")!;
    const image = ctx.createImageData(c.width, c.height);
    const pixels = new Uint32Array(image.data.buffer);
    // xorshift: the same noise in every run.
    for (let i = 0, x = 1; i < pixels.length; i++) {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      pixels[i] = 0xff000000 | x;
    }
    ctx.putImageData(image, 0, 0);
    if (type === "image/png") {
      ctx.clearRect(0, 0, c.width / 2, c.height);
    }
    return c.toDataURL(type, 0.9).split(",")[1];
  }, type);
  return Buffer.from(base64, "base64");
}

/** The JPEG with the EXIF of a phone held upright: orientation 6, made-up GPS. */
function withExif(jpeg: Buffer): Buffer {
  const u16 = (...ns: number[]) =>
    Buffer.concat(ns.map((n) => Buffer.from([n >> 8, n & 255])));
  // One IFD entry: tag, type, count, value (4 bytes).
  const entry = (tag: number, type: number, count: number, value: Buffer) =>
    Buffer.concat([u16(tag, type, 0, count), value]);
  const tiff = Buffer.concat([
    Buffer.from("MM"),
    u16(42, 0, 8),
    // IFD0 at 8: Orientation, and the place of the GPS IFD at 38.
    u16(2),
    entry(0x0112, 3, 1, u16(6, 0)),
    entry(0x8825, 4, 1, u16(0, 38)),
    u16(0, 0),
    // GPS IFD: 10 degrees north, at 68.
    u16(2),
    entry(1, 2, 2, Buffer.from("N\0\0\0")),
    entry(2, 5, 3, u16(0, 68)),
    u16(0, 0),
    u16(0, 10, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1),
  ]);
  const body = Buffer.concat([Buffer.from("Exif\0\0"), tiff]);
  return Buffer.concat([
    jpeg.subarray(0, 2),
    u16(0xffe1, body.length + 2),
    body,
    jpeg.subarray(2),
  ]);
}

/** Drop a pin, pick a photo for it, and press Save without a wait. */
async function pinWithPhoto(
  page: Page,
  mimeType: string,
  buffer: Buffer,
): Promise<void> {
  await page.getByTestId("pin-tool-button").click();
  await page.mouse.click(640, 400);
  await page
    .getByTestId("pin-details-photo-input")
    .setInputFiles({ name: "photo", mimeType, buffer });
  await page.getByTestId("pin-details-save").click();
  await expect(page.getByTestId("pin-details-dialog")).toHaveCount(0);
}

/** The photo in the open popup: its bytes, its size, its top left alpha. */
async function popupPhoto(page: Page) {
  const photo = page.getByTestId("pin-popup-photo");
  await expect(photo).toBeVisible();
  const { base64, ...shown } = await photo.evaluate(async (el) => {
    const img = el as HTMLImageElement;
    await img.decode();
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    return {
      base64: img.src.split(",")[1],
      size: [img.naturalWidth, img.naturalHeight],
      alpha: ctx.getImageData(0, 0, 1, 1).data[3],
    };
  });
  return { ...shown, bytes: Buffer.from(base64, "base64") };
}

test("a pin's camera photo fits in a link: small, upright, without its GPS", async ({
  page,
}) => {
  const seen = await watch(page);
  await openEditor(page);
  const picked = withExif(await madePhoto(page, "image/jpeg"));
  expect(picked.length).toBeGreaterThan(4 << 20);
  await pinWithPhoto(page, "image/jpeg", picked);

  await page.getByTestId("main-menu-trigger").click();
  await page.getByTestId("main-menu-share").click();
  const url = await page.getByTestId("share-dialog-url").inputValue();
  await expectClean(page, seen);

  const viewer = await page.context().newPage();
  const viewerSeen = await watch(viewer);
  await viewer.goto(url);
  await expect.poll(() => paintedBox(viewer)).not.toBeNull();
  const { middle } = (await paintedBox(viewer))!;
  await viewer.mouse.click(middle.x, middle.y);
  const { size, bytes } = await popupPhoto(viewer);
  expect(size).toEqual([768, 1024]);
  expect(bytes.includes("Exif")).toBe(false);
  await expectClean(viewer, viewerSeen);
});

test("a pin's PNG is made smaller and stays transparent", async ({ page }) => {
  const seen = await watch(page);
  await openEditor(page);
  await pinWithPhoto(page, "image/png", await madePhoto(page, "image/png"));
  await tool(page, "selection");
  await page.mouse.click(640, 400);
  const { size, alpha } = await popupPhoto(page);
  expect(size).toEqual([1024, 512]);
  expect(alpha).toBe(0);
  await expectClean(page, seen);
});
