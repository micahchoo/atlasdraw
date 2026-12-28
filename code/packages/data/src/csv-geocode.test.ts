// SPDX-License-Identifier: MIT
// packages/data/src/csv-geocode.test.ts
// Integration tests for CSV + geocoder wire-up.

import { describe, expect, it, vi } from "vitest";

import { parseCSV } from "./csv.js";
import { PhotonGeocoder } from "./geocode.js";

const csvBlob = (text: string): Blob => new Blob([text], { type: "text/csv" });

function photonOk(coords: [number, number], osmValue = "city"): Response {
  return new Response(
    JSON.stringify({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: coords },
          properties: { name: "Result", osm_value: osmValue },
        },
      ],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function photonEmpty(): Response {
  return new Response(
    JSON.stringify({ type: "FeatureCollection", features: [] }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

describe("parseCSV — geocoder OFF", () => {
  it("does NOT call fetch when no geocoder is passed", async () => {
    // Spy on globalThis.fetch — if anyone bypasses our injected stub, this
    // will fail the test. This guards the zero-call-home policy.
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      const fc = await parseCSV(
        csvBlob("address,name\n1 Main St,Foo\n2 Other St,Bar"),
      );
      // No coord columns and no geocoder: a CSV with only an address
      // column throws.
      expect.fail("expected ONLY_ADDRESSES when geocoder absent");
      expect(fc).toBeDefined(); // unreachable
    } catch (err) {
      expect(err).toMatchObject({
        name: "CSVParseError",
        code: "ONLY_ADDRESSES",
      });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("with lat/lng + address but no geocoder, still no fetch", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const fc = await parseCSV(
      csvBlob("lat,lng,address\n40,-74,Times Sq\n34,-118,Hollywood"),
    );
    expect(fc.features).toHaveLength(2);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("parseCSV — geocoder ON", () => {
  it("geocodes rows missing lat/lng but with an address", async () => {
    const fetchMock = vi.fn(async () => photonOk([10, 20]));
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    const fc = await parseCSV(
      csvBlob("address,name\n1 Main St,Foo\n2 Other St,Bar"),
      { geocoder: g },
    );
    expect(fc.features).toHaveLength(2);
    expect(fc.features[0]!.geometry).toEqual({
      type: "Point",
      coordinates: [10, 20],
    });
    expect(
      (fc.features[0]!.properties as Record<string, unknown>)._geocoded_v1,
    ).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("prefers explicit lat/lng over geocoding when both present", async () => {
    const fetchMock = vi.fn(async () => photonOk([999, 999]));
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    const fc = await parseCSV(
      csvBlob("lat,lng,address\n40,-74,Should-be-ignored"),
      { geocoder: g },
    );
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0]!.geometry).toEqual({
      type: "Point",
      coordinates: [-74, 40],
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("mixed: lat/lng for some rows, geocode the rest", async () => {
    const fetchMock = vi.fn(async () => photonOk([10, 20]));
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    const fc = await parseCSV(
      csvBlob(
        "lat,lng,address,name\n40,-74,Skip,A\n,,Resolve me,B\n34,-118,Skip,C",
      ),
      { geocoder: g },
    );
    expect(fc.features).toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("null geocode result → row skipped (no throw)", async () => {
    const fetchMock = vi.fn(async () => photonEmpty());
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    const fc = await parseCSV(csvBlob("address,name\nbogus,Foo\nfake,Bar"), {
      geocoder: g,
    });
    expect(fc.features).toHaveLength(0);
  });

  it("geocoder throwing on a row → row skipped, others succeed", async () => {
    let i = 0;
    const fetchMock = vi.fn(async () => {
      i++;
      if (i === 1) {
        throw new TypeError("ECONNREFUSED");
      }
      return photonOk([10, 20]);
    });
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    const fc = await parseCSV(csvBlob("address,name\nfails,A\nworks,B"), {
      geocoder: g,
    });
    // With max-concurrency 5 and 2 rows, both fire in parallel; the failing
    // one drops, the other succeeds. Order is preserved by runWithConcurrency.
    expect(fc.features).toHaveLength(1);
  });

  it("rows with empty address are silently skipped, no fetch", async () => {
    const fetchMock = vi.fn(async () => photonOk([10, 20]));
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    const fc = await parseCSV(
      csvBlob("address,name\n,Foo\n   ,Bar\nReal Address,Baz"),
      { geocoder: g },
    );
    expect(fc.features).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("concurrency cap: at most 5 in-flight fetches", async () => {
    let inFlight = 0;
    let peak = 0;
    const fetchMock = vi.fn(async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      // Yield so other tasks can ramp before this one resolves.
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return photonOk([1, 1]);
    });
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    // 20 unique rows → 20 fetches required, must not exceed cap of 5.
    const rows: string[] = [];
    for (let i = 0; i < 20; i++) {
      rows.push(`addr-${i},name${i}`);
    }
    const fc = await parseCSV(csvBlob(`address,name\n${rows.join("\n")}`), {
      geocoder: g,
    });
    expect(fc.features).toHaveLength(20);
    expect(fetchMock).toHaveBeenCalledTimes(20);
    expect(peak).toBeLessThanOrEqual(5);
    expect(peak).toBeGreaterThan(1); // must actually parallelize
  });
});

describe("parseCSV — what it asks the address service", () => {
  /** The queries sent for `csv`, and what became of its rows. */
  async function lookUp(
    csv: string,
    reply: (query: string) => Response = () => photonOk([10, 20]),
  ) {
    const queries: string[] = [];
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      (async (url: string) => {
        const query = new URL(url).searchParams.get("q")!;
        queries.push(query);
        return reply(query);
      }) as unknown as typeof fetch,
    );
    let dropped = 0;
    const fc = await parseCSV(csvBlob(csv), {
      geocoder: g,
      onStats: (stats) => (dropped = stats.dropped),
    });
    return { queries, features: fc.features.length, dropped };
  }

  it("sends the city, state, postcode and country beside the address", async () => {
    const { queries } = await lookUp(
      "Country,address,Zip Code, City ,state\nUSA,10 W 14th Ave,80204,Denver,CO",
    );
    expect(queries).toEqual(["10 W 14th Ave, Denver, CO, 80204, USA"]);
  });

  it.each([
    ["town", "province", "postal code"],
    ["CITY", "State", "postcode"],
    ["Town", "Province", "postal_code"],
    ["city", "state", "ZIP"],
    ["City", "State", "Post Code"],
  ])("knows the headers %s, %s and %s", async (city, state, postcode) => {
    const { queries } = await lookUp(
      `address,${city},${state},${postcode}\n1 Main St,Springfield,IL,62701`,
    );
    expect(queries).toEqual(["1 Main St, Springfield, IL, 62701"]);
  });

  it("does not repeat a part that the address already has", async () => {
    const { queries } = await lookUp(
      'address,city,country\n"12 York Road, leeds",Leeds,UK\n12 York Road,York,UK',
    );
    expect(queries).toEqual([
      "12 York Road, leeds, UK",
      "12 York Road, York, UK",
    ]);
  });

  it("leaves out an empty cell, and a region, which can be a sales region", async () => {
    const { queries } = await lookUp(
      "address,city,postcode,region\n1 Main St, ,LS1 4AP,North",
    );
    expect(queries).toEqual(["1 Main St, LS1 4AP"]);
  });

  it("sends an address with nothing beside it as it is in the file", async () => {
    const { queries } = await lookUp(
      'name,address\nA,"1 Main St,Leeds"\nB," 2 Main St "',
    );
    expect(queries).toEqual(["1 Main St,Leeds", " 2 Main St "]);
  });

  it("asks once more without the country when nothing is found", async () => {
    const { queries, features, dropped } = await lookUp(
      "address,city,country\n12 High Street,Leeds,UK",
      (query) =>
        query.endsWith("UK") ? photonEmpty() : photonOk([-1.5, 53.8]),
    );
    expect(queries).toEqual([
      "12 High Street, Leeds, UK",
      "12 High Street, Leeds",
    ]);
    expect({ features, dropped }).toEqual({ features: 1, dropped: 0 });
  });

  it("asks again without the country when the address itself has the town", async () => {
    const { queries } = await lookUp(
      'address,country\n"12 High Street, Leeds",UK',
      () => photonEmpty(),
    );
    expect(queries).toEqual([
      "12 High Street, Leeds, UK",
      "12 High Street, Leeds",
    ]);
  });

  it("never asks for the street alone, and counts the row as dropped", async () => {
    const { queries, features, dropped } = await lookUp(
      "address,city,country\n1 Main St,Leeds,UK\n2 Main St,,UK\n3 Main St,Leeds,",
      () => photonEmpty(),
    );
    expect(queries.sort()).toEqual([
      "1 Main St, Leeds",
      "1 Main St, Leeds, UK",
      "2 Main St, UK",
      "3 Main St, Leeds",
    ]);
    expect({ features, dropped }).toEqual({ features: 0, dropped: 3 });
  });
});

describe("parseCSV — geocoding progress", () => {
  it("reports each address done, against the total", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(photonOk([10, 20]))
      .mockResolvedValueOnce(photonEmpty());
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    const seen: Array<[number, number]> = [];
    await parseCSV(csvBlob("address,name\n1 Main St,Foo\n2 Other St,Bar"), {
      geocoder: g,
      onGeocodeProgress: (done, total) => seen.push([done, total]),
    });
    expect(seen).toEqual([
      [0, 2],
      [1, 2],
      [2, 2],
    ]);
  });
});

describe("parseCSV — an address service that fails", () => {
  /** Reads `count` addresses; `reply` answers the nth request, from 1. */
  async function lookUp(
    count: number,
    reply: (n: number) => Response | Promise<Response>,
  ) {
    const fetchMock = vi.fn(async () => {
      const n = fetchMock.mock.calls.length;
      await new Promise((r) => setTimeout(r, 0));
      return reply(n);
    });
    const g = new PhotonGeocoder(
      { endpoint: "https://photon.example" },
      fetchMock as unknown as typeof fetch,
    );
    const rows = Array.from({ length: count }, (_, i) => `${i} Main St,n${i}`);
    const outcome = await parseCSV(
      csvBlob(`address,name\n${rows.join("\n")}`),
      { geocoder: g },
    ).then(
      (fc) => ({ features: fc.features.length, code: null }),
      (err) => ({ features: 0, code: err.code }),
    );
    return { ...outcome, requests: fetchMock.mock.calls.length };
  }
  const offline = () => Promise.reject(new TypeError("Failed to fetch"));
  const status = (code: number) => new Response("", { status: code });
  // The limit is 10 failures before an answer, and 4 other lookups can be in flight.
  const MOST_REQUESTS = 14;

  it.each([
    ["offline", offline],
    ["HTTP 429", () => status(429)],
    ["HTTP 503", () => status(503)],
  ])("%s on every row → stops and says so", async (_name, reply) => {
    const { requests, code } = await lookUp(500, reply);
    expect(code).toBe("GEOCODER_UNAVAILABLE");
    expect(requests).toBeLessThanOrEqual(MOST_REQUESTS);
  });

  it("a file with fewer rows than the limit gets the same error", async () => {
    const { code } = await lookUp(3, offline);
    expect(code).toBe("GEOCODER_UNAVAILABLE");
  });

  it("a refused address among the failures does not hide the error", async () => {
    const { code } = await lookUp(3, (n) => status(n === 1 ? 400 : 429));
    expect(code).toBe("GEOCODER_UNAVAILABLE");
  });

  it("a failure part way → later addresses are still found", async () => {
    const { features, requests, code } = await lookUp(500, (n) =>
      n > 100 && n <= 150 ? status(429) : photonOk([10, 20]),
    );
    expect(code).toBeNull();
    expect(requests).toBe(500);
    expect(features).toBe(450);
  });

  it.each([
    ["no match", () => photonEmpty()],
    ["HTTP 400", () => status(400)],
  ])("%s on every row → asks for every address", async (_name, reply) => {
    const { requests, code } = await lookUp(50, reply);
    expect(code).toBeNull();
    expect(requests).toBe(50);
  });
});
