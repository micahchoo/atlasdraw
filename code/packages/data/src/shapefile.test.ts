// SPDX-License-Identifier: MIT
// packages/data/src/shapefile.test.ts
// Colocated tests for the Shapefile zip → GeoJSON adapter.
//
// Error-path coverage:
//   - non-zip blob          → ShapefileParseError code === "BAD_ZIP"
//   - empty blob            → ShapefileParseError (any code)
//   - empty zip (no layers) → ShapefileParseError code === "NO_SHP_FILE"
//
// Happy-path coverage: a real 2-point shapefile bundle at __fixtures__/point.zip, produced once via Python's
// `pyshp` (no GDAL/ogr2ogr required — this environment doesn't have it).
//
// Code-page coverage: the same bundle, with other bytes in its .dbf.

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import { parseShapefile, ShapefileParseError } from "./shapefile.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe("shapefile.parseShapefile — error paths", () => {
  it("rejects a non-zip blob with ShapefileParseError code=BAD_ZIP", async () => {
    const blob = new Blob(["not a zip file at all"]);
    try {
      await parseShapefile(blob);
      throw new Error("expected parseShapefile to reject");
    } catch (err) {
      expect(err).toBeInstanceOf(ShapefileParseError);
      expect((err as ShapefileParseError).code).toBe("BAD_ZIP");
    }
  });

  it("rejects a valid zip with no .shp entries, code=NO_SHP_FILE", async () => {
    // Build a zip that contains only a stray .txt — shpjs's parseZip filters
    // for .shp/.dbf/.json/.prj/.cpg and throws "no layers founds" (sic).
    const zip = new JSZip();
    zip.file("readme.txt", "hello");
    const buf = await zip.generateAsync({ type: "arraybuffer" });
    const blob = new Blob([buf], { type: "application/zip" });

    try {
      await parseShapefile(blob);
      throw new Error("expected parseShapefile to reject");
    } catch (err) {
      expect(err).toBeInstanceOf(ShapefileParseError);
      expect((err as ShapefileParseError).code).toBe("NO_SHP_FILE");
    }
  });
});

describe("shapefile.parseShapefile — happy path", () => {
  it("parses a real point shapefile zip into a FeatureCollection", async () => {
    const zipPath = path.join(__dirname, "..", "__fixtures__", "point.zip");
    const buf = Uint8Array.from(fs.readFileSync(zipPath));
    const blob = new Blob([buf], { type: "application/zip" });

    const fc = await parseShapefile(blob);

    expect(fc.type).toBe("FeatureCollection");
    expect(fc.features).toHaveLength(2);
    expect(fc.features[0].geometry.type).toBe("Point");
    expect(fc.features[0].geometry).toMatchObject({
      type: "Point",
      coordinates: [expect.closeTo(-122.4194, 3), expect.closeTo(37.7749, 3)],
    });
    expect(fc.features.map((f) => f.properties?.name).sort()).toEqual([
      "New York",
      "San Francisco",
    ]);
  });
});

