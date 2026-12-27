// SPDX-License-Identifier: AGPL-3.0-only
//
// The record half of the document gate (documentGate.ts): one check for each
// kind of record in a file. A file or a link can hold any value, so a record
// is data from a stranger until it passes.
//
//   checkElement   an Excalidraw element: dropped when its id, type,
//                  geometry or version is wrong; its style fields are
//                  repaired to Excalidraw's defaults, and a pin's details
//                  to their valid fields (pinDetails.ts)
//   checkOverlay   a layer entry (kind, id prefix dl:/rl:/tl:, fields, and
//                  a data layer's style, by lib/layerStyle.ts)
//   checkFeatures  a data layer's FeatureCollection (RFC 7946 shapes,
//                  finite coordinates)
//   checkWorld     the world frame
//
// Why a zod schema and not Excalidraw's restoreElements: restoreElements
// fills defaults for legacy files, but it passes wrong types through (x: "10"
// stays a string), throws on a null entry, and bumps `version` when it
// repairs. It also reads browser globals when it is imported (appState.ts
// reads devicePixelRatio), so a node test cannot load it.
//
// Unknown fields pass through: a newer build may add one.

import * as z from "zod/mini";

import { IMAGE_MIME_TYPES } from "@atlasdraw/common";
import { WorldFrameSchema } from "@atlasdraw/data";

import type { ExcalidrawElement } from "@atlasdraw/element/types";
import type { WorldFrameData } from "@atlasdraw/data";

import { validateLayerStyle } from "../lib/layerStyle";
import { validateTileTemplate } from "../lib/tileLayers";

import { readPinDetails, withPinDetails } from "./pinDetails";

import type { OverlayEntry } from "./document";

import type { FeatureCollection } from "geojson";

/** Size limits of one record. */
const MAX = {
  /** Characters of an element's text. */
  text: 100_000,
  /** Points of one line, arrow or freehand stroke. */
  points: 100_000,
  /** Characters of an id. */
  id: 256,
  /** Characters of any other short string (a colour, a name, a label). */
  short: 1_024,
  /** Characters of a link or a URL. */
  url: 8_192,
} as const;

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

/**
 * Scene numbers reach 2^31 (docs/architecture/adr/0015-world-coordinates-gate.md);
 * this leaves room and stops Infinity.
 */
const MAX_SCENE_NUMBER = 2 ** 40;

// z.number() refuses NaN and Infinity.
const finite = z.number();
const sceneNumber = finite.check(
  z.refine((n) => Math.abs(n) <= MAX_SCENE_NUMBER),
);
const count = z.int().check(z.nonnegative());
const id = z.string().check(z.minLength(1), z.maxLength(MAX.id));
const short = z.string().check(z.maxLength(MAX.short));
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const plainRecord = z.custom<Record<string, unknown>>(isPlainObject);
const point = z.tuple([sceneNumber, sceneNumber]);

/** An optional field whose wrong value is replaced by `fallback`. */
const repaired = <T extends z.ZodMiniType>(
  schema: T,
  fallback: z.output<T> | undefined,
) => z.catch(z.optional(schema), fallback);

// ---------------------------------------------------------------------------
// Elements
// ---------------------------------------------------------------------------

/**
 * Style fields: a wrong value is replaced by Excalidraw's default. A field
 * that is not there stays away; Excalidraw writes every field, so only a
 * hand-made record lacks one.
 */
const style = {
  strokeColor: repaired(short, "#1e1e1e"),
  backgroundColor: repaired(short, "transparent"),
  fillStyle: repaired(
    z.enum(["hachure", "cross-hatch", "solid", "zigzag"]),
    "solid",
  ),
  strokeWidth: repaired(finite.check(z.nonnegative()), 2),
  strokeStyle: repaired(z.enum(["solid", "dashed", "dotted"]), "solid"),
  roughness: repaired(finite, 1),
  opacity: repaired(finite.check(z.minimum(0), z.maximum(100)), 100),
  roundness: repaired(
    z.nullable(z.looseObject({ type: finite, value: z.optional(finite) })),
    null,
  ),
  seed: repaired(z.int(), 1),
  groupIds: repaired(z.array(id).check(z.maxLength(MAX.short)), []),
  frameId: repaired(z.nullable(id), null),
  boundElements: repaired(
    z.nullable(
      z
        .array(z.looseObject({ id, type: z.enum(["arrow", "text"]) }))
        .check(z.maxLength(MAX.points)),
    ),
    null,
  ),
  updated: repaired(finite, 0),
  link: repaired(z.nullable(z.string().check(z.maxLength(MAX.url))), null),
  locked: repaired(z.boolean(), false),
  customData: repaired(plainRecord, undefined),
  index: repaired(z.nullable(z.string().check(z.maxLength(MAX.id))), null),
};

