import React from "react";

import { KEYS } from "@atlasdraw/common";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard, Pointer } from "./helpers/ui";
import { fireEvent, render, unmountComponent } from "./test-utils";

import type { OpenTarget } from "../types";

// Atlasdraw addition. A pin of the map is an ellipse with
// `customData.tool = "pin"`. Its words are in its details, which the host
// opens (`onOpen`); a text inside it would stretch it.

const { h } = window;
const mouse = new Pointer("mouse");

const open = async (
  customData: Record<string, unknown> | undefined,
  onOpen?: (target: OpenTarget) => boolean,
) => {
  await render(<Excalidraw handleKeyboardGlobally onOpen={onOpen} />);
  const circle = {
    ...API.createElement({
      type: "ellipse",
      x: 100,
      y: 100,
      width: 16,
      height: 16,
      backgroundColor: "blue",
    }),
    customData,
  };
  API.setElements([circle]);
  API.setSelectedElements([circle]);
  mouse.reset();
  return circle.id;
};

const PIN = { tool: "pin" };
const size = () => [h.elements[0].width, h.elements[0].height];
const texts = () => h.elements.filter((el) => el.type === "text");

describe("onOpen", () => {
  afterEach(() => unmountComponent());

  it("a double-click that the host answers starts no text", async () => {
    const onOpen = vi.fn(() => true);
    await open(PIN, onOpen);
    mouse.doubleClickAt(108, 108);
    expect(onOpen).toHaveBeenCalledWith({
      at: expect.objectContaining({ clientX: 108, clientY: 108 }),
    });
    expect(h.state.editingTextElement).toBeNull();
    expect(texts()).toEqual([]);
    expect(size()).toEqual([16, 16]);
  });

  it("Enter gives the host the selected element", async () => {
    const onOpen = vi.fn(() => true);
    const id = await open(PIN, onOpen);
    Keyboard.keyPress(KEYS.ENTER);
    expect(onOpen).toHaveBeenCalledWith({
      element: expect.objectContaining({ id }),
    });
    expect(h.state.editingTextElement).toBeNull();
  });

  it("what the host does not answer is edited as before", async () => {
    await open(undefined, () => false);
    mouse.doubleClickAt(108, 108);
    expect(h.state.editingTextElement).not.toBeNull();
  });
});

describe("a pin holds no text", () => {
  afterEach(() => unmountComponent());

  it("a text placed on it is a text of its own, and the pin keeps its size", async () => {
    await open(PIN);
    API.setAppState({ selectedElementIds: {} });
    fireEvent.click(
      document.querySelector('[data-testid="toolbar-text"]') as Element,
    );
    mouse.clickAt(108, 108);
    expect(h.state.editingTextElement).toMatchObject({ containerId: null });
    expect(size()).toEqual([16, 16]);
  });
});
