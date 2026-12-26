// SPDX-License-Identifier: AGPL-3.0-only
//
// Camera fits: frame the map on drawn elements (their lng/lat bounds through
// the world frame), on a lng/lat box (a raster's corners) or on a data
// layer's FeatureCollection. One set of padding, zoom and duration
// constants, so every "zoom to" lands its content at the same size; a second
// copy of those constants is how the fits drift apart.
//
// The bounds math for a FeatureCollection lives here rather than in
// @atlasdraw/geo because that package carries no GeoJSON type dependency.

import { computeSceneBounds } from "@atlasdraw/geo";

import type { LngLatBox, WorldFrame } from "@atlasdraw/geo";

import { isPhoneScreen } from "./phoneScreen";
import { titleReach, type PinPlace } from "./pinPlaces";
import { isShortFlight } from "./shortFlight";

import type { Feature, FeatureCollection, Point, Position } from "geojson";
import type * as maplibregl from "maplibre-gl";

/** Padding (px) around the framed content, and the closest zoom fitBounds may pick. */
const FIT_PADDING = 64;
/** A phone is narrow: at the big margin the content is a third of its map. */
const PHONE_FIT_PADDING = 20;
const FIT_MAX_ZOOM = 16;
const FIT_DURATION_MS = 600;

/**
 * Frame the camera on drawn elements: the lng/lat box of their outlines in
 * the document's world frame. Returns false, without touching the camera,
 * when there is no map or nothing to frame.
 */
export function fitMapToContent(
  map: FitBoundsSurface | null,
  elements: Parameters<typeof computeSceneBounds>[0],
  frame: WorldFrame,
): boolean {
  const box = computeSceneBounds(elements, frame);
  return box ? fitMapToBox(map, box) : false;
}

interface Padding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

function fitPadding(roomRight = 0): number | Padding {
  const side = isPhoneScreen() ? PHONE_FIT_PADDING : FIT_PADDING;
  return side === FIT_PADDING && roomRight === 0
    ? FIT_PADDING
    : {
        top: side,
        right: side + roomRight,
        // The editor's toolbar is over the bottom of a phone's map. The
        // shared view keeps the same room, so both open on one view.
        bottom: FIT_PADDING,
        left: side,
      };
}

/** The narrowest MapLibre surface a camera fit needs, so tests can stub it. */
export type FitBoundsSurface = Pick<
  maplibregl.Map,
  "fitBounds" | "cameraForBounds" | "getZoom" | "getBounds"
>;

/**
 * Union the lng/lat extent of every coordinate in a FeatureCollection.
 *
 * Returns null when there is nothing to frame — an empty collection, or one
 * whose features all carry `geometry: null` (RFC 7946-legal, and the same
 * features `LayerProvenance.droppedCount` reports). Callers must treat null as
 * "don't move the camera" rather than framing [0,0], which would throw the user
 * into the Gulf of Guinea.
 *
 * GeometryCollection is walked recursively even though an import divides it
 * by kind: layers also arrive by conversion, and silently
 * framing nothing is worse than handling the case.
 */
export function computeFeatureCollectionBounds(
  fc: FeatureCollection,
): LngLatBox | null {
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  let any = false;

  const visitPosition = ([lng, lat]: Position) => {
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      return;
    }
    if (lng < west) {
      west = lng;
    }
    if (lng > east) {
      east = lng;
    }
    if (lat < south) {
      south = lat;
    }
    if (lat > north) {
      north = lat;
    }
    any = true;
  };

  // Positions nest to a different depth per geometry type (Point → Position,
  // Polygon → Position[][], MultiPolygon → Position[][][]). Recursing on
  // "is the first element a number?" handles all of them without a per-type
  // switch that would need editing every time GeoJSON grows a type.
  const visitCoords = (coords: unknown): void => {
    if (!Array.isArray(coords)) {
      return;
    }
    if (typeof coords[0] === "number") {
      visitPosition(coords as Position);
      return;
    }
    for (const child of coords) {
      visitCoords(child);
    }
  };

  const visitGeometry = (
    geometry: FeatureCollection["features"][number]["geometry"],
  ): void => {
    if (!geometry) {
      return;
    }
    if (geometry.type === "GeometryCollection") {
      geometry.geometries.forEach(visitGeometry);
      return;
    }
    visitCoords(geometry.coordinates);
  };

  for (const feature of fc.features) {
    visitGeometry(feature.geometry);
  }

  return any ? { west, south, east, north } : null;
}

/**
 * Frame the camera on one data layer. Returns false — without touching the
 * camera — when there is no map yet or the layer has no framable geometry, so
 * the caller can tell the user instead of leaving them wondering.
 */
export function fitMapToLayer(
  map: FitBoundsSurface | null,
  fc: FeatureCollection | undefined,
): boolean {
  const box = fc ? computeFeatureCollectionBounds(fc) : null;
  return box ? fitMapToBox(map, box) : false;
}