/** Fields an element cannot be drawn without: wrong means dropped. */
const base = z.looseObject({
  id,
  x: sceneNumber,
  y: sceneNumber,
  width: sceneNumber,
  height: sceneNumber,
  angle: repaired(finite, 0),
  version: count,
  versionNonce: z.int(),
  isDeleted: z.boolean(),
  ...style,
});

const points = z.array(point).check(z.minLength(1), z.maxLength(MAX.points));
const binding = repaired(z.nullable(plainRecord), null);
const arrowhead = repaired(z.nullable(short), null);

const ElementSchema = z.discriminatedUnion("type", [
  z.extend(base, { type: z.literal("rectangle") }),
  z.extend(base, { type: z.literal("diamond") }),
  z.extend(base, { type: z.literal("ellipse") }),
  // `iframe` and `embeddable` are refused: they rendered live web pages.
  // A type that is not listed fails the check.
  z.extend(base, {
    type: z.literal("frame"),
    name: repaired(z.nullable(short), null),
  }),
  z.extend(base, {
    type: z.literal("magicframe"),
    name: repaired(z.nullable(short), null),
  }),
  z.extend(base, {
    type: z.literal("text"),
    text: z.string().check(z.maxLength(MAX.text)),
    originalText: z.string().check(z.maxLength(MAX.text)),
    fontSize: finite.check(z.positive()),
    fontFamily: repaired(z.int(), 1),
    textAlign: repaired(z.enum(["left", "center", "right"]), "left"),
    verticalAlign: repaired(z.enum(["top", "middle", "bottom"]), "top"),
    containerId: repaired(z.nullable(id), null),
    lineHeight: repaired(finite.check(z.positive()), 1.25),
    autoResize: repaired(z.boolean(), true),
  }),
  z.extend(base, {
    type: z.literal("line"),
    points,
    startBinding: binding,
    endBinding: binding,
    startArrowhead: arrowhead,
    endArrowhead: arrowhead,
  }),
  z.extend(base, {
    type: z.literal("arrow"),
    points,
    startBinding: binding,
    endBinding: binding,
    startArrowhead: arrowhead,
    endArrowhead: arrowhead,
    elbowed: repaired(z.boolean(), false),
  }),
  z.extend(base, {
    type: z.literal("freedraw"),
    points,
    pressures: repaired(z.array(finite).check(z.maxLength(MAX.points)), []),
    simulatePressure: repaired(z.boolean(), true),
  }),
  z.extend(base, {
    type: z.literal("image"),
    fileId: repaired(z.nullable(id), null),
    status: repaired(z.enum(["pending", "saved", "error"]), "pending"),
    scale: repaired(z.tuple([finite, finite]), [1, 1]),
    crop: repaired(z.nullable(plainRecord), null),
  }),
]);

/**
 * customData with a pin's details cut to their valid fields: a script link,
 * an over-long title or a field of the wrong type is dropped. Unchanged when
 * every field is valid.
 */
function repairedPin(customData: Record<string, unknown>) {
  const clean = readPinDetails(customData);
  const same =
    JSON.stringify(clean) === JSON.stringify(customData.pin) &&
    Object.keys(clean).length > 0;
  return same ? customData : withPinDetails(customData, clean);
}

/** The element, repaired where a style field was wrong; null when it cannot be drawn. */
export function checkElement(value: unknown): ExcalidrawElement | null {
  const parsed = ElementSchema.safeParse(value);
  if (!parsed.success) {
    return null;
  }
  const el = parsed.data as unknown as ExcalidrawElement;
  return el.customData && "pin" in el.customData
    ? { ...el, customData: repairedPin(el.customData) }
    : el;
}

