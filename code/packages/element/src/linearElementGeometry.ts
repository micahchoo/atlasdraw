import {
  pointCenter,
  pointFrom,
  pointRotateRads,
  type GlobalPoint,
  type LocalPoint,
  pointDistance,
  curveLength,
  curvePointAtLength,
} from "@atlasdraw/math";
import { getCurvePathOps } from "@atlasdraw/utils/shape";
import { invariant } from "@atlasdraw/common";
import type { Radians } from "@atlasdraw/math";
import type {
  InteractiveCanvasAppState,
  Zoom,
} from "@atlasdraw/excalidraw/types";
import type { Bounds } from "@atlasdraw/common";
import {
  getElementAbsoluteCoords,
  getMinMaxXYFromCurvePathOps,
} from "./bounds";
import { mutateElement } from "./mutateElement";
import { getBoundTextElement } from "./textElement";
import { isElbowArrow } from "./typeChecks";
import { ShapeCache } from "./shape";
import { deconstructLinearOrFreeDrawElement } from "./utils";
import type {
  NonDeleted,
  ExcalidrawLinearElement,
  ExcalidrawTextElementWithContainer,
  ElementsMap,
} from "./types";

// What a painter needs of a linear element. `LinearElementEditor` keeps the same
// functions as statics; it must not be imported here, or the viewer downloads it.

export const POINT_HANDLE_SIZE = 10;

export function getEditorMidPoints(
  element: NonDeleted<ExcalidrawLinearElement>,
  elementsMap: ElementsMap,
  appState: InteractiveCanvasAppState,
): (GlobalPoint | null)[] {
  const boundText = getBoundTextElement(element, elementsMap);

  // Since its not needed outside editor unless 2 pointer lines or bound text
  if (
    !isElbowArrow(element) &&
    !appState.selectedLinearElement?.isEditing &&
    element.points.length > 2 &&
    !boundText
  ) {
    return [];
  }

  const points = getPointsGlobalCoordinates(element, elementsMap);

  let index = 0;
  const midpoints: (GlobalPoint | null)[] = [];
  while (index < points.length - 1) {
    if (
      isSegmentTooShort(
        element,
        element.points[index],
        element.points[index + 1],
        index,
        appState.zoom,
        elementsMap,
      )
    ) {
      midpoints.push(null);
      index++;
      continue;
    }
    const segmentMidPoint = getSegmentMidPoint(element, index + 1, elementsMap);
    midpoints.push(segmentMidPoint);
    index++;
  }

  return midpoints;
}

export function isSegmentTooShort<P extends GlobalPoint | LocalPoint>(
  element: NonDeleted<ExcalidrawLinearElement>,
  startPoint: P,
  endPoint: P,
  index: number,
  zoom: Zoom,
  elementsMap: ElementsMap,
) {
  if (isElbowArrow(element)) {
    if (index >= 0 && index < element.points.length) {
      return (
        pointDistance(startPoint, endPoint) * zoom.value < POINT_HANDLE_SIZE / 2
      );
    }

    return false;
  }

  let distance = pointDistance(startPoint, endPoint);
  if (element.points.length > 2 && element.roundness) {
    const [lines, curves] = deconstructLinearOrFreeDrawElement(
      element,
      elementsMap,
    );

    invariant(
      lines.length === 0 && curves.length > 0,
      "Only linears built out of curves are supported",
    );
    invariant(
      lines.length + curves.length >= index,
      "Invalid segment index while calculating mid point",
    );

    distance = curveLength<GlobalPoint>(curves[index]);
  }

  return distance * zoom.value < POINT_HANDLE_SIZE * 4;
}

