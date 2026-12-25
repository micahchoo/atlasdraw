// SPDX-License-Identifier: AGPL-3.0-only
// The read-only viewer's document loader.
import { describe, it, expect } from "vitest";
import LZString from "lz-string";

import { uint8ArrayToBase64Url, write } from "@atlasdraw/data";

import { loadShareDocument } from "./loadShareDocument";
import {
  geoRect,
  savedDocument,
  savedManifest,
} from "./__tests__/fixtures/documentWorld";
import { PNG_BYTES } from "./__tests__/fixtures/admitted";

/** A Blob's bytes; jsdom's Blob has no arrayBuffer(). */
function blobBytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

// A link made before v2: a v1 manifest and the drawing, as JSON.
const sampleDoc = {
  manifest: savedManifest(),
  scene: [geoRect("rect-1")],
};
const linkOf = (doc: unknown) =>
  `v1:${LZString.compressToBase64(JSON.stringify(doc))}`;

/** The document a link opens; fails the test when it does not open. */
async function opened(link: string) {
  const result = await loadShareDocument(link);
  if (result.kind !== "ready") {
    throw new Error(result.message);
  }
  return result.admitted.doc;
}

describe("loadShareDocument", () => {
  it("reads a v1 link through the migrations: the manifest and the drawing", async () => {
    const doc = await opened(linkOf(sampleDoc));

    expect(doc.manifest.id).toBe(sampleDoc.manifest.id);
    expect(doc.manifest.version).toBe(2);
    expect(doc.manifest.layers).toEqual([]);
    expect(doc.scene.map((e) => e.id)).toEqual(["rect-1"]);
    expect(doc.layers).toEqual(new Map());
    expect(doc.files).toEqual(new Map());
  });

  it("reads a v2 link: the document's own bytes, layers and files included", async () => {
    const fc = {
      type: "FeatureCollection" as const,
      features: [],
    };
    const source = savedDocument({
      manifest: savedManifest({
        layers: [
          {
            kind: "data",
            id: "dl:wells",
            label: "Wells",
            visible: true,
            featureCount: 0,
            style: {},
            source: "data/layer-dl:wells.geojson",
          },
        ] as never,
      }),
      scene: [
        geoRect("rect-1"),
        { ...geoRect("pic"), type: "image", fileId: "img-1" },
      ] as never,
      layers: new Map([["dl:wells", fc]]),
      files: new Map([["img-1", new Blob([PNG_BYTES])]]),
    });
    const bytes = await blobBytes(await write(source));

    const doc = await opened(`v2:${uint8ArrayToBase64Url(bytes)}`);

    expect(doc.manifest.id).toBe(source.manifest.id);
    expect(doc.layers.get("dl:wells")).toEqual(fc);
    expect(doc.files.has("img-1")).toBe(true);
  });

  it.each([
    ["no map at all", null],
    ["a v1 link that is not JSON", `v1:${LZString.compressToBase64("not{{")}`],
    ["a v1 link that is not a map", linkOf({ manifest: { id: "x" } })],
    ["a v2 link that was cut short", "v2:UEsDBBQAAAAI"],
  ])("says the link is damaged: %s", async (_, link) => {
    expect(await loadShareDocument(link)).toEqual({
      kind: "error",
      message: expect.stringMatching(/damaged or was cut short/),
    });
  });
});
