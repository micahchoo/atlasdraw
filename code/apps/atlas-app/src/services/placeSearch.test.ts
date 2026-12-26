// SPDX-License-Identifier: AGPL-3.0-only
// Tests for the offline place-search core: ranked matching, kind-aware zoom,
// and the LocalPlaceIndex fetch/cache/retry behavior.
//
// Per .claude/rules/test-fixtures.md: this file owns its own fixtures.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, it, expect, vi } from "vitest";

import {
  LocalPlaceIndex,
  PhotonSource,
  searchPlaces,
  zoomForKind,
} from "./placeSearch";

// Pre-sorted by population_rank desc, as the real index JSON is.
const PLACES = [
  { n: "India", x: 78.9, y: 22.0, k: "country", r: 18 },
  { n: "Paris", x: 2.3522, y: 48.8566, k: "locality", r: 13 },
  { n: "Paradise", x: -115.14, y: 36.09, k: "locality", r: 7 },
  { n: "Paris", x: -95.5555, y: 33.6609, k: "locality", r: 6 }, // Paris, Texas
];

/** `name` as a person types it on a keyboard that has no accents. */
function typedPlain(name: string): string {
  const letters: Record<string, string> = {
    ł: "l",
    Ł: "L",
    ø: "o",
    Ø: "O",
    đ: "d",
    Đ: "D",
    ð: "d",
    ı: "i",
    "’": "'",
  };
  return Array.from(name.normalize("NFD"), (c) => letters[c] ?? c)
    .filter((c) => c < "\u0300" || c > "\u036f")
    .join("");
}

describe("searchPlaces — matching + ranking", () => {
  it("returns [] for an empty query", () => {
    expect(searchPlaces(PLACES, "", 8)).toEqual([]);
    expect(searchPlaces(PLACES, "   ", 8)).toEqual([]);
  });

  it("returns exact matches, higher population first", () => {
    const hits = searchPlaces(PLACES, "paris", 8);
    expect(hits).toHaveLength(2);
    expect(hits[0].label).toBe("Paris");
    expect(hits[0].lng).toBe(2.3522); // the rank-13 Paris (France) leads
    expect(hits[1].lng).toBe(-95.5555); // rank-6 Paris (Texas)
  });

  it("orders exact > prefix > substring, by population within a tier", () => {
    // By population alone the order is the reverse of the tiers.
    const places = [
      { n: "New York", x: -74, y: 40.7, k: "locality", r: 14 },
      { n: "Yorkshire", x: -1.5, y: 54, k: "region", r: 10 },
      { n: "Yorkton", x: -102.5, y: 51.2, k: "locality", r: 6 },
      { n: "York", x: -1.1, y: 54, k: "locality", r: 5 },
    ];
    expect(searchPlaces(places, "york", 8).map((h) => h.label)).toEqual([
      "York",
      "Yorkshire",
      "Yorkton",
      "New York",
    ]);
  });

  it("puts a small place first by its exact name, however many larger ones match", () => {
    const places = [
      { n: "Bogota", x: -74.1, y: 4.7, k: "locality", r: 13 },
      { n: "Lisbon", x: -9.1, y: 38.7, k: "locality", r: 12 },
      { n: "Boston", x: -71.1, y: 42.4, k: "locality", r: 11 },
      { n: "Colombo", x: 79.9, y: 6.9, k: "locality", r: 10 },
      { n: "Bo", x: -11.7, y: 8, k: "locality", r: 8 },
    ];
    expect(searchPlaces(places, "bo", 2).map((h) => h.label)).toEqual([
      "Bo",
      "Bogota",
    ]);
  });

  it("matches substrings when there is no prefix match", () => {
    const hits = searchPlaces(PLACES, "aris", 8);
    expect(hits.map((h) => h.label)).toEqual(["Paris", "Paris"]);
  });

  it("is case-insensitive", () => {
    expect(searchPlaces(PLACES, "PARIS", 8)).toHaveLength(2);
  });

  it("respects the limit", () => {
    expect(searchPlaces(PLACES, "par", 2)).toHaveLength(2);
  });

  it("maps an index entry to a PlaceHit with kind-aware zoom", () => {
    const [india] = searchPlaces(PLACES, "india", 8);
    expect(india).toEqual({
      lng: 78.9,
      lat: 22.0,
      label: "India",
      kind: "country",
      zoom: 4, // country frames the whole nation
    });
  });
});

