import React from "react";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Pointer, UI } from "./helpers/ui";
import { fireEvent, render, GlobalTestState } from "./test-utils";

// Atlasdraw: the first finger of a pinch is a press, and a press on an empty
// place clears the selection. When the pinch ends, the selection is what it
// was before that finger: never one that the user let go of earlier.

const { h } = window;
const mouse = new Pointer("mouse");

/** Two fingers down on an empty place, one after the other, and up again. */
const pinch = () => {
  const canvas = GlobalTestState.interactiveCanvas;
  const finger = [new Pointer("touch", 11), new Pointer("touch", 12)];
  const at = (n: number) => ({ clientX: 300 + n * 60, clientY: 300 });
  finger[0].downAt(300, 300);
  fireEvent.touchStart(canvas, { touches: [at(0)] });
  finger[1].downAt(360, 300);
  fireEvent.touchStart(canvas, { touches: [at(0), at(1)] });
  finger[1].moveTo(400, 300);
  finger[1].up();
  fireEvent.touchEnd(canvas, { touches: [at(0)] });
  finger[0].up();
  fireEvent.touchEnd(canvas, { touches: [] });
};

describe("a pinch and the selection", () => {
  beforeEach(async () => {
    mouse.reset();
    await render(<Excalidraw />);
    const rect = API.createElement({ type: "rectangle", x: 10, y: 10 });
    API.setElements([rect]);
    mouse.clickAt(10, 30);
    expect(API.getSelectedElements()).toHaveLength(1);
  });

  it.each(["freedraw", "rectangle", "selection"] as const)(
    "with the %s tool, does not bring back a shape the user let go of",
    (tool) => {
      mouse.clickAt(300, 300);
      expect(API.getSelectedElements()).toEqual([]);
      UI.clickTool(tool);

      pinch();

      expect(API.getSelectedElements()).toEqual([]);
      expect(h.state.activeTool.type).toBe(tool);
    },
  );

  it("keeps the shape that is selected when the pinch starts", () => {
    pinch();

    expect(API.getSelectedElements()).toHaveLength(1);
  });
});
