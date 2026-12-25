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

import { z } from "zod";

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

const sceneNumber = z
  .number()
  .finite()
  .refine((n) => Math.abs(n) <= MAX_SCENE_NUMBER);
const finite = z.number().finite();
const id = z.string().min(1).max(MAX.id);
const short = z.string().max(MAX.short);
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const plainRecord = z.custom<Record<string, unknown>>(isPlainObject);
const point = z.tuple([sceneNumber, sceneNumber]);

// ---------------------------------------------------------------------------
// Elements
// ---------------------------------------------------------------------------

/**
 * Style fields: a wrong value is replaced by Excalidraw's default. A field
 * that is not there stays away; Excalidraw writes every field, so only a
 * hand-made record lacks one.
 */
const style = {
  strokeColor: short.optional().catch("#1e1e1e"),
  backgroundColor: short.optional().catch("transparent"),
  fillStyle: z
    .enum(["hachure", "cross-hatch", "solid", "zigzag"])
    .optional()
    .catch("solid"),
  strokeWidth: finite.nonnegative().optional().catch(2),
  strokeStyle: z.enum(["solid", "dashed", "dotted"]).optional().catch("solid"),
  roughness: finite.optional().catch(1),
  opacity: finite.min(0).max(100).optional().catch(100),
  roundness: z
    .object({ type: finite, value: finite.optional() })
    .passthrough()
    .nullable()
    .optional()
    .catch(null),
  seed: z.number().int().optional().catch(1),
  groupIds: z.array(id).max(MAX.short).optional().catch([]),
  frameId: id.nullable().optional().catch(null),
  boundElements: z
    .array(z.object({ id, type: z.enum(["arrow", "text"]) }).passthrough())
    .max(MAX.points)
    .nullable()
    .optional()
    .catch(null),
  updated: finite.optional().catch(0),
  link: z.string().max(MAX.url).nullable().optional().catch(null),
  locked: z.boolean().optional().catch(false),
  customData: plainRecord.optional().catch(undefined),
  index: z.string().max(MAX.id).nullable().optional().catch(null),
};

/** Fields an element cannot be drawn without: wrong means dropped. */
const base = z
  .object({
    id,
    x: sceneNumber,
    y: sceneNumber,
    width: sceneNumber,
    height: sceneNumber,
    angle: finite.optional().catch(0),
    version: z.number().int().nonnegative(),
    versionNonce: z.number().int(),
    isDeleted: z.boolean(),
    ...style,
  })
  .passthrough();

const points = z.array(point).min(1).max(MAX.points);
const binding = plainRecord.nullable().optional().catch(null);
const arrowhead = short.nullable().optional().catch(null);

const ElementSchema = z.discriminatedUnion("type", [
  base.extend({ type: z.literal("rectangle") }),
  base.extend({ type: z.literal("diamond") }),
  base.extend({ type: z.literal("ellipse") }),
  // `iframe` and `embeddable` are refused: they rendered live web pages.
  // A type that is not listed fails the check.
  base.extend({
    type: z.literal("frame"),
    name: short.nullable().optional().catch(null),
  }),
  base.extend({
    type: z.literal("magicframe"),
    name: short.nullable().optional().catch(null),
  }),
  base.extend({
    type: z.literal("text"),
    text: z.string().max(MAX.text),
    originalText: z.string().max(MAX.text),
    fontSize: finite.positive(),
    fontFamily: z.number().int().optional().catch(1),
    textAlign: z.enum(["left", "center", "right"]).optional().catch("left"),
    verticalAlign: z.enum(["top", "middle", "bottom"]).optional().catch("top"),
    containerId: id.nullable().optional().catch(null),
    lineHeight: finite.positive().optional().catch(1.25),
    autoResize: z.boolean().optional().catch(true),
  }),
  base.extend({
    type: z.literal("line"),
    points,
    startBinding: binding,
    endBinding: binding,
    startArrowhead: arrowhead,
    endArrowhead: arrowhead,
  }),
  base.extend({
    type: z.literal("arrow"),
    points,
    startBinding: binding,
    endBinding: binding,
    startArrowhead: arrowhead,
    endArrowhead: arrowhead,
    elbowed: z.boolean().optional().catch(false),
  }),
  base.extend({
    type: z.literal("freedraw"),
    points,
    pressures: z.array(finite).max(MAX.points).optional().catch([]),
    simulatePressure: z.boolean().optional().catch(true),
  }),
  base.extend({
    type: z.literal("image"),
    fileId: id.nullable().optional().catch(null),
    status: z.enum(["pending", "saved", "error"]).optional().catch("pending"),
    scale: z.tuple([finite, finite]).optional().catch([1, 1]),
    crop: plainRecord.nullable().optional().catch(null),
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

const label = z.string().max(MAX.short);
const order = z.number().int().nonnegative().max(1_000_000);
const opacity = finite.min(0).max(1);
const provenance = z
  .object({
    sourceFile: z.string().max(MAX.short),
    droppedCount: z.number().int().nonnegative(),
  })
  .optional();
const lngLat = z.tuple([finite, finite]);

const OverlaySchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("data"),
      id: id.regex(/^dl:/),
      label,
      visible: z.boolean(),
      order,
      featureCount: z.number().int().nonnegative(),
      geometryKind: z.enum(["fill", "line", "circle"]),
      style: plainRecord,
      provenance,
    })
    .passthrough(),
  z
    .object({
      kind: z.literal("raster"),
      id: id.regex(/^rl:/),
      label,
      visible: z.boolean(),
      order,
      corners: z.tuple([lngLat, lngLat, lngLat, lngLat]),
      opacity,
      imageKey: id,
      provenance,
    })
    .passthrough(),
  z
    .object({
      kind: z.literal("tile"),
      id: id.regex(/^tl:/),
      label,
      visible: z.boolean(),
      order,
      opacity,
      // The same check as when a user adds a tile layer: https, or http
      // on localhost, with {z}, {x} and {y}.
      url: z
        .string()
        .max(MAX.url)
        .refine((url) => validateTileTemplate(url).ok),
      attribution: z.string().max(MAX.short).optional(),
    })
    .passthrough(),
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
