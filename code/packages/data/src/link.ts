// SPDX-License-Identifier: MIT
//
// The bytes of a share link, form v3: one short JSON text, deflated.
//
//   packLink(doc)      a document as few bytes
//   unpackLink(bytes)  the document those bytes describe, not yet checked
//
// A person pastes the link into a chat, so its length matters and an
// `.atlasdraw` zip is too long: half of a small one is zip headers and
// Excalidraw's bookkeeping. This form leaves out
//   - what the reader can work out: a field with its usual value, a line's
//     size, a layer's file name
//   - what only the sender's own copy needs: versions, dates, the document's
//     id, and an element's id (here an element's id is its place in the list)
//   - digits that no screen can show at zoom 22 (roundings below)
// Everything a person sees stays.
//
// Old links must open for ever, so KINDS, filled() and unpackLink are fixed.
// To change a default in the editor does not change it here. A new form gets
// a new name (v4).

import { base64UrlToUint8Array, uint8ArrayToBase64Url } from "./base64url.js";
import { blobBytes } from "./format.js";
import { LIMITS } from "./limits.js";

import type { AtlasdrawDocument, SceneElement } from "./manifest-schema.js";
import type { StoredDocument } from "./migrations.js";
import type { FeatureCollection, Geometry } from "geojson";

type Fields = Record<string, unknown>;
type Point = readonly [number, number];

// ---------------------------------------------------------------------------
// What a link leaves out
// ---------------------------------------------------------------------------

const TITLE = "Untitled map";
const BASEMAP = "openfreemap-bright";
const WORLD = { z0: 22, origin: { x: 2 ** 30, y: 2 ** 30 } };

const SHAPE: Fields = {
  angle: 0,
  strokeColor: "#1e1e1e",
  backgroundColor: "transparent",
  fillStyle: "solid",
  strokeStyle: "solid",
  roughness: 1,
  opacity: 100,
  groupIds: [],
  frameId: null,
  roundness: null,
  seed: 1,
  boundElements: null,
  link: null,
  locked: false,
};
const CURVED = { roundness: { type: 2 } };
const LINE: Fields = {
  ...SHAPE,
  ...CURVED,
  startBinding: null,
  endBinding: null,
  startArrowhead: null,
  endArrowhead: null,
};

/** The usual fields of each kind: an element type, or a pin. */
const KINDS: ReadonlyMap<unknown, Fields> = new Map([
  ["rectangle", { ...SHAPE, roundness: { type: 3 } }],
  ["ellipse", { ...SHAPE, ...CURVED }],
  ["diamond", { ...SHAPE, ...CURVED }],
  [
    "pin",
    {
      ...SHAPE,
      strokeColor: "#1971c2",
      backgroundColor: "#74c0fc",
      roughness: 0,
    },
  ],
  ["line", { ...LINE, polygon: false }],
  ["arrow", { ...LINE, endArrowhead: "arrow", elbowed: false }],
  ["freedraw", { ...SHAPE, pressures: [], simulatePressure: true }],
  [
    "text",
    {
      ...SHAPE,
      fontFamily: 5,
      textAlign: "left",
      verticalAlign: "top",
      containerId: null,
      autoResize: true,
      lineHeight: 1.25,
    },
  ],
  [
    "image",
    {
      ...SHAPE,
      strokeColor: "transparent",
      status: "saved",
      scale: [1, 1],
      crop: null,
    },
  ],
]);

/**
 * Every field the reader fills in for an element of this kind. A size is a
 * number of screen pixels at the zoom where the element was drawn; `unit` is
 * the scene units in one such pixel (customData.atlas.unit).
 */
function filled(
  kind: unknown,
  unit: number | undefined,
  points: readonly Point[] | undefined,
  text: unknown,
): Fields & { customData: Fields } {
  const px = unit ?? 1;
  const extent = (axis: 0 | 1): number => {
    let min = Infinity;
    let max = -Infinity;
    for (const p of points ?? []) {
      min = Math.min(min, p[axis]);
      max = Math.max(max, p[axis]);
    }
    return max - min;
  };
  return {
    ...(KINDS.get(kind) ?? SHAPE),
    strokeWidth: 2 * px,
    ...(kind === "text" ? { fontSize: 20 * px, originalText: text } : {}),
    ...(kind === "pin" ? { width: 16 * px, height: 16 * px } : {}),
    ...(points ? { width: extent(0), height: extent(1) } : {}),
    customData: {
      ...(kind === "pin" ? { _data: { label: "Pin" }, tool: "pin" } : {}),
      ...(unit === undefined ? {} : { atlas: { unit } }),
    },
  };
}

