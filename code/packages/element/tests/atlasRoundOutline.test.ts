// Atlasdraw addition. A box drawn at map zoom 1 is 2^21 times its pixel size
// in scene units. roughjs (patched, code/.yarn/patches) must not walk its
// rounded outline one unit at a time when nothing uses the points.

import { pointFrom } from "@atlasdraw/math";
import { ROUNDNESS } from "@atlasdraw/common";

import type { LocalPoint } from "@atlasdraw/math";

import { newArrowElement, newElement } from "../src/newElement";
import { ShapeCache } from "../src/shape";

import type { ExcalidrawElement, FillStyle } from "../src/types";

const ZOOMED_OUT = 2 ** 20;

const box = (
  type: "rectangle" | "diamond",
  unit: number,
  fillStyle: FillStyle | null,
) =>
  newElement({
    type,
    x: 0,
    y: 0,
    width: 40 * unit,
    height: 24 * unit,
    roundness: { type: ROUNDNESS.PROPORTIONAL_RADIUS },
    seed: 1,
    roughness: 0,
    strokeWidth: 2 * unit,
    fillStyle: fillStyle ?? "solid",
    backgroundColor: fillStyle ? "#ffc9c9" : "transparent",
    ...(unit !== 1 && { customData: { atlas: { unit } } }),
  });

const elbowArrow = () =>
  newArrowElement({
    type: "arrow",
    elbowed: true,
    x: 0,
    y: 0,
    points: [
      pointFrom<LocalPoint>(0, 0),
      pointFrom<LocalPoint>(60, 0),
      pointFrom<LocalPoint>(60, 60),
    ],
    endArrowhead: null,
    seed: 1,
    roughness: 0,
    strokeWidth: 2,
  });

const drawn = (element: ExcalidrawElement) =>
  [ShapeCache.generateElementShape(element as any, null)]
    .flat()
    .flatMap((drawable: any) => drawable.sets)
    .map(
      ({ type, ops }: any) =>
        `${type}: ${ops
          .map(
            ({ op, data }: any) =>
              `${op[0]} ${data.map((n: number) => +n.toFixed(1)).join(" ")}`,
          )
          .join(", ")}`,
    );

/** How many lengths are computed to make the shape: a count, not a time. */
const lengthsComputed = (element: ExcalidrawElement) => {
  const pow = vi.spyOn(Math, "pow");
  try {
    ShapeCache.generateElementShape(element as any, null);
    return pow.mock.calls.length;
  } finally {
    pow.mockRestore();
  }
};

describe("the rounded outline of a shape", () => {
  it.each([
    ["box, no fill", (unit: number) => box("rectangle", unit, null)],
    ["box, solid fill", (unit: number) => box("rectangle", unit, "solid")],
    ["diamond, no fill", (unit: number) => box("diamond", unit, null)],
  ])("%s: costs the same on a world map as at pixel size", (_, make) => {
    expect(lengthsComputed(make(ZOOMED_OUT))).toBe(lengthsComputed(make(1)));
  });

  it.each([
    ["box, no fill", () => box("rectangle", 1, null)],
    ["box, solid fill", () => box("rectangle", 1, "solid")],
    ["box, pattern fill", () => box("rectangle", 1, "hachure")],
    ["diamond, solid fill", () => box("diamond", 1, "solid")],
    ["elbow arrow", elbowArrow],
  ])("%s: is drawn as upstream roughjs draws it", (_, make) => {
    expect(drawn(make())).toMatchSnapshot();
  });
});
