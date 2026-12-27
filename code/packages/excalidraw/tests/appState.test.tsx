import React from "react";

import type { ExcalidrawTextElement } from "@atlasdraw/element/types";

import { Excalidraw } from "../index";

import { Pointer, UI } from "./helpers/ui";
import { fireEvent, queryByTestId, render } from "./test-utils";

const { h } = window;

describe("appState", () => {
  it("changing fontSize with text tool selected (no element created yet)", async () => {
    const { container } = await render(
      <Excalidraw
        initialData={{
          appState: {
            currentItemFontSize: 30,
          },
        }}
      />,
    );

    UI.clickTool("text");

    expect(h.state.currentItemFontSize).toBe(30);
    fireEvent.click(queryByTestId(container, "fontSize-small")!);
    expect(h.state.currentItemFontSize).toBe(16);

    const mouse = new Pointer("mouse");

    mouse.clickAt(100, 100);

    expect((h.elements[0] as ExcalidrawTextElement).fontSize).toBe(16);
  });
});
