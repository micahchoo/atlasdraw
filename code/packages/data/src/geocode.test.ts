// SPDX-License-Identifier: MIT
// packages/data/src/geocode.test.ts
// Colocated tests for PhotonGeocoder + LRU cache.

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  GeocoderNetworkError,
  GeocoderResponseError,
  PhotonGeocoder,
} from "./geocode.js";

// Build a minimal Photon-shaped FeatureCollection for a fetch mock.
function photonFC(
  features: Array<{
    coords: [number, number];
    name?: string;
    city?: string;
    country?: string;
    osm_value?: string;
  }>,
): unknown {
  return {
    type: "FeatureCollection",
    features: features.map((f) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: f.coords },
      properties: {
        name: f.name,
        city: f.city,
        country: f.country,
        osm_value: f.osm_value,
      },
    })),
  };
}

function okResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("PhotonGeocoder — construction", () => {
  it("requires an endpoint", () => {
    // @ts-expect-error — exercising the runtime guard.
    expect(() => new PhotonGeocoder({})).toThrow(/endpoint is required/);
    expect(() => new PhotonGeocoder({ endpoint: "" })).toThrow(
      /endpoint is required/,
    );
  });

  it("strips trailing slashes from the endpoint", async () => {
    const fetchMock = vi.fn(async () =>
      okResponse(photonFC([{ coords: [10, 20] }])),
    );
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example/" },
      fetchMock as unknown as typeof fetch,
    );
    await g.geocode("test");
    const firstCall = fetchMock.mock.calls[0] as unknown as [string];
    const calledUrl = firstCall?.[0] ?? "";
    expect(calledUrl).toMatch(/^https:\/\/photon\.example\/api\?/);
  });
});

describe("PhotonGeocoder.geocode — request shape", () => {
  it("hits ${endpoint}/api with q + limit, URL-encoding the query", async () => {
    const fetchMock = vi.fn(async () =>
      okResponse(photonFC([{ coords: [-74, 40.7], city: "New York" }])),
    );
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example", limitPerQuery: 3 },
      fetchMock as unknown as typeof fetch,
    );
    await g.geocode("Times Square, NYC");
    const firstCall = fetchMock.mock.calls[0] as unknown as [string];
    const url = firstCall[0];
    expect(url).toBe(
      "https://photon.example/api?q=Times%20Square%2C%20NYC&limit=3",
    );
  });

  it("returns the first feature mapped to {lng,lat,displayName,confidence}", async () => {
    const fetchMock = vi.fn(async () =>
      okResponse(
        photonFC([
          {
            coords: [13.4, 52.5],
            name: "Berlin",
            country: "Germany",
            osm_value: "city",
          },
        ]),
      ),
    );
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    const r = await g.geocode("Berlin");
    expect(r).not.toBeNull();
    expect(r!.lng).toBe(13.4);
    expect(r!.lat).toBe(52.5);
    expect(r!.displayName).toBe("Berlin, Germany");
    expect(r!.confidence).toBe(0.9);
  });

  it("returns null on empty FeatureCollection", async () => {
    const fetchMock = vi.fn(async () => okResponse(photonFC([])));
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    expect(await g.geocode("nowhere")).toBeNull();
  });

  it("returns null on malformed geometry (missing coords)", async () => {
    const fetchMock = vi.fn(async () =>
      okResponse({
        type: "FeatureCollection",
        features: [{ type: "Feature", geometry: {}, properties: {} }],
      }),
    );
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    expect(await g.geocode("broken")).toBeNull();
  });
});

describe("PhotonGeocoder — confidence heuristic", () => {
  it.each([
    ["city", 0.9],
    ["country", 0.9],
    ["state", 0.9],
    ["yes", 0.9],
    ["street", 0.6],
    ["residential", 0.6],
    ["unknown-foo", 0.4],
  ])("osm_value=%s → confidence %d", async (osmValue, expected) => {
    const fetchMock = vi.fn(async () =>
      okResponse(photonFC([{ coords: [0, 0], osm_value: osmValue }])),
    );
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    const r = await g.geocode(`q-${osmValue}`);
    expect(r?.confidence).toBe(expected);
  });
});