// ---------------------------------------------------------------------------
// Roundings
// ---------------------------------------------------------------------------

const round = (n: number, digits: number): number => {
  const scale = 10 ** digits;
  return Math.round(n * scale) / scale;
};

/**
 * Decimals of a scene number. A scene unit is one pixel at zoom 22. Only a
 * thing drawn near that zoom has detail below a unit.
 */
const sceneDigits = (unit: number | undefined): number =>
  unit !== undefined && unit >= 8 ? 0 : 2;

/** The fields that are scene numbers, besides points. */
const SCENE_NUMBERS = new Set([
  "x",
  "y",
  "width",
  "height",
  "strokeWidth",
  "fontSize",
]);

/** Decimals of a lng or lat: 1 cm on the ground, half a pixel at zoom 22. */
const DEGREE_DIGITS = 7;

const roundAll = (value: unknown, digits: number): unknown =>
  typeof value === "number"
    ? round(value, digits)
    : Array.isArray(value)
    ? value.map((v) => roundAll(v, digits))
    : value;

function roundGeometry(g: Geometry | null): Geometry | null {
  if (!g) {
    return g;
  }
  return g.type === "GeometryCollection"
    ? {
        ...g,
        geometries: g.geometries.map((child) => roundGeometry(child)!),
      }
    : ({
        ...g,
        coordinates: roundAll(g.coordinates, DEGREE_DIGITS),
      } as Geometry);
}

// ---------------------------------------------------------------------------
// One element
// ---------------------------------------------------------------------------

/** Fields that only the sender's own copy needs. */
const BOOKKEEPING = new Set([
  "id",
  "type",
  "index",
  "version",
  "versionNonce",
  "isDeleted",
  "updated",
]);

const same = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

const isFields = (v: unknown): v is Fields =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Points as steps from the point before, in one flat list. */
function flatten(points: readonly Point[], digits: number): number[] {
  let [x, y] = [0, 0];
  return points.flatMap((p) => {
    const step = [round(p[0] - x, digits), round(p[1] - y, digits)];
    [x, y] = p;
    return step;
  });
}

function unflatten(steps: readonly number[], digits: number): Point[] {
  const points: Point[] = [];
  let [x, y] = [0, 0];
  for (let i = 0; i + 1 < steps.length; i += 2) {
    x = round(x + steps[i]!, digits);
    y = round(y + steps[i + 1]!, digits);
    points.push([x, y]);
  }
  return points;
}

/** Short names for ids. A reference to an element that is gone is null. */
interface Names {
  element(id: unknown): string | null;
  group(id: unknown): string;
}

function namesFor(scene: readonly SceneElement[]): Names {
  const elements = new Map<unknown, string>(
    scene.map((el, i) => [el.id, elementId(i)]),
  );
  const groups = new Map<unknown, string>();
  return {
    element: (id) => elements.get(id) ?? null,
    group: (id) => {
      const name = groups.get(id) ?? `g${groups.size}`;
      groups.set(id, name);
      return name;
    },
  };
}

const elementId = (i: number): string => `e${i}`;

/** The element's fields that name another element or a group, renamed. */
function renamed(el: SceneElement, names: Names): Fields {
  const binding = (value: unknown): unknown => {
    const elementId = isFields(value) ? names.element(value.elementId) : null;
    return elementId && isFields(value)
      ? {
          ...value,
          elementId,
          // A part of the bound shape's size.
          ...(value.fixedPoint
            ? { fixedPoint: roundAll(value.fixedPoint, 4) }
            : {}),
        }
      : null;
  };
  const bound = (Array.isArray(el.boundElements) ? el.boundElements : [])
    .filter(isFields)
    .map((b) => ({ ...b, id: names.element(b.id) }))
    .filter((b) => b.id !== null);
  return {
    groupIds: Array.isArray(el.groupIds) ? el.groupIds.map(names.group) : [],
    frameId: names.element(el.frameId),
    boundElements: bound.length > 0 ? bound : null,
    ...("containerId" in el
      ? { containerId: names.element(el.containerId) }
      : {}),
    ...("startBinding" in el ? { startBinding: binding(el.startBinding) } : {}),
    ...("endBinding" in el ? { endBinding: binding(el.endBinding) } : {}),
  };
}

