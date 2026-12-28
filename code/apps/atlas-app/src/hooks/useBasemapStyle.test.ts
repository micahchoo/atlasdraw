// SPDX-License-Identifier: AGPL-3.0-only
// Tests for useBasemapStyle.
//
// Per .claude/rules/test-fixtures.md: this file owns its own mocks.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook, cleanup } from "@testing-library/react";

import { NO_MAP, NO_STREETS } from "../components/MapNotes";
import { createDocument, openDocument } from "../state/document";

import { useBasemapStyle } from "./useBasemapStyle";

import type * as maplibregl from "maplibre-gl";

const { registerPmtilesProtocolMock, resolveStyleMock, GatedErrorCtor } =
  vi.hoisted(() => {
    class GatedErrorCtor extends Error {
      basemapId: string;
      constructor(basemapId: string) {
        super(`Basemap ${basemapId} requires allow_remote=true`);
        this.name = "BasemapRemoteGatedError";
        this.basemapId = basemapId;
      }
    }
    return {
      registerPmtilesProtocolMock: vi.fn(),
      resolveStyleMock: vi.fn(),
      GatedErrorCtor,
    };
  });

vi.mock("@atlasdraw/basemap", () => ({
  registerPmtilesProtocol: registerPmtilesProtocolMock,
  resolveStyle: resolveStyleMock,
  BasemapRemoteGatedError: GatedErrorCtor,
  getBasemap: (id: string) => (id === "no-such-map" ? undefined : { id }),
}));

const FAKE_STYLE = { version: 8, sources: {}, layers: [] };

type MockMap = maplibregl.Map & {
  setStyle: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  off: ReturnType<typeof vi.fn>;
  refreshTiles: ReturnType<typeof vi.fn>;
  addSprite: ReturnType<typeof vi.fn>;
  /** Fire every handler currently registered for `event`. */
  fire: (event: string, detail?: object) => void;
  /** How many handlers are live for `event` — leak detector. */
  listenerCount: (event: string) => number;
};

