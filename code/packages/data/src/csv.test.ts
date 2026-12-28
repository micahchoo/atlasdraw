// SPDX-License-Identifier: MIT
// packages/data/src/csv.test.ts
// Colocated tests for CSV parser.

import { describe, expect, it, vi } from "vitest";

import { CSVParseError, parseCSV } from "./csv.js";
import { toCSV } from "./export.js";

import type { CsvImportStats } from "./csv.js";
import type { FeatureCollection } from "geojson";

const csvBlob = (text: string): Blob => new Blob([text], { type: "text/csv" });

describe("parseCSV — header-name detection", () => {
  it("detects lat/lng headers", async () => {
    const fc = await parseCSV(
      csvBlob("lat,lng,name\n40.7,-74,NYC\n34.0,-118,LA"),
    );
    expect(fc.type).toBe("FeatureCollection");
    expect(fc.features).toHaveLength(2);
    const f = fc.features[0]!;
    expect(f.geometry).toEqual({ type: "Point", coordinates: [-74, 40.7] });
    expect(f.properties).toEqual({ name: "NYC" });
  });

  it("detects latitude/longitude headers", async () => {
    const fc = await parseCSV(csvBlob("latitude,longitude,city\n40.7,-74,NYC"));
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0]!.geometry).toEqual({
      type: "Point",
      coordinates: [-74, 40.7],
    });
  });

  it("detects y/x headers", async () => {
    const fc = await parseCSV(csvBlob("y,x,name\n40.7,-74,NYC"));
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0]!.geometry).toEqual({
      type: "Point",
      coordinates: [-74, 40.7],
    });
  });

  it("detects case-insensitive headers", async () => {
    const fc = await parseCSV(csvBlob("Latitude,Longitude\n40.7,-74"));
    expect(fc.features).toHaveLength(1);
  });

  it("name-based detection wins over sparse values", async () => {
    // lat column has 1 valid row out of 3 — would fail value heuristic, but
    // name-match should still pick it up.
    const fc = await parseCSV(csvBlob("lat,lng\n40.7,-74\n,\nfoo,bar"));
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0]!.geometry).toEqual({
      type: "Point",
      coordinates: [-74, 40.7],
    });
  });
});

describe("parseCSV — value-range detection", () => {
  it("detects coords by value when no coord headers", async () => {
    const rows = [
      "40.7,-74,foo",
      "34.0,-118,bar",
      "41.8,-87,baz",
      "29.7,-95,qux",
      "33.4,-112,a",
      "39.7,-104,b",
      "47.6,-122,c",
      "32.7,-117,d",
      "38.9,-77,e",
      "42.3,-71,f",
    ].join("\n");
    const fc = await parseCSV(csvBlob(`a,b,c\n${rows}`));
    expect(fc.features).toHaveLength(10);
    expect(fc.features[0]!.geometry).toEqual({
      type: "Point",
      coordinates: [-74, 40.7],
    });
    // c (the non-numeric column) should remain in properties.
    expect(fc.features[0]!.properties).toMatchObject({ c: "foo" });
  });

  it("80% threshold accepts ≥10 rows with 8/10 valid", async () => {
    // 10 rows, 8 with valid lat/lng, 2 with non-numeric in BOTH coord cols.
    const rows: string[] = [];
    for (let i = 0; i < 8; i++) {
      rows.push(`${40 + i * 0.1},${-74 - i * 0.1}`);
    }
    rows.push("foo,bar");
    rows.push("baz,qux");
    const fc = await parseCSV(csvBlob(`a,b\n${rows.join("\n")}`));
    expect(fc.features).toHaveLength(8);
  });

  it("80% threshold rejects ≥10 rows with only 79/100 valid", async () => {
    const rows: string[] = [];
    for (let i = 0; i < 79; i++) {
      rows.push(`${40 + i * 0.1},${-74 - i * 0.1}`);
    }
    for (let i = 0; i < 21; i++) {
      rows.push(`foo${i},bar${i}`);
    }
    await expect(parseCSV(csvBlob(`a,b\n${rows.join("\n")}`))).rejects.toThrow(
      CSVParseError,
    );
    await expect(
      parseCSV(csvBlob(`a,b\n${rows.join("\n")}`)),
    ).rejects.toMatchObject({ code: "NO_COORD_COLUMNS" });
  });

  it("100% threshold for <10 rows accepts all-valid", async () => {
    const rows = ["40.7,-74", "34.0,-118", "41.8,-87", "29.7,-95", "33.4,-112"];
    const fc = await parseCSV(csvBlob(`a,b\n${rows.join("\n")}`));
    expect(fc.features).toHaveLength(5);
  });

  it("100% threshold for <10 rows rejects 1-of-9 non-numeric", async () => {
    const rows = Array.from({ length: 8 }, (_, i) => `${40 + i},${-74 - i}`);
    rows.push("foo,bar");
    await expect(
      parseCSV(csvBlob(`a,b\n${rows.join("\n")}`)),
    ).rejects.toMatchObject({ code: "NO_COORD_COLUMNS" });
  });
});

