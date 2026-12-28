// SPDX-License-Identifier: MIT
// packages/data/src/shapefile.ts
// Shapefile (.zip) → GeoJSON FeatureCollection adapter.
//
// Pure module. No Yjs, no MapLibre, no @excalidraw imports — like the GeoJSON
// adapter, this layer is strictly bytes-in / FeatureCollection-out. Higher
// layers turn the parsed FC into the document's data layers.
//
// shpjs ^6.2 ships no TypeScript types and no @types/shpjs package. We declare
// an ambient module shim below; signature derived from
//   node_modules/shpjs/lib/index.js  →  `export default getShapefile`
// which, when called with an ArrayBuffer / DataView / TypedArray, dispatches
// to `parseZip` and resolves to either a single FeatureCollection (one .shp
// in the zip) or an array of FeatureCollections (multiple .shp siblings).

import type { Feature, FeatureCollection } from "geojson";

/** Machine-readable failure modes for `parseShapefile`. */
export type ShapefileParseErrorCode =
  | "BAD_ZIP" //         input bytes are not a readable zip archive
  | "NO_SHP_FILE" //     zip parsed but contained zero .shp entries
  | "PARSE_FAILED"; //   any other shpjs failure (corrupt geometry, dbf, etc.)

/**
 * Error type for Shapefile parse failures. `code` is the machine-readable
 * failure mode; the message carries human-readable detail (often the wrapped
 * shpjs error text).
 */
export class ShapefileParseError extends Error {
  readonly code: ShapefileParseErrorCode;
  constructor(code: ShapefileParseErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = "ShapefileParseError";
  }
}

/**
 * Parse a Shapefile zip Blob into a single GeoJSON FeatureCollection.
 *
 * Resolves with the FeatureCollection on success. Rejects with a
 * `ShapefileParseError` on any failure.
 *
 * If the zip contains multiple .shp files, the returned FC has all features
 * merged in source order: first FC's metadata wins (`type`), all other FCs'
 * `.features` arrays are appended.
 */
export async function parseShapefile(blob: Blob): Promise<FeatureCollection> {
  // On demand, so an import of another format does not download shpjs. Outside
  // the try: a failed download is not a bad zip.
  const { default: shp, parseDbf } = await import("shpjs");
  const buffer = await blob.arrayBuffer();

  let result: FeatureCollection | FeatureCollection[];
  try {
    result = await shp(buffer);
  } catch (err) {
    throw classifyShpError(err);
  }

  const misread = [result].flat().filter(isMisread);
  if (misread.length > 0) {
    try {
      await rereadNames(buffer, misread, parseDbf);
    } catch {
      // jszip can fail to download, or refuse an archive that shpjs read. The
      // places are right, so keep them, with the letters that are lost.
    }
  }

  if (Array.isArray(result)) {
    if (result.length === 0) {
      throw new ShapefileParseError(
        "NO_SHP_FILE",
        "Shapefile zip contained no .shp layers",
      );
    }
    const head = result[0];
    if (!isFeatureCollection(head)) {
      throw new ShapefileParseError(
        "PARSE_FAILED",
        "shpjs returned a non-FeatureCollection result",
      );
    }
    const merged: Feature[] = [...head.features];
    for (let i = 1; i < result.length; i++) {
      const sib = result[i];
      if (isFeatureCollection(sib)) {
        // Not push(...spread): spread passes every feature as a call argument
        // and throws RangeError past the engine argument limit (~125k on V8).
        for (const feature of sib.features) {
          merged.push(feature);
        }
      }
    }
    return { type: "FeatureCollection", features: merged };
  }

  if (!isFeatureCollection(result)) {
    throw new ShapefileParseError(
      "PARSE_FAILED",
      "shpjs returned a non-FeatureCollection result",
    );
  }
  return result;
}

/** What shpjs returns for a layer: `fileName` is its path without `.shp`. */
type ShpLayer = FeatureCollection & { fileName?: string };

/**
 * Whether the .dbf of a layer was read as UTF-8 and is not. Names in UTF-8 can
 * hold U+FFFD too, where the width of the field cuts a letter, but then most
 * of the other letters are good.
 */
function isMisread(layer: ShpLayer): boolean {
  if (!isFeatureCollection(layer)) {
    return false;
  }
  let lost = 0;
  let good = 0;
  const count = (text: string) => {
    for (const letter of text.match(/\P{ASCII}/gu) ?? []) {
      letter === "\ufffd" ? lost++ : good++;
    }
  };
  Object.keys(layer.features[0]?.properties ?? {}).forEach(count);
  for (const { properties } of layer.features) {
    for (const value of Object.values(properties ?? {})) {
      if (typeof value === "string") {
        count(value);
      }
    }
  }
  return lost > good;
}