function packElement(el: SceneElement, names: Names): Fields {
  const data = isFields(el.customData) ? el.customData : {};
  const atlas = isFields(data.atlas) ? data.atlas : {};
  const unit =
    typeof atlas.unit === "number"
      ? Number(atlas.unit.toPrecision(7))
      : undefined;
  const digits = sceneDigits(unit);
  const kind = el.type === "ellipse" && data.tool === "pin" ? "pin" : el.type;
  const points = Array.isArray(el.points)
    ? (roundAll(el.points, digits) as Point[])
    : undefined;

  const fields: Fields = {
    ...el,
    ...renamed(el, names),
    ...(el.angle ? { angle: round(el.angle as number, 5) } : {}),
    ...(el.pressures ? { pressures: roundAll(el.pressures, 2) } : {}),
    // Held parts of an elbow arrow: they must meet its points.
    ...(Array.isArray(el.fixedSegments)
      ? {
          fixedSegments: el.fixedSegments.map((s: Fields) => ({
            ...s,
            start: roundAll(s.start, digits),
            end: roundAll(s.end, digits),
          })),
        }
      : {}),
    // The seed shapes a hand-drawn line; nothing else reads it.
    ...(el.roughness && el.type !== "text" && el.type !== "image"
      ? {}
      : { seed: SHAPE.seed }),
  };

  const usual = filled(kind, unit, points, el.text);
  const out: Fields = { kind, ...(unit === undefined ? {} : { unit }) };
  for (const key of Object.keys({ ...usual, ...fields })) {
    if (BOOKKEEPING.has(key) || key === "points" || key === "customData") {
      continue;
    }
    // A field that is not there must not come back with its usual value.
    const value = fields[key] ?? null;
    const scene = SCENE_NUMBERS.has(key) && typeof value === "number";
    const leaveOut = scene
      ? Math.abs(value - (usual[key] as number)) <= 10 ** -digits
      : same(value, usual[key]);
    if (!leaveOut) {
      out[key] = scene ? round(value, digits) : value;
    }
  }
  if (points) {
    out.points = flatten(points, digits);
  }
  const extra = Object.entries({
    ...data,
    ...(unit === undefined ? {} : { atlas: { ...atlas, unit } }),
  }).filter(([key, value]) => !same(value, usual.customData[key]));
  if (extra.length > 0) {
    out.customData = Object.fromEntries(extra);
  }
  return out;
}

function unpackElement(packed: Fields, i: number): Fields {
  const { kind, unit: rawUnit, points: steps, customData, ...rest } = packed;
  const unit = typeof rawUnit === "number" ? rawUnit : undefined;
  const points = steps
    ? unflatten(steps as number[], sceneDigits(unit))
    : undefined;
  const usual = filled(kind, unit, points, rest.text);
  return {
    ...usual,
    ...rest,
    ...(points ? { points } : {}),
    customData: { ...usual.customData, ...(customData as Fields) },
    id: elementId(i),
    type: kind === "pin" ? "ellipse" : kind,
    index: null,
    version: 1,
    // The app sees a change of the drawing by these numbers, so two maps
    // must not have the same ones.
    versionNonce: Math.floor(Math.random() * 2 ** 31),
    isDeleted: false,
    updated: 0,
  };
}

// ---------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------

type Layer = AtlasdrawDocument["manifest"]["layers"][number];

/** The JSON text of a link. */
interface Packed {
  title?: string;
  basemap?: string;
  /** lng, lat, zoom, bearing, pitch. */
  camera: number[];
  world?: unknown;
  elements?: Fields[];
  layers?: Fields[];
  tiles?: unknown[];
  /** Images, as base64url. */
  files?: Record<string, string>;
}

/** A layer entry, with its features in the place of what they say. */
function packLayer(layer: Layer, data: FeatureCollection | undefined): Fields {
  if (layer.kind !== "data") {
    return layer;
  }
  const { source: _source, featureCount: _count, ...entry } = layer;
  return {
    ...entry,
    ...(data
      ? {
          data: {
            ...data,
            features: data.features.map((f) => ({
              ...f,
              geometry: roundGeometry(f.geometry),
            })),
          },
        }
      : {}),
  };
}

function unpackLayer({ data, ...entry }: Fields): Fields {
  return entry.kind === "data"
    ? {
        ...entry,
        source: `data/layer-${entry.id}.geojson`,
        featureCount: (data as FeatureCollection | undefined)?.features?.length,
      }
    : entry;
}

/**
 * The bytes of a link to `doc`, or null when they would unpack to more than
 * a link may hold.
 */
