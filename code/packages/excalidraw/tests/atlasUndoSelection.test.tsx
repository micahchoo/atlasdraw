import React from "react";

import { CaptureUpdateAction } from "@atlasdraw/element";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard, Pointer, UI } from "./helpers/ui";
import { render } from "./test-utils";

// Atlasdraw: a press of Undo takes back something the user made. Before, a
// press that only selected a shape again looked like an Undo that failed.

const { h } = window;
const mouse = new Pointer("mouse");

describe("undo and a change of selection", () => {
  beforeEach(async () => {
    mouse.reset();
    await render(<Excalidraw handleKeyboardGlobally />);
  });

  it("undoes the move, not the click on an empty place after it", () => {
    const rect = UI.createElement("rectangle", { x: 10, y: 10, size: 40 });
    mouse.downAt(10, 30);
    mouse.moveTo(110, 130);
    mouse.up();
    expect(rect.get().x).toBe(110);
    mouse.clickAt(400, 400);
    expect(API.getSelectedElements()).toEqual([]);

    Keyboard.undo();

    expect(rect.get().x).toBe(10);
  });

  it("offers no undo for a shape that was only selected", () => {
    const rect = API.createElement({ type: "rectangle", x: 0, y: 0 });
    API.updateScene({
      elements: [rect],
      captureUpdate: CaptureUpdateAction.NEVER,
    });

    mouse.clickAt(0, 20);

    expect(API.getSelectedElements().map((el) => el.id)).toEqual([rect.id]);
    expect(h.history.isUndoStackEmpty).toBe(true);
  });

  it("selects nothing that it took away", () => {
    UI.clickTool("freedraw");
    mouse.downAt(10, 10);
    mouse.moveTo(60, 60);
    mouse.upAt(110, 110);
    UI.clickTool("selection");
    mouse.clickAt(60, 60);
    expect(API.getSelectedElements()).toHaveLength(1);

    Keyboard.undo();

    expect(h.elements[0].isDeleted).toBe(true);
    expect(h.state.selectedElementIds).toEqual({});
  });
});