describe("parseCSV — coordinate columns beside other numbers", () => {
  const BERLIN = [13.405, 52.52];
  const ROME = [12.496, 41.903];
  const places = async (text: string) =>
    (await parseCSV(csvBlob(text))).features.map(
      (f) => f.geometry.type === "Point" && f.geometry.coordinates,
    );

  it.each([
    ["a unit", "ID,Site,Lat (WGS84),Long (WGS84)"],
    ["a space after the comma", "ID, Name, Lat, Lng"],
    ["a word before", "ID,Name,GPS Latitude,GPS Longitude"],
    ["a direction", "ID,Name,Latitude (°N),Longitude (°E)"],
    ["an axis letter", "ID,Name,Y (Lat),X (Long)"],
    ["an underscore", "ID,Name,site_lat,site_lng"],
    ["two words in one", "ID,Name,siteLat,siteLng"],
    ["one plain header", "ID,Name,Latitude,Longitude (E)"],
    ["another language", "Nr,Name,Breitengrad,Längengrad"],
  ])("finds the coordinates after an ID: %s", async (_, header) => {
    expect(
      await places(`${header}\n1,Berlin,52.52,13.405\n2,Rome,41.903,12.496\n`),
    ).toEqual([BERLIN, ROME]);
  });

  it("finds named coordinates in the order longitude, latitude", async () => {
    expect(
      await places(
        "ID,Long (deg),Lat (deg)\n1,13.405,52.52\n2,12.496,41.903\n",
      ),
    ).toEqual([BERLIN, ROME]);
  });

  it("finds named coordinates after an ID with fractions or a price", async () => {
    expect(
      await places(
        "ID,Price,Lat (deg),Lon (deg)\n1.1,9.99,52.52,13.405\n1.2,4.5,41.903,12.496\n",
      ),
    ).toEqual([BERLIN, ROME]);
  });

  it("finds named coordinates when a row has none", async () => {
    expect(
      await places(
        "ID,Lat (WGS84),Long (WGS84)\n1,52.52,13.405\n2,,\n3,41.903,12.496\n",
      ),
    ).toEqual([BERLIN, ROME]);
  });

  it("finds an ID above 90 that only a longitude could be", async () => {
    expect(
      await places(
        "Nr,Breitengrad,Längengrad\n101,52.52,13.405\n102,41.903,12.496\n",
      ),
    ).toEqual([BERLIN, ROME]);
  });

  // These files import correctly without the header words and the ID rule.
  it.each([
    ["a text column", "Name,Long description,North,East", "A,big,52,13"],
    ["a length", "Name,North,East,Long side (m)", "A,52,13,7.5"],
    ["a length beside lat", "lat,East,Long side (m)", "52,13,7.5"],
    ["empty GPS columns", "North,East,GPS Lat,GPS Long", "52,13,,"],
    ["whole degrees and a rating", "North,East,Rating", "52,13,4.5"],
    ["whole degrees and a price", "North,East,Price,Share", "52,13,9.99,0.4"],
  ])("is not misled by %s", async (_, header, row) => {
    const next = row.replace("52,13", "53,14");
    expect(await places(`${header}\n${row}\n${next}\n`)).toEqual([
      [13, 52],
      [14, 53],
    ]);
  });

  it("keeps whole latitudes that go up beside a longitude with fractions", async () => {
    expect(
      await places("North,East,Rating\n47,8.5,4.5\n52,13.4,3.9\n"),
    ).toEqual([
      [8.5, 47],
      [13.4, 52],
    ]);
  });

  it("keeps the spaces of a header in the property names", async () => {
    const fc = await parseCSV(csvBlob("Name, Lat, Lng, Kind\nA,52,13,park"));
    expect(fc.features[0]!.properties).toEqual({ Name: "A", " Kind": "park" });
  });
});

