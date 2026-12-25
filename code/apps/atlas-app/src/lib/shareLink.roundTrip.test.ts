// SPDX-License-Identifier: AGPL-3.0-only
//
// What a person draws, against what the link shows another person. The link
// leaves out what the reader can work out, so each kind of element goes
// through a link here and is compared field by field.

import { beforeAll, describe, expect, it } from "vitest";

import {
  newArrowElement,
  newElement,
  newFrameElement,
  newFreeDrawElement,
  newImageElement,
  newLinearElement,
  newTextElement,
  setCustomTextMetricsProvider,
} from "@atlasdraw/element";
import { pointFrom } from "@atlasdraw/math";

import type { AtlasdrawDocument, SceneElement } from "@atlasdraw/data";
import type { LocalPoint } from "@atlasdraw/math";

import { parseRoute } from "../routes";
import { V2_WALK, V3_WALK } from "../state/__tests__/fixtures/oldLinks";
import { PNG_BYTES } from "../state/__tests__/fixtures/admitted";
import { loadShareDocument } from "../state/loadShareDocument";

import { makeShareLink } from "./shareLink";

/** The document the viewer gets from a link. */
async function opened(map: string): Promise<AtlasdrawDocument> {
  const result = await loadShareDocument(map);
  if (result.kind !== "ready") {
    throw new Error(result.message);
  }
  expect(result.admitted.dropped).toEqual({ elements: 0, layers: 0, files: 0 });
  expect(result.admitted.repaired).toEqual({ styles: 0 });
  return result.admitted.doc;
}

async function throughLink(doc: AtlasdrawDocument): Promise<AtlasdrawDocument> {
  const link = await makeShareLink(doc);
  const route = parseRoute(new URL(link!.url));
  return opened(route.kind === "share" ? route.map! : "");
}

/** A document with this drawing and no data. */
function mapOf(
  scene: SceneElement[],
  files: AtlasdrawDocument["files"] = new Map(),
): AtlasdrawDocument {
  return {
    manifest: {
      id: "01HZ8KQR5Z3MV7BJ4N6XPYD9TF",
      version: 2,
      title: "Untitled map",
      createdAt: "2026-12-25T09:41:57.210Z",
      updatedAt: "2026-12-25T09:42:09.084Z",
      basemap: { type: "registry", id: "openfreemap-bright" },
      camera: { center: [-9.13, 38.7], zoom: 11, bearing: 0, pitch: 0 },
      world: { z0: 22, origin: { x: 1073741824, y: 1073741824 } },
      layers: [],
      permissions: { publicView: false },
    },
    scene,
    layers: new Map(),
    styleRef: {},
    files,
  };
}

/** Fields that no one sees: the reader makes its own. */
const BOOKKEEPING = [
  "id",
  "index",
  "version",
  "versionNonce",
  "updated",
  "boundElements",
];

/**
 * The scene as a person sees it. Ids become places in the list, so a
 * reference is compared by what it points to. The seed shapes only a rough
 * line.
 */
function seen(scene: readonly SceneElement[]): unknown[] {
  const place = new Map<unknown, number>(scene.map((el, i) => [el.id, i]));
  const groups: unknown[] = [];
  const text = JSON.stringify(scene, (key, value) => {
    if (["frameId", "containerId", "elementId"].includes(key)) {
      return value === null ? null : place.get(value);
    }
    if (key === "groupIds") {
      return (value as unknown[]).map((g) => {
        if (!groups.includes(g)) {
          groups.push(g);
        }
        return groups.indexOf(g);
      });
    }
    return value;
  });
  return (JSON.parse(text) as Record<string, unknown>[]).map((el) => {
    const drawn = Object.fromEntries(
      Object.entries(el).filter(([key]) => !BOOKKEEPING.includes(key)),
    );
    const bound = (el.boundElements ?? []) as { id: unknown }[];
    return {
      ...drawn,
      bound: bound.map((b) => place.get(b.id)),
      ...(!el.roughness || el.type === "text" || el.type === "image"
        ? { seed: null }
        : {}),
    };
  });
}

/** Fails where a number moved by more than `within`, or anything else changed. */
function expectSame(got: unknown, want: unknown, within: number, at = "map") {
  if (typeof want === "number" && typeof got === "number") {
    expect(Math.abs(got - want), at).toBeLessThanOrEqual(within);
  } else if (typeof want === "object" && want !== null) {
    expect(Object.keys(got as object).sort(), at).toEqual(
      Object.keys(want).sort(),
    );
    for (const [key, value] of Object.entries(want)) {
      expectSame(
        (got as Record<string, unknown>)[key],
        value,
        within,
        `${at}.${key}`,
      );
    }
  } else {
    expect(got, at).toEqual(want);
  }
}