describe("shapefile.parseShapefile — code page of the names", () => {
  const NAME_WIDTH = 50;

  /** A string with one character for each byte. */
  const utf8 = (text: string) => Buffer.from(text, "utf8").toString("latin1");

  /**
   * The point.zip layer with other names, one string character per byte.
   * `mark` is byte 29 of the .dbf, the code page. `file` is the name of the
   * files, six characters.
   */
  interface Layer {
    names: [string, string];
    mark?: number;
    cpg?: string;
    file?: string;
  }

  async function importNames(layers: Layer[]) {
    const source = await JSZip.loadAsync(
      Uint8Array.from(
        fs.readFileSync(
          path.join(__dirname, "..", "__fixtures__", "point.zip"),
        ),
      ),
    );
    const zip = new JSZip();
    for (const [i, { names, mark = 0, cpg }] of layers.entries()) {
      for (const ext of ["shp", "shx", "prj"]) {
        zip.file(
          `layer${i}.${ext}`,
          await source.file(`point.${ext}`)!.async("uint8array"),
        );
      }
      const dbf = await source.file("point.dbf")!.async("uint8array");
      dbf[29] = mark;
      const firstRecord = dbf[8] + dbf[9] * 256;
      names.forEach((name, row) => {
        // The byte before each record is its "deleted" flag.
        const at = firstRecord + row * (NAME_WIDTH + 1) + 1;
        const field = name.padEnd(NAME_WIDTH);
        expect(field).toHaveLength(NAME_WIDTH);
        dbf.set(Buffer.from(field, "latin1"), at);
      });
      zip.file(`layer${i}.dbf`, dbf);
      if (cpg !== undefined) {
        zip.file(`layer${i}.cpg`, cpg);
      }
    }
    // jszip writes a name that is not ASCII in UTF-8, so put it in afterwards.
    let archive = await zip.generateAsync({ type: "binarystring" });
    for (const [i, { file = `layer${i}` }] of layers.entries()) {
      expect(file).toHaveLength(6);
      archive = archive.replaceAll(`layer${i}`, file);
    }
    const fc = await parseShapefile(
      new Blob([Uint8Array.from(Buffer.from(archive, "latin1"))]),
    );
    expect(fc.features.map((f) => f.geometry.type)).toEqual(
      layers.flatMap(() => ["Point", "Point"]),
    );
    return fc.features.map((f) => f.properties?.name);
  }

  it.each([
    ["no code page", 0x00],
    ["Windows ANSI", 0x03],
    ["ANSI", 0x57],
  ])("keeps accents when the .dbf says %s", async (_, mark) => {
    expect(
      await importNames([{ names: ["V\xe9lmora", "Port \xd1and\xfa"], mark }]),
    ).toEqual(["Vélmora", "Port Ñandú"]);
  });

  it.each([
    // The first two bytes of "Пётров" are also one letter in UTF-8.
    ["windows-1251", 0xc9, "\xcf\xb8\xf2\xf0\xee\xe2", "Пётров"],
    ["windows-1250", 0xc8, "\xa3\xf3d\x9f", "Łódź"],
    ["windows-1253", 0xcb, "\xd0\xfc\xeb\xe7", "Πόλη"],
    ["windows-1254", 0xca, "\xdei\xfeli", "Şişli"],
    ["DOS 866", 0x26, "\x8f\xa5\xe0\xac\xec", "Пермь"],
    ["DOS 866", 0x65, "\x8f\xa5\xe0\xac\xec", "Пермь"],
  ])("reads names when the .dbf says %s (%i)", async (_, mark, bytes, name) => {
    expect(await importNames([{ names: [bytes, "Ostra"], mark }])).toEqual([
      name,
      "Ostra",
    ]);
  });

  it("keeps every layer when the file names are in an old code page", async () => {
    // jszip decodes names in another way when there is no Buffer, as in a
    // browser. Then "aufor\xea" lost the dot of its ".shp".
    const nodebuffer = JSZip.support.nodebuffer;
    JSZip.support.nodebuffer = false;
    try {
      expect(
        await importNames([
          { names: ["V\xe9lmora", "Ostra"] },
          { names: ["For\xeat", "Bois"], file: "aufor\xea" },
          { names: ["Cit\xe9", "Bourg"], file: "lacit\x82" },
        ]),
      ).toEqual(["Vélmora", "Ostra", "Forêt", "Bois", "Cité", "Bourg"]);
    } finally {
      JSZip.support.nodebuffer = nodebuffer;
    }
  });

  it("does not mix up two layers whose file names differ only in case", async () => {
    expect(
      await importNames([
        { names: ["V\xe9lmora", "Ostra"], file: "places" },
        { names: ["For\xeat", "Bois"], file: "Places" },
      ]),
    ).toEqual(["Vélmora", "Ostra", "Forêt", "Bois"]);
  });

  it("does not give the table of a shapefile to a .json layer of the same name", async () => {
    const zip = await JSZip.loadAsync(
      Uint8Array.from(
        fs.readFileSync(
          path.join(__dirname, "..", "__fixtures__", "point.zip"),
        ),
      ),
    );
    const properties = { title: "V\ufffdlmora" };
    const geometry = { type: "Point", coordinates: [1, 2] };
    zip.file(
      "point.json",
      JSON.stringify({
        type: "FeatureCollection",
        features: [{ type: "Feature", properties, geometry }],
      }),
    );
    const { features } = await parseShapefile(
      new Blob([await zip.generateAsync({ type: "arraybuffer" })]),
    );
    expect(features.map((f) => f.properties)).toContainEqual(properties);
  });

  it("reads each layer of a zip with its own code page", async () => {
    expect(
      await importNames([
        { names: ["V\xe9lmora", "Ostra"] },
        { names: [utf8("Zürnau"), utf8("Žilt")], cpg: "UTF-8" },
        { names: [utf8("Çelmi"), utf8("Łorn")] },
      ]),
    ).toEqual(["Vélmora", "Ostra", "Zürnau", "Žilt", "Çelmi", "Łorn"]);
  });

  it("keeps UTF-8 names that have no .cpg", async () => {
    expect(
      await importNames([{ names: [utf8("Vélmora"), utf8("Žilt")] }]),
    ).toEqual(["Vélmora", "Žilt"]);
  });

  it("keeps the other letters of a UTF-8 name that the field cuts in the middle of a letter", async () => {
    const cut = utf8("Vélmora").padEnd(NAME_WIDTH - 1, "x") + utf8("é")[0];
    const [first, second] = await importNames([{ names: [cut, "Ostra"] }]);
    expect(first).toMatch(/^Vélmorax+\ufffd$/);
    expect(second).toBe("Ostra");
  });

  it("does not make new letters from a U+FFFD that is in the file", async () => {
    expect(
      await importNames([{ names: [utf8("V\ufffdlmora"), "Ostra"] }]),
    ).toEqual(["V\ufffdlmora", "Ostra"]);
  });

  it("never replaces a .cpg", async () => {
    expect(
      await importNames([
        { names: ["V\xe9lmora", "Ostra"], mark: 0xc9, cpg: "ISO-8859-1" },
        { names: ["V\xe9lmora", "Ostra"], cpg: "UTF-8" },
      ]),
    ).toEqual(["Vélmora", "Ostra", "V\ufffdlmora", "Ostra"]);
  });

  it("does not guess when the .dbf names a DOS code page that a browser cannot read", async () => {
    expect(
      await importNames([{ names: ["V\x82lmora", "Ostra"], mark: 0x02 }]),
    ).toEqual(["V\ufffdlmora", "Ostra"]);
  });
});