export function getSegmentMidPoint(
  element: NonDeleted<ExcalidrawLinearElement>,
  index: number,
  elementsMap: ElementsMap,
): GlobalPoint {
  if (isElbowArrow(element)) {
    invariant(
      element.points.length >= index,
      "Invalid segment index while calculating elbow arrow mid point",
    );

    const p = pointCenter(element.points[index - 1], element.points[index]);

    return pointFrom<GlobalPoint>(element.x + p[0], element.y + p[1]);
  }

  const [lines, curves] = deconstructLinearOrFreeDrawElement(
    element,
    elementsMap,
  );

  invariant(
    (lines.length === 0 && curves.length > 0) ||
      (lines.length > 0 && curves.length === 0),
    "Only linears built out of either segments or curves are supported",
  );
  invariant(
    lines.length + curves.length >= index,
    "Invalid segment index while calculating mid point",
  );

  if (lines.length) {
    const segment = lines[index - 1];
    return pointCenter(segment[0], segment[1]);
  }

  if (curves.length) {
    const segment = curves[index - 1];
    return curvePointAtLength(segment, 0.5);
  }

  invariant(false, "Invalid segment type while calculating mid point");
}

export function getPointGlobalCoordinates(
  element: NonDeleted<ExcalidrawLinearElement>,
  p: LocalPoint,
  elementsMap: ElementsMap,
): GlobalPoint {
  const [x1, y1, x2, y2] = getElementAbsoluteCoords(element, elementsMap);
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;

  const { x, y } = element;
  return pointRotateRads(
    pointFrom(x + p[0], y + p[1]),
    pointFrom(cx, cy),
    element.angle,
  );
}

export function getPointsGlobalCoordinates(
  element: NonDeleted<ExcalidrawLinearElement>,
  elementsMap: ElementsMap,
): GlobalPoint[] {
  const [x1, y1, x2, y2] = getElementAbsoluteCoords(element, elementsMap);
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;
  return element.points.map((p) => {
    const { x, y } = element;
    return pointRotateRads(
      pointFrom(x + p[0], y + p[1]),
      pointFrom(cx, cy),
      element.angle,
    );
  });
}

export function getPointAtIndexGlobalCoordinates(
  element: NonDeleted<ExcalidrawLinearElement>,
  indexMaybeFromEnd: number, // -1 for last element
  elementsMap: ElementsMap,
): GlobalPoint {
  const index =
    indexMaybeFromEnd < 0
      ? element.points.length + indexMaybeFromEnd
      : indexMaybeFromEnd;
  const [, , , , cx, cy] = getElementAbsoluteCoords(element, elementsMap);
  const center = pointFrom<GlobalPoint>(cx, cy);
  const p = element.points[index];
  const { x, y } = element;

  return p
    ? pointRotateRads(
        pointFrom<GlobalPoint>(x + p[0], y + p[1]),
        center,
        element.angle,
      )
    : pointRotateRads(pointFrom<GlobalPoint>(x, y), center, element.angle);
}

export function linearBoundTextPosition(
  element: ExcalidrawLinearElement,
  boundTextElement: ExcalidrawTextElementWithContainer,
  elementsMap: ElementsMap,
): { x: number; y: number } {
  const points = getPointsGlobalCoordinates(element, elementsMap);
  if (points.length < 2) {
    mutateElement(boundTextElement, elementsMap, { isDeleted: true });
  }
  let x = 0;
  let y = 0;
  if (element.points.length % 2 === 1) {
    const index = Math.floor(element.points.length / 2);
    const midPoint = getPointGlobalCoordinates(
      element,
      element.points[index],
      elementsMap,
    );
    x = midPoint[0] - boundTextElement.width / 2;
    y = midPoint[1] - boundTextElement.height / 2;
  } else {
    const index = element.points.length / 2 - 1;
    const midSegmentMidpoint = getSegmentMidPoint(
      element,
      index + 1,
      elementsMap,
    );

    x = midSegmentMidpoint[0] - boundTextElement.width / 2;
    y = midSegmentMidpoint[1] - boundTextElement.height / 2;
  }
  return { x, y };
}

