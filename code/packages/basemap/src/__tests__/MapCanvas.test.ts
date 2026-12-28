// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom
import { createElement } from "react";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import * as maplibregl from "maplibre-gl";

import { MapCanvas } from "../MapCanvas";

// jsdom has no WebGL, so the map only keeps the options it was made with.
const made = vi.hoisted(() => ({
  options: [] as maplibregl.MapOptions[],
  maps: [] as Array<{ repaint: boolean; drawFrame: () => void }>,
}));

vi.mock("maplibre-gl", async (original) => ({
  ...(await original<typeof maplibregl>()),
  addProtocol: vi.fn(),
  Map: class {
    repaint = false;
    drawFrame = () => {};
    constructor(options: maplibregl.MapOptions) {
      made.options.push(options);
      made.maps.push(this);
    }
    once(_: "render", fn: () => void) {
      this.drawFrame = fn;
    }
    getStyle() {
      const layout = { "text-font": ["Noto Sans Medium"] };
      return { layers: [{ id: "names", type: "symbol", layout }] };
    }
    remove() {}
  },
}));

beforeEach(() => {
  made.options.length = 0;
  made.maps.length = 0;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// No browser test sees this go: only WebKit downloads a tile more than once.
it("gets a street tile through the shared download", async () => {
  render(createElement(MapCanvas)).unmount();

  const url = "https://tiles.example.org/planet/14/1/0.pbf";
  const request = await made.options[0].transformRequest?.(
    url,
    "Tile" as maplibregl.ResourceType,
  );
  const [scheme] = vi.mocked(maplibregl.addProtocol).mock.calls[0];
  expect(request?.url).toBe(`${scheme}://${url}`);
});

// A tile of the last style can ask for its font after the style changed.
it("asks the glyph server only for a font that the live style uses", () => {
  render(createElement(MapCanvas)).unmount();
  const ask = (font: string) =>
    made.options[0].transformRequest?.(
      `https://maps.example.org/basemap/fonts/${font}/0-255.pbf`,
      "Glyphs" as maplibregl.ResourceType,
    );
  expect(() => ask("Noto Sans Bold")).toThrow("Noto Sans Bold");
  expect(() => ask("Noto Sans Medium")).not.toThrow();
});

it("keeps an empty map from going idle, but not for ever", () => {
  vi.useFakeTimers();
  const { unmount } = render(createElement(MapCanvas));
  const [map] = made.maps;
  // An editor in a background tab draws no frame.
  vi.advanceTimersByTime(60_000);
  expect(map.repaint).toBe(true);
  map.drawFrame();
  vi.advanceTimersByTime(10_000);
  expect(map.repaint).toBe(false);
  unmount();
});

it("lets a map that starts with a real style go idle", () => {
  const styleUrl = "https://tiles.example.org/style.json";
  render(createElement(MapCanvas, { styleUrl })).unmount();
  expect(made.maps[0].repaint).toBe(false);
});