/** True for a box on the globe: finite, lat within ±90, west ≤ east. */
function onGlobe(box: LngLatBox): boolean {
  const { west, south, east, north } = box;
  return (
    [west, south, east, north].every(Number.isFinite) &&
    south >= -90 &&
    north <= 90 &&
    south <= north &&
    west <= east &&
    west >= -360 &&
    east <= 360
  );
}

type PinFeature = Feature<Point, PinPlace>;

/** What the first look at a shared map needs of the map. */
export interface FirstLookSurface extends FitBoundsSurface {
  project(lngLat: [number, number]): { x: number };
  getContainer(): { clientWidth: number };
}

/** How far the pins' titles go past the right edge of the map, in px. */
function titleOverflow(
  map: FirstLookSurface,
  pins: readonly PinFeature[],
): number {
  const width = pins.length > 0 ? map.getContainer().clientWidth : 0;
  return Math.max(
    0,
    ...pins.map(
      ({ geometry, properties }) =>
        map.project(geometry.coordinates as [number, number]).x +
        titleReach(properties, map.getZoom()) -
        width,
    ),
  );
}

/** Fit `box` with room for the titles of the pins in it, at once. */
export function fitWithTitles(
  map: FirstLookSurface,
  box: LngLatBox,
  pins: readonly PinFeature[],
  maxZoom?: number,
): void {
  fitMapToBox(map, box, { animate: false, maxZoom });
  // A title keeps its size when the map zooms out, so each try gives it the
  // room it lacks. Half the map is the most the titles may take.
  let roomRight = 0;
  for (let tries = 0; tries < 8; tries++) {
    const lacks = titleOverflow(map, pins);
    if (lacks === 0) {
      return;
    }
    roomRight = Math.min(roomRight + lacks, map.getContainer().clientWidth / 2);
    fitMapToBox(map, box, { animate: false, maxZoom, roomRight });
  }
}

/** True when all of `box` is on the screen. */
export function showsAll(
  map: Pick<FirstLookSurface, "getBounds">,
  box: LngLatBox,
): boolean {
  const seen = map.getBounds();
  return (
    box.west >= seen.getWest() &&
    box.east <= seen.getEast() &&
    box.south >= seen.getSouth() &&
    box.north <= seen.getNorth()
  );
}

/**
 * The first look at a map from a link, in the viewer and in the editor: the
 * author's view if it shows all of `box` and the pins' titles on this screen, or else a fit. When
 * the author's view shows a part, the fit goes no closer than it: a small
 * shape at the edge must not lose the streets around it.
 */
export function showAllOf(
  map: FirstLookSurface,
  box: LngLatBox,
  pins: readonly PinFeature[],
): void {
  if (showsAll(map, box) && titleOverflow(map, pins) === 0) {
    return;
  }
  const seen = map.getBounds();
  const showsPart =
    box.west < seen.getEast() &&
    box.east > seen.getWest() &&
    box.south < seen.getNorth() &&
    box.north > seen.getSouth();
  fitWithTitles(map, box, pins, showsPart ? map.getZoom() : undefined);
}

/** Is the view that this fit goes to a short flight from here? */
function isNear(
  map: FitBoundsSurface,
  ...fit: Parameters<FitBoundsSurface["cameraForBounds"]>
): boolean {
  const to = map.cameraForBounds(...fit);
  // With no camera for the box, the fit does not move the map.
  return (
    !to?.center ||
    to.zoom === undefined ||
    isShortFlight(map, { center: to.center, zoom: to.zoom })
  );
}

/**
 * Frame the camera on a geographic bounding box. Returns false, and leaves
 * the camera, when the map is absent, the box is not on the globe (a layer
 * in metres), or the map refuses the fit: a "zoom to" never throws.
 */
export function fitMapToBox(
  map: FitBoundsSurface | null,
  box: LngLatBox,
  opts: {
    animate?: boolean;
    maxZoom?: number;
    /** More room at the right, in px, for the titles of pins. */
    roomRight?: number;
  } = {},
): boolean {
  if (!map || !onGlobe(box)) {
    return false;
  }
  try {
    const bounds: [[number, number], [number, number]] = [
      [box.west, box.south],
      [box.east, box.north],
    ];
    const room = {
      padding: fitPadding(opts.roomRight),
      maxZoom: Math.min(FIT_MAX_ZOOM, opts.maxZoom ?? Infinity),
    };
    // A view that opens on the box jumps there. A user's "zoom to" glides to
    // a near view and jumps to a far one, as a searched place does.
    const glides = opts.animate !== false && isNear(map, bounds, room);
    map.fitBounds(bounds, { ...room, duration: glides ? FIT_DURATION_MS : 0 });
    return true;
  } catch (err) {
    console.warn("[atlasdraw] the map refused a camera fit", box, err);
    return false;
  }
}
