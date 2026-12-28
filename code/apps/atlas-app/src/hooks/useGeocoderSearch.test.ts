// SPDX-License-Identifier: AGPL-3.0-only
// Tests for useGeocoderSearch — place search as the user types.
//
// The hook takes an injectable PlaceSearchSource, so we drive it with a fake
// source (no module mocking needed). The search backends themselves are tested
// in services/placeSearch.test.ts.
//
// Per .claude/rules/test-fixtures.md: this file owns its own fixtures.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";

import { useGeocoderSearch, type PlaceSources } from "./useGeocoderSearch";

import type * as maplibregl from "maplibre-gl";
import type { Mock } from "vitest";

import type { PlaceHit, PlaceSearchSource } from "../services/placeSearch";

function makeMap(): maplibregl.Map {
  return {
    getCenter: () => ({ lng: 77.5946, lat: 12.9716 }),
    getZoom: () => 15.3,
    getStyle: () => ({
      sources: {
        streets: {
          type: "vector",
          tiles: ["https://tiles.example.org/{z}/{x}/{y}.pbf"],
          maxzoom: 14,
        },
      },
    }),
  } as unknown as maplibregl.Map;
}

const hit = (over: Partial<PlaceHit> = {}): PlaceHit => ({
  lng: 2.3522,
  lat: 48.8566,
  label: "Paris",
  kind: "locality",
  zoom: 11,
  ...over,
});

let search: Mock<PlaceSearchSource["search"]>;
let source: PlaceSources;

beforeEach(() => {
  search = vi.fn();
  source = { places: { search }, streets: null };
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("useGeocoderSearch — query lifecycle", () => {
  it("stays idle and does not search for queries below the min length", () => {
    const { result } = renderHook(() => useGeocoderSearch(makeMap(), source));
    act(() => result.current.setQuery("a"));
    expect(result.current.status).toBe("idle");
    expect(search).not.toHaveBeenCalled();
  });

  it("searches at once, then populates results and status=success", async () => {
    search.mockResolvedValue([hit({ label: "Paris" })]);
    const { result } = renderHook(() => useGeocoderSearch(makeMap(), source));

    act(() => result.current.setQuery("paris"));
    expect(result.current.status).toBe("loading");
    expect(search.mock.calls).toEqual([["paris", expect.any(Number)]]);

    await act(async () => {});
    expect(result.current.status).toBe("success");
    expect(result.current.results.map((r) => r.label)).toEqual(["Paris"]);
  });

  it("a late answer to earlier words does not replace the newer one", async () => {
    const answers: Array<(hits: PlaceHit[]) => void> = [];
    search.mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    );
    const { result } = renderHook(() => useGeocoderSearch(makeMap(), source));
    act(() => result.current.setQuery("par"));
    act(() => result.current.setQuery("paris"));

    await act(async () => answers[1]([hit({ label: "Paris" })]));
    await act(async () => answers[0]([hit({ label: "Parma" })]));

    expect(result.current.results.map((r) => r.label)).toEqual(["Paris"]);
  });

  it("reports status=empty when the source returns no matches", async () => {
    search.mockResolvedValue([]);
    const { result } = renderHook(() => useGeocoderSearch(makeMap(), source));
    await act(async () => result.current.setQuery("zzzzz"));
    expect(result.current.status).toBe("empty");
    expect(result.current.results).toEqual([]);
  });

  it("reset clears query, results and status back to idle", async () => {
    search.mockResolvedValue([hit()]);
    const { result } = renderHook(() => useGeocoderSearch(makeMap(), source));
    await act(async () => result.current.setQuery("paris"));
    expect(result.current.status).toBe("success");

    act(() => result.current.reset());
    expect(result.current.query).toBe("");
    expect(result.current.results).toEqual([]);
    expect(result.current.status).toBe("idle");
  });
});

describe("useGeocoderSearch — error handling", () => {
  it("sets status=error with a message when the source rejects", async () => {
    search.mockRejectedValue(new Error("place index HTTP 404"));
    const { result } = renderHook(() => useGeocoderSearch(makeMap(), source));
    await act(async () => result.current.setQuery("paris"));
    expect(result.current.status).toBe("error");
    expect(result.current.errorMessage).toBeTruthy();
  });
});

describe("useGeocoderSearch — streets", () => {
  const street = hit({ label: "MG Road, Bengaluru", kind: undefined });
  let streetSearch: Mock<PlaceSearchSource["search"]>;

  beforeEach(() => {
    streetSearch = vi.fn(async () => [street]);
    source = {
      places: { search },
      streets: { search: streetSearch },
    };
    search.mockResolvedValue([]);
  });

  it("typing never asks the server", async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useGeocoderSearch(makeMap(), source));
    act(() => result.current.setQuery("mg road"));
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(search).toHaveBeenCalledTimes(1);
    expect(streetSearch).not.toHaveBeenCalled();
  });

  it("searchStreets asks it once, with the area of the map to 0.1 degree and no closer than that", async () => {
    const map = makeMap();
    const { result } = renderHook(() => useGeocoderSearch(map, source));
    await act(async () => result.current.setQuery("mg road"));

    await act(async () => result.current.searchStreets!());

    expect(streetSearch.mock.calls).toEqual([
      ["mg road", expect.any(Number), { lng: 77.6, lat: 13, zoom: 11 }],
    ]);
    expect(result.current.results).toEqual([street]);
    // The streets are on show: there is nothing more to search.
    expect(result.current.searchStreets).toBeNull();
  });

  it("shows none of the old results while it asks", async () => {
    search.mockResolvedValue([hit()]);
    const { result } = renderHook(() => useGeocoderSearch(makeMap(), source));
    await act(async () => result.current.setQuery("paris"));
    streetSearch.mockReturnValue(new Promise(() => {}));

    act(() => result.current.searchStreets!());

    expect(result.current.status).toBe("loading");
    expect(result.current.results).toEqual([]);
  });

  it("is offered again after a failure", async () => {
    streetSearch.mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useGeocoderSearch(makeMap(), source));
    act(() => result.current.setQuery("mg road"));
    await act(async () => result.current.searchStreets!());
    expect(result.current.status).toBe("error");

    await act(async () => result.current.searchStreets!());

    expect(result.current.results).toEqual([street]);
  });

  it("is offered again when the words change", async () => {
    const map = makeMap();
    const { result } = renderHook(() => useGeocoderSearch(map, source));
    act(() => result.current.setQuery("mg road"));
    await act(async () => result.current.searchStreets!());

    act(() => result.current.setQuery("mg road pune"));

    expect(result.current.searchStreets).not.toBeNull();
  });

  it("is not offered without a server", () => {
    source = { places: { search }, streets: null };
    const { result } = renderHook(() => useGeocoderSearch(makeMap(), source));
    act(() => result.current.setQuery("mg road"));

    expect(result.current.searchStreets).toBeNull();
  });
});