// jsdom has no canvas to measure text with.
beforeAll(() =>
  setCustomTextMetricsProvider({ getLineWidth: (text) => text.length * 9.37 }),
);

const p = (x: number, y: number) => pointFrom<LocalPoint>(x, y);

/** One element of each kind, with settings that are not the usual ones. */
function everyKind(unit: number): SceneElement[] {
  const customData = { atlas: { unit } };
  const px = (n: number) => n * unit;
  const at = (n: number) => ({
    x: px(100.123 * n) - 5e7,
    y: px(33.457 * n) - 2.5e8,
    customData,
  });
  const style = {
    strokeColor: "#e03131",
    backgroundColor: "#b2f2bb",
    fillStyle: "hachure",
    strokeWidth: px(4),
    strokeStyle: "dashed",
    roughness: 2,
    opacity: 50,
    locked: true,
    link: "https://example.org/",
  } as const;
  const usual = { strokeWidth: px(2), width: px(80.7), height: px(41.3) };
  const box = newElement({ type: "rectangle", ...at(1), ...usual });
  const arrow = newArrowElement({
    type: "arrow",
    ...at(2),
    strokeWidth: px(2),
    endArrowhead: "arrow",
    points: [p(0, 0), p(px(50.31), px(-20.77)), p(px(33.9), px(12.01))],
  });
  const label = newTextElement({
    text: "Gate 3\nupstairs",
    ...at(1),
    fontSize: px(20),
    strokeWidth: px(2),
    containerId: box.id,
  });
  const frame = newFrameElement({ ...at(3), ...usual, name: "The start" });
  const elbow = newArrowElement({
    type: "arrow",
    ...at(4),
    strokeWidth: px(1),
    startArrowhead: "circle",
    endArrowhead: null,
    elbowed: true,
    fixedSegments: [
      { index: 2, start: p(px(20.33), 0), end: p(px(20.33), px(40.11)) },
    ],
    points: [
      p(0, 0),
      p(px(20.33), 0),
      p(px(20.33), px(40.11)),
      p(px(60.5), px(40.11)),
    ],
  });
  return [
    { ...box, boundElements: [{ id: label.id, type: "text" }] },
    label,
    {
      ...arrow,
      startBinding: {
        elementId: box.id,
        mode: "orbit",
        fixedPoint: [0.25, 1.125],
      },
    },
    frame,
    newElement({
      type: "ellipse",
      ...at(5),
      ...usual,
      ...style,
      angle: 0.7853981,
      frameId: frame.id,
      groupIds: ["inner", "outer"],
    } as never),
    newElement({
      type: "diamond",
      ...at(6),
      ...usual,
      groupIds: ["outer"],
      roundness: { type: 2 },
      customData: { atlas: { unit, label: "Shelter", hidden: true } },
    } as never),
    newLinearElement({
      type: "line",
      ...at(7),
      ...style,
      points: [p(0, 0), p(px(9), px(9)), p(px(20), px(3)), p(0, 0)],
      polygon: true,
    } as never),
    elbow,
    newFreeDrawElement({
      type: "freedraw",
      ...at(8),
      strokeWidth: px(2),
      simulatePressure: false,
      points: [p(0, 0), p(px(1.21), px(2.32)), p(px(3.43), px(1.54))],
      pressures: [0.25, 0.5, 0.75],
    }),
    newTextElement({
      text: "Wide",
      originalText: "Wide",
      ...at(9),
      fontSize: px(36),
      fontFamily: 2,
      textAlign: "center",
      autoResize: false,
      strokeWidth: px(2),
    } as never),
    newImageElement({
      type: "image",
      ...at(10),
      ...usual,
      strokeColor: "transparent",
      fileId: "img-1" as never,
      status: "saved",
      scale: [-1, 1],
    }),
  ] as unknown as SceneElement[];
}