describe("searchPlaces — places that share a name", () => {
  it("says which larger city each smaller one is near", () => {
    const places = [
      { n: "London", x: -0.13, y: 51.5, k: "locality", r: 13 },
      { n: "Toronto", x: -79.4, y: 43.7, k: "locality", r: 12 },
      { n: "Madrid", x: -3.7, y: 40.4, k: "locality", r: 12 },
      { n: "London", x: -81.25, y: 42.98, k: "locality", r: 10 },
    ];
    expect(searchPlaces(places, "london", 8).map((h) => h.area)).toEqual([
      undefined,
      "near Toronto",
    ]);
  });

  it("adds nothing when the kind already tells them apart", () => {
    const places = [
      { n: "São Paulo", x: -48, y: -22, k: "region", r: 15 },
      { n: "São Paulo", x: -46.6, y: -23.5, k: "locality", r: 14 },
    ];
    expect(searchPlaces(places, "são", 8).map((h) => h.area)).toEqual([
      undefined,
      undefined,
    ]);
  });
});

describe("searchPlaces — accents", () => {
  const labels = (places: Parameters<typeof searchPlaces>[0], query: string) =>
    searchPlaces(places, query, 8).map((h) => h.label);

  it("finds a name typed without its accents, and shows it with them", () => {
    const places = [
      { n: "São Paulo", x: -48, y: -22, k: "region", r: 15 },
      { n: "São Paulo", x: -46.6, y: -23.5, k: "locality", r: 14 },
      { n: "Cancún", x: -86.8, y: 21.2, k: "locality", r: 11 },
      { n: "İzmir", x: 27.1, y: 38.4, k: "locality", r: 11 },
      { n: "Łódź", x: 19.5, y: 51.8, k: "locality", r: 10 },
    ];
    expect(labels(places, "cancun")).toEqual(["Cancún"]);
    expect(labels(places, "sao paulo")).toEqual(["São Paulo", "São Paulo"]);
    expect(labels(places, "izmir")).toEqual(["İzmir"]);
    expect(labels(places, "lodz")).toEqual(["Łódź"]);
    expect(labels(places, "CANCÚN")).toEqual(["Cancún"]);
  });

  it("puts the name spelled as typed before one that differs by an accent", () => {
    const places = [
      { n: "Cordoba", x: -64.2, y: -31.4, k: "locality", r: 11 },
      { n: "Córdoba", x: -4.8, y: 37.9, k: "locality", r: 9 },
    ];
    expect(labels(places, "Córdoba")).toEqual(["Córdoba", "Cordoba"]);
    expect(labels(places, "Cordoba")).toEqual(["Cordoba", "Córdoba"]);
  });

  it("puts names that start or go on as typed before those without the accent", () => {
    const places = [
      { n: "Mumbai", x: 72.9, y: 19.1, k: "locality", r: 14 },
      { n: "Münster", x: 7.6, y: 52, k: "locality", r: 10 },
      { n: "Kamuela", x: -155.7, y: 20, k: "locality", r: 6 },
      { n: "Neumünster", x: 10, y: 54.1, k: "locality", r: 5 },
    ];
    expect(labels(places, "mü")).toEqual([
      "Münster",
      "Mumbai",
      "Neumünster",
      "Kamuela",
    ]);
    expect(labels(places, "mu")).toEqual([
      "Mumbai",
      "Münster",
      "Kamuela",
      "Neumünster",
    ]);
  });

  it("finds nothing for an accent with no letter", () => {
    expect(labels(PLACES, "\u0301\u0301")).toEqual([]);
  });
});