function makeMockMap(): MockMap {
  // Real MapLibre event semantics, minus the once-ness: `on` accumulates and
  // only `off` removes. That is what lets these tests see a leaked listener at
  // all — a stub with `once` semantics would hide a leaked listener.
  const handlers = new Map<string, Array<(e: object) => void>>();
  const map = {
    // As MapCanvas gives it: the empty map must not go idle.
    repaint: true,
    setStyle: vi.fn(),
    refreshTiles: vi.fn(),
    addSprite: vi.fn(),
    getPixelRatio: () => 1,
    getStyle: () => FAKE_STYLE as object | undefined,
    getSource: (id: string) => ({ tiles: [`https://${id}.test/{z}/{x}/{y}`] }),
    on: vi.fn((event: string, handler: (e: object) => void) => {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return map;
    }),
    off: vi.fn((event: string, handler: (e: object) => void) => {
      const list = handlers.get(event) ?? [];
      const i = list.indexOf(handler);
      if (i !== -1) {
        list.splice(i, 1);
      }
      return map;
    }),
    once: (event: string, handler: (e: object) => void) =>
      map.on(event, handler),
    fire: (event: string, detail = {}) => {
      for (const h of [...(handlers.get(event) ?? [])]) {
        h(detail);
      }
    },
    listenerCount: (event: string) => (handlers.get(event) ?? []).length,
  };
  return map as unknown as MockMap;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  openDocument(createDocument());
  resolveStyleMock.mockResolvedValue(FAKE_STYLE);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("useBasemapStyle", () => {
  it("does nothing when map is null", () => {
    renderHook(() => useBasemapStyle(null, "protomaps-light", true));
    expect(registerPmtilesProtocolMock).not.toHaveBeenCalled();
    expect(resolveStyleMock).not.toHaveBeenCalled();
  });

  it("registers the pmtiles protocol and applies the resolved style", async () => {
    const map = makeMockMap();
    renderHook(() => useBasemapStyle(map, "protomaps-light", true));

    await vi.waitFor(() => expect(map.setStyle).toHaveBeenCalledTimes(1));
    expect(registerPmtilesProtocolMock).toHaveBeenCalledTimes(1);
    expect(resolveStyleMock).toHaveBeenCalledWith(
      "protomaps-light",
      expect.objectContaining({ allowRemote: true }),
    );
    expect(map.setStyle).toHaveBeenCalledWith(FAKE_STYLE);
  });

  it("draws the bundled basemap when a remote one cannot be reached", async () => {
    const remote = {
      ...FAKE_STYLE,
      sources: { tiles: { type: "vector", url: "https://tiles.test/planet" } },
    };
    resolveStyleMock.mockImplementation(async (id: string) =>
      id === "openfreemap-bright" ? remote : FAKE_STYLE,
    );
    // A Wi-Fi login page: status 200, but not a tile index.
    const fetchMock = vi.fn(async () => new Response("<html>"));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const map = makeMockMap();
      renderHook(() => useBasemapStyle(map, "openfreemap-bright", true));
      await vi.waitFor(() => expect(map.setStyle).toHaveBeenCalledTimes(1));
      expect(map.setStyle).toHaveBeenCalledWith(FAKE_STYLE);

      const tiles = ["https://tiles.test/{z}/{x}/{y}.pbf"];
      fetchMock.mockImplementation(async () => Response.json({ tiles }));
      const reachable = makeMockMap();
      renderHook(() => useBasemapStyle(reachable, "openfreemap-bright", true));
      await vi.waitFor(() =>
        expect(reachable.setStyle).toHaveBeenCalledWith({
          ...remote,
          sources: { tiles: { type: "vector", tiles } },
        }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("passes allowRemote through to resolveStyle", async () => {
    const map = makeMockMap();
    renderHook(() => useBasemapStyle(map, "openfreemap-bright", false));
    await vi.waitFor(() => expect(resolveStyleMock).toHaveBeenCalled());
    expect(resolveStyleMock).toHaveBeenCalledWith(
      "openfreemap-bright",
      expect.objectContaining({ allowRemote: false }),
    );
  });

  it("swallows BasemapRemoteGatedError with a console.warn, and does not call setStyle", async () => {
    const map = makeMockMap();
    resolveStyleMock.mockRejectedValue(
      new GatedErrorCtor("openfreemap-bright"),
    );
    renderHook(() => useBasemapStyle(map, "openfreemap-bright", false));

    await vi.waitFor(() => expect(console.warn).toHaveBeenCalledTimes(1));
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("openfreemap-bright"),
    );
    expect(map.setStyle).not.toHaveBeenCalled();
  });

  it("logs (not throws) unexpected resolveStyle failures instead of rejecting silently", async () => {
    const map = makeMockMap();
    resolveStyleMock.mockRejectedValue(new Error("network unreachable"));
    renderHook(() => useBasemapStyle(map, "protomaps-light", true));

    await vi.waitFor(() => expect(console.error).toHaveBeenCalledTimes(1));
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("protomaps-light"),
      expect.any(Error),
    );
    expect(map.setStyle).not.toHaveBeenCalled();
  });

  it("re-applies when activeBasemapId changes", async () => {
    const map = makeMockMap();
    const { rerender } = renderHook(
      ({ id }) => useBasemapStyle(map, id, true),
      { initialProps: { id: "protomaps-light" } },
    );
    await vi.waitFor(() => expect(resolveStyleMock).toHaveBeenCalledTimes(1));

    rerender({ id: "protomaps-dark" });
    await vi.waitFor(() => expect(resolveStyleMock).toHaveBeenCalledTimes(2));
    expect(resolveStyleMock).toHaveBeenLastCalledWith(
      "protomaps-dark",
      expect.anything(),
    );
  });
});

describe("useBasemapStyle — a style file that does not come", () => {
  beforeEach(() => {
    resolveStyleMock.mockImplementation(async (id: string) => {
      if (id !== "protomaps-dark") {
        throw new TypeError("Failed to fetch dynamically imported module");
      }
      return FAKE_STYLE;
    });
  });

  it("says that the map did not load, until another basemap is chosen", async () => {
    const map = makeMockMap();
    const { result, rerender } = renderHook(
      ({ id }) => useBasemapStyle(map, id, true),
      { initialProps: { id: "openfreemap-bright" } },
    );
    await vi.waitFor(() => expect(result.current).toBe(NO_MAP));
    rerender({ id: "protomaps-dark" });
    await vi.waitFor(() => expect(map.setStyle).toHaveBeenCalled());
    expect(result.current).toBeNull();
  });

  it("does not blame the connection for a basemap that this build does not know", async () => {
    const map = makeMockMap();
    const { result } = renderHook(() =>
      useBasemapStyle(map, "no-such-map", true),
    );
    await vi.waitFor(() => expect(map.repaint).toBe(false));
    expect(console.error).toHaveBeenCalled();
    expect(result.current).toBeNull();
  });
});

// A map left with repaint on draws on every screen refresh.
describe("useBasemapStyle — lets the map go idle", () => {
  it("once the style is on the map, and not before", async () => {
    const map = makeMockMap();
    let during: boolean | undefined;
    map.setStyle.mockImplementation(() => {
      during = map.repaint;
    });
    renderHook(() => useBasemapStyle(map, "protomaps-light", true));
    await vi.waitFor(() => expect(map.repaint).toBe(false));
    expect(during).toBe(true);
  });

  it.each([
    ["the basemap is gated", new GatedErrorCtor("openfreemap-bright")],
    ["the style does not resolve", new Error("network unreachable")],
  ])("when %s", async (_, error) => {
    const map = makeMockMap();
    resolveStyleMock.mockRejectedValue(error);
    renderHook(() => useBasemapStyle(map, "openfreemap-bright", false));
    await vi.waitFor(() => expect(map.repaint).toBe(false));
  });

  it("when MapLibre refuses the style", async () => {
    const map = makeMockMap();
    map.setStyle.mockImplementationOnce(() => {
      throw new Error("style is not valid");
    });
    renderHook(() => useBasemapStyle(map, "protomaps-light", true));
    await vi.waitFor(() => expect(map.repaint).toBe(false));
  });

  it("when the view closes before the style is here", async () => {
    const map = makeMockMap();
    renderHook(() => useBasemapStyle(map, "protomaps-light", true)).unmount();
    await vi.waitFor(() => expect(map.repaint).toBe(false));
    expect(map.setStyle).not.toHaveBeenCalled();
  });
});

describe("useBasemapStyle — switching", () => {
  it("does not apply a stale style when the basemap changed mid-resolve", async () => {
    const map = makeMockMap();
    let releaseFirst: (style: unknown) => void = () => {};
    resolveStyleMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseFirst = resolve;
        }),
    );
    const { rerender } = renderHook(
      ({ id }) => useBasemapStyle(map, id, true),
      { initialProps: { id: "protomaps-light" } },
    );
    rerender({ id: "protomaps-dark" });
    await vi.waitFor(() => expect(map.setStyle).toHaveBeenCalledTimes(1));

    // The abandoned switch finally resolves — it must not overwrite the style
    // the surviving switch already applied.
    releaseFirst({ version: 8, sources: {}, layers: [], stale: true });
    // A macrotask: the abandoned run awaits several promises before it could
    // write its style.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(map.setStyle).toHaveBeenCalledTimes(1);
    expect(map.setStyle).toHaveBeenCalledWith(FAKE_STYLE);
  });

  it("logs a setStyle failure instead of rejecting silently", async () => {
    const map = makeMockMap();
    map.setStyle.mockImplementationOnce(() => {
      throw new Error("style is not valid");
    });
    renderHook(() => useBasemapStyle(map, "protomaps-light", true));

    await vi.waitFor(() => expect(console.error).toHaveBeenCalledTimes(1));
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("protomaps-light"),
      expect.any(Error),
    );
  });
});

