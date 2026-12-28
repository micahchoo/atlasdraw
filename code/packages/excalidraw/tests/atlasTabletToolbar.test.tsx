import React from "react";

import { Excalidraw } from "../index";

import {
  fireEvent,
  render,
  screen,
  withExcalidrawDimensions,
} from "./test-utils";

// Atlasdraw: a tablet has the full Shape properties panel but the compact tool
// strip, where one button holds both selection and lasso. The full strip has
// no button that goes back from lasso, so a wider window must do that.

const TABLET = { width: 1024, height: 768 };
const DESKTOP = { width: 1366, height: 768 };

describe("the tool strip of a tablet", () => {
  it("a lasso chosen on it does not stay when the window gets wide", async () => {
    await render(<Excalidraw />);
    await withExcalidrawDimensions(TABLET, async () => {
      fireEvent.pointerDown(screen.getByTestId("toolbar-selection"));
      fireEvent.click(screen.getByTestId("toolbar-lasso"));
      expect(window.h.state.preferredSelectionTool.type).toBe("lasso");

      await withExcalidrawDimensions(DESKTOP, () => {
        expect(window.h.state.preferredSelectionTool.type).toBe("selection");
      });
    });
  });
});
