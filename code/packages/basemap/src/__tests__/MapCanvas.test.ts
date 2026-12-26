// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom
import { createElement } from "react";
import { render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import * as maplibregl from "maplibre-gl";

import { MapCanvas } from "../MapCanvas";

// jsdom has no WebGL, so the map only keeps the options it was made with.
const made = vi.hoisted(() => ({ options: [] as maplibregl.MapOptions[] }));

vi.mock("maplibre-gl", async (original) => ({
  ...(await original<typeof maplibregl>()),
  addProtocol: vi.fn(),
  Map: class {
    constructor(options: maplibregl.MapOptions) {
      made.options.push(options);
    }
    remove() {}
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

// No browser test sees this go: only WebKit downloads a tile more than once.
it("gets a street tile through the shared download", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  render(createElement(MapCanvas)).unmount();

  const url = "https://tiles.example.org/planet/14/1/0.pbf";
  const request = await made.options[0].transformRequest?.(
    url,
    "Tile" as maplibregl.ResourceType,
  );
  const [scheme] = vi.mocked(maplibregl.addProtocol).mock.calls[0];
  expect(request?.url).toBe(`${scheme}://${url}`);
});
