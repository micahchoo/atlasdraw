import React from "react";

import { KEYS } from "@atlasdraw/common";
import {
  atlasStampNewElements,
  setCustomTextMetricsProvider,
} from "@atlasdraw/element";

import type { ExcalidrawTextElement } from "@atlasdraw/element/types";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard, UI } from "./helpers/ui";
import { act, render } from "./test-utils";

import type { NormalizedZoomValue } from "../types";

const { h } = window;

// Scene units per screen pixel at a low map zoom.
const U = 1024;

it("a label shrinks to fit its box's new shape in few measurements", async () => {
  let measurements = 0;
  // jsdom measures a character as wide at any font size. Here a character is
  // half its font size wide.
  setCustomTextMetricsProvider({
    getLineWidth: (text, font) => {
      measurements++;
      return text.length * parseFloat(font) * 0.5;
    },
  });

  await render(
    <Excalidraw
      handleKeyboardGlobally
      screenSizedStyles
      stampNewElements={atlasStampNewElements}
    />,
  );
  act(() => {
    API.setAppState({
      zoom: { value: (1 / U) as NormalizedZoomValue },
      scrollX: 0,
      scrollY: 0,
    });
  });

  const box = UI.createElement("rectangle", {
    x: 100,
    y: 100,
    width: 160,
    height: 80,
  });
  API.setSelectedElements([box.get()]);
  Keyboard.keyPress(KEYS.ENTER);
  const editor = document.querySelector(
    ".excalidraw-textEditorContainer > textarea",
  ) as HTMLTextAreaElement;
  act(() => {
    editor.value = "Meeting point";
    editor.dispatchEvent(new Event("input"));
  });
  Keyboard.exitTextEditor(editor);
  const label = () =>
    h.elements.find((e) => e.type === "text") as ExcalidrawTextElement;
  expect(label().fontSize).toBe(20 * U);

  API.setSelectedElements([box.get()]);
  h.app.focusContainer();
  // The first Tab opens the shape popup, the second converts.
  Keyboard.keyPress(KEYS.TAB);
  measurements = 0;
  Keyboard.keyPress(KEYS.TAB);

  const shape = h.elements.find((e) => e.type !== "text")!;
  expect(shape).toMatchObject({
    type: "diamond",
    width: 160 * U,
    height: 80 * U,
  });
  // The diamond has 70 px of room for 13 characters of half an em. The font
  // is the largest that fits, to one scene unit.
  const largest = ((70 / 13) * U) / 0.5;
  expect(label().fontSize).toBeLessThanOrEqual(largest);
  expect(label().fontSize).toBeGreaterThan(largest - 1);
  expect(measurements).toBeLessThan(200);
});
