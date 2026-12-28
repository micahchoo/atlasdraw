// Atlasdraw addition. A map zoom crosses many levels in one gesture. While it
// runs (`shouldCacheIgnoreZoom`) a shape's bitmap is stretched, but only to
// twice or half its size: past that, thin shapes vanished and borders were
// lost.

import rough from "roughjs/bin/rough";

import { arrayToMap } from "@atlasdraw/common";

import type { StaticCanvasAppState, Zoom } from "@atlasdraw/excalidraw/types";
import type {
  RenderableElementsMap,
  StaticCanvasRenderConfig,
} from "@atlasdraw/excalidraw/scene/types";

import { newElement } from "../src/newElement";
import { renderElement } from "../src/renderElement";

import type { NonDeletedSceneElementsMap } from "../src/types";

/** Renders one shape at a zoom; returns how many canvases that made. */
function shapeRenderer(
  overrides: Partial<Parameters<typeof newElement>[0]> = {},
) {
  const element = newElement({
    type: "rectangle",
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    ...overrides,
  });
  const elements = arrayToMap([element]) as RenderableElementsMap &
    NonDeletedSceneElementsMap;
  // A phone's screen: a shape larger than the canvas it goes on has no bitmap.
  const canvas = document.createElement("canvas");
  canvas.width = 1170;
  canvas.height = 2532;
  return (zoom: number, zooming: boolean): number => {
    const create = vi.spyOn(document, "createElement");
    renderElement(
      element,
      elements,
      elements,
      rough.canvas(canvas),
      canvas.getContext("2d")!,
      {
        isExporting: false,
        theme: "light",
        elementsPendingErasure: new Set(),
        pendingFlowchartNodes: null,
      } as unknown as StaticCanvasRenderConfig,
      {
        zoom: { value: zoom } as Zoom,
        scrollX: 0,
        scrollY: 0,
        theme: "light",
        shouldCacheIgnoreZoom: zooming,
      } as StaticCanvasAppState,
    );
    const made = create.mock.calls.filter(([tag]) => tag === "canvas").length;
    create.mockRestore();
    return made;
  };
}

describe("a shape's bitmap while the map zooms", () => {
  it.each([
    ["in", 2, 2.1],
    ["out", 0.5, 0.48],
  ])("zoom %s: is reused up to 2x, made again past it", (_, within, past) => {
    const draw = shapeRenderer();
    expect(draw(1, false)).toBeGreaterThan(0);
    expect(draw(within, true)).toBe(0);
    expect(draw(past, true)).toBeGreaterThan(0);
    // The new bitmap is the one now stretched.
    expect(draw(past * 1.5, true)).toBe(0);
  });

  it("is made for the exact zoom when the zoom stops", () => {
    const draw = shapeRenderer();
    draw(1, false);
    draw(1.5, true);
    expect(draw(1.5, false)).toBeGreaterThan(0);
  });

  it("is kept at its size limit, where a closer zoom gives the same one", () => {
    const draw = shapeRenderer({
      width: 1000,
      height: 1000,
      backgroundColor: "#a5d8ff",
      fillStyle: "hachure",
    });
    expect(draw(5, false)).toBeGreaterThan(0);
    expect(draw(8, false)).toBe(0);
    expect(draw(30, true)).toBe(0);
    // Below the limit again, it is made for the exact zoom.
    expect(draw(2, false)).toBeGreaterThan(0);
  });
});
