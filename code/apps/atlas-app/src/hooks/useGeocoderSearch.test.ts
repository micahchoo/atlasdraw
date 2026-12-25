// SPDX-License-Identifier: AGPL-3.0-only
// Tests for useGeocoderSearch — debounced place search.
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
  vi.useFakeTimers();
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

  it("debounces, then populates results and status=success", async () => {
    search.mockResolvedValue([hit({ label: "Paris" })]);
    const { result } = renderHook(() => useGeocoderSearch(makeMap(), source));

    act(() => result.current.setQuery("paris"));
    expect(result.current.status).toBe("loading");
    expect(search).not.toHaveBeenCalled(); // within debounce

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });

    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith("paris", expect.any(Number));
    expect(result.current.status).toBe("success");
    expect(result.current.results).toHaveLength(1);
    expect(result.current.results[0].label).toBe("Paris");
  });

  it("collapses rapid keystrokes into a single request (debounce)", async () => {
    search.mockResolvedValue([]);
    const { result } = renderHook(() => useGeocoderSearch(makeMap(), source));

    act(() => result.current.setQuery("par"));
    act(() => result.current.setQuery("pari"));
    act(() => result.current.setQuery("paris"));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });

    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith("paris", expect.any(Number));
  });

  it("reports status=empty when the source returns no matches", async () => {
    search.mockResolvedValue([]);
    const { result } = renderHook(() => useGeocoderSearch(makeMap(), source));
    act(() => result.current.setQuery("zzzzz"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(result.current.status).toBe("empty");
    expect(result.current.results).toEqual([]);
  });

  it("reset clears query, results and status back to idle", async () => {
    search.mockResolvedValue([hit()]);
    const { result } = renderHook(() => useGeocoderSearch(makeMap(), source));
    act(() => result.current.setQuery("paris"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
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
    act(() => result.current.setQuery("paris"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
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
    const { result } = renderHook(() => useGeocoderSearch(makeMap(), source));
    act(() => result.current.setQuery("mg road"));
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(search).toHaveBeenCalledTimes(1);
    expect(streetSearch).not.toHaveBeenCalled();
  });

  it("searchStreets asks it once, with the area of the map to 0.1 degree and no closer than that", async () => {
    const map = makeMap();
    const { result } = renderHook(() => useGeocoderSearch(map, source));
    act(() => result.current.setQuery("mg road"));
    await act(() => vi.advanceTimersByTimeAsync(250));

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
    act(() => result.current.setQuery("paris"));
    await act(() => vi.advanceTimersByTimeAsync(250));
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
