/**
 * The content security policy of the production build, in a real browser.
 *
 * The unit tests prove what the policy says. What only a browser settles:
 * the app boots, draws and imports under it with no violation, the inline
 * boot script runs by its hash, and a script someone injects does not run.
 * Requests to other hosts are answered here, so the test calls no server.
 * frame-ancestors is a header that only nginx sends: the self-host job of
 * .github/workflows/ci.yml checks it on the image.
 */

import { test, expect, type Page } from "@playwright/test";

interface Violation {
  directive: string;
  blocked: string;
}

/** Record every policy violation of the page, from its first script on. */
async function watchViolations(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __violations: unknown[] };
    w.__violations = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      w.__violations.push({
        directive: e.effectiveDirective,
        blocked: e.blockedURI,
      });
    });
  });
}

function violations(page: Page): Promise<Violation[]> {
  return page.evaluate(
    () => (window as unknown as { __violations: Violation[] }).__violations,
  );
}

/** Answer every request to another origin than the app's with a 404. */
async function answerOtherHosts(page: Page): Promise<void> {
  const own = new URL(test.info().project.use.baseURL ?? "").origin;
  await page.route(
    (url) => url.origin !== own,
    (route) => route.fulfill({ status: 404, body: "" }),
  );
}

const GEOJSON = JSON.stringify({
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { name: "well" },
      geometry: { type: "Point", coordinates: [13.4, 52.5] },
    },
  ],
});

type Rgb = [number, number, number];

// Colours nothing else on the page has.
const MAGENTA: Rgb = [255, 0, 255];
const CYAN: Rgb = [0, 255, 255];

/** Drop a one-colour JPEG, wider than the resize limit, on the drawing. */
async function dropPhoto(page: Page, color: Rgb): Promise<void> {
  await page.evaluate(async (rgb) => {
    const c = document.createElement("canvas");
    c.width = 3000;
    c.height = 2000;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = `rgb(${rgb.join(",")})`;
    ctx.fillRect(0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      c.toBlob(resolve, "image/jpeg"),
    );
    const dt = new DataTransfer();
    dt.items.add(new File([blob!], "photo.jpg", { type: "image/jpeg" }));
    document
      .querySelector("canvas.excalidraw__canvas.interactive")!
      .dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          clientX: 600,
          clientY: 400,
          dataTransfer: dt,
        }),
      );
  }, color);
}

function isPainted(page: Page, color: Rgb): Promise<boolean> {
  return page.evaluate((rgb) => {
    const c = document.querySelector<HTMLCanvasElement>(
      "canvas.excalidraw__canvas.static",
    )!;
    const { data } = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < data.length; i += 4) {
      if (rgb.every((value, k) => Math.abs(data[i + k] - value) < 15)) {
        return true;
      }
    }
    return false;
  }, color);
}

