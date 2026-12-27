// Atlasdraw addition. A hollow arrowhead is filled with the canvas colour to
// hide the line behind it. The map is under the canvas, so that colour is
// always transparent here, and an exported head showed the line and the map.

import { COLOR_PALETTE } from "@atlasdraw/common";

import { newArrowElement } from "../src/newElement";
import { ShapeCache } from "../src/shape";

import type { Arrowhead } from "../src/types";

const exportedHeadFills = (head: Arrowhead, canvasBackgroundColor: string) => {
  const arrow = newArrowElement({
    type: "arrow",
    x: 0,
    y: 0,
    width: 180,
    height: 0,
    points: [
      [0, 0],
      [180, 0],
    ] as any,
    seed: 1,
    endArrowhead: head,
  });
  const [, ...heads] = ShapeCache.generateElementShape(arrow, {
    isExporting: true,
    canvasBackgroundColor,
    embedsValidationStatus: new Map(),
    theme: "light",
  }) as any[];
  return heads
    .filter(({ sets }) => sets.some((set: any) => set.type === "fillPath"))
    .map(({ options }) => options.fill);
};

describe("a hollow arrowhead in an export", () => {
  const hollowHeads: Arrowhead[] = [
    "triangle_outline",
    "circle_outline",
    "diamond_outline",
    "cardinality_zero_or_one",
    "cardinality_zero_or_many",
  ];

  it.each(hollowHeads)("%s: is white over the map, as on screen", (head) => {
    expect(exportedHeadFills(head, "transparent")).toEqual([
      COLOR_PALETTE.white,
    ]);
  });

  it.each(hollowHeads)("%s: keeps an opaque canvas colour", (head) => {
    expect(exportedHeadFills(head, "#ffc9c9")).toEqual(["#ffc9c9"]);
  });
});
