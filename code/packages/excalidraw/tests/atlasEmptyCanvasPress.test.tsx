import React from "react";

import { KEYS } from "@atlasdraw/common";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard, Pointer } from "./helpers/ui";
import { render, unmountComponent } from "./test-utils";

// Atlasdraw addition. The host's map lies under the canvas, so a drag of the
// selection tool on empty canvas is the host's, not a selection box.

const { h } = window;
const mouse = new Pointer("mouse");

const RECTANGLE = {
  type: "rectangle",
  x: 100,
  y: 100,
  width: 80,
  height: 60,
  backgroundColor: "red",
} as const;

const open = async (
  element: Parameters<typeof API.createElement>[0] = RECTANGLE,
) => {
  const onEmptyCanvasPress = vi.fn();
  await render(
    <Excalidraw
      handleKeyboardGlobally
      onEmptyCanvasPress={onEmptyCanvasPress}
    />,
  );
  const drawn = API.createElement(element);
  API.setElements([drawn]);
  API.setSelectedElements([drawn]);
  mouse.reset();
  return onEmptyCanvasPress;
};

const selectedIds = () => Object.keys(h.state.selectedElementIds);

describe("onEmptyCanvasPress", () => {
  afterEach(() => unmountComponent());

  it("gets a drag on empty canvas; the selection and the scene stay", async () => {
    // An elbow arrow: the editor routes a selected one again on pointer up.
    const pressed = await open({ type: "arrow", elbowed: true });
    const before = JSON.stringify(h.elements);
    mouse.downAt(400, 400);
    mouse.moveTo(300, 300);
    expect(h.state.selectionElement).toBe(null);
    mouse.upAt(50, 50);
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(selectedIds()).toHaveLength(1);
    expect(JSON.stringify(h.elements)).toBe(before);
  });

  it("a click on empty canvas still deselects", async () => {
    await open();
    mouse.clickAt(400, 400);
    expect(selectedIds()).toHaveLength(0);
  });

  it("does not get a Shift+drag, which selects in a box", async () => {
    const pressed = await open();
    mouse.clickAt(400, 400);
    pressed.mockClear();
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.downAt(50, 50);
      mouse.moveTo(200, 200);
      mouse.moveTo(300, 300);
      expect(h.state.selectionElement).not.toBe(null);
      mouse.upAt(300, 300);
    });
    expect(pressed).not.toHaveBeenCalled();
    expect(selectedIds()).toHaveLength(1);
  });

  it("does not get a press on a shape or with a drawing tool", async () => {
    const pressed = await open();
    mouse.downAt(140, 130);
    mouse.moveTo(180, 150);
    mouse.upAt(180, 150);
    Keyboard.keyPress(KEYS.R);
    mouse.downAt(400, 400);
    mouse.moveTo(450, 450);
    mouse.upAt(450, 450);
    expect(pressed).not.toHaveBeenCalled();
    expect(h.elements).toHaveLength(2);
  });
});