export function getMinMaxXYWithBoundText(
  element: ExcalidrawLinearElement,
  elementsMap: ElementsMap,
  elementBounds: Bounds,
  boundTextElement: ExcalidrawTextElementWithContainer,
): [number, number, number, number, number, number] {
  let [x1, y1, x2, y2] = elementBounds;
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;
  const { x: boundTextX1, y: boundTextY1 } = linearBoundTextPosition(
    element,
    boundTextElement,
    elementsMap,
  );
  const boundTextX2 = boundTextX1 + boundTextElement.width;
  const boundTextY2 = boundTextY1 + boundTextElement.height;
  const centerPoint = pointFrom(cx, cy);

  const topLeftRotatedPoint = pointRotateRads(
    pointFrom(x1, y1),
    centerPoint,
    element.angle,
  );
  const topRightRotatedPoint = pointRotateRads(
    pointFrom(x2, y1),
    centerPoint,
    element.angle,
  );

  const counterRotateBoundTextTopLeft = pointRotateRads(
    pointFrom(boundTextX1, boundTextY1),
    centerPoint,
    -element.angle as Radians,
  );
  const counterRotateBoundTextTopRight = pointRotateRads(
    pointFrom(boundTextX2, boundTextY1),
    centerPoint,
    -element.angle as Radians,
  );
  const counterRotateBoundTextBottomLeft = pointRotateRads(
    pointFrom(boundTextX1, boundTextY2),
    centerPoint,
    -element.angle as Radians,
  );
  const counterRotateBoundTextBottomRight = pointRotateRads(
    pointFrom(boundTextX2, boundTextY2),
    centerPoint,
    -element.angle as Radians,
  );

  if (
    topLeftRotatedPoint[0] < topRightRotatedPoint[0] &&
    topLeftRotatedPoint[1] >= topRightRotatedPoint[1]
  ) {
    x1 = Math.min(x1, counterRotateBoundTextBottomLeft[0]);
    x2 = Math.max(
      x2,
      Math.max(
        counterRotateBoundTextTopRight[0],
        counterRotateBoundTextBottomRight[0],
      ),
    );
    y1 = Math.min(y1, counterRotateBoundTextTopLeft[1]);

    y2 = Math.max(y2, counterRotateBoundTextBottomRight[1]);
  } else if (
    topLeftRotatedPoint[0] >= topRightRotatedPoint[0] &&
    topLeftRotatedPoint[1] > topRightRotatedPoint[1]
  ) {
    x1 = Math.min(x1, counterRotateBoundTextBottomRight[0]);
    x2 = Math.max(
      x2,
      Math.max(
        counterRotateBoundTextTopLeft[0],
        counterRotateBoundTextTopRight[0],
      ),
    );
    y1 = Math.min(y1, counterRotateBoundTextBottomLeft[1]);

    y2 = Math.max(y2, counterRotateBoundTextTopRight[1]);
  } else if (topLeftRotatedPoint[0] >= topRightRotatedPoint[0]) {
    x1 = Math.min(x1, counterRotateBoundTextTopRight[0]);
    x2 = Math.max(x2, counterRotateBoundTextBottomLeft[0]);
    y1 = Math.min(y1, counterRotateBoundTextBottomRight[1]);

    y2 = Math.max(y2, counterRotateBoundTextTopLeft[1]);
  } else if (topLeftRotatedPoint[1] <= topRightRotatedPoint[1]) {
    x1 = Math.min(
      x1,
      Math.min(
        counterRotateBoundTextTopRight[0],
        counterRotateBoundTextTopLeft[0],
      ),
    );

    x2 = Math.max(x2, counterRotateBoundTextBottomRight[0]);
    y1 = Math.min(y1, counterRotateBoundTextTopRight[1]);
    y2 = Math.max(y2, counterRotateBoundTextBottomLeft[1]);
  }

  return [x1, y1, x2, y2, cx, cy];
}

export function linearElementAbsoluteCoords(
  element: ExcalidrawLinearElement,
  elementsMap: ElementsMap,
  includeBoundText: boolean = false,
): [number, number, number, number, number, number] {
  const shape = ShapeCache.generateElementShape(element, null);

  // first element is always the curve
  const ops = getCurvePathOps(shape[0]);

  const [minX, minY, maxX, maxY] = getMinMaxXYFromCurvePathOps(ops);
  const x1 = minX + element.x;
  const y1 = minY + element.y;
  const x2 = maxX + element.x;
  const y2 = maxY + element.y;
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;

  const boundTextElement =
    includeBoundText && getBoundTextElement(element, elementsMap);
  if (boundTextElement) {
    return getMinMaxXYWithBoundText(
      element,
      elementsMap,
      [x1, y1, x2, y2],
      boundTextElement,
    );
  }

  return [x1, y1, x2, y2, cx, cy];
}
