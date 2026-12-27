// Atlasdraw addition (docs/architecture/adr/0015-world-coordinates-gate.md). An
// element's pixel-sized details — its arrowheads, dashes, rough jitter and
// adaptive corner radius — are drawn in its pixel unit,
// `customData.atlas.unit`. Without it they are upstream's.

import { pointFrom } from "@atlasdraw/math";
import { ROUNDNESS } from "@atlasdraw/common";

import type { LocalPoint } from "@atlasdraw/math";

import { editorUnit, styleUnit } from "../src/atlasStyleUnit";
import { getBindingGap, maxBindingDistance_simple } from "../src/binding";
import { computeContainerDimensionForBoundText } from "../src/textElement";
import { getArrowheadPoints } from "../src/bounds";
import {
  newArrowElement,
  newElement,
  newFreeDrawElement,
  newLinearElement,
} from "../src/newElement";
import {
  ShapeCache,
  generateLinearCollisionShape,
  generateRoughOptions,
  toggleLinePolygonState,
} from "../src/shape";
import { getCornerRadius } from "../src/utils";
import { getCanvasPadding } from "../src/renderElement";

import type {
  ElementsMap,
  ExcalidrawElement,
  ExcalidrawLinearElement,
} from "../src/types";

const UNIT = 1024;

const withUnit = (unit?: number) =>
  unit === undefined ? {} : { customData: { atlas: { unit } } };

/** A straight arrow along x, `length` long, drawn at `unit`. */
const arrow = (length: number, unit?: number) =>
  newArrowElement({
    type: "arrow",
    x: 0,
    y: 0,
    points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(length, 0)],
    endArrowhead: "arrow",
    roughness: 0,
    strokeWidth: 2 * (unit ?? 1),
    ...withUnit(unit),
  }) as ExcalidrawLinearElement;

/** Length of the arrowhead's first barb. */
const headLength = (el: ExcalidrawLinearElement): number => {
  const shape = ShapeCache.generateElementShape(el, null);
  const pts = getArrowheadPoints(
    el,
    Array.isArray(shape) ? shape : [shape],
    "end",
    "arrow",
  );
  if (!pts) {
    throw new Error("no arrowhead");
  }
  const [x2, y2, x3, y3] = pts as number[];
  return Math.hypot(x3 - x2, y3 - y2);
};

describe("styleUnit", () => {
  it("is 1 without the field, and for a value that is not a positive number", () => {
    expect(styleUnit(newElement({ type: "rectangle", x: 0, y: 0 }))).toBe(1);
    for (const unit of [0, -2, NaN, "4"]) {
      expect(
        styleUnit(
          newElement({
            type: "rectangle",
            x: 0,
            y: 0,
            customData: { atlas: { unit } },
          }),
        ),
      ).toBe(1);
    }
  });

  it("reads customData.atlas.unit", () => {
    expect(
      styleUnit(newElement({ type: "rectangle", x: 0, y: 0, ...withUnit(8) })),
    ).toBe(8);
  });
});

describe("details drawn in the element's pixel unit", () => {
  it("an arrowhead scales with the unit", () => {
    const plain = headLength(arrow(400));
    const scaled = headLength(arrow(400 * UNIT, UNIT));
    expect(scaled / plain).toBeCloseTo(UNIT, 6);
  });

  it("a dash pattern scales with the unit", () => {
    const dashed = (unit?: number) =>
      generateRoughOptions(
        newElement({
          type: "rectangle",
          x: 0,
          y: 0,
          strokeStyle: "dashed",
          strokeWidth: 2 * (unit ?? 1),
          ...withUnit(unit),
        }),
      ).strokeLineDash!;
    expect(dashed()).toEqual([8, 10]);
    expect(dashed(UNIT)).toEqual([8 * UNIT, 10 * UNIT]);
  });

  it("rough jitter scales with the unit, and is upstream's without it", () => {
    const opts = (unit?: number) =>
      generateRoughOptions(
        newElement({ type: "rectangle", x: 0, y: 0, ...withUnit(unit) }),
      );
    expect(opts().maxRandomnessOffset).toBeUndefined();
    expect(opts().bowing).toBeUndefined();
    expect(opts(UNIT).maxRandomnessOffset).toBe(2 * UNIT);
    // roughjs bows a line by offset × length × bowing / 200.
    expect(opts(UNIT).bowing).toBe(1 / UNIT);
  });

  it("the adaptive corner radius scales with the unit", () => {
    const rounded = (unit?: number) =>
      newElement({
        type: "rectangle",
        x: 0,
        y: 0,
        roundness: { type: ROUNDNESS.ADAPTIVE_RADIUS },
        ...withUnit(unit),
      });
    expect(getCornerRadius(1e9, rounded())).toBe(32);
    expect(getCornerRadius(1e9, rounded(UNIT))).toBe(32 * UNIT);
  });

  it("an elbow arrow's round corners scale with the unit, drawn and hit", () => {
    const outlines = (unit?: number) => {
      const u = unit ?? 1;
      const elbow = {
        ...newArrowElement({
          type: "arrow",
          x: 0,
          y: 0,
          elbowed: true,
          points: [
            [0, 0],
            [45, 0],
            [45, 70],
            [90, 70],
          ].map(([x, y]) => pointFrom<LocalPoint>(x * u, y * u)),
          endArrowhead: null,
          roughness: 0,
          strokeWidth: 2 * u,
          ...withUnit(unit),
        }),
        seed: 1,
        width: 90 * u,
        height: 70 * u,
      } as ExcalidrawLinearElement;
      const [line] = [ShapeCache.generateElementShape(elbow, null)].flat();
      const inPixels = (ops: { data: number[] }[]) =>
        ops.map(({ data }) => data.map((n) => n / u));
      return {
        drawn: inPixels(line!.sets.flatMap(({ ops }) => ops)),
        hit: inPixels(
          generateLinearCollisionShape(elbow, new Map() as ElementsMap),
        ),
      };
    };
    const plain = outlines();
    // The first corner starts 16 px before the bend at (45, 0).
    expect(plain.hit[1].slice(-2)).toEqual([29, 0]);
    expect(outlines(UNIT)).toEqual(plain);
  });
});

