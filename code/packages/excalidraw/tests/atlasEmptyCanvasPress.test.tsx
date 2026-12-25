import React from "react";

import { KEYS } from "@atlasdraw/common";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard, Pointer } from "./helpers/ui";
import {
  GlobalTestState,
  fireEvent,
  render,
  unmountComponent,
} from "./test-utils";

// Atlasdraw addition. The host's map lies under the canvas, so a drag of the
// selection tool on empty canvas is the host's, not a selection box.

const { h } = window;
const mouse = new Pointer("mouse");
const finger = new Pointer("touch");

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
    mouse.clickAt(0, 0);
    expect(h.state.selectedLinearElement?.elbowed).toBe(true);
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

  it("a second finger makes it a pinch, not a click", async () => {
    await open();
    finger.downAt(400, 400);
    const second = new Pointer("touch", 2);
    second.downAt(300, 300);
    second.upAt(300, 300);
    finger.upAt(400, 400);
    expect(selectedIds()).toHaveLength(1);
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

  it("gets the drag while a line is edited too, and the line stays selected", async () => {
    const pressed = await open({ type: "line", x: 100, y: 100 });
    // A click on the line makes it the one that Enter edits.
    mouse.clickAt(100, 100);
    Keyboard.keyPress(KEYS.ENTER);
    expect(h.state.selectedLinearElement?.isEditing).toBe(true);
    const before = JSON.stringify(h.elements);
    mouse.downAt(400, 400);
    mouse.moveTo(300, 300);
    expect(h.state.selectionElement).toBe(null);
    mouse.upAt(300, 300);
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(selectedIds()).toHaveLength(1);
    expect(JSON.stringify(h.elements)).toBe(before);
  });

  it("two quick drags from one place are not a double tap; two taps are", async () => {
    await open();
    const canvas = GlobalTestState.interactiveCanvas;
    const touch = (to: number) => {
      fireEvent.touchStart(canvas, {
        touches: [{ clientX: 400, clientY: 400 }],
      });
      finger.downAt(400, 400);
      finger.moveTo(to, to);
      finger.upAt(to, to);
      fireEvent.touchEnd(canvas, { touches: [] });
    };
    touch(300);
    touch(300);
    expect(h.state.editingTextElement).toBe(null);
    touch(400);
    touch(400);
    expect(h.state.editingTextElement).not.toBe(null);
  });

  it("a tool picked during the drag has its own cursor after it", async () => {
    await open();
    const canvas = GlobalTestState.interactiveCanvas;
    mouse.downAt(400, 400);
    mouse.moveTo(300, 300);
    expect(canvas.style.cursor).toBe("grabbing");
    Keyboard.keyPress(KEYS.R);
    mouse.upAt(300, 300);
    expect(canvas.style.cursor).toBe("crosshair");
  });
});
