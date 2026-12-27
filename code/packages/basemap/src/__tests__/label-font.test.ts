// SPDX-License-Identifier: MPL-2.0
//
// Each style names a glyphs URL. A map stays blank until the last font file
// from it is here: 20 files (0.9 MB) for a first view of the world on Bright,
// 3 to 12 files for a shared map on Light or Dark. So the URL goes away when
// the device can draw the letters, and stays when the browser gives false
// pixels back: there, letters drawn on the device are grey blocks.
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveStyle } from "../resolver";

/** A canvas that keeps alpha only, and reads each value back through `read`. */
function stubCanvas(read: (alpha: number, pixel: number) => number) {
  class FakeCanvas {
    private readonly alpha: number[];
    constructor(private readonly width: number, height: number) {
      this.alpha = new Array(width * height).fill(0);
    }

    getContext() {
      return {
        fillStyle: "",
        fillRect: (x: number, y: number, w: number, h: number) => {
          for (let row = y; row < y + h; row++) {
            this.alpha.fill(
              255,
              row * this.width + x,
              row * this.width + x + w,
            );
          }
        },
        getImageData: () => ({
          data: Uint8ClampedArray.from(
            this.alpha.flatMap((a, pixel) => [0, 0, 0, read(a, pixel)]),
          ),
        }),
      };
    }
  }
  vi.stubGlobal("OffscreenCanvas", FakeCanvas);
}

const styleOf = (id: string) =>
  resolveStyle(id, {
    allowRemote: true,
    pmtilesPath: "",
    assetsPath: "/basemap",
  });

const REMOTE = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";
const BUNDLED = "/basemap/fonts/{fontstack}/{range}.pbf";

afterEach(() => vi.unstubAllGlobals());

describe.each([
  ["openfreemap-bright", REMOTE],
  ["protomaps-light", BUNDLED],
  ["protomaps-dark", BUNDLED],
])("the label font of %s", (id, url) => {
  const glyphs = async () => (await styleOf(id)).glyphs;

  it("is not downloaded when the device can draw the letters", async () => {
    stubCanvas((alpha) => alpha);
    expect(await glyphs()).toBeUndefined();
  });

  it("is not downloaded when the browser moves pixels only a little", async () => {
    stubCanvas((alpha, pixel) => (pixel % 2 ? alpha - 3 : alpha + 3));
    expect(await glyphs()).toBeUndefined();
  });

  it.each([
    ["noise", (_: number, pixel: number) => (pixel * 97) % 256],
    ["one flat colour", () => 255],
    ["nothing", () => 0],
  ])("is downloaded when a canvas reads back %s", async (_, read) => {
    stubCanvas(read);
    expect(await glyphs()).toBe(url);
  });

  it("is downloaded when there is no canvas, also after a style without it", async () => {
    stubCanvas((alpha) => alpha);
    await glyphs();
    vi.unstubAllGlobals();
    expect(await glyphs()).toBe(url);
  });
});

// `pgf:name` holds codes for the bundled Devanagari font, not text. A font of
// the device draws them as other letters or as boxes.
describe.each(["protomaps-light", "protomaps-dark"])(
  "the Devanagari names of %s",
  (id) => {
    const layers = async () => JSON.stringify((await styleOf(id)).layers);

    it("are read as text when the device draws the letters", async () => {
      stubCanvas((alpha) => alpha);
      const text = await layers();
      expect(text).not.toMatch(/\["get","pgf:/);
      // Which names show is still the archive's choice.
      expect(text).toContain('["has","pgf:name"]');
    });

    it("are read as font codes when the bundled font draws them", async () => {
      stubCanvas(() => 0);
      expect(await layers()).toContain('["get","pgf:name"]');
    });
  },
);