export async function packLink(
  doc: AtlasdrawDocument,
): Promise<Uint8Array | null> {
  const { manifest } = doc;
  const { center, zoom, bearing, pitch } = manifest.camera;
  const files: Record<string, string> = {};
  for (const [name, blob] of doc.files) {
    files[name] = uint8ArrayToBase64Url(new Uint8Array(await blobBytes(blob)));
  }
  const scene = doc.scene.filter((el) => !el.isDeleted);
  const names = namesFor(scene);
  // The page reads the title and the basemap from the first bytes of a link
  // before its code is here (warmBasemap.ts in atlas-app), so the title comes
  // first and what can be long comes after `camera`. It also reads the
  // elements and the layers (firstView.ts there), as far as those bytes go:
  // `kind` stays the first field of each element.
  const packed: Packed = {
    ...(manifest.title === TITLE ? {} : { title: manifest.title }),
    ...(manifest.basemap.id === BASEMAP
      ? {}
      : { basemap: manifest.basemap.id }),
    camera: [
      round(center[0], DEGREE_DIGITS),
      round(center[1], DEGREE_DIGITS),
      round(zoom, 5),
      ...(bearing || pitch ? [round(bearing, 1), round(pitch, 1)] : []),
    ],
    ...(same(manifest.world, WORLD) ? {} : { world: manifest.world }),
    ...(scene.length > 0
      ? { elements: scene.map((el) => packElement(el, names)) }
      : {}),
    ...(manifest.layers.length > 0
      ? {
          layers: manifest.layers.map((l) =>
            packLayer(l, doc.layers.get(l.id)),
          ),
        }
      : {}),
    ...(manifest.tileLayers ? { tiles: manifest.tileLayers } : {}),
    ...(doc.files.size > 0 ? { files } : {}),
  };
  const text = new TextEncoder().encode(JSON.stringify(packed));
  return text.byteLength > LIMITS.linkText
    ? null
    : through(text, new CompressionStream("deflate-raw"), Infinity);
}

/**
 * The document that the bytes of a link describe. It is a stranger's data:
 * the caller gives it to the document gate, like a file. Throws when the
 * bytes are not a link's, or unpack to more than a link may hold.
 */
export async function unpackLink(
  bytes: Uint8Array,
): Promise<Omit<AtlasdrawDocument, "manifest" | "scene"> & StoredDocument> {
  if (bytes.byteLength > LIMITS.link) {
    throw new Error("the link is too long");
  }
  const text = await through(
    bytes,
    new DecompressionStream("deflate-raw"),
    LIMITS.linkText,
  );
  const packed = JSON.parse(new TextDecoder().decode(text)) as Packed;
  const [lng, lat, zoom, bearing = 0, pitch = 0] = packed.camera;
  const at = new Date(0).toISOString();
  return {
    manifest: {
      // A link does not say which document it came from, or when. The
      // editor gives its copy an id and dates of its own.
      id: "0".repeat(26),
      createdAt: at,
      updatedAt: at,
      // The version this form was made for, not the current one: the format
      // migrations bring it up to date, like an old file.
      version: 2,
      title: packed.title ?? TITLE,
      basemap: { type: "registry", id: packed.basemap ?? BASEMAP },
      camera: { center: [lng, lat], zoom, bearing, pitch },
      world: packed.world ?? WORLD,
      layers: (packed.layers ?? []).map(unpackLayer),
      ...(packed.tiles ? { tileLayers: packed.tiles } : {}),
      permissions: { publicView: false },
    },
    scene: (packed.elements ?? []).map(
      unpackElement,
    ) as unknown as SceneElement[],
    layers: new Map(
      (packed.layers ?? [])
        .filter((l) => l.data)
        .map((l) => [l.id as string, l.data as FeatureCollection]),
    ),
    styleRef: {},
    files: new Map(
      Object.entries(packed.files ?? {}).map(([name, body]) => [
        name,
        new Blob([base64UrlToUint8Array(body) as BlobPart]),
      ]),
    ),
  };
}

/**
 * `bytes` through a compressor, at most `cap` bytes out. They go in small
 * parts, because a browser unpacks a whole part before it lets us count.
 */
async function through(
  bytes: Uint8Array,
  transform: CompressionStream | DecompressionStream,
  cap: number,
): Promise<Uint8Array> {
  const PART = 16 * 1024;
  let at = 0;
  const reader = new ReadableStream<BufferSource>({
    pull(controller) {
      if (at >= bytes.byteLength) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(at, at + PART));
      at += PART;
    },
  })
    .pipeThrough(transform)
    .getReader();

  const parts: Uint8Array[] = [];
  let size = 0;
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    size += r.value.byteLength;
    if (size > cap) {
      void reader.cancel();
      throw new Error("the link unpacks to more than a link may hold");
    }
    parts.push(r.value);
  }
  const out = new Uint8Array(size);
  let end = 0;
  for (const part of parts) {
    out.set(part, end);
    end += part.byteLength;
  }
  return out;
}