describe("useBasemapStyle — after the network was away", () => {
  const BRIGHT = {
    ...FAKE_STYLE,
    sources: { roads: { type: "vector", url: "https://roads.test/index" } },
  };
  const INDEX = {
    tiles: ["https://roads.test/{z}/{x}/{y}.pbf"],
    maxzoom: 14,
    attribution: "Roads",
  };
  /** BRIGHT with its index written in, so that MapLibre never asks for it. */
  const DRAWN = {
    ...FAKE_STYLE,
    sources: { roads: { type: "vector", ...INDEX } },
  };
  const fetchMock = vi.fn();
  let online = true;

  /** The address of a tile, and MapLibre's event for that tile. */
  const tileEvent = (sourceId: string, x: number) => ({
    sourceId,
    error: new Error("Failed to fetch"),
    tile: {
      tileID: {
        canonical: {
          z: 14,
          x,
          y: 7,
          url: ([template]: string[]) =>
            template.replace("{z}/{x}/{y}", `14/${x}/7`),
        },
      },
    },
  });
  const passTime = (seconds: number) =>
    vi.advanceTimersByTimeAsync(seconds * 1000);
  const showPage = (state: DocumentVisibilityState) => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
    document.dispatchEvent(new Event("visibilitychange"));
  };

  const drawBright = async () => {
    const map = makeMockMap();
    const hook = renderHook(({ id }) => useBasemapStyle(map, id, true), {
      initialProps: { id: "openfreemap-bright" },
    });
    await passTime(0);
    return { map, ...hook };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", fetchMock);
    online = true;
    fetchMock.mockImplementation(async () => {
      if (!online) {
        throw new TypeError("Failed to fetch");
      }
      return Response.json(INDEX);
    });
    resolveStyleMock.mockImplementation(async (id: string) =>
      id === "openfreemap-bright" ? BRIGHT : FAKE_STYLE,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("gives MapLibre the index it read, and leaves the shared style as it was", async () => {
    const before = structuredClone(BRIGHT);
    const { map } = await drawBright();
    expect(map.setStyle.mock.calls).toEqual([[DRAWN]]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(BRIGHT).toEqual(before);
  });

  it("keeps what the style itself says about a source", async () => {
    const roads = { ...BRIGHT.sources.roads, maxzoom: 12 };
    resolveStyleMock.mockResolvedValue({ ...BRIGHT, sources: { roads } });
    const { map } = await drawBright();
    expect(map.setStyle).toHaveBeenCalledWith({
      ...DRAWN,
      sources: { roads: { ...DRAWN.sources.roads, maxzoom: 12 } },
    });
  });

  it("draws the chosen basemap when its index answers later", async () => {
    online = false;
    const { map } = await drawBright();
    expect(map.setStyle).toHaveBeenLastCalledWith(FAKE_STYLE);

    online = true;
    await passTime(3);
    expect(map.setStyle).toHaveBeenLastCalledWith(DRAWN);

    await passTime(600);
    expect(map.setStyle).toHaveBeenCalledTimes(2);
  });

  it("says that the streets are missing until the chosen basemap is drawn", async () => {
    online = false;
    const { map, result } = await drawBright();
    expect(result.current).toBeNull();
    // The map never goes idle here, as with a data layer whose host hangs.
    await act(() => passTime(3));
    expect(result.current).toBe(NO_STREETS);

    online = true;
    await act(() => passTime(10));
    expect(map.setStyle).toHaveBeenLastCalledWith(DRAWN);
    expect(result.current).toBeNull();
  });

  it("says nothing on a slow line, where the second try answers", async () => {
    online = false;
    const { map, result } = await drawBright();
    expect(result.current).toBeNull();
    online = true;
    await act(() => passTime(3));
    expect(map.setStyle).toHaveBeenLastCalledWith(DRAWN);
    expect(result.current).toBeNull();
  });

  it("another basemap takes the message away", async () => {
    online = false;
    const { result, rerender } = await drawBright();
    await act(() => passTime(3));
    expect(result.current).toBe(NO_STREETS);
    rerender({ id: "protomaps-dark" });
    await act(() => passTime(0));
    expect(result.current).toBeNull();
  });

  it("asks for the index at once when the browser is online again", async () => {
    online = false;
    const { map } = await drawBright();
    await passTime(100);
    expect(map.setStyle).toHaveBeenCalledTimes(1);

    online = true;
    window.dispatchEvent(new Event("online"));
    await passTime(0);
    expect(map.setStyle).toHaveBeenLastCalledWith(DRAWN);
  });

  it("asks for the index at once when the reader comes back to the page", async () => {
    online = false;
    const { map } = await drawBright();
    showPage("hidden");
    await passTime(100);
    expect(map.setStyle).toHaveBeenCalledTimes(1);

    online = true;
    showPage("visible");
    await passTime(0);
    expect(map.setStyle).toHaveBeenLastCalledWith(DRAWN);
  });

  it("asks for a failed tile at once when the reader comes back, not when they leave", async () => {
    const { map } = await drawBright();
    online = false;
    map.fire("error", tileEvent("roads", 1));
    await passTime(100);
    fetchMock.mockClear();

    online = true;
    showPage("hidden");
    await passTime(0);
    expect(fetchMock).not.toHaveBeenCalled();

    showPage("visible");
    await passTime(0);
    expect(fetchMock.mock.calls).toEqual([
      [expect.any(String), expect.objectContaining({ method: "HEAD" })],
    ]);
    expect(map.refreshTiles.mock.calls).toEqual([
      ["roads", [{ z: 14, x: 1, y: 7 }]],
    ]);

    // Nothing is missing now, so the next return asks for nothing.
    fetchMock.mockClear();
    showPage("hidden");
    showPage("visible");
    await passTime(600);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("leaves the map alone until the host answers, then loads the failed tiles", async () => {
    const { map } = await drawBright();
    online = false;
    map.fire("error", tileEvent("roads", 1));
    map.fire("error", tileEvent("roads", 2));
    // A tile that came by another way needs nothing.
    map.fire("sourcedata", tileEvent("roads", 2));
    await passTime(5);
    // MapLibre hides the coarser tile under a tile it loads again.
    expect(map.refreshTiles).not.toHaveBeenCalled();

    online = true;
    await passTime(10);
    expect(map.refreshTiles.mock.calls).toEqual([
      ["roads", [{ z: 14, x: 1, y: 7 }]],
    ]);
  });

  it("sends one request a try to a host that stays down, less and less often", async () => {
    const { map } = await drawBright();
    online = false;
    for (let x = 0; x < 20; x++) {
      map.fire("error", tileEvent("roads", x));
    }
    fetchMock.mockClear();
    await passTime(60);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(2);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(5);
    fetchMock.mockClear();
    await passTime(600);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(11);
  });

  it("takes 'no such tile' as an answer", async () => {
    const { map } = await drawBright();
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
    map.fire("error", tileEvent("roads", 1));
    map.fire("error", tileEvent("roads", 2));
    await passTime(3);
    expect(map.refreshTiles).toHaveBeenCalledTimes(2);
  });

  it("does not let one bad tile hold back the others", async () => {
    const { map } = await drawBright();
    fetchMock.mockImplementation(
      async (url: string) =>
        new Response(null, { status: url.includes("/1/") ? 500 : 200 }),
    );
    map.fire("error", tileEvent("roads", 1));
    map.fire("error", tileEvent("roads", 2));
    await passTime(10);
    expect(map.refreshTiles).toHaveBeenCalledWith("roads", [
      { z: 14, x: 2, y: 7 },
    ]);
  });

  it("does not ask again for a tile layer the user added, and still reports its error", async () => {
    const { map } = await drawBright();
    fetchMock.mockClear();
    const event = tileEvent("aerial", 1);
    map.fire("error", event);
    await passTime(600);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(map.refreshTiles).not.toHaveBeenCalled();
    // MapLibre prints an error only when nothing listens for it.
    expect(console.error).toHaveBeenCalledWith(event.error);
  });

  describe("with the tile index of an earlier visit", () => {
    const NEW_INDEX = {
      ...INDEX,
      tiles: ["https://roads.test/v2/{z}/{x}/{y}"],
    };
    const REDRAWN = {
      ...FAKE_STYLE,
      sources: { roads: { type: "vector", ...NEW_INDEX } },
    };
    /** MapLibre's event for a tile that ended, and what the file held. */
    const tileEnd = (sourceId: string, content: object | null) => ({
      ...tileEvent(sourceId, 1),
      type: "sourcedata",
      tile: { ...tileEvent(sourceId, 1).tile, latestFeatureIndex: content },
    });
    const failed = (sourceId: string) => ({
      ...tileEvent(sourceId, 1),
      type: "error",
    });
    const indexRequests = () =>
      fetchMock.mock.calls.filter(([url]) => url === BRIGHT.sources.roads.url);

    beforeEach(async () => {
      const { unmount } = await drawBright();
      unmount();
      fetchMock.mockClear();
    });

    it("draws it and asks the host for nothing", async () => {
      const { map } = await drawBright();
      map.fire("sourcedata", tileEnd("roads", {}));
      await passTime(60);
      expect(map.setStyle.mock.calls).toEqual([[DRAWN]]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
      ["fails", "error", failed("roads")],
      ["is not at the host", "sourcedata", tileEnd("roads", null)],
    ])("draws the new one when a tile %s", async (_, type, event) => {
      const { map } = await drawBright();
      fetchMock.mockImplementation(async () => Response.json(NEW_INDEX));
      map.fire(type, event);
      map.fire(type, event);
      await passTime(0);
      expect(map.setStyle.mock.calls).toEqual([[DRAWN], [REDRAWN]]);
      expect(indexRequests()).toHaveLength(1);
      // And the next visit starts with the new one.
      const next = await drawBright();
      expect(next.map.setStyle.mock.calls).toEqual([[REDRAWN]]);
    });

    it("draws the bundled basemap and says so when the host is away", async () => {
      online = false;
      const { map, result } = await drawBright();
      map.fire("error", failed("roads"));
      await act(() => passTime(3));
      expect(map.setStyle.mock.calls).toEqual([[DRAWN], [FAKE_STYLE]]);
      expect(result.current).toBe(NO_STREETS);

      online = true;
      await act(() => passTime(10));
      expect(map.setStyle).toHaveBeenLastCalledWith(DRAWN);
      expect(result.current).toBeNull();
    });

    it("says that the map did not load, until a tile comes, when the bundled basemap is away too", async () => {
      online = false;
      resolveStyleMock.mockImplementation(async (id: string) => {
        if (id !== "openfreemap-bright") {
          throw new TypeError("Failed to fetch dynamically imported module");
        }
        return BRIGHT;
      });
      const { map, result } = await drawBright();
      await act(async () => {
        map.fire("error", failed("roads"));
        await passTime(3);
      });
      expect(result.current).toBe(NO_MAP);

      act(() => map.fire("sourcedata", tileEnd("roads", {})));
      expect(result.current).toBeNull();
    });

    it("says nothing when streets come while the bundled basemap fails to load", async () => {
      online = false;
      let failBundled = (_: Error) => {};
      resolveStyleMock.mockImplementation((id: string) =>
        id === "openfreemap-bright"
          ? Promise.resolve(BRIGHT)
          : new Promise((_, reject) => {
              failBundled = reject;
            }),
      );
      const { map, result } = await drawBright();
      map.fire("error", failed("roads"));
      await passTime(0);
      act(() => map.fire("sourcedata", tileEnd("roads", {})));
      await act(async () => {
        failBundled(new TypeError("Failed to fetch"));
        await passTime(0);
      });
      expect(console.error).toHaveBeenCalledWith(
        expect.stringContaining("Failed to apply"),
        expect.any(Error),
      );
      expect(result.current).toBeNull();
    });

    it("keeps the streets on the screen when the network goes away later", async () => {
      const { map, result } = await drawBright();
      map.fire("sourcedata", tileEnd("roads", {}));
      online = false;
      map.fire("error", failed("roads"));
      await act(() => passTime(60));
      expect(map.setStyle.mock.calls).toEqual([[DRAWN]]);
      expect(result.current).toBeNull();
    });

    it("keeps the streets on the screen when one tile fails after a new release", async () => {
      const { map } = await drawBright();
      fetchMock.mockImplementation(async () => Response.json(NEW_INDEX));
      map.fire("sourcedata", tileEnd("roads", {}));
      map.fire("error", failed("roads"));
      await passTime(3);
      expect(map.setStyle.mock.calls).toEqual([[DRAWN]]);
      expect(indexRequests()).toHaveLength(0);
      expect(map.refreshTiles).toHaveBeenCalledTimes(1);

      // The failed tile, loaded again, is not at the host any more.
      map.fire("sourcedata", tileEnd("roads", null));
      await passTime(0);
      expect(map.setStyle.mock.calls).toEqual([[DRAWN], [REDRAWN]]);
    });

    it("keeps the streets that come while it asks for the new index", async () => {
      const { map } = await drawBright();
      fetchMock.mockImplementation(async () => Response.json(NEW_INDEX));
      map.fire("error", failed("roads"));
      map.fire("sourcedata", tileEnd("roads", {}));
      await passTime(3);
      expect(map.setStyle.mock.calls).toEqual([[DRAWN]]);

      map.fire("sourcedata", tileEnd("roads", null));
      await passTime(0);
      expect(map.setStyle.mock.calls).toEqual([[DRAWN], [REDRAWN]]);
    });

    it("does not draw again when the host still has the same index", async () => {
      const { map } = await drawBright();
      map.fire("error", failed("roads"));
      await passTime(3);
      expect(map.setStyle.mock.calls).toEqual([[DRAWN]]);
      expect(indexRequests()).toHaveLength(1);
      expect(map.refreshTiles).toHaveBeenCalledTimes(1);
    });

    it("a tile layer of the user that fails changes nothing", async () => {
      const { map } = await drawBright();
      map.fire("error", failed("aerial"));
      map.fire("sourcedata", tileEnd("aerial", null));
      await passTime(60);
      expect(map.setStyle.mock.calls).toEqual([[DRAWN]]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("does nothing for a view that closed while it asked", async () => {
      const { map, unmount } = await drawBright();
      fetchMock.mockImplementation(async () => Response.json(NEW_INDEX));
      map.fire("error", failed("roads"));
      unmount();
      await passTime(60);
      expect(map.setStyle.mock.calls).toEqual([[DRAWN]]);
      expect(map.listenerCount("error")).toBe(0);
      expect(map.listenerCount("sourcedata")).toBe(0);
    });
  });

  it.each([
    ["index", "unmount"],
    ["index", "another basemap"],
    ["tile", "unmount"],
    ["tile", "another basemap"],
  ])("a lost %s is not asked for after %s", async (lost, end) => {
    online = lost === "tile";
    const { map, rerender, unmount } = await drawBright();
    online = false;
    map.fire("error", tileEvent("roads", 1));
    fetchMock.mockClear();
    await passTime(3);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    if (end === "unmount") {
      unmount();
      expect(map.listenerCount("error")).toBe(0);
      expect(map.listenerCount("sourcedata")).toBe(0);
    } else {
      rerender({ id: "protomaps-dark" });
      await passTime(0);
    }
    map.setStyle.mockClear();
    fetchMock.mockClear();

    online = true;
    window.dispatchEvent(new Event("online"));
    showPage("visible");
    await passTime(600);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(map.setStyle).not.toHaveBeenCalled();
    expect(map.refreshTiles).not.toHaveBeenCalled();
  });
});

describe("useBasemapStyle — a sprite on another host", () => {
  const SPRITE = "https://icons.test/sheet";
  const fetchMock = vi.fn();
  /** Answers the two sprite requests. */
  let answer: (status: number) => void = () => {};

  const drawBright = async () => {
    const map = makeMockMap();
    const hook = renderHook(({ id }) => useBasemapStyle(map, id, true), {
      initialProps: { id: "openfreemap-bright" },
    });
    await vi.waitFor(() => expect(map.setStyle).toHaveBeenCalledTimes(1));
    return { map, ...hook };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    const status = new Promise<number>((resolve) => {
      answer = resolve;
    });
    fetchMock.mockImplementation(
      async () => new Response("{}", { status: await status }),
    );
    resolveStyleMock.mockImplementation(async (id: string) =>
      id === "openfreemap-bright"
        ? { ...FAKE_STYLE, sprite: SPRITE }
        : FAKE_STYLE,
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("draws the map first, and adds the icons when they are here", async () => {
    const { map } = await drawBright();
    expect(map.setStyle).toHaveBeenCalledWith(FAKE_STYLE);
    await settle();
    expect(map.addSprite).not.toHaveBeenCalled();

    answer(200);
    await settle();
    expect(map.addSprite.mock.calls).toEqual([["default", SPRITE]]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `${SPRITE}.json`,
      `${SPRITE}.png`,
    ]);
  });

  it("leaves a sprite on this origin in the style", async () => {
    const own = {
      ...FAKE_STYLE,
      sprite: `${window.location.origin}/basemap/sprites/light`,
    };
    resolveStyleMock.mockResolvedValue(own);
    const { map } = await drawBright();
    expect(map.setStyle).toHaveBeenCalledWith(own);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("waits for a style that is still loading", async () => {
    const { map } = await drawBright();
    const getStyle = vi.spyOn(map, "getStyle");
    getStyle.mockReturnValue(undefined as never);
    answer(200);
    await settle();
    // MapLibre throws on addSprite here.
    expect(map.addSprite).not.toHaveBeenCalled();

    map.fire("style.load");
    expect(map.addSprite.mock.calls).toEqual([["default", SPRITE]]);
  });

  it.each(["the icons", "the style"])(
    "adds nothing when the basemap changed before %s came",
    async (late) => {
      const { map, rerender } = await drawBright();
      if (late === "the style") {
        vi.spyOn(map, "getStyle").mockReturnValue(undefined as never);
        answer(200);
        await settle();
      }
      rerender({ id: "protomaps-dark" });
      await vi.waitFor(() => expect(map.setStyle).toHaveBeenCalledTimes(2));
      answer(200);
      await settle();
      map.fire("style.load");
      expect(map.addSprite).not.toHaveBeenCalled();
      expect(console.warn).not.toHaveBeenCalled();
    },
  );

  it("keeps the map without icons when the host has none, and says so", async () => {
    const { map } = await drawBright();
    answer(503);
    await settle();
    expect(map.addSprite).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.error).not.toHaveBeenCalled();
  });
});
