import { type Bounds } from "@atlasdraw/common";
import {
  isPointWithinBounds,
  pointFrom,
  pointRotateRads,
} from "@atlasdraw/math";

import type { GlobalPoint, Radians } from "@atlasdraw/math";

import { getCenterForBounds, getElementBounds } from "./bounds";

import type { ElementsMap, ExcalidrawElement } from "./types";

export const hitElementBoundingBox = (
  point: GlobalPoint,
  element: ExcalidrawElement,
  elementsMap: ElementsMap,
  tolerance = 0,
) => {
  const bounds = getElementBounds(element, elementsMap, true);
  return isPointInRotatedBounds(point, bounds, element.angle, tolerance);
};

export const isPointInRotatedBounds = (
  point: GlobalPoint,
  bounds: Bounds,
  angle: Radians,
  tolerance = 0,
) => {
  const adjustedPoint =
    angle === 0
      ? point
      : pointRotateRads(point, getCenterForBounds(bounds), -angle as Radians);

  return isPointWithinBounds(
    pointFrom(bounds[0] - tolerance, bounds[1] - tolerance),
    adjustedPoint,
    pointFrom(bounds[2] + tolerance, bounds[3] + tolerance),
  );
};
