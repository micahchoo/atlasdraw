// SPDX-License-Identifier: MIT
//
// How far out a map can zoom. MapLibre stops when the world fills the
// screen, so on a phone held upright no one could ever see all of it. This
// limit stops when the whole world fits on the screen. An axis with more
// screen than world has the world in its middle; the other never shows
// beyond the world's edge.

import { LngLat, MercatorCoordinate } from "maplibre-gl";

import type { TransformConstrainFunction } from "maplibre-gl";

/** The width of the world at zoom 0, in pixels. */
const WORLD_SIZE = 512;
/** MapLibre's own nearest zoom, which this limit must also keep. */
const MAX_ZOOM = 22;

/** All land but the empty south of Antarctica: what a first look shows. */
export const ALL_LAND: [[number, number], [number, number]] = [
  [-180, -56],
  [180, 79],
];

/** For a map's `transformConstrain`. `size` is the map's, in CSS pixels. */
export function worldLimit(
  size: () => { width: number; height: number },
): TransformConstrainFunction {
  return (center, zoom) => {
    const { width, height } = size();
    const whole = Math.log2(Math.max(1, Math.min(width, height)) / WORLD_SIZE);
    const z = Math.min(Math.max(zoom, whole), MAX_ZOOM);
    const world = WORLD_SIZE * 2 ** z;
    const hold = (at: number, screen: number) => {
      const half = screen / 2 / world;
      return half >= 0.5 ? 0.5 : Math.min(Math.max(at, half), 1 - half);
    };
    const { x, y } = MercatorCoordinate.fromLngLat(center);
    const held = new MercatorCoordinate(hold(x, width), hold(y, height));
    return {
      // The same place, not a rounded copy of it: a camera inside the limit
      // must come back as it was given.
      center:
        held.x === x && held.y === y
          ? new LngLat(center.lng, center.lat)
          : held.toLngLat(),
      zoom: z,
    };
  };
}