describe("the bundled index", () => {
  const { places }: { places: typeof PLACES } = JSON.parse(
    readFileSync(
      join(__dirname, "../../public/data/places-index.json"),
      "utf8",
    ),
  );

  it("has a city once, though each zoom of the basemap puts it a little apart", () => {
    const named = (name: string) =>
      searchPlaces(places, name, 8)
        .filter((h) => h.label === name)
        .map((h) => h.kind);
    expect(named("Mexico City")).toEqual(["city"]);
    expect(named("São Paulo")).toEqual(["region", "city"]);
    // Places that only share a name stay.
    expect(named("London").length).toBeGreaterThan(1);
  });

  it("answers every Latin name typed on a keyboard without accents", () => {
    const missed = places
      .map(({ n }) => ({ n, typed: typedPlain(n) }))
      .filter(({ n, typed }) => typed !== n && /^[ -~]+$/.test(typed))
      .filter(
        ({ n, typed }) =>
          !searchPlaces(places, typed, places.length).some(
            (h) => h.label === n,
          ),
      )
      .map(({ n }) => n);
    expect(missed).toEqual([]);
  });

  it("puts a name first when it is typed as the index spells it", () => {
    const wrong = places
      .filter(({ n }) => searchPlaces(places, n, 1)[0]?.label !== n)
      .map(({ n }) => n);
    expect(wrong).toEqual([]);
  });
});

describe("zoom heuristics", () => {
  it("zoomForKind: country < region < city", () => {
    expect(zoomForKind("country")).toBe(4);
    expect(zoomForKind("region")).toBe(6);
    expect(zoomForKind("locality")).toBe(11);
    expect(zoomForKind(undefined)).toBe(11);
  });
});