describe("parseCSV — coordinate edge cases", () => {
  it("accepts Antarctica edge (lat=-89.99)", async () => {
    const fc = await parseCSV(csvBlob("lat,lng\n-89.99,0"));
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0]!.geometry).toEqual({
      type: "Point",
      coordinates: [0, -89.99],
    });
  });

  it("accepts dateline edge (lng=179.99)", async () => {
    const fc = await parseCSV(csvBlob("lat,lng\n0,179.99"));
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0]!.geometry).toEqual({
      type: "Point",
      coordinates: [179.99, 0],
    });
  });

  it("skips rows with out-of-range lng (180.01) when name-detected", async () => {
    // Name-detection picks the cols; out-of-range row drops at feature-build.
    const fc = await parseCSV(
      csvBlob("lat,lng\n40.7,-74\n0,180.01\n34.0,-118"),
    );
    expect(fc.features).toHaveLength(2);
  });

  it("does not let out-of-range value count toward column score (value-detection)", async () => {
    // 5 rows where col b has 1 out-of-range (180.01). With strict <10 row
    // threshold of 100%, that single out-of-range value should disqualify
    // the column (4/5 = 0.8 < 1.0).
    const rows = [
      "40.7,-74",
      "34.0,-118",
      "41.8,-87",
      "29.7,-95",
      "33.4,180.01",
    ];
    await expect(
      parseCSV(csvBlob(`a,b\n${rows.join("\n")}`)),
    ).rejects.toMatchObject({ code: "NO_COORD_COLUMNS" });
  });
});

describe("parseCSV — properties", () => {
  it("preserves all non-coord columns on properties", async () => {
    const fc = await parseCSV(
      csvBlob("lat,lng,name,population,country\n40.7,-74,NYC,8000000,US"),
    );
    expect(fc.features[0]!.properties).toEqual({
      name: "NYC",
      population: 8000000,
      country: "US",
    });
  });
});

describe("parseCSV — error cases", () => {
  it("throws EMPTY_FILE for empty string", async () => {
    await expect(parseCSV(csvBlob(""))).rejects.toMatchObject({
      code: "EMPTY_FILE",
    });
  });

  it("throws EMPTY_FILE for header-only file", async () => {
    await expect(parseCSV(csvBlob("lat,lng\n"))).rejects.toMatchObject({
      code: "EMPTY_FILE",
    });
  });

  it("throws NO_COORD_COLUMNS when only text columns", async () => {
    const rows: string[] = [];
    for (let i = 0; i < 12; i++) {
      rows.push(`name${i},city${i},desc${i}`);
    }
    await expect(
      parseCSV(csvBlob(`name,city,desc\n${rows.join("\n")}`)),
    ).rejects.toMatchObject({ code: "NO_COORD_COLUMNS" });
  });
});

describe("parseCSV — malformed-row tolerance", () => {
  it("skips rows with unparseable lat/lng without throwing", async () => {
    const fc = await parseCSV(
      csvBlob("lat,lng,name\n40.7,-74,NYC\nabc,xyz,bad\n34.0,-118,LA"),
    );
    expect(fc.features).toHaveLength(2);
    expect(
      fc.features.map((f) => (f.properties as { name: string }).name),
    ).toEqual(["NYC", "LA"]);
  });
});

// ---------------------------------------------------------------------------
// Row accounting. CSV is the only format here that drops silently — a row with
// unparseable coordinates is skipped so one bad line can't fail a 10k-row file.
// The FeatureCollection alone can't say how much of the file survived, so the
// caller records `dropped` as layer provenance and the sheet panel shows it.
// ---------------------------------------------------------------------------

describe("parseCSV — onStats row accounting", () => {
  it("reports read = emitted when every row has coordinates", async () => {
    const stats: CsvImportStats[] = [];
    await parseCSV(csvBlob("name,lat,lng\na,1,2\nb,3,4\n"), {
      onStats: (s) => stats.push(s),
    });
    expect(stats).toEqual([{ read: 2, emitted: 2, dropped: 0 }]);
  });

  it("counts rows whose coordinates don't parse", async () => {
    const stats: CsvImportStats[] = [];
    await parseCSV(
      csvBlob("name,lat,lng\na,1,2\nbad,,\nc,3,4\nalsobad,notanumber,9\n"),
      { onStats: (s) => stats.push(s) },
    );
    expect(stats).toEqual([{ read: 4, emitted: 2, dropped: 2 }]);
  });

  it("does not count the blank rows a spreadsheet puts at the end", async () => {
    const stats: CsvImportStats[] = [];
    await parseCSV(csvBlob("name,lat,lng\na,1,2\n,,\n , ,\n"), {
      onStats: (s) => stats.push(s),
    });
    expect(stats).toEqual([{ read: 1, emitted: 1, dropped: 0 }]);
  });

  it("counts out-of-range coordinates as dropped, not as features", async () => {
    const stats: CsvImportStats[] = [];
    const fc = await parseCSV(
      csvBlob("name,lat,lng\ngood,45,9\nbadlat,910,9\n"),
      { onStats: (s) => stats.push(s) },
    );
    expect(fc.features).toHaveLength(1);
    expect(stats[0]).toEqual({ read: 2, emitted: 1, dropped: 1 });
  });

  it("fires exactly once, and only after the collection is complete", async () => {
    const onStats = vi.fn();
    const fc = await parseCSV(csvBlob("name,lat,lng\na,1,2\nb,,\n"), {
      onStats,
    });
    expect(onStats).toHaveBeenCalledTimes(1);
    expect(onStats.mock.calls[0][0].emitted).toBe(fc.features.length);
  });
});

