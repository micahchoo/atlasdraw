// Atlasdraw addition. Zoomed in on a map, one shape is many screens wide. Its
// own bitmap took up to 64 MB, most of it off the screen, so such a shape is
// drawn on the screen's canvas instead.

import rough from "roughjs/bin/rough";

import { arrayToMap } from "@atlasdraw/common";
import { pointFrom } from "@atlasdraw/math";

import type { LocalPoint } from "@atlasdraw/math";

import type {
  RenderableElementsMap,
  StaticCanvasRenderConfig,
} from "@atlasdraw/excalidraw/scene/types";
import type { StaticCanvasAppState } from "@atlasdraw/excalidraw/types";

import {
  newArrowElement,
  newElement,
  newFrameElement,
  newLinearElement,
  newTextElement,
} from "../src/newElement";
import { renderElement } from "../src/renderElement";

import type {
  ExcalidrawElement,
  NonDeletedSceneElementsMap,
} from "../src/types";

const SCREEN = { width: 1170, height: 2532 };
const ZOOM = 30;

/** Draws the first element; returns the bitmaps and strokes it put on the screen. */
function draw(elements: ExcalidrawElement[]) {
  const map = arrayToMap(elements) as unknown as RenderableElementsMap &
    NonDeletedSceneElementsMap;
  const screen = Object.assign(document.createElement("canvas"), SCREEN);
  const context = screen.getContext("2d")!;
  const drawImage = vi.spyOn(context, "drawImage");
  const stroke = vi.spyOn(context, "stroke");
  renderElement(
    elements[0] as Parameters<typeof renderElement>[0],
    map,
    map,
    rough.canvas(screen),
    context,
    {
      imageCache: new Map(),
      elementsPendingErasure: new Set(),
      pendingFlowchartNodes: null,
      theme: "light",
    } as unknown as StaticCanvasRenderConfig,
    {
      zoom: { value: ZOOM },
      scrollX: 0,
      scrollY: 0,
      theme: "light",
      frameRendering: {},
    } as unknown as StaticCanvasAppState,
  );
  return {
    strokes: stroke.mock.calls.length,
    bitmaps: drawImage.mock.calls.map(([image]) => image as HTMLCanvasElement),
  };
}

const zone = (props: Partial<Parameters<typeof newElement>[0]> = {}) =>
  newElement({
    type: "rectangle",
    x: 0,
    y: 0,
    width: 500,
    height: 500,
    backgroundColor: "#a5d8ff",
    fillStyle: "solid",
    ...props,
  });

const area = ({ width, height }: { width: number; height: number }) =>
  width * height;

describe("a shape larger than the screen", () => {
  it("goes straight on the screen's canvas", () => {
    const { bitmaps, strokes } = draw([zone()]);
    expect(bitmaps).toEqual([]);
    expect(strokes).toBeGreaterThan(0);
  });

  // A see-through shape in WebKit and a line of 3,000 points measured about 2x
  // slower or worse drawn again for each frame. A pattern is many strokes, and
  // was not measured. The label's gap is cut in the bitmap.
  it("keeps its bitmap when see-through, patterned, labelled or long", () => {
    const arrow = {
      ...newArrowElement({
        type: "arrow",
        x: 0,
        y: 0,
        width: 500,
        height: 500,
        points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(500, 500)],
      }),
      boundElements: [{ id: "label", type: "text" as const }],
    };
    const label = {
      ...newTextElement({ text: "Meet here", x: 0, y: 0 }),
      id: "label",
      containerId: arrow.id,
    };
    const coast = newLinearElement({
      type: "line",
      x: 0,
      y: 0,
      width: 500,
      height: 500,
      points: Array.from({ length: 1000 }, (_, i) =>
        pointFrom<LocalPoint>(i / 2, (i * 7) % 500),
      ),
    });
    const frame = { ...newFrameElement({ x: 0, y: 0 }), opacity: 50 };
    for (const scene of [
      [zone({ opacity: 40 })],
      [zone({ frameId: frame.id }), frame],
      [zone({ fillStyle: "hachure" })],
      [arrow, label],
      [coast],
    ]) {
      const [bitmap] = draw(scene).bitmaps;
      expect(area(bitmap)).toBeGreaterThan(area(SCREEN));
    }
  });
});

it("a shape smaller than the screen keeps its bitmap", () => {
  const [bitmap] = draw([zone({ width: 10, height: 10 })]).bitmaps;
  expect(area(bitmap)).toBeLessThan(area(SCREEN));
});
