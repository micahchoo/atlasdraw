// SPDX-License-Identifier: AGPL-3.0-only
// The read-only viewer's document loader.
import { deflateRawSync } from "node:zlib";

import { describe, it, expect, vi } from "vitest";
import LZString from "lz-string";

import { uint8ArrayToBase64Url, write } from "@atlasdraw/data";

import { loadShareDocument } from "./loadShareDocument";
import {
  geoRect,
  savedDocument,
  savedManifest,
} from "./__tests__/fixtures/documentWorld";
import { V2_WALK } from "./__tests__/fixtures/oldLinks";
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

  it("opens a v2 link that was sent before v3", async () => {
    const doc = await opened(V2_WALK);

    expect(
      doc.scene.flatMap((el) => {
        const data = el.customData as { pin?: { title: string } };
        return data.pin ? [data.pin.title] : [];
      }),
    ).toEqual([
      "Meet here 10:00",
      "Arthur's Seat - the top!",
      "Lunch 13:00 at the pub",
    ]);
    expect(doc.scene).toHaveLength(8);
    expect(doc.manifest.layers.map((l) => l.label)).toEqual(["sites.csv"]);
  });

  it("does not call a v2 link damaged when the zip reader did not download", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.doMock("@atlasdraw/data/src/atlasdraw", () => {
      throw new TypeError("Failed to fetch dynamically imported module");
    });
    try {
      expect(await loadShareDocument(V2_WALK)).toEqual({
        kind: "error",
        message:
          "A part of Atlasdraw did not load. Check your connection, then reload.",
      });
    } finally {
      vi.doUnmock("@atlasdraw/data/src/atlasdraw");
      vi.restoreAllMocks();
    }
  });

  it("refuses a small link that unpacks to a huge map", async () => {
    // 65 MiB of spaces is about 65 KB in the link.
    const bomb = `v3:${deflateRawSync(
      `{"camera":[0,0,2],"elements":[]${" ".repeat(65 << 20)}}`,
    ).toString("base64url")}`;
    expect(bomb.length).toBeLessThan(100_000);

    expect((await loadShareDocument(bomb)).kind).toBe("error");
  });

  it("puts a v3 link through the gate: a web page and a script link stay out", async () => {
    const link = `v3:${deflateRawSync(
      JSON.stringify({
        camera: [0, 0, 2],
        elements: [
          { kind: "iframe", x: 0, y: 0, width: 9, height: 9 },
          {
            kind: "pin",
            unit: 64,
            x: 0,
            y: 0,
            customData: { pin: { title: "Here", link: "javascript:alert(1)" } },
          },
        ],
      }),
    ).toString("base64url")}`;

    const result = await loadShareDocument(link);

    expect(result).toMatchObject({
      kind: "ready",
      admitted: {
        dropped: { elements: 1 },
        doc: { scene: [{ type: "ellipse" }] },
      },
    });
    expect(JSON.stringify(result)).not.toContain("javascript");
  });

  it.each([
    ["no map at all", null],
    ["a v1 link that is not JSON", `v1:${LZString.compressToBase64("not{{")}`],
    ["a v1 link that is not a map", linkOf({ manifest: { id: "x" } })],
    ["a v2 link that was cut short", "v2:UEsDBBQAAAAI"],
    [
      "a v3 link that is not a map",
      `v3:${deflateRawSync("[]").toString("base64url")}`,
    ],
    [
      "a v3 link that was cut short",
      `v3:${deflateRawSync('{"camera":[0,0,2]}')
        .toString("base64url")
        .slice(0, -4)}`,
    ],
  ])("says the link is damaged: %s", async (_, link) => {
    expect(await loadShareDocument(link)).toEqual({
      kind: "error",
      message: expect.stringMatching(/damaged or was cut short/),
    });
  });

  it.each(["v4:AAAA", "v12:AAAA"])(
    "says that a newer version made the link: %s",
    async (link) => {
      expect(await loadShareDocument(link)).toEqual({
        kind: "error",
        message:
          "A newer version of Atlasdraw made this link. Reload the page.",
      });
    },
  );
});