describe("a pattern fill is drawn in the element's pixel unit", () => {
  const FILLED = [
    "rectangle",
    "diamond",
    "ellipse",
    "line",
    "freedraw",
  ] as const;
  const PATTERNS = ["hachure", "cross-hatch", "zigzag"] as const;
  // roughjs draws about a third of the seeds in another way, so one seed can
  // hide a fault.
  const SEEDS = [1, 2, 3, 4].map((n) => n * 7919 * 31337);

  /** A 300 × 200 px closed shape with a background, drawn at `unit`. */
  const filled = (
    type: (typeof FILLED)[number],
    unit: number | undefined,
    props: Partial<ExcalidrawElement>,
  ) => {
    const u = unit ?? 1;
    const base = {
      x: 0,
      y: 0,
      backgroundColor: "#ffc9c9",
      strokeWidth: 2 * u,
      strokeStyle: "dashed" as const,
      ...withUnit(unit),
    };
    const points = [
      [0, 0],
      [300, 0],
      [300, 200],
      [0, 200],
      [0, 0],
    ].map(([x, y]) => pointFrom<LocalPoint>(x * u, y * u));
    const element =
      type === "line"
        ? { ...newLinearElement({ type, ...base }), points }
        : type === "freedraw"
        ? newFreeDrawElement({ type, simulatePressure: true, points, ...base })
        : newElement({ type, ...base });
    return { ...element, width: 300 * u, height: 200 * u, ...props };
  };

  /** What the rough shape of `element` draws: its fill, outline and pens. */
  const drawn = (element: ReturnType<typeof filled>) => {
    const shape = ShapeCache.generateElementShape(
      element as ExcalidrawLinearElement,
      null,
    );
    const { sets, options } = Array.isArray(shape) ? shape[0] : shape;
    return {
      fill: sets
        .filter((set) => set.type === "fillSketch")
        .flatMap((set) => set.ops.flatMap((op) => op.data)),
      outline: sets.filter((set) => set.type === "path"),
      pens: [options.strokeWidth, options.fillWeight, options.strokeLineDash],
    };
  };

  it.each(FILLED.flatMap((type) => PATTERNS.map((p) => [type, p] as const)))(
    "%s, %s: upstream's lines, scaled, inside the same outline",
    (type, fillStyle) => {
      // A whole map zoom, and one that a wheel stops at.
      for (const unit of [2 ** 10, 2 ** 10.63]) {
        for (const seed of SEEDS) {
          const plain = drawn(filled(type, undefined, { seed, fillStyle }));
          const scaled = drawn(filled(type, unit, { seed, fillStyle }));
          expect(plain.fill.length).toBeGreaterThan(0);
          expect(scaled.fill.length).toBe(plain.fill.length);
          const furthest = Math.max(
            ...scaled.fill.map((n, i) => Math.abs(n / unit - plain.fill[i])),
          );
          expect(furthest).toBeLessThan(1e-6);

          const solid = drawn(filled(type, unit, { seed, fillStyle: "solid" }));
          expect(scaled.outline).toEqual(solid.outline);
          expect(scaled.pens).toEqual(solid.pens);
        }
      }
    },
  );

  it("keeps its lines when the stroke is picked at another zoom", () => {
    const lines = (unit: number | undefined, strokeWidth: number) =>
      SEEDS.map(
        (seed) =>
          drawn(
            filled("rectangle", unit, {
              seed,
              strokeWidth,
              roughness: 0,
              fillStyle: "hachure",
            }),
          ).fill.length,
      );
    // Drawn at one zoom, then given the 2 px stroke a third of a level out.
    const wide = lines(UNIT, 2 * UNIT * 2 ** 0.37);
    const [thin, thick] = [lines(undefined, 2), lines(undefined, 4)];
    wide.forEach((count, i) => {
      expect(count).toBeLessThan(thin[i]);
      expect(count).toBeGreaterThan(thick[i]);
    });
  });

  it.each([1, 2, 2.5, 3, 5])(
    "its lines end at the outline when the stroke is picked %s levels in",
    (levels) => {
      const pixel = UNIT / 2 ** levels;
      for (const seed of SEEDS) {
        const { fill } = drawn(
          filled("rectangle", UNIT, {
            seed,
            strokeWidth: 2 * pixel,
            roughness: 0,
            fillStyle: "hachure",
          }),
        );
        const xs = fill.filter((_, i) => i % 2 === 0);
        const ys = fill.filter((_, i) => i % 2 === 1);
        const miss = Math.max(
          Math.abs(Math.min(...xs)),
          Math.abs(Math.min(...ys)),
          Math.abs(Math.max(...xs) - 300 * UNIT),
          Math.abs(Math.max(...ys) - 200 * UNIT),
        );
        expect(fill.length).toBeGreaterThan(0);
        expect(miss / pixel).toBeLessThan(1);
      }
    },
  );
});