// ---------------------------------------------------------------------------
// Files of the drawing
// ---------------------------------------------------------------------------

const IMAGE_TYPES = new Set<string>(Object.values(IMAGE_MIME_TYPES));

/** True for a type the drawing may hold as an image file. */
export function isImageType(mimeType: string): boolean {
  return IMAGE_TYPES.has(mimeType);
}

// ---------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------

const label = short;
const order = count.check(z.maximum(1_000_000));
const opacity = finite.check(z.minimum(0), z.maximum(1));
const provenance = z.optional(
  z.object({ sourceFile: short, droppedCount: count }),
);
const lngLat = z.tuple([finite, finite]);

const OverlaySchema = z.discriminatedUnion("kind", [
  z.looseObject({
    kind: z.literal("data"),
    id: id.check(z.regex(/^dl:/)),
    label,
    visible: z.boolean(),
    order,
    featureCount: count,
    geometryKind: z.enum(["fill", "line", "circle"]),
    style: plainRecord,
    provenance,
  }),
  z.looseObject({
    kind: z.literal("raster"),
    id: id.check(z.regex(/^rl:/)),
    label,
    visible: z.boolean(),
    order,
    corners: z.tuple([lngLat, lngLat, lngLat, lngLat]),
    opacity,
    imageKey: id,
    provenance,
  }),
  z.looseObject({
    kind: z.literal("tile"),
    id: id.check(z.regex(/^tl:/)),
    label,
    visible: z.boolean(),
    order,
    opacity,
    // The same check as when a user adds a tile layer: https, or http
    // on localhost, with {z}, {x} and {y}.
    url: z.string().check(
      z.maxLength(MAX.url),
      z.refine((url) => validateTileTemplate(url).ok),
    ),
    attribution: z.optional(short),
  }),
]);

/** A layer entry the map can draw, or null. */
export function checkOverlay(value: unknown): OverlayEntry | null {
  const parsed = OverlaySchema.safeParse(value);
  if (!parsed.success) {
    return null;
  }
  // A style the map cannot draw stops that layer from drawing, and one that
  // throws while it compiles stopped every layer.
  const entry = parsed.data;
  return entry.kind === "data" &&
    validateLayerStyle(entry.style, entry.geometryKind).length > 0
    ? null
    : (value as OverlayEntry);
}

// ---------------------------------------------------------------------------
// Data-layer features (RFC 7946)
// ---------------------------------------------------------------------------

function isPosition(p: unknown): boolean {
  return (
    Array.isArray(p) &&
    (p.length === 2 || p.length === 3) &&
    p.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

function isPositions(v: unknown, depth: number): boolean {
  if (!Array.isArray(v)) {
    return false;
  }
  return depth === 0
    ? isPosition(v)
    : v.every((child) => isPositions(child, depth - 1));
}

const POSITION_DEPTH: Record<string, number> = {
  Point: 0,
  MultiPoint: 1,
  LineString: 1,
  MultiLineString: 2,
  Polygon: 2,
  MultiPolygon: 3,
};

function isGeometry(g: unknown, nested = 0): boolean {
  if (!isPlainObject(g) || typeof g.type !== "string") {
    return false;
  }
  if (g.type === "GeometryCollection") {
    return (
      nested < 4 &&
      Array.isArray(g.geometries) &&
      g.geometries.every((child) => isGeometry(child, nested + 1))
    );
  }
  const depth = POSITION_DEPTH[g.type];
  return depth !== undefined && isPositions(g.coordinates, depth);
}

/** A data layer's FeatureCollection, or null. */
export function checkFeatures(value: unknown): FeatureCollection | null {
  if (
    !isPlainObject(value) ||
    value.type !== "FeatureCollection" ||
    !Array.isArray(value.features)
  ) {
    return null;
  }
  const ok = value.features.every(
    (f: unknown) =>
      isPlainObject(f) &&
      f.type === "Feature" &&
      (f.properties === null || isPlainObject(f.properties)) &&
      (f.geometry === null || isGeometry(f.geometry)),
  );
  return ok ? (value as unknown as FeatureCollection) : null;
}

// ---------------------------------------------------------------------------
// The world frame
// ---------------------------------------------------------------------------

export function checkWorld(value: unknown): WorldFrameData | null {
  const parsed = WorldFrameSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
