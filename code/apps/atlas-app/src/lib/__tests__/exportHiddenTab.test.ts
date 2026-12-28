// SPDX-License-Identifier: AGPL-3.0-only
// The time limit of the export map. A hidden tab gets no animation frames, so
// the map cannot finish there. This file owns its MapLibre mock: a map that is
// drawn when the test says so.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { documentFrame } from "@atlasdraw/geo";

import { renderMapOffscreen } from "../export";

import type { MapView } from "../mapView";
import type { Map as MapLibreMap } from "maplibre-gl";

const exportMap = vi.hoisted(() => ({ finish: () => {}, removed: 0 }));

vi.mock("@atlasdraw/excalidraw", () => ({ exportToCanvas: vi.fn() }));
vi.mock("maplibre-gl", () => ({
  Map: class {
    once(_event: "idle", listener: () => void) {
      exportMap.finish = listener;
    }
    remove() {
      exportMap.removed++;
    }
    getCanvas() {
      return document.createElement("canvas");
    }
  },
}));

const LIVE_MAP = {
  getStyle: () => ({ version: 8, sources: {}, layers: [] }),
  getMinZoom: () => 0,
  getMaxZoom: () => 22,
  getRenderWorldCopies: () => true,
} as unknown as MapLibreMap;

const VIEW: MapView = {
  center: { lng: 10, lat: 50 },
  zoom: 4,
  bearing: 0,
  size: { width: 100, height: 100 },
  frame: documentFrame(10, 50),
  credits: [],
};

let hidden = false;
function showTab(visible: boolean) {
  hidden = !visible;
  document.dispatchEvent(new Event("visibilitychange"));
}

function startExport() {
  const done = vi.fn();
  const failed = vi.fn();
  void renderMapOffscreen(LIVE_MAP, VIEW, 1).then(done, failed);
  return { done, failed };
}

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  exportMap.removed = 0;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the time limit of the export map", () => {
  it("does not count the time in a hidden tab, and starts again on return", async () => {
    const { done, failed } = startExport();
    await vi.advanceTimersByTimeAsync(20_000);
    showTab(false);
    await vi.advanceTimersByTimeAsync(120_000);
    showTab(true);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(failed).not.toHaveBeenCalled();

    exportMap.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("still ends an export that does not finish after the return", async () => {
    const { failed } = startExport();
    showTab(false);
    await vi.advanceTimersByTimeAsync(120_000);
    showTab(true);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(failed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_001);
    expect(failed).toHaveBeenCalledTimes(1);
    expect(exportMap.removed).toBe(1);
  });

  it("ends an export after 30 s in a tab that is seen", async () => {
    const { failed } = startExport();
    await vi.advanceTimersByTimeAsync(30_001);
    expect(failed).toHaveBeenCalledTimes(1);
    expect(exportMap.removed).toBe(1);
  });
});