describe("a map through its link", () => {
  it("shows a real map as it was, in less than half of the old link", async () => {
    const before = await opened(V2_WALK);
    const link = await makeShareLink(before);
    const after = await throughLink(before);

    // Half a scene unit is half a pixel at zoom 22; a size can move by one.
    expectSame(seen(after.scene), seen(before.scene), 1);
    expect(after.layers).toEqual(before.layers);
    expect(after.manifest.layers).toEqual(before.manifest.layers);
    expect(after.manifest.basemap).toEqual(before.manifest.basemap);
    expect(after.manifest.world).toEqual(before.manifest.world);
    expectSame(after.manifest.camera, before.manifest.camera, 0.001);
    expect(link!.url.length).toBeLessThan(V2_WALK.length / 2);
  });

  it("opens a sent v3 link with the look it was sent with", async () => {
    const [sent, source] = [await opened(V3_WALK), await opened(V2_WALK)];

    expectSame(seen(sent.scene), seen(source.scene), 1);
    expect(sent.layers).toEqual(source.layers);
  });

  it.each([
    ["drawn from afar", 2 ** 14, 1],
    ["drawn at a zoom between levels", 95.58418301639055, 1],
    ["drawn at zoom 22, where a hundredth of a unit counts", 1, 0.011],
  ])("keeps every kind of element, %s", async (_, unit, within) => {
    const scene = everyKind(unit);
    const doc = mapOf(scene, new Map([["img-1", new Blob([PNG_BYTES])]]));

    const after = await throughLink(doc);

    expectSame(seen(after.scene), seen(scene), within);
    expect(after.files.get("img-1")?.size).toBe(PNG_BYTES.byteLength);
  });

  it("keeps the title, the view, the frame, and image and tile layers", async () => {
    const plain = mapOf([], new Map([["photo", new Blob([PNG_BYTES])]]));
    const manifest: AtlasdrawDocument["manifest"] = {
      ...plain.manifest,
      title: "Fjellet på kartet",
      basemap: { type: "registry", id: "blank" },
      camera: { center: [12.5, -8.25], zoom: 7.125, bearing: 30.5, pitch: 45 },
      world: { z0: 22, origin: { x: 7, y: 9 } },
      layers: [
        {
          kind: "raster",
          id: "rl:old",
          label: "Old map",
          visible: false,
          corners: [
            [1, 2],
            [3, 2],
            [3, 1],
            [1, 1],
          ],
          opacity: 0.4,
          imageKey: "photo",
        },
      ],
      tileLayers: [
        {
          kind: "tile",
          id: "tl:air",
          label: "From the air",
          visible: true,
          opacity: 1,
          url: "https://tiles.example.org/{z}/{x}/{y}.png",
          attribution: "Example",
        },
      ],
    };

    const after = await throughLink({ ...plain, manifest });

    const { id: _id, createdAt: _made, updatedAt: _saved, ...shown } = manifest;
    expect(after.manifest).toMatchObject(shown);
  });

  it("keeps a hidden class, a filter and a limit on the labels", async () => {
    const plain = mapOf([]);
    const layer = {
      kind: "data" as const,
      id: "dl:places",
      label: "Places",
      visible: true,
      featureCount: 1,
      geometryKind: "circle" as const,
      source: "data/layer-dl:places.geojson",
      style: {
        expression: {
          kind: "categorical" as const,
          property: "kind",
          asText: true as const,
          stops: [
            { value: "park", color: "#1971c2", hidden: true },
            { value: "school", color: "#e8590c" },
          ],
          fallback: "#868e96",
        },
        filter: {
          property: "kind",
          op: "!=" as const,
          value: "Clinic",
          anyCase: true as const,
        },
        label: {
          property: "name",
          size: 12,
          halo: true,
          only: { property: "size", op: ">" as const, value: "10" },
        },
      },
    };
    const after = await throughLink({
      ...plain,
      manifest: { ...plain.manifest, layers: [layer] },
      layers: new Map([
        [
          layer.id,
          {
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                properties: { name: "A", kind: "school", size: 12 },
                geometry: { type: "Point", coordinates: [36.8, -1.3] },
              },
            ],
          },
        ],
      ]),
    });
    expect(after.manifest.layers[0]).toMatchObject({ style: layer.style });
  });

  it("does not give an element a look it did not have", async () => {
    // A script or an old build may leave out a field; absent is not usual.
    const [box] = everyKind(1);
    const { roundness: _, ...bare } = box!;
    const [after] = (await throughLink(mapOf([bare as SceneElement]))).scene;

    expect(after!.roundness).toBeNull();
  });

  it("leaves out a deleted element and what pointed to it", async () => {
    const scene = everyKind(1).map((el, i) =>
      i === 0 ? { ...el, isDeleted: true } : el,
    );
    const after = await throughLink(mapOf(scene));

    expect(after.scene).toHaveLength(scene.length - 1);
    expect(after.scene[0]!.containerId).toBeNull();
    expect(after.scene[1]!.startBinding).toBeNull();
  });
});
