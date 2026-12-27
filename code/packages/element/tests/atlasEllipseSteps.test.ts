// Atlasdraw addition. roughjs makes an ellipse from more curve pieces the more
// scene units it is wide. A circle drawn at map zoom 1 is 2^21 times its pixel
// size in scene units, so it got tens of thousands of pieces that nobody sees.

import { newArrowElement, newElement } from "../src/newElement";
import { ShapeCache } from "../src/shape";

import type { Arrowhead } from "../src/types";

const ellipse = (
  unit: number,
  roughness = 0,
  solidFill = false,
  [width, height] = [150, 120],
) =>
  newElement({
    type: "ellipse",
    x: 0,
    y: 0,
    width: width * unit,
    height: height * unit,
    seed: 1,
    roughness,
    strokeWidth: 2 * unit,
    fillStyle: "solid",
    backgroundColor: solidFill ? "#ffc9c9" : "transparent",
    ...(unit !== 1 && { customData: { atlas: { unit } } }),
  });

const operations = (element: ReturnType<typeof ellipse>) =>
  [ShapeCache.generateElementShape(element as any, null)]
    .flat()
    .flatMap((drawable: any) => drawable.sets)
    .flatMap((set: any) => set.ops as { op: string; data: number[] }[]);

/** The largest distance from the true ellipse, in pixels at the drawn zoom. */
const outlineError = (unit: number, size: [number, number]) => {
  let from = [0, 0];
  let worst = 0;
  for (const { op, data } of operations(ellipse(unit, 0, false, size))) {
    if (op === "bcurveTo") {
      for (let t = 0; t <= 1; t += 0.1) {
        const at = (axis: 0 | 1) =>
          (1 - t) ** 3 * from[axis] +
          3 * (1 - t) ** 2 * t * data[axis] +
          3 * (1 - t) * t ** 2 * data[2 + axis] +
          t ** 3 * data[4 + axis];
        const radius = Math.hypot(
          at(0) / unit / (size[0] / 2) - 1,
          at(1) / unit / (size[1] / 2) - 1,
        );
        worst = Math.max(worst, (Math.abs(radius - 1) * size[0]) / 2);
      }
    }
    from = data.slice(-2);
  }
  return worst;
};

describe("the outline of an ellipse", () => {
  it.each([
    ["clean, no fill", 0, false],
    ["clean, solid fill", 0, true],
    ["hand-drawn, no fill", 1, false],
    ["hand-drawn, solid fill", 1, true],
    ["very rough, no fill", 2, false],
    ["very rough, solid fill", 2, true],
  ])("%s: costs the same on a world map as on a city map", (_, rough, fill) => {
    expect(operations(ellipse(2 ** 21, rough, fill))).toHaveLength(
      operations(ellipse(2 ** 10, rough, fill)).length,
    );
  });

  // The counts of roughjs itself, recorded before there was a limit.
  it.each([
    ["at street zoom", 1, 58],
    ["at city zoom", 256, 845],
  ])("%s: is drawn as upstream roughjs draws it", (_, unit, count) => {
    expect(operations(ellipse(unit))).toHaveLength(count);
  });

  // A reader zooms far into a map after it is drawn. An error of 0.06 px at
  // the drawn zoom is a visible step 6 levels further in; one of 0.0003 px
  // comes with a kink that cuts a hairline through the stroke in Firefox.
  it.each([
    [30, 24],
    [32, 26],
    [150, 120],
    [175, 140],
    [227, 182],
    [400, 90],
    [601, 480],
  ])("%i x %i px stays smooth when a reader zooms far in", (...size) => {
    expect(outlineError(2 ** 21, size)).toBeLessThan(0.00001);
  });
});

describe("the circle of an arrowhead", () => {
  const headOperations = (unit: number, head: Arrowhead, roughness = 1) => {
    const arrow = newArrowElement({
      type: "arrow",
      x: 0,
      y: 0,
      width: 180 * unit,
      height: 0,
      points: [
        [0, 0],
        [180 * unit, 0],
      ] as any,
      seed: 1,
      roughness,
      strokeWidth: 2 * unit,
      endArrowhead: head,
      ...(unit !== 1 && { customData: { atlas: { unit } } }),
    });
    const [, ...heads] = ShapeCache.generateElementShape(arrow, null) as any[];
    return heads.flatMap((drawable) =>
      drawable.sets.flatMap((set: any) => set.ops),
    );
  };

  it.each<Arrowhead>([
    "circle",
    "circle_outline",
    "cardinality_zero_or_one",
    "cardinality_zero_or_many",
  ])("%s: costs the same on a world map as on a city map", (head) => {
    for (const roughness of [0, 1]) {
      expect(headOperations(2 ** 20, head, roughness)).toHaveLength(
        headOperations(2 ** 10, head, roughness).length,
      );
    }
  });

  // The counts of roughjs itself, recorded before there was a limit.
  it.each([
    ["at street zoom", 1, 44],
    ["at city zoom", 256, 308],
  ])("%s: is drawn as upstream roughjs draws it", (_, unit, count) => {
    expect(headOperations(unit, "circle")).toHaveLength(count);
  });
});