describe("PhotonGeocoder — caching", () => {
  it("a repeated query hits the cache (fetch called once)", async () => {
    const fetchMock = vi.fn(async () =>
      okResponse(photonFC([{ coords: [1, 2], osm_value: "city" }])),
    );
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    await g.geocode("Paris");
    await g.geocode("paris"); // case-insensitive key
    await g.geocode("  Paris  "); // whitespace-trimmed key
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const stats = g.cacheStats();
    expect(stats.size).toBe(1);
    expect(stats.hits).toBe(2);
    expect(stats.misses).toBe(1);
  });

  it("null results are cached (don't re-hit on known-bad addresses)", async () => {
    const fetchMock = vi.fn(async () => okResponse(photonFC([])));
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    expect(await g.geocode("blank")).toBeNull();
    expect(await g.geocode("blank")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("evicts oldest when size exceeds cacheSize", async () => {
    let i = 0;
    const fetchMock = vi.fn(async () => {
      i++;
      return okResponse(photonFC([{ coords: [i, i], osm_value: "city" }]));
    });
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example", cacheSize: 2 },
      fetchMock as unknown as typeof fetch,
    );
    await g.geocode("a"); // [a]
    await g.geocode("b"); // [a, b]
    await g.geocode("c"); // [b, c]  ← a evicted
    expect(g.cacheStats().size).toBe(2);

    // 'a' was evicted — a fresh fetch should fire.
    await g.geocode("a");
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // 'b' was evicted by 'a' becoming MRU again — verify by re-querying.
    await g.geocode("b");
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("empty / whitespace-only queries short-circuit to null without a fetch", async () => {
    const fetchMock = vi.fn();
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    expect(await g.geocode("")).toBeNull();
    expect(await g.geocode("   ")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("PhotonGeocoder — error paths", () => {
  it("throws GeocoderNetworkError when fetch rejects", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("ECONNREFUSED");
    });
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    await expect(g.geocode("Berlin")).rejects.toBeInstanceOf(
      GeocoderNetworkError,
    );
  });

  it("throws GeocoderResponseError on non-2xx response", async () => {
    const fetchMock = vi.fn(
      async () => new Response("Bad Request", { status: 400 }),
    );
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    await expect(g.geocode("Berlin")).rejects.toMatchObject({
      name: "GeocoderResponseError",
      status: 400,
    });
  });

  it("throws GeocoderResponseError on non-JSON body", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response("<html>oops</html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
    );
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    await expect(g.geocode("Berlin")).rejects.toBeInstanceOf(
      GeocoderResponseError,
    );
  });
});

describe("PhotonGeocoder — a service that goes silent", () => {
  afterEach(() => vi.restoreAllMocks());

  /** Fake timers do not move AbortSignal.timeout, so the test ends the wait. */
  function endTheWaitAtOnce() {
    return vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation(() =>
        AbortSignal.abort(new DOMException("timed out", "TimeoutError")),
      );
  }

  it("is a network error when no answer comes in 10 s", async () => {
    const timeout = endTheWaitAtOnce();
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      (async (_url: string, init?: RequestInit) => {
        init?.signal?.throwIfAborted();
        return new Promise<Response>(() => {});
      }) as unknown as typeof fetch,
    );
    await expect(g.geocodeCandidates("rua ivens")).rejects.toBeInstanceOf(
      GeocoderNetworkError,
    );
    expect(timeout).toHaveBeenCalledWith(10_000);
  });

  it("is a network error when the answer stops halfway", async () => {
    endTheWaitAtOnce();
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      (async (_url: string, init?: RequestInit) =>
        new Response(
          new ReadableStream({
            start(body) {
              body.enqueue(new TextEncoder().encode('{"features":['));
              if (init?.signal?.aborted) {
                body.error(init.signal.reason);
              }
            },
          }),
        )) as unknown as typeof fetch,
    );
    await expect(g.geocode("rua ivens")).rejects.toBeInstanceOf(
      GeocoderNetworkError,
    );
  });
});

describe("PhotonGeocoder.geocodeCandidates — multi-result place search", () => {
  it("returns ALL valid features in server order (best first)", async () => {
    const fetchMock = vi.fn(async () =>
      okResponse(
        photonFC([
          {
            coords: [-122.68, 45.52],
            name: "Portland",
            city: "Portland",
            country: "USA",
            osm_value: "city",
          },
          {
            coords: [-70.26, 43.66],
            name: "Portland",
            city: "Portland",
            country: "USA",
            osm_value: "city",
          },
        ]),
      ),
    );
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    const results = await g.geocodeCandidates("Portland");
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ lng: -122.68, lat: 45.52 });
    expect(results[1]).toMatchObject({ lng: -70.26, lat: 43.66 });
    expect(results[0].displayName).toBe("Portland, USA");
    expect(results[0].confidence).toBe(0.9);
  });

  it("names a street address by its number and street", async () => {
    const body = {
      type: "FeatureCollection",
      features: [
        {
          geometry: { type: "Point", coordinates: [77.6, 12.97] },
          properties: {
            housenumber: "12",
            street: "Church Street",
            city: "Bengaluru",
            state: "Karnataka",
            country: "India",
          },
        },
      ],
    };
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      (async () => okResponse(body)) as unknown as typeof fetch,
    );
    expect((await g.geocodeCandidates("12 church st"))[0].displayName).toBe(
      "12 Church Street, Bengaluru, Karnataka, India",
    );
  });

  it("asks for the places around `near` first", async () => {
    const fetchMock = vi.fn(async (_url: string) => okResponse(photonFC([])));
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    await g.geocodeCandidates("mg road", 5, { lng: 77.6, lat: 13 });
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://photon.example/api?q=mg%20road&limit=5&lat=13&lon=77.6",
    );
  });

  it("sends the zoom of the map when it is given", async () => {
    const fetchMock = vi.fn(async (_url: string) => okResponse(photonFC([])));
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    await g.geocodeCandidates("mg road", 5, { lng: 77.6, lat: 13, zoom: 11 });
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://photon.example/api?q=mg%20road&limit=5&lat=13&lon=77.6&zoom=11",
    );
  });

  it("says what each place is, and where, the nearest part first", async () => {
    const lisbon = { city: "Lisboa", country: "Portugal" };
    const feature = (properties: object) => ({
      geometry: { type: "Point", coordinates: [-9.14, 38.71] },
      properties: { ...lisbon, ...properties },
    });
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      (async () =>
        okResponse({
          type: "FeatureCollection",
          features: [
            feature({
              name: "Rossio",
              street: "Rua do Amparo",
              district: "Santa Maria Maior",
              osm_key: "railway",
              osm_value: "station",
              type: "house",
            }),
            feature({ housenumber: "12", street: "Rua Ivens", type: "house" }),
            feature({ name: "Lisboa", type: "city" }),
          ],
        })) as unknown as typeof fetch,
    );
    const found = await g.geocodeCandidates("rossio");
    expect(found.map((p) => [p.name, p.area])).toEqual([
      ["Rossio", "Rua do Amparo, Santa Maria Maior, Lisboa, Portugal"],
      ["12 Rua Ivens", "Lisboa, Portugal"],
      ["Lisboa", "Portugal"],
    ]);
    expect(found[0]).toMatchObject({
      osmKey: "railway",
      osmValue: "station",
      type: "house",
    });
  });

  it("uses the passed limit (not limitPerQuery) in the request URL", async () => {
    const fetchMock = vi.fn(async () =>
      okResponse(photonFC([{ coords: [0, 0] }])),
    );
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example", limitPerQuery: 1 },
      fetchMock as unknown as typeof fetch,
    );
    await g.geocodeCandidates("berlin", 7);
    const url = (fetchMock.mock.calls[0] as unknown as [string])[0];
    expect(url).toBe("https://photon.example/api?q=berlin&limit=7");
  });

  it("returns [] for an empty/whitespace query without fetching", async () => {
    const fetchMock = vi.fn();
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    expect(await g.geocodeCandidates("")).toEqual([]);
    expect(await g.geocodeCandidates("   ")).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns [] on an empty FeatureCollection", async () => {
    const fetchMock = vi.fn(async () => okResponse(photonFC([])));
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    expect(await g.geocodeCandidates("nowhere")).toEqual([]);
  });

  it("skips malformed features but keeps the valid ones", async () => {
    const fetchMock = vi.fn(async () =>
      okResponse({
        type: "FeatureCollection",
        features: [
          { type: "Feature", geometry: {}, properties: {} }, // no coords
          {
            type: "Feature",
            geometry: { type: "Point", coordinates: [5, 6] },
            properties: { name: "Good", osm_value: "city" },
          },
          {
            type: "Feature",
            geometry: { type: "Point", coordinates: ["x", "y"] },
            properties: {},
          }, // non-numeric coords
        ],
      }),
    );
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    const results = await g.geocodeCandidates("mixed");
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ lng: 5, lat: 6, displayName: "Good" });
  });

  it("caches per (limit, query) separately from geocode()", async () => {
    const fetchMock = vi.fn(async () =>
      okResponse(photonFC([{ coords: [1, 2], osm_value: "city" }])),
    );
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    await g.geocodeCandidates("Rome"); // miss → fetch
    await g.geocodeCandidates("rome"); // case-insensitive cache hit
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // A different limit is a different cache key → a fresh fetch.
    await g.geocodeCandidates("Rome", 10);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // geocode() does not read the candidate lists.
    expect(await g.geocode("Rome")).toMatchObject({ lng: 1, lat: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("propagates GeocoderNetworkError / GeocoderResponseError like geocode()", async () => {
    const netFail = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      vi.fn(async () => {
        throw new TypeError("ECONNREFUSED");
      }) as unknown as typeof fetch,
    );
    await expect(netFail.geocodeCandidates("x")).rejects.toBeInstanceOf(
      GeocoderNetworkError,
    );

    const httpFail = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      vi.fn(
        async () => new Response("nope", { status: 503 }),
      ) as unknown as typeof fetch,
    );
    await expect(httpFail.geocodeCandidates("x")).rejects.toBeInstanceOf(
      GeocoderResponseError,
    );
  });
});