/**
 * Byte 29 of a .dbf, for the code pages that TextDecoder has. 0 is "not said",
 * and Windows wrote most of those files. The DOS pages 437 and 850 are not
 * here: another page would give wrong letters.
 */
const CODE_PAGES: Record<number, string> = {
  0x00: "windows-1252",
  0x03: "windows-1252",
  0x57: "windows-1252",
  0xc8: "windows-1250",
  0xc9: "windows-1251",
  0xca: "windows-1254",
  0xcb: "windows-1253",
  0x26: "ibm866",
  0x65: "ibm866",
};

/**
 * Read the .dbf of these layers again, with the code page that it names,
 * because shpjs reads only the .cpg. A layer that has a .cpg stays as it is.
 * Only the properties change, and only to the same table in other letters.
 */
async function rereadNames(
  buffer: ArrayBuffer,
  layers: ShpLayer[],
  parseDbf: typeof import("shpjs").parseDbf,
): Promise<void> {
  const { default: JSZip } = await import("jszip");
  const { files } = await JSZip.loadAsync(buffer, {
    // As shpjs does it, to find the same paths. In a browser, jszip's own
    // decoder drops the letters after a byte that is not UTF-8.
    decodeFileName: (bytes) => new TextDecoder().decode(bytes as Uint8Array),
  });
  const paths = Object.keys(files);
  for (const layer of layers) {
    // Another layer's path can differ only in case, so only the ending is free.
    const find = (ending: string) =>
      paths.find(
        (p) =>
          p.slice(0, -4) === layer.fileName &&
          p.slice(-4).toLowerCase() === ending,
      );
    const path = find(".dbf");
    if (!path || find(".cpg")) {
      continue;
    }
    const dbf = await files[path].async("uint8array");
    const page = CODE_PAGES[dbf[29]];
    // U+FFFD in UTF-8: the letters were lost before this file was written.
    if (!page || new TextDecoder("latin1").decode(dbf).includes("ï¿½")) {
      continue;
    }
    // Two files can have one path here: old letters all become U+FFFD, and a
    // .json layer has the path of the .dbf beside it. Take the table only when
    // shpjs read this layer from it.
    const asRead = parseDbf(dbf);
    const isItsTable = layer.features.every(
      ({ properties }, i) =>
        JSON.stringify(properties) === JSON.stringify(asRead[i] ?? {}),
    );
    if (!isItsTable) {
      continue;
    }
    const rows = parseDbf(dbf, page);
    layer.features.forEach((feature, i) => {
      feature.properties = rows[i] ?? {};
    });
  }
}

function isFeatureCollection(v: unknown): v is FeatureCollection {
  return (
    typeof v === "object" &&
    v !== null &&
    (v as { type?: unknown }).type === "FeatureCollection" &&
    Array.isArray((v as { features?: unknown }).features)
  );
}

/**
 * Map an unknown thrown value from shpjs to a `ShapefileParseError`.
 *
 * Heuristic — shpjs ^6.2 surfaces failures as plain `Error` with messages from:
 *   - `but-unzip` (non-zip / corrupt zip input) → BAD_ZIP
 *   - `parseZip` literal `'no layers founds'` (sic) when no .shp/.dbf/.json
 *     entries are found in the archive → NO_SHP_FILE
 *   - everything else (dbf parse, shp record header, proj4) → PARSE_FAILED
 *
 * The string-matching is fragile across shpjs upgrades; if shpjs changes its
 * error messages, this classifier will need an update. Documented here so the
 * next maintainer doesn't have to grep.
 */
function classifyShpError(err: unknown): ShapefileParseError {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  if (lower.includes("no layers found")) {
    return new ShapefileParseError(
      "NO_SHP_FILE",
      `Shapefile zip contained no .shp layers: ${msg}`,
    );
  }
  // but-unzip throws errors mentioning "zip", "central directory",
  // "signature", or for empty input "buffer"/"length" issues. Treat all
  // pre-shp-entry failures as BAD_ZIP — it's the user's intuitive read.
  if (
    lower.includes("zip") ||
    lower.includes("central") ||
    lower.includes("signature") ||
    lower.includes("buffer") ||
    lower.includes("length") ||
    lower.includes("invalid")
  ) {
    return new ShapefileParseError(
      "BAD_ZIP",
      `Failed to read shapefile zip: ${msg}`,
    );
  }
  return new ShapefileParseError(
    "PARSE_FAILED",
    `Failed to parse shapefile: ${msg}`,
  );
}
