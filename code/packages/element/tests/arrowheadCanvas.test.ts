// Atlasdraw addition. An arrow's box holds its line and not its heads, so on
// the arrow's own canvas a head lies in the padding. That was a number of canvas
// pixels, the same at every pixel ratio, and half as large for an arrow with
// only a start head: on a phone such a head was cut off flat.

import rough from "roughjs/bin/rough";

import { arrayToMap } from "@atlasdraw/common";
import { pointFrom } from "@atlasdraw/math";

import type { LocalPoint } from "@atlasdraw/math";

import type {
  RenderableElementsMap,
  StaticCanvasRenderConfig,
} from "@atlasdraw/excalidraw/scene/types";
import type { StaticCanvasAppState } from "@atlasdraw/excalidraw/types";

import { newArrowElement } from "../src/newElement";
import { renderElement } from "../src/renderElement";

import type { Arrowhead, NonDeletedSceneElementsMap } from "../src/types";

/** What vitest-canvas-mock records, and the DOM types do not know. */
type Recorded = {
  type: string;
  transform: [number, number, number, number, number, number];
  props: Record<string, any>;
};
const recorded = (canvas: HTMLCanvasElement, type: string) =>
  (canvas.getContext("2d") as unknown as { __getEvents(): Recorded[] })
    .__getEvents()
    .filter((event) => event.type === type);

const setPixelRatio = (ratio: number) =>
  vi.stubGlobal("devicePixelRatio", ratio);

afterEach(() => {
  vi.unstubAllGlobals();
});

const START = 50;

/** A level arrow, 100 of its own pixels long. */
const levelArrow = (
  startArrowhead: Arrowhead | null,
  endArrowhead: Arrowhead | null,
  unit = 1,
) =>
  newArrowElement({
    type: "arrow",
    x: START,
    y: START,
    width: 100 * unit,
    height: 0,
    points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(100 * unit, 0)],
    startArrowhead,
    endArrowhead,
    roughness: 0,
    strokeWidth: 4 * unit,
    customData: { atlas: { unit } },
  });

/** Draws the arrow on the screen; returns its own canvas and where that went. */
const draw = (arrow: ReturnType<typeof levelArrow>, zoom = 1) => {
  const elements = arrayToMap([arrow]) as unknown as RenderableElementsMap &
    NonDeletedSceneElementsMap;
  // A phone's screen: a shape larger than the canvas it goes on has none.
  const target = document.createElement("canvas");
  target.width = 1170;
  target.height = 2532;
  renderElement(
    arrow,
    elements,
    elements,
    rough.canvas(target),
    target.getContext("2d")!,
    {
      imageCache: new Map(),
      elementsPendingErasure: new Set(),
      pendingFlowchartNodes: null,
      theme: "light",
    } as unknown as StaticCanvasRenderConfig,
    {
      zoom: { value: zoom },
      scrollX: 0,
      scrollY: 0,
      theme: "light",
      frameRendering: {},
    } as unknown as StaticCanvasAppState,
  );
  const [drawn] = recorded(target, "drawImage");
  return { drawn, canvas: drawn.props.img as HTMLCanvasElement };
};

/** Each point that the pen goes to, in canvas pixels. */
const penPoints = (canvas: HTMLCanvasElement) =>
  recorded(canvas, "stroke")
    .flatMap((stroke) => stroke.props.path as Recorded[])
    .filter(({ props }) => typeof props.x === "number")
    .map(({ transform: [a, b, c, d, e, f], props: { x, y } }) => ({
      x: a * x + c * y + e,
      y: b * x + d * y + f,
    }));

describe.each([1, 2, 3, 4])("at %s device pixels per pixel", (ratio) => {
  it.each<[string, Arrowhead | null, Arrowhead | null, number]>([
    ["an end head", null, "arrow", 1],
    ["only a start head", "arrow", null, 1],
    ["a bar", null, "bar", 1],
    ["a circle", null, "circle", 1],
    ["only a start bar, on a zoomed-out map", "bar", null, 1024],
  ])("%s is whole", (_, startArrowhead, endArrowhead, unit) => {
    setPixelRatio(ratio);
    const { canvas } = draw(
      levelArrow(startArrowhead, endArrowhead, unit),
      1 / unit,
    );
    const points = penPoints(canvas);
    const halfStroke = 2 * ratio;
    // A head is wider than the line.
    expect(
      Math.max(...points.map(({ y }) => y)) -
        Math.min(...points.map(({ y }) => y)),
    ).toBeGreaterThan(halfStroke * 2);
    for (const { x, y } of points) {
      expect(x - halfStroke).toBeGreaterThanOrEqual(0);
      expect(y - halfStroke).toBeGreaterThanOrEqual(0);
      expect(x + halfStroke).toBeLessThanOrEqual(canvas.width);
      expect(y + halfStroke).toBeLessThanOrEqual(canvas.height);
    }
  });
});

it("a canvas made at another pixel ratio still starts at the arrow's start", () => {
  const arrow = levelArrow(null, "arrow");
  setPixelRatio(1);
  const before = draw(arrow);
  setPixelRatio(3);
  const { drawn, canvas } = draw(arrow);
  expect(canvas).toBe(before.canvas);

  // At zoom 1 the canvas is drawn at its own size.
  const [start] = penPoints(canvas);
  const [a, , , d, e, f] = drawn.transform;
  expect(a * (drawn.props.dx + start.x) + e).toBeCloseTo(START, 5);
  expect(d * (drawn.props.dy + start.y) + f).toBeCloseTo(START, 5);
});
