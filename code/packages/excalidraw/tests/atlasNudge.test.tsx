import React from "react";

import { KEYS } from "@atlasdraw/common";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard, Pointer, UI } from "./helpers/ui";
import { fireEvent, render } from "./test-utils";

// Atlasdraw: a move made with the arrow keys is an edit. The host saves when
// the history moves, so a nudge without an undo step was never saved.

const { h } = window;
const mouse = new Pointer("mouse");

describe("a nudge with the arrow keys", () => {
  beforeEach(async () => {
    mouse.reset();
    await render(<Excalidraw handleKeyboardGlobally />);
  });

  it("is one undo step for each press: undo moves the new shape back", () => {
    const rect = UI.createElement("rectangle", { x: 10, y: 10, size: 40 });

    Keyboard.keyPress(KEYS.ARROW_RIGHT);
    Keyboard.keyPress(KEYS.ARROW_RIGHT);
    expect(rect.get().x).toBe(12);

    Keyboard.undo();
    expect(rect.get().x).toBe(11);
    Keyboard.undo();
    expect(rect.get().x).toBe(10);
    expect(rect.get().isDeleted).toBe(false);

    Keyboard.redo();
    expect(rect.get().x).toBe(11);
  });

  it("is one undo step when the window loses focus before the key goes up", () => {
    const rect = UI.createElement("rectangle", { x: 10, y: 10, size: 40 });
    const steps = API.getUndoStack().length;

    // A held key repeats, and its keyup goes to the window that took focus.
    Keyboard.keyDown(KEYS.ARROW_RIGHT);
    Keyboard.keyDown(KEYS.ARROW_RIGHT);
    fireEvent.blur(window);

    expect(API.getUndoStack()).toHaveLength(steps + 1);
    Keyboard.undo();
    expect(rect.get().x).toBe(10);
    expect(rect.get().isDeleted).toBe(false);
  });

  it("is one undo step when only the Cmd key goes up", () => {
    const rect = UI.createElement("rectangle", { x: 10, y: 10, size: 40 });
    const steps = API.getUndoStack().length;

    // macOS can hold back the keyup of a key that goes up while Cmd is down.
    fireEvent.keyDown(document, { key: KEYS.ARROW_RIGHT, metaKey: true });
    fireEvent.keyUp(document, { key: "Meta" });

    expect(rect.get().x).toBe(11);
    expect(API.getUndoStack()).toHaveLength(steps + 1);
  });

  it("is no undo step when the arrow key moves the caret in a text", async () => {
    UI.clickTool("text");
    mouse.clickAt(50, 50);
    const editor = document.querySelector<HTMLTextAreaElement>(
      ".excalidraw-textEditorContainer > textarea",
    )!;
    fireEvent.input(editor, { target: { value: "abcd" } });
    const steps = API.getUndoStack().length;

    fireEvent.keyDown(editor, { key: KEYS.ARROW_LEFT });
    fireEvent.keyUp(editor, { key: KEYS.ARROW_LEFT });
    fireEvent.input(editor, { target: { value: "abcXd" } });

    expect(API.getUndoStack()).toHaveLength(steps);
    fireEvent.keyDown(editor, { key: KEYS.ESCAPE });
    expect(h.elements).toHaveLength(1);
    expect(API.getUndoStack()).toHaveLength(steps + 1);
  });
});