describe("parseCSV — number columns", () => {
  it("makes a column of numeric values numbers, so it can be graduated", async () => {
    const fc = await parseCSV(
      csvBlob(
        "lat,lng,population,name\n10,20,1500,a\n11,21,2.5e3,b\n12,22,,c\n",
      ),
    );
    expect(fc.features.map((f) => f.properties?.population)).toEqual([
      1500,
      2500,
      null,
    ]);
    expect(fc.features.map((f) => f.properties?.name)).toEqual(["a", "b", "c"]);
  });

  it("keeps a column as text when one value is not a number", async () => {
    const fc = await parseCSV(csvBlob("lat,lng,code\n10,20,12\n11,21,12b\n"));
    expect(fc.features.map((f) => f.properties?.code)).toEqual(["12", "12b"]);
  });

  it("keeps codes with leading zeros as text", async () => {
    const fc = await parseCSV(
      csvBlob("lat,lng,zip\n10,20,02134\n11,21,10001\n"),
    );
    expect(fc.features.map((f) => f.properties?.zip)).toEqual([
      "02134",
      "10001",
    ]);
  });
});

describe("parseCSV — coordinates in metres", () => {
  it("refuses x and y in metres, and names the fix", async () => {
    const csv = "name,x,y\nA,500000,4649776\nB,500100,4649876\n";
    await expect(parseCSV(new Blob([csv]))).rejects.toMatchObject({
      code: "PROJECTED_COORDINATES",
      message: expect.stringMatching(/metres.*EPSG:4326/s),
    });
  });
});

describe("parseCSV — a column of Well-Known Text", () => {
  it("reads the geometry from a column named wkt, geometry or the_geom, in any case", async () => {
    for (const header of ["wkt", "Geometry", "THE_GEOM"]) {
      const fc = await parseCSV(
        csvBlob(`name,${header}\nA,"LINESTRING (0 0, 1 1)"\nB,POINT (2 3)`),
      );
      expect(fc.features).toEqual([
        {
          type: "Feature",
          properties: { name: "A" },
          geometry: {
            type: "LineString",
            coordinates: [
              [0, 0],
              [1, 1],
            ],
          },
        },
        {
          type: "Feature",
          properties: { name: "B" },
          geometry: { type: "Point", coordinates: [2, 3] },
        },
      ]);
    }
  });

  it("skips a row whose text is not a geometry, and counts it", async () => {
    const stats: CsvImportStats[] = [];
    const fc = await parseCSV(
      csvBlob(
        'wkt,n\nPOINT (1 2),1\nPOINT (oops),2\n,3\n"POLYGON ((0 0, 1 0, 1 1))",4',
      ),
      { onStats: (s) => stats.push(s) },
    );
    expect(fc.features.map((f) => f.properties)).toEqual([{ n: 1 }]);
    expect(stats).toEqual([{ read: 4, emitted: 1, dropped: 3 }]);
  });

  it("refuses a file whose geometry column holds no geometry at all", async () => {
    await expect(
      parseCSV(csvBlob("geometry,n\nnot wkt,1\nPOINT (),2")),
    ).rejects.toMatchObject({ code: "NO_VALID_WKT" });
  });

  it("reads back what the CSV export writes for lines and areas", async () => {
    const input: FeatureCollection = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { ref: "A1", lanes: 2 },
          geometry: {
            type: "MultiLineString",
            coordinates: [
              [
                [0, 0],
                [1, 1],
              ],
              [
                [2, 2],
                [3, 3],
              ],
            ],
          },
        },
        {
          type: "Feature",
          properties: { ref: "B2", lanes: 4 },
          geometry: {
            type: "LineString",
            coordinates: [
              [5, 5],
              [6, 7.25],
            ],
          },
        },
      ],
    };
    expect(await parseCSV(csvBlob(toCSV(input)))).toEqual(input);
  });
});
