import { pointFrom } from "@atlasdraw/math";

import type { LocalPoint } from "@atlasdraw/math";

import { mutateElement, setElbowArrowRouter } from "../src/mutateElement";
import { newArrowElement } from "../src/newElement";

import type { FractionalIndex } from "../src/types";

// No editor is imported here, so no router is set: this is the viewer's case.
const elbowArrow = () =>
  newArrowElement({
    type: "arrow",
    elbowed: true,
    x: 0,
    y: 0,
    points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(50, 0)],
  });

const moved = [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(90, 40)];

describe("an elbow arrow without the editor", () => {
  it("takes an update that does not move it", () => {
    const arrow = elbowArrow();
    mutateElement(arrow, new Map(), { index: "a1" as FractionalIndex });
    expect(arrow.index).toBe("a1");
  });

  it("refuses new points instead of drawing a wrong route", () => {
    const arrow = elbowArrow();
    expect(() => mutateElement(arrow, new Map(), { points: moved })).toThrow(
      "No elbow arrow router",
    );
    expect(arrow.points[1]).toEqual([50, 0]);
  });

  it("takes its points from the router that the editor sets", () => {
    const route = [moved[0], pointFrom<LocalPoint>(90, 0), moved[1]];
    setElbowArrowRouter(() => ({ points: route }));
    const arrow = elbowArrow();
    mutateElement(arrow, new Map(), { points: moved });
    expect(arrow.points).toEqual(route);
  });
});
