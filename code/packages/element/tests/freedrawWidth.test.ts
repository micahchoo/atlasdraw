import { pointFrom, type LocalPoint } from "@atlasdraw/math";

import { newFreeDrawElement } from "../src/newElement";
import { getFreedrawOutlinePoints } from "../src/shape";

/** How tall the ink of a horizontal pencil line is, half way along it. */
const inkWidth = (strokeWidth: number, pxPerPoint: number) => {
  const points = Array.from({ length: 60 }, (_, i) =>
    pointFrom<LocalPoint>(i * pxPerPoint, 0),
  );
  const outline = getFreedrawOutlinePoints(
    newFreeDrawElement({
      type: "freedraw",
      x: 0,
      y: 0,
      strokeWidth,
      simulatePressure: true,
      pressures: [],
      points,
    }),
  );
  const middle = 30 * pxPerPoint;
  const ys = outline
    .filter(([x]) => Math.abs(x - middle) < 10 * pxPerPoint)
    .map(([, y]) => y);
  return Math.max(...ys) - Math.min(...ys);
};

// An arrow's line is `strokeWidth` px thick. The pencil was 3 to 8 times
// that, and thicker the slower the hand (a walking route hid its street).
describe("a pencil line is as thick as an arrow of the same width", () => {
  it.each([1, 2, 4])("width %i, a slow hand and a fast one", (strokeWidth) => {
    expect(inkWidth(strokeWidth, 1)).toBeCloseTo(strokeWidth, 1);
    expect(inkWidth(strokeWidth, 12)).toBeCloseTo(strokeWidth, 1);
  });
});