describe("LocalPlaceIndex — fetch, cache, retry", () => {
  const okResponse = (body: unknown) =>
    ({ ok: true, json: async () => body } as Response);

  it("fetches the index once and serves later searches from cache", async () => {
    const fetchImpl = vi.fn(async () => okResponse({ v: 1, places: PLACES }));
    const idx = new LocalPlaceIndex("/data/places-index.json", fetchImpl);

    expect(await idx.search("paris", 8)).toHaveLength(2);
    expect(await idx.search("india", 8)).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1); // cached across searches
  });

  it("tolerates a malformed body (no places array) → empty results", async () => {
    const fetchImpl = vi.fn(async () => okResponse({ nope: true }));
    const idx = new LocalPlaceIndex("/data/places-index.json", fetchImpl);
    expect(await idx.search("paris", 8)).toEqual([]);
  });

  it("rejects on a non-ok response and retries on the next search", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 500 } as Response)
      .mockResolvedValueOnce(okResponse({ v: 1, places: PLACES }));
    const idx = new LocalPlaceIndex("/data/places-index.json", fetchImpl);

    await expect(idx.search("paris", 8)).rejects.toThrow(/500/);
    // cache was cleared → a fresh fetch on the next attempt succeeds
    expect(await idx.search("paris", 8)).toHaveLength(2);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("a download started early is the one the search uses", async () => {
    const fetchImpl = vi.fn(async () => okResponse({ v: 1, places: PLACES }));
    const idx = new LocalPlaceIndex("/data/places-index.json", fetchImpl);

    idx.warm();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await idx.search("paris", 8)).toHaveLength(2);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("an early download that fails is silent, and the search tries again", async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(okResponse({ v: 1, places: PLACES }));
    const idx = new LocalPlaceIndex("/data/places-index.json", fetchImpl);

    // Vitest fails the run on a rejection that nobody handles.
    idx.warm();
    await new Promise((resolve) => setTimeout(resolve));
    expect(await idx.search("paris", 8)).toHaveLength(2);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("falls back to the global fetch when none is injected", async () => {
    // Guards the "Illegal invocation" regression: the default fetchImpl must be
    // the (bound) global fetch, not left unset/unbound.
    // Like the browser's fetch, the stub refuses a `this` that is not the window.
    const spy = vi.fn(async function (this: unknown, _url: string) {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError("Illegal invocation");
      }
      return okResponse({ v: 1, places: PLACES });
    });
    vi.stubGlobal("fetch", spy);
    try {
      const idx = new LocalPlaceIndex("/data/places-index.json"); // no injection
      expect(await idx.search("paris", 8)).toHaveLength(2);
      expect(spy).toHaveBeenCalledWith("/data/places-index.json");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// What Photon answered for these words on 2026-12-25, cut to what is read.
describe("PhotonSource — streets and places", () => {
  const LISBON = { lng: -9.1, lat: 38.7, zoom: 11 };
  type Answer = [lng: number, lat: number, properties: object];

  function sourceOf(answers: Answer[]) {
    const asked: URL[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(new URL(url));
      return Response.json({
        type: "FeatureCollection",
        features: answers.map(([lng, lat, properties]) => ({
          type: "Feature",
          geometry: { type: "Point", coordinates: [lng, lat] },
          properties,
        })),
      });
    });
    return { asked, source: new PhotonSource("https://photon.test") };
  }

  afterEach(() => vi.unstubAllGlobals());

  const osm = (
    name: string,
    osm_key: string,
    osm_value: string,
    street = "Rua Ivens",
    type = "house",
  ) => ({
    name,
    osm_key,
    osm_value,
    street,
    type,
    city: "Lisboa",
    country: "Portugal",
  });

  it("tells places of one name apart in plain words, and drops the doubles", async () => {
    const { source } = sourceOf([
      [-9.14016, 38.71034, osm("Baixa-Chiado", "railway", "station")],
      [-9.13977, 38.7098, osm("Baixa-Chiado", "amenity", "parking")],
      [-9.14037, 38.71049, osm("Baixa-Chiado", "railway", "platform")],
      // The other platforms and stops of the one station.
      [-9.13996, 38.7105, osm("Baixa-Chiado", "railway", "platform", "")],
      [-9.14027, 38.71041, osm("Baixa-Chiado", "railway", "stop")],
      [-9.1391, 38.7106, osm("Baixa-Chiado", "railway", "subway_entrance")],
      [-9.1419, 38.7107, osm("Baixa-Chiado", "highway", "bus_stop")],
    ]);
    const hits = await source.search("baixa-chiado", 8, LISBON);
    expect(hits.map((h) => h.kind)).toEqual([
      "station",
      "car park",
      "platform",
      "station entrance",
      "bus stop",
    ]);
    expect(hits[0].label).toBe("Baixa-Chiado");
    expect(hits[0].area).toBe("Rua Ivens, Lisboa, Portugal");
  });

  it("keeps two places of one name that are apart", async () => {
    const cafe = (street: string) => osm("Costa", "amenity", "cafe", street);
    const { source } = sourceOf([
      [-9.14, 38.71, cafe("Rua Ivens")],
      [-9.15, 38.72, cafe("Rua Garrett")],
      [-9.16, 38.73, cafe("Rua Garrett")], // the same words: no way to choose
    ]);
    expect(await source.search("costa", 8, LISBON)).toHaveLength(2);
  });

  it("puts the places near the map first", async () => {
    const { source, asked } = sourceOf([
      [-75.77, 10.17, osm("Oceanario", "building", "yes")], // in Colombia
      [-9.0937, 38.7635, osm("Oceanário de Lisboa", "tourism", "aquarium")],
      [-37.04, -10.97, osm("Oceanário de Aracaju", "tourism", "zoo")],
      [-9.0964, 38.7611, osm("Oceanário de Lisboa", "highway", "bus_stop")],
    ]);
    const hits = await source.search("oceanario", 8, LISBON);
    expect(hits.map((h) => `${h.label}, ${h.kind}`)).toEqual([
      "Oceanário de Lisboa, aquarium",
      "Oceanário de Lisboa, bus stop",
      "Oceanario, building",
      "Oceanário de Aracaju, zoo",
    ]);
    expect(Object.fromEntries(asked[0].searchParams)).toMatchObject({
      q: "oceanario",
      lat: "38.7",
      lon: "-9.1",
      zoom: "11",
    });
  });

  it.each([
    ["place", "square", "locality", "square"],
    ["highway", "residential", "street", "street"],
    ["highway", "pedestrian", "street", "street"],
    ["place", "suburb", "district", "district"],
    ["boundary", "administrative", "city", "city"],
    ["boundary", "administrative", "state", "region"],
    ["amenity", "fast_food", "house", "fast food"],
    ["tunnel", "yes", "house", "tunnel"],
    ["place", "house", "house", "address"],
  ])("%s=%s (%s) reads %s", async (key, value, type, words) => {
    const { source } = sourceOf([[0, 0, osm("X", key, value, "", type)]]);
    expect((await source.search("x", 8))[0].kind).toBe(words);
  });

  it("goes close enough to see each one", async () => {
    const { source } = sourceOf([
      [0, 0, osm("a", "amenity", "cafe")],
      [1, 0, osm("b", "highway", "residential", "", "street")],
      [2, 0, osm("c", "place", "city", "", "city")],
      [3, 0, osm("d", "place", "country", "", "country")],
    ]);
    const zooms = (await source.search("x", 8)).map((h) => h.zoom);
    expect(zooms).toEqual([17, 16, 11, 4]);
  });
});
