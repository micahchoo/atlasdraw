// SPDX-License-Identifier: AGPL-3.0-only
// The embed's camera: lock, cooperative gestures, and the fit on load.
//
// The fake map below keeps the state the hook changes: which gesture
// handlers are on, whether cooperative gestures are on, and every fit. Its
// events fire synchronously, as MapLibre's do.

import { act, renderHook } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { LngLatBox } from "@atlasdraw/geo";

import { useEmbedCamera, type EmbedMap } from "./useEmbedCamera";

import type { EmbedOptions } from "../lib/embed";

function handler(on = true) {
  const h = {
    on,
    enable: () => {
      h.on = true;
    },
    disable: () => {
      h.on = false;
    },
    isEnabled: () => h.on,
  };
  return h;
}

function fakeMap() {
  const listeners = new Map<string, Set<(e: unknown) => void>>();
  const fits: {
    box: [[number, number], [number, number]];
    duration: number;
    maxZoom: number;
  }[] = [];
  const map = {
    dragPan: handler(),
    scrollZoom: handler(),
    boxZoom: handler(),
    dragRotate: handler(),
    keyboard: handler(),
    doubleClickZoom: handler(),
    touchZoomRotate: handler(),
    touchPitch: handler(),
    cooperativeGestures: handler(false),
    fitBounds: (
      box: [[number, number], [number, number]],
      opts: { duration: number; maxZoom: number },
    ) => {
      fits.push({ box, ...opts });
    },
    // What the saved camera shows on this screen.
    seen: { west: 0, south: 40, east: 20, north: 60 },
    getBounds: () => ({
      getWest: () => map.seen.west,
      getSouth: () => map.seen.south,
      getEast: () => map.seen.east,
      getNorth: () => map.seen.north,
    }),
    zoom: 11,
    getZoom: () => map.zoom,
    getCenter: () => ({ lng: 10, lat: 50 }),
    jumps: [] as unknown[],
    jumpTo: (to: { zoom: number }) => {
      map.jumps.push(to);
      map.zoom = to.zoom;
    },
    on: (type: string, fn: (e: unknown) => void) => {
      if (!listeners.has(type)) {
        listeners.set(type, new Set());
      }
      listeners.get(type)!.add(fn);
    },
    off: (type: string, fn: (e: unknown) => void) => {
      listeners.get(type)?.delete(fn);
    },
    fire: (type: string, e: unknown = {}) => {
      for (const fn of listeners.get(type) ?? []) {
        fn(e);
      }
    },
    fits,
  };
  return map;
}

const BOX: LngLatBox = { west: 9, south: 48, east: 12, north: 51 };
const opts = (o: Partial<EmbedOptions> = {}): EmbedOptions => ({
  lock: false,
  legend: false,
  view: "fit",
  framed: true,
  ...o,
});

