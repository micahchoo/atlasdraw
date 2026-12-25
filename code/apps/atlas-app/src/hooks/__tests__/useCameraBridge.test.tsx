// SPDX-License-Identifier: AGPL-3.0-only
//
// While the map zooms, the editor stretches the shape bitmaps it has
// (`shouldCacheIgnoreZoom`), and it draws them sharp when the zoom stops.
// This file owns its map and editor stand-ins.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw";

import { useCameraBridge } from "../useCameraBridge";

import { FakeMercatorMap } from "./fakeMercatorMap";

import type * as maplibregl from "maplibre-gl";

class MovingMap extends FakeMercatorMap {
  private readonly container = document.createElement("div");
  private readonly onMove = new Set<() => void>();
  getContainer() {
    return this.container;
  }
  on(type: string, fn: () => void) {
    if (type === "move") {
      this.onMove.add(fn);
    }
  }
  off(_type: string, fn: () => void) {
    this.onMove.delete(fn);
  }
  zoomTo(zoom: number) {
    this.setZoom(zoom);
    this.onMove.forEach((fn) => fn());
  }
  pan() {
    this.panByScreen(40, 0);
    this.onMove.forEach((fn) => fn());
  }
}

/** The hook on a map at zoom 10, and the app state its writes add up to. */
function mount() {
  const map = new MovingMap(10, { lng: 0, lat: 0 });
  const appState: { shouldCacheIgnoreZoom: boolean } = {
    shouldCacheIgnoreZoom: false,
  };
  const updateScene = vi.fn((scene: { appState: object }) => {
    Object.assign(appState, scene.appState);
  });
  const api = { updateScene } as unknown as ExcalidrawImperativeAPI;
  const { unmount } = renderHook(() =>
    useCameraBridge(map as unknown as maplibregl.Map, api, null),
  );
  return { map, appState, updateScene, unmount };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("shape bitmaps while the map moves", () => {
  it("are reused from the first zoom step until 300 ms after the last", () => {
    const { map, appState } = mount();
    map.zoomTo(10.1);
    expect(appState.shouldCacheIgnoreZoom).toBe(true);

    vi.advanceTimersByTime(200);
    map.zoomTo(10.2);
    vi.advanceTimersByTime(299);
    expect(appState.shouldCacheIgnoreZoom).toBe(true);

    vi.advanceTimersByTime(1);
    expect(appState.shouldCacheIgnoreZoom).toBe(false);
  });

  it("a pan leaves them sharp, and does not delay the end of a zoom", () => {
    const { map, appState } = mount();
    map.pan();
    expect(appState.shouldCacheIgnoreZoom).toBe(false);

    map.zoomTo(10.1);
    vi.advanceTimersByTime(200);
    map.pan();
    expect(appState.shouldCacheIgnoreZoom).toBe(true);
    vi.advanceTimersByTime(100);
    expect(appState.shouldCacheIgnoreZoom).toBe(false);
  });

  it("writes nothing to an editor that has gone", () => {
    const { map, appState, updateScene, unmount } = mount();
    map.zoomTo(10.1);
    expect(appState.shouldCacheIgnoreZoom).toBe(true);
    unmount();
    updateScene.mockClear();
    vi.advanceTimersByTime(1000);
    expect(updateScene).not.toHaveBeenCalled();
  });
});