describe("distances in the element's and the editor's unit", () => {
  const view = (zoom: number, screenSizedStyles: boolean) => ({
    zoom: { value: zoom },
    screenSizedStyles,
  });

  it("the editor's unit is one pixel at its zoom, or 1 upstream", () => {
    expect(editorUnit(view(1 / UNIT, true))).toBe(UNIT);
    expect(editorUnit(view(1 / UNIT, false))).toBe(1);
  });

  it("the binding reach is upstream's at zoom 1, in the editor's unit", () => {
    const atZoom1 = maxBindingDistance_simple(view(1, false));
    expect(maxBindingDistance_simple(view(1 / UNIT, true))).toBe(
      atZoom1 * UNIT,
    );
    // Upstream's zoom rule is kept without the prop.
    expect(maxBindingDistance_simple(view(0.25, false))).toBe(30);
  });

  it("the binding gap is in the arrow's unit; the target's stroke adds", () => {
    const target = newElement({
      type: "rectangle",
      x: 0,
      y: 0,
      strokeWidth: 2 * UNIT,
    }) as Parameters<typeof getBindingGap>[0];
    const plain = getBindingGap(
      { ...target, strokeWidth: 2 },
      {
        elbowed: false,
      },
    );
    expect(getBindingGap(target, { elbowed: false, ...withUnit(UNIT) })).toBe(
      plain * UNIT,
    );
  });

  it("a line's ends 10 px apart merge when it becomes a polygon", () => {
    const pointsAfter = (unit?: number) => {
      const u = unit ?? 1;
      const line = newLinearElement({
        type: "line",
        x: 0,
        y: 0,
        ...withUnit(unit),
      }) as unknown as Parameters<typeof toggleLinePolygonState>[0];
      const points = [
        [0, 0],
        [100 * u, 0],
        [100 * u, 100 * u],
        [10 * u, 0],
      ].map(([x, y]) => pointFrom<LocalPoint>(x, y));
      return toggleLinePolygonState({ ...line, points }, true)!.points.length;
    };
    expect(pointsAfter()).toBe(4);
    expect(pointsAfter(UNIT)).toBe(4);
  });

  it("bound-text padding is in the container's unit", () => {
    expect(
      computeContainerDimensionForBoundText(100 * UNIT, "rectangle", UNIT),
    ).toBe(computeContainerDimensionForBoundText(100, "rectangle") * UNIT);
  });

  it("cache padding covers a stroke widened at another zoom", () => {
    // Drawn at map zoom 16 (unit 64), then given the 4 px stroke at map
    // zoom 10: 4 * 4096 scene units, far more than 20 of its own pixels.
    const rect = newElement({
      type: "rectangle",
      x: 0,
      y: 0,
      strokeWidth: 4 * 4096,
      ...withUnit(64),
    });
    expect(getCanvasPadding(rect)).toBeGreaterThanOrEqual(rect.strokeWidth);
  });

  it("cache padding is upstream's for upstream's strokes", () => {
    for (const strokeWidth of [1, 2, 4]) {
      const rect = newElement({ type: "rectangle", x: 0, y: 0, strokeWidth });
      expect(getCanvasPadding(rect)).toBe(20);
      expect(
        getCanvasPadding({
          ...rect,
          strokeWidth: strokeWidth * UNIT,
          ...withUnit(UNIT),
        }),
      ).toBe(20 * UNIT);
    }
  });
});
