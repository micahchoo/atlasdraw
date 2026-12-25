// SPDX-License-Identifier: MPL-2.0
//
// The Bright style names a glyphs URL. A first view of the world fetched 20
// font files from it (0.9 MB) and stayed blank until the last one came. So
// the URL goes away when the device can draw the letters, and stays when the
// browser gives false pixels back: there, letters drawn on the device are
// grey blocks.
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

const glyphs = async () =>
  (
    await resolveStyle("openfreemap-bright", {
      allowRemote: true,
      pmtilesPath: "",
      assetsPath: "",
    })
  ).glyphs;

const REMOTE = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";

describe("the label font of the Bright basemap", () => {
  afterEach(() => vi.unstubAllGlobals());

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
    expect(await glyphs()).toBe(REMOTE);
  });

  it("is downloaded when there is no canvas, also after a style without it", async () => {
    stubCanvas((alpha) => alpha);
    await glyphs();
    vi.unstubAllGlobals();
    expect(await glyphs()).toBe(REMOTE);
  });
});
