// Atlasdraw addition. A labelled arrow drew nothing when zoomed in: the canvas
// that cut the label's gap was a square with no size limit, and past the
// browser's limit a canvas stays blank. An export had the same fault at a low
// zoom: the file had the label and no arrow.

import rough from "roughjs/bin/rough";

import { arrayToMap } from "@atlasdraw/common";
import { pointFrom, pointRotateRads } from "@atlasdraw/math";

import type { Mock } from "vitest";

import type { LocalPoint, Radians } from "@atlasdraw/math";

import type {
  RenderableElementsMap,
  StaticCanvasRenderConfig,
} from "@atlasdraw/excalidraw/scene/types";
import type { StaticCanvasAppState } from "@atlasdraw/excalidraw/types";

import { newArrowElement, newTextElement } from "../src/newElement";
import { renderElement } from "../src/renderElement";

import type { NonDeletedSceneElementsMap } from "../src/types";

/** Mobile Safari's canvas area limit, the lowest of the browsers'. */
const AREA_LIMIT = 16777216;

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

const apply = (
  [a, b, c, d, e, f]: Recorded["transform"],
  x: number,
  y: number,
) => [a * x + c * y + e, b * x + d * y + f] as const;

const labelledArrow = () => {
  // The label sits on the bend, away from the middle the arrow turns around, so
  // that a gap turned the wrong way misses it.
  const bend = pointFrom<LocalPoint>(400, 200);
  const angle = 0.5 as Radians;
  const arrow = {
    ...newArrowElement({
      type: "arrow",
      x: 0,
      y: 0,
      width: 500,
      height: 200,
      angle,
      points: [
        pointFrom<LocalPoint>(0, 0),
        bend,
        pointFrom<LocalPoint>(500, 0),
      ],
      endArrowhead: "arrow",
    }),
    boundElements: [{ id: "label", type: "text" as const }],
  };
  const label = {
    ...newTextElement({ text: "Meet here", x: 0, y: 0 }),
    id: "label",
    containerId: arrow.id,
  };
  const elementsMap = arrayToMap([
    arrow,
    label,
  ]) as unknown as RenderableElementsMap & NonDeletedSceneElementsMap;
  return { arrow, elementsMap, bend, angle };
};

it("a zoomed-in labelled arrow stays within the canvas limit, its gap on the label", () => {
  const { arrow, elementsMap, bend, angle } = labelledArrow();
  const target = document.createElement("canvas");
  const drawImage = vi.spyOn(
    target.getContext("2d")!,
    "drawImage",
  ) as unknown as Mock<(image: unknown, ...box: number[]) => void>;
  const createElement = vi.spyOn(document, "createElement");
  renderElement(
    arrow,
    elementsMap,
    elementsMap,
    rough.canvas(target),
    target.getContext("2d")!,
    {
      imageCache: new Map(),
      elementsPendingErasure: new Set(),
      pendingFlowchartNodes: null,
      theme: "light",
    } as unknown as StaticCanvasRenderConfig,
    {
      zoom: { value: 30 },
      scrollX: 0,
      scrollY: 0,
      theme: "light",
      frameRendering: {},
    } as unknown as StaticCanvasAppState,
  );
  const canvases = createElement.mock.results
    .map(({ value }) => value)
    .filter((node) => node instanceof HTMLCanvasElement);
  createElement.mockRestore();

  expect(canvases.length).toBeGreaterThan(0);
  for (const { width, height } of canvases) {
    expect(width * height).toBeLessThanOrEqual(AREA_LIMIT);
  }

  // Follow the middle of the gap from the arrow's canvas to the screen.
  const [drawn] = recorded(target, "drawImage");
  const source: HTMLCanvasElement = drawn.props.img;
  const [gap] = recorded(source, "clearRect");
  const [gapX, gapY] = apply(
    gap.transform,
    gap.props.x + gap.props.width / 2,
    gap.props.y + gap.props.height / 2,
  );
  // The record of drawImage(image, dx, dy, dWidth, dHeight) loses the last two.
  const [, dx, dy, dWidth, dHeight] = drawImage.mock.calls[0];
  const [screenX, screenY] = apply(
    drawn.transform,
    dx + (gapX / source.width) * dWidth,
    dy + (gapY / source.height) * dHeight,
  );
  const [labelX, labelY] = pointRotateRads(
    bend,
    pointFrom<LocalPoint>(250, 100),
    angle,
  );
  expect(screenX).toBeCloseTo(labelX, 0);
  expect(screenY).toBeCloseTo(labelY, 0);
});

it("an exported labelled arrow is drawn straight into the file, its gap on the label", () => {
  const { arrow, elementsMap, bend, angle } = labelledArrow();
  const target = document.createElement("canvas");
  const createElement = vi.spyOn(document, "createElement");
  renderElement(
    arrow,
    elementsMap,
    elementsMap,
    rough.canvas(target),
    target.getContext("2d")!,
    {
      isExporting: true,
      imageCache: new Map(),
      elementsPendingErasure: new Set(),
      pendingFlowchartNodes: null,
      theme: "light",
    } as unknown as StaticCanvasRenderConfig,
    {
      zoom: { value: 1 },
      exportScale: 2,
      scrollX: 0,
      scrollY: 0,
      theme: "light",
      frameRendering: {},
    } as unknown as StaticCanvasAppState,
  );
  const canvases = createElement.mock.results
    .map(({ value }) => value)
    .filter((node) => node instanceof HTMLCanvasElement);
  createElement.mockRestore();

  expect(canvases).toEqual([]);
  expect(recorded(target, "stroke").length).toBeGreaterThan(0);

  // Even-odd: what is in both boxes is not drawn.
  const [clip] = recorded(target, "clip");
  expect(clip.props.fillRule).toBe("evenodd");
  const [around, gap] = (clip.props.path as Recorded[])
    .filter(({ type }) => type === "rect")
    .map(({ transform, props: { x, y, width, height } }) => {
      const [left, top] = apply(transform, x, y);
      const [right, bottom] = apply(transform, x + width, y + height);
      return { left, top, right, bottom };
    });

  const middle = pointFrom<LocalPoint>(250, 100);
  const [labelX, labelY] = pointRotateRads(bend, middle, angle);
  expect((gap.left + gap.right) / 2).toBeCloseTo(labelX, 0);
  expect((gap.top + gap.bottom) / 2).toBeCloseTo(labelY, 0);
  for (const point of arrow.points) {
    const [x, y] = pointRotateRads(point, middle, angle);
    expect(x).toBeGreaterThan(around.left);
    expect(x).toBeLessThan(around.right);
    expect(y).toBeGreaterThan(around.top);
    expect(y).toBeLessThan(around.bottom);
  }
});