test.describe("content security policy", () => {
  test("the editor boots, draws and imports with no violation", async ({
    page,
  }) => {
    await watchViolations(page);
    await answerOtherHosts(page);
    await page.goto("./");

    const policy = await page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .getAttribute("content");
    expect(policy).toContain("script-src 'self'");

    await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();
    await expect(page.locator(".excalidraw canvas").first()).toBeVisible();

    // Draw a rectangle: the toolbar's tool (its radio sits under the icon,
    // so click the label) and a drag. A key press drew nothing here.
    await page.getByTestId("toolbar-rectangle").locator("..").click();
    await page.mouse.move(500, 300);
    await page.mouse.down();
    await page.mouse.move(600, 380, { steps: 5 });
    await page.mouse.up();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const c = document.querySelector<HTMLCanvasElement>(
            "canvas.excalidraw__canvas.static",
          );
          const d = c?.getContext("2d")?.getImageData(0, 0, c.width, c.height);
          return d ? d.data.some((v, i) => i % 4 === 3 && v !== 0) : false;
        }),
      )
      .toBe(true);

    // Import a layer: the parse runs in a module worker.
    await page.evaluate((text) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], "wells.geojson"));
      document.querySelector('[data-testid="map-editor-root"]')!.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
    }, GEOJSON);
    await expect(page.getByTestId("toast-success")).toContainText(
      "1 place imported",
    );

    await page.waitForTimeout(500);
    expect(await violations(page)).toEqual([]);
  });

  test("a dropped photo is resized in blob workers with no violation", async ({
    page,
  }) => {
    await watchViolations(page);
    await answerOtherHosts(page);
    await page.goto("./");
    await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();
    await expect(page.locator(".excalidraw canvas").first()).toBeVisible();

    // The map's own workers start during boot; count only what the drop adds.
    await page.waitForLoadState("networkidle");
    const started: string[] = [];
    page.on("worker", (worker) => started.push(worker.url()));

    await dropPhoto(page, MAGENTA);
    await expect.poll(() => isPainted(page, MAGENTA)).toBe(true);

    // Two workers are pica's feature probes; any more do the resize.
    expect(started.length).toBeGreaterThan(2);
    expect(started.every((url) => url.startsWith("blob:"))).toBe(true);
    expect(await violations(page)).toEqual([]);
  });

  test("photos are inserted at full size when the resize worker fails", async ({
    page,
  }) => {
    // Make every resize worker run out of memory. Only pica's worker source
    // names resizeAndUnsharp, so the map's workers are left alone.
    await page.addInitScript(() => {
      const NativeBlob = window.Blob;
      window.Blob = class extends NativeBlob {
        constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
          const isResizeWorker =
            typeof parts[0] === "string" &&
            parts[0].includes("resizeAndUnsharp");
          super(
            isResizeWorker
              ? [
                  `OffscreenCanvasRenderingContext2D.prototype.getImageData =
                    () => { throw new RangeError("Out of memory"); };`,
                  ...parts,
                ]
              : parts,
            options,
          );
        }
      };
    });
    const failures: string[] = [];
    page.on("console", (message) => {
      if (message.text().includes("Out of memory")) {
        failures.push(message.text());
      }
    });
    await answerOtherHosts(page);
    await page.goto("./");
    await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();
    await expect(page.locator(".excalidraw canvas").first()).toBeVisible();

    // The second photo proves that the first one gave its place in pica's
    // queue back: a photo has more tiles than the queue has places.
    for (const [index, color] of [MAGENTA, CYAN].entries()) {
      await dropPhoto(page, color);
      await expect.poll(() => isPainted(page, color)).toBe(true);
      expect(failures).toHaveLength(index + 1);
    }
  });

  test("a script injected into the page does not run", async ({ page }) => {
    await watchViolations(page);
    await answerOtherHosts(page);
    await page.goto("./");
    await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();

    // An inline script, and one from another host, as an HTML injection
    // would add them.
    await page.evaluate(() => {
      const inline = document.createElement("script");
      inline.textContent = "window.__injected = 1";
      document.body.appendChild(inline);
      const remote = document.createElement("script");
      remote.src = "https://evil.example/x.js";
      document.body.appendChild(remote);
    });
    await page.waitForTimeout(300);
    const ran = await page.evaluate(
      () => (window as unknown as { __injected?: number }).__injected,
    );
    expect(ran).toBeUndefined();
    const blocked = await violations(page);
    expect(blocked.map((v) => v.directive)).toEqual([
      "script-src-elem",
      "script-src-elem",
    ]);
    expect(blocked.map((v) => v.blocked)).toContain(
      "https://evil.example/x.js",
    );
  });

  test("the inline boot script runs by its hash on a viewer route", async ({
    page,
  }) => {
    await watchViolations(page);
    await answerOtherHosts(page);
    await page.goto("embed#v2:AAAA");
    await expect(page.locator("html")).toHaveAttribute("data-boot", "embed");
    expect(await violations(page)).toEqual([]);
  });
});
