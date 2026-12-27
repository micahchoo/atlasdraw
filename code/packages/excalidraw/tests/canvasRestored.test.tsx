import { render as renderNow } from "@testing-library/react";
import React from "react";

import { ReadOnlyScene } from "../components/ReadOnlyScene";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import {
  act,
  mockBoundingClientRect,
  render,
  restoreOriginalGetBoundingClientRect,
  waitFor,
} from "./test-utils";

import type { ReadOnlySceneAPI } from "../components/ReadOnlyScene";

/** Its link's icon has a bitmap too. */
const linkedShape = () => ({
  ...API.createElement({ type: "rectangle", width: 50, height: 50 }),
  link: "https://example.com/",
  index: "a0" as any,
});

const openEditor = async (viewModeEnabled: boolean) => {
  // jsdom has no layout, and a shape larger than the screen has no bitmap.
  mockBoundingClientRect();
  await render(<Excalidraw viewModeEnabled={viewModeEnabled} />);
  API.setElements([linkedShape()]);
};

const openReader = async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  document.fonts.addEventListener = vi.fn();
  document.fonts.removeEventListener = vi.fn();
  // jsdom has no layout, and nothing is in view in a box without a size.
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(200);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(100);
  let api!: ReadOnlySceneAPI;
  renderNow(<ReadOnlyScene onAPI={(a) => a && (api = a)} />);
  await act(async () => api.updateScene({ elements: [linkedShape()] }));
};

afterEach(() => {
  restoreOriginalGetBoundingClientRect();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("when the browser took the canvas memory and gives it back", () => {
  it.each([
    ["the editor", () => openEditor(false)],
    ["the editor in view mode", () => openEditor(true)],
    ["the reader", openReader],
  ])(
    "%s draws the shape and its link icon again, not from the lost bitmaps",
    async (_, open) => {
      await open();
      const canvas =
        document.querySelector<HTMLCanvasElement>("canvas.static")!;
      const drawImage = vi.mocked(canvas.getContext("2d")!.drawImage);
      const bitmaps = () => drawImage.mock.calls.map(([bitmap]) => bitmap);
      await waitFor(() => expect(new Set(bitmaps()).size).toBe(2));
      const lost = new Set(bitmaps());
      drawImage.mockClear();

      act(() => void canvas.dispatchEvent(new Event("contextrestored")));

      await waitFor(() => expect(new Set(bitmaps()).size).toBe(2));
      expect(bitmaps().filter((bitmap) => lost.has(bitmap))).toHaveLength(0);
    },
  );
});
