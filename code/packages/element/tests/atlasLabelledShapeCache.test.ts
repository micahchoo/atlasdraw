// Atlasdraw addition. A drag moves a box's label with it, and each letter typed
// changes the label. The box's bitmap holds nothing of the label, so the box
// must not be painted again. An arrow's bitmap has the label's gap cut out.

import rough from "roughjs/bin/rough";

import { arrayToMap } from "@atlasdraw/common";
import { pointFrom } from "@atlasdraw/math";

import type { LocalPoint } from "@atlasdraw/math";

import type { StaticCanvasAppState, Zoom } from "@atlasdraw/excalidraw/types";
import type {
  RenderableElementsMap,
  StaticCanvasRenderConfig,
} from "@atlasdraw/excalidraw/scene/types";

import { mutateElement } from "../src/mutateElement";
import { newArrowElement, newElement, newTextElement } from "../src/newElement";
import { renderElement } from "../src/renderElement";

import type {
  ExcalidrawElement,
  NonDeletedExcalidrawElement,
  NonDeletedSceneElementsMap,
} from "../src/types";

/** A shape with a label, and a way to draw it that counts the canvases made. */
function labelled(shape: NonDeletedExcalidrawElement) {
  const label = newTextElement({
    text: "Zone",
    x: 20,
    y: 20,
    containerId: shape.id,
  });
  const elements = arrayToMap([shape, label]) as RenderableElementsMap &
    NonDeletedSceneElementsMap;
  const change = (
    element: ExcalidrawElement,
    updates: Partial<ExcalidrawElement> & { text?: string },
  ) => mutateElement(element, elements, updates);
  change(shape, { boundElements: [{ type: "text", id: label.id }] });

  const canvas = document.createElement("canvas");
  const draw = (): number => {
    const create = vi.spyOn(document, "createElement");
    renderElement(
      shape,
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
        zoom: { value: 1 } as Zoom,
        scrollX: 0,
        scrollY: 0,
        theme: "light",
      } as StaticCanvasAppState,
    );
    const made = create.mock.calls.filter(([tag]) => tag === "canvas").length;
    create.mockRestore();
    return made;
  };
  return { shape, label, change, draw };
}

describe("a labelled shape's bitmap", () => {
  it.each(["rectangle", "ellipse", "diamond"] as const)(
    "%s: is kept when the label moves or its text changes",
    (type) => {
      const { shape, label, change, draw } = labelled(
        newElement({ type, x: 0, y: 0, width: 100, height: 100 }),
      );
      expect(draw()).toBe(1);

      change(shape, { x: 10 });
      change(label, { x: 30 });
      expect(draw()).toBe(0);

      change(label, { text: "Zone 2" });
      expect(draw()).toBe(0);

      change(shape, { height: 120 });
      expect(draw()).toBe(1);
    },
  );

  it("arrow: is made again when the label moves or its text changes", () => {
    const { label, change, draw } = labelled(
      newArrowElement({
        type: "arrow",
        x: 0,
        y: 0,
        width: 200,
        height: 100,
        points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(200, 100)],
      }),
    );
    expect(draw()).toBe(1);

    change(label, { x: 30 });
    expect(draw()).toBe(1);

    change(label, { text: "Zone 2" });
    expect(draw()).toBe(1);
  });
});
