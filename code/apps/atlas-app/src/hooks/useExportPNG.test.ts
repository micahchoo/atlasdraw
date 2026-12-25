// SPDX-License-Identifier: AGPL-3.0-only
// Tests for useExportPNG: the download wiring around lib/export. What the
// PNG contains is tested in lib/__tests__/export.test.ts.
//
// Per .claude/rules/test-fixtures.md: this file owns its own mocks.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, cleanup } from "@testing-library/react";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw";

import { currentDocument } from "../state/document";

import { useExportPNG } from "./useExportPNG";

import type * as maplibregl from "maplibre-gl";

const exportPNGMock = vi.fn();
vi.mock("../lib/export", () => ({
  exportPNG: (...args: unknown[]) => exportPNGMock(...args),
}));

const FAKE_BLOB = {} as Blob;

/** A live map turned 30°: the export captures its view at export time. */
function liveMap(): maplibregl.Map {
  return {
    getCenter: () => ({ lng: 88.6, lat: 29.3 }),
    getZoom: () => 9,
    getBearing: () => 30,
    getCanvas: () => ({ clientWidth: 800, clientHeight: 600 }),
  } as unknown as maplibregl.Map;
}

const notify = { error: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  exportPNGMock.mockResolvedValue(FAKE_BLOB);
  vi.stubGlobal("URL", {
    ...URL,
    createObjectURL: vi.fn(() => "blob:fake-url"),
    revokeObjectURL: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useExportPNG", () => {
  it("does nothing when map is null", async () => {
    const api = {} as ExcalidrawImperativeAPI;
    const { result } = renderHook(() =>
      useExportPNG(null, api, "#fff", notify),
    );
    result.current();
    await Promise.resolve();
    expect(exportPNGMock).not.toHaveBeenCalled();
  });

  it("does nothing when excalidrawAPI is null", async () => {
    const map = {} as maplibregl.Map;
    const { result } = renderHook(() =>
      useExportPNG(map, null, "#fff", notify),
    );
    result.current();
    await Promise.resolve();
    expect(exportPNGMock).not.toHaveBeenCalled();
  });

  it("exports, downloads via a synthetic anchor, and revokes the object URL", async () => {
    currentDocument().dispatch({
      type: "rename-document",
      title: "Our day in Kyoto",
    });
    const map = liveMap();
    const api = {} as ExcalidrawImperativeAPI;
    const clickSpy = vi.fn();
    const anchor = { click: clickSpy, href: "", download: "" };
    const realCreateElement = document.createElement.bind(document);
    const createElementSpy = vi
      .spyOn(document, "createElement")
      .mockImplementation((tag: string, opts?: ElementCreationOptions) => {
        if (tag === "a") {
          return anchor as unknown as HTMLElement;
        }
        return realCreateElement(tag, opts);
      });

    const { result } = renderHook(() =>
      useExportPNG(map, api, "#123456", notify),
    );
    result.current(3);
    await vi.waitFor(() => expect(clickSpy).toHaveBeenCalledTimes(1));

    expect(exportPNGMock).toHaveBeenCalledWith(
      map,
      api,
      // The view, bearing and credits included, read at export time.
      expect.objectContaining({
        bearing: 30,
        size: { width: 800, height: 600 },
        credits: [expect.stringContaining("OpenStreetMap")],
      }),
      { pixelRatio: 3, backgroundColor: "#123456" },
    );
    // The map's name finds the file; the size tells 1x and 3x apart.
    expect(anchor.download).toBe("Our day in Kyoto@3x.png");
    expect(URL.createObjectURL).toHaveBeenCalledWith(FAKE_BLOB);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:fake-url");
    createElementSpy.mockRestore();
  });

  it("toasts with the error message when exportPNG rejects with an Error", async () => {
    const map = liveMap();
    const api = {} as ExcalidrawImperativeAPI;
    exportPNGMock.mockRejectedValue(new Error("canvas too large"));
    const realCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(
      (tag: string, opts?: ElementCreationOptions) =>
        tag === "a"
          ? ({ click: vi.fn() } as unknown as HTMLElement)
          : realCreateElement(tag, opts),
    );

    const { result } = renderHook(() => useExportPNG(map, api, "#fff", notify));
    result.current();

    await vi.waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1));
    expect(notify.error).toHaveBeenCalledWith(
      "PNG export failed: canvas too large",
    );
  });

  it("toasts with a stringified value when exportPNG rejects with a non-Error", async () => {
    const map = liveMap();
    const api = {} as ExcalidrawImperativeAPI;
    exportPNGMock.mockRejectedValue("weird rejection");

    const { result } = renderHook(() => useExportPNG(map, api, "#fff", notify));
    result.current();

    await vi.waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1));
    expect(notify.error).toHaveBeenCalledWith(
      "PNG export failed: weird rejection",
    );
  });

  it("keeps a stable callback identity when deps are unchanged", () => {
    const map = {} as maplibregl.Map;
    const api = {} as ExcalidrawImperativeAPI;
    const { result, rerender } = renderHook(
      ({ bg }) => useExportPNG(map, api, bg, notify),
      { initialProps: { bg: "#fff" } },
    );
    const first = result.current;
    rerender({ bg: "#fff" });
    expect(result.current).toBe(first);

    rerender({ bg: "#000" });
    expect(result.current).not.toBe(first);
  });
});