describe("useGeocoderSearch — the street tile of the first result", () => {
  const near = hit({ label: "Rossio", lng: -9.1393, lat: 38.7139, zoom: 17 });
  const far = hit({ label: "Rossio", lng: -8.6, lat: 41.1, zoom: 17 });
  let asked: { url: string; signal: AbortSignal }[];

  beforeEach(() => {
    asked = [];
    vi.stubGlobal("fetch", (url: string, { signal }: RequestInit) => {
      asked.push({ url, signal: signal! });
      return new Promise(() => {});
    });
    search.mockResolvedValue([near]);
    source.streets = { search: async () => [near, far] };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "connection");
  });

  const searchStreets = async () => {
    const map = makeMap();
    const { result } = renderHook(() => useGeocoderSearch(map, source));
    await act(async () => result.current.setQuery("rossio"));
    // The words stay in the page while the user types.
    expect(asked).toEqual([]);
    await act(async () => result.current.searchStreets!());
    expect(result.current.results).toEqual([near, far]);
    return result;
  };

  it("is asked for before the pick, and stops when the box is left", async () => {
    const result = await searchStreets();
    expect(asked.map((a) => a.url)).toEqual([
      "https://tiles.example.org/14/7776/6278.pbf",
    ]);
    act(() => result.current.reset());
    await vi.waitFor(() => expect(asked[0].signal.aborted).toBe(true));
  });

  it("is not asked for when the browser saves data", async () => {
    Object.defineProperty(navigator, "connection", {
      value: { saveData: true },
      configurable: true,
    });
    await searchStreets();
    expect(asked).toEqual([]);
  });
});