describe("useEmbedCamera", () => {
  it("an unlocked embed zooms only with Ctrl or ⌘ and pans with two fingers", () => {
    const map = fakeMap();
    const { unmount } = renderHook(() =>
      useEmbedCamera(map as unknown as EmbedMap, opts(), null),
    );
    expect(map.cooperativeGestures.on).toBe(true);
    // The map still moves: the gestures are on, behind the modifier.
    expect(map.scrollZoom.on).toBe(true);
    expect(map.dragPan.on).toBe(true);
    unmount();
    expect(map.cooperativeGestures.on).toBe(false);
  });

  it("a locked embed turns every gesture off, and back on when unlocked", () => {
    const map = fakeMap();
    const { rerender } = renderHook(
      ({ o }) => useEmbedCamera(map as unknown as EmbedMap, o, null),
      { initialProps: { o: opts({ lock: true }) } },
    );
    for (const h of [
      map.dragPan,
      map.scrollZoom,
      map.boxZoom,
      map.keyboard,
      map.doubleClickZoom,
      map.touchZoomRotate,
    ]) {
      expect(h.on).toBe(false);
    }
    // Nothing to cooperate with: the page scrolls through a locked map.
    expect(map.cooperativeGestures.on).toBe(false);

    rerender({ o: opts() });
    expect(map.scrollZoom.on).toBe(true);
    expect(map.cooperativeGestures.on).toBe(true);
    // The embed has no compass: rotation stays off.
    expect(map.dragRotate.on).toBe(false);
  });

  it("fits the content at once on load, with no animation", () => {
    const map = fakeMap();
    renderHook(() => useEmbedCamera(map as unknown as EmbedMap, opts(), BOX));
    expect(map.fits).toMatchObject([
      {
        box: [
          [9, 48],
          [12, 51],
        ],
        duration: 0,
      },
    ]);
  });

  it("fits again when the frame changes size, until the reader moves the map", () => {
    const map = fakeMap();
    renderHook(() => useEmbedCamera(map as unknown as EmbedMap, opts(), BOX));
    map.fire("resize");
    expect(map.fits).toHaveLength(2);
    // A move with an input event is the reader's; a fit has none.
    map.fire("movestart", {});
    map.fire("resize");
    expect(map.fits).toHaveLength(3);
    map.fire("movestart", { originalEvent: new Event("wheel") });
    map.fire("resize");
    expect(map.fits).toHaveLength(3);
  });

  describe("on a page of its own", () => {
    const page = opts({ view: "saved-or-fit", framed: false });

    it("leaves the usual gestures on: one finger pans", () => {
      const map = fakeMap();
      renderHook(() => useEmbedCamera(map as unknown as EmbedMap, page, BOX));
      expect(map.cooperativeGestures.on).toBe(false);
      expect(map.dragPan.on).toBe(true);
    });

    it("keeps the author's view when it shows all the content", () => {
      const map = fakeMap();
      renderHook(() => useEmbedCamera(map as unknown as EmbedMap, page, BOX));
      expect(map.fits).toEqual([]);
    });

    it("fits a part that is cut off, no closer than the author was", () => {
      const map = fakeMap();
      map.seen = { west: 10, south: 40, east: 20, north: 60 };
      renderHook(() => useEmbedCamera(map as unknown as EmbedMap, page, BOX));
      expect(map.fits).toMatchObject([{ maxZoom: 11 }]);
    });

    it("goes to content the author's view does not show at all", () => {
      const map = fakeMap();
      map.seen = { west: 100, south: 0, east: 120, north: 10 };
      renderHook(() => useEmbedCamera(map as unknown as EmbedMap, page, BOX));
      expect(map.fits).toMatchObject([{ maxZoom: 16 }]);
    });
  });

  describe("the way back", () => {
    const page = opts({ view: "saved-or-fit", framed: false });
    const open = () => {
      const map = fakeMap();
      const { result } = renderHook(() =>
        useEmbedCamera(map as unknown as EmbedMap, page, BOX),
      );
      const readerMoves = (to: Partial<Pick<typeof map, "seen" | "zoom">>) =>
        act(() => {
          map.fire("movestart", { originalEvent: new Event("touchmove") });
          Object.assign(map, to);
          map.fire("moveend");
        });
      return { map, result, readerMoves };
    };

    it("is there only while a part of the content is off the screen", () => {
      const { result, readerMoves } = open();
      expect(result.current.away).toBe(false);
      readerMoves({ seen: { west: 8, south: 45, east: 28, north: 65 } });
      expect(result.current.away).toBe(false);
      readerMoves({ seen: { west: 30, south: 40, east: 50, north: 60 } });
      expect(result.current.away).toBe(true);
      readerMoves({ seen: { west: 0, south: 40, east: 20, north: 60 } });
      expect(result.current.away).toBe(false);
    });

    it("is there when the content is much smaller than it was at first", () => {
      const { result, readerMoves } = open();
      readerMoves({ zoom: 9 });
      expect(result.current.away).toBe(true);
    });

    it("brings back the author's view, and follows the frame again", () => {
      const { map, result, readerMoves } = open();
      readerMoves({
        seen: { west: 30, south: 40, east: 50, north: 60 },
        zoom: 14,
      });
      act(() => result.current.back());
      expect(map.jumps.at(-1)).toEqual({
        center: { lng: 10, lat: 50 },
        zoom: 11,
      });
      expect(result.current.away).toBe(false);
      const before = map.jumps.length;
      map.fire("resize");
      expect(map.jumps.length).toBeGreaterThan(before);
    });
  });

  it("keeps the saved view with view=saved, and when the map has no content", () => {
    const saved = fakeMap();
    // The content is off the screen: any fit would go there.
    saved.seen = { west: 100, south: 0, east: 120, north: 10 };
    renderHook(() =>
      useEmbedCamera(
        saved as unknown as EmbedMap,
        opts({ view: "saved" }),
        BOX,
      ),
    );
    const empty = fakeMap();
    renderHook(() =>
      useEmbedCamera(empty as unknown as EmbedMap, opts(), null),
    );
    saved.fire("resize");
    empty.fire("resize");
    expect(saved.fits).toEqual([]);
    expect(empty.fits).toEqual([]);
  });

  describe("the titles of the pins", () => {
    // jsdom has no canvas: each letter is 8 px wide.
    beforeAll(() => {
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        measureText: (text: string) => ({ width: text.length * 8 }),
      } as never);
    });
    afterAll(() => {
      vi.restoreAllMocks();
    });

    const WIDTH = 390;
    const HEIGHT = 700;

    /** A flat map, `px` pixels to a degree, that fits a box as MapLibre does. */
    function phone() {
      const map = Object.assign(fakeMap(), {
        px: 30,
        west: 0,
        project: ([lng]: [number, number]) => ({
          x: (lng - map.west) * map.px,
          y: 0,
        }),
        getContainer: () => ({ clientWidth: WIDTH }),
        getBounds: () => ({
          getWest: () => map.west,
          getEast: () => map.west + WIDTH / map.px,
          getSouth: () => 0,
          getNorth: () => 80,
        }),
        fitBounds: (
          [[west, south], [east, north]]: [[number, number], [number, number]],
          { padding }: { padding: number | { left: number; right: number } },
        ) => {
          const { left, right } =
            typeof padding === "number"
              ? { left: padding, right: padding }
              : padding;
          map.px = Math.min(
            (WIDTH - left - right) / (east - west),
            (HEIGHT - 128) / (north - south),
          );
          map.west =
            (west + east) / 2 - (left + (WIDTH - left - right) / 2) / map.px;
        },
      });
      return map;
    }

    const pin = (lng: number, title: string) => ({
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: [lng, 50] },
      properties: { id: title, title, color: "", radius: 0 },
    });
    const PINS = [pin(9, "Meet here"), pin(12, "Parking lot 4")];
    /** Where the title of the east pin ends: 13 letters, 11 px beside it. */
    const end = (map: ReturnType<typeof phone>) =>
      map.project([12, 50]).x + 11 + 13 * 8;

    for (const view of ["fit", "saved-or-fit"] as const) {
      it(`${view}: no title is cut off at the edge, and each pin is on the map`, () => {
        const map = phone();
        // All the places are in the author's view; the last title is not.
        map.west = 0;
        renderHook(() =>
          useEmbedCamera(
            map as unknown as EmbedMap,
            opts({ view, framed: false }),
            BOX,
            PINS,
          ),
        );
        expect(end(map)).toBeLessThanOrEqual(WIDTH);
        expect(map.project([9, 50]).x).toBeGreaterThanOrEqual(0);
      });
    }
  });
});
