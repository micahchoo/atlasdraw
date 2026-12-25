import React from "react";
import { vi } from "vitest";

import { newElementWith } from "@atlasdraw/element";

import type { NonDeletedExcalidrawElement } from "@atlasdraw/element/types";

import { Excalidraw, exportToCanvas } from "../index";
import { exportToSvg } from "../scene/export";

import { API } from "./helpers/api";
import { act, render } from "./test-utils";

// Atlasdraw: words on the map have a thin light outline, so that the map's own
// words under them do not run through them. Words on a filled shape do not
// need it: the fill covers the map.

const FILL = "#a5d8ff";

const words = (over: object = {}) =>
  API.createElement({ type: "text", text: "Which school?", ...over });

const inShape = (backgroundColor: string) => {
  const [shape, text] = API.createTextContainer();
  return [newElementWith(shape, { backgroundColor }), text];
};

const toExport = (elements: readonly object[]) =>
  elements as readonly NonDeletedExcalidrawElement[];

const outlineIn = (svg: Element) =>
  svg.querySelector("text")!.getAttribute("stroke");

const svgOf = (elements: readonly object[]) =>
  exportToSvg(
    toExport(elements),
    { exportBackground: false, viewBackgroundColor: "#ffffff" },
    null,
    { skipInliningFonts: true },
  );

describe("the outline of words on the map", () => {
  beforeEach(async () => {
    await render(<Excalidraw />);
  });

  it("is in an SVG for free words, and behind them", async () => {
    const text = (await svgOf([words()])).querySelector("text")!;
    expect(text.getAttribute("stroke")).toBe("#ffffff");
    expect(text.getAttribute("paint-order")).toBe("stroke");
  });

  it("is in an SVG for words in an empty shape, not in a filled one", async () => {
    expect(outlineIn(await svgOf(inShape("transparent")))).toBe("#ffffff");
    expect(outlineIn(await svgOf(inShape(FILL)))).toBe(null);
  });

  it("does not hide white words", async () => {
    expect(outlineIn(await svgOf([words({ strokeColor: "#ffffff" })]))).toBe(
      null,
    );
  });

  describe("on a canvas", () => {
    const strokeText = vi
      .spyOn(CanvasRenderingContext2D.prototype, "strokeText")
      .mockImplementation(() => {});
    beforeEach(() => strokeText.mockClear());

    it("is in a picture", async () => {
      await exportToCanvas({
        elements: toExport([words()]),
        files: null,
      });
      expect(strokeText).toHaveBeenCalledWith(
        "Which school?",
        expect.anything(),
        expect.anything(),
      );
      strokeText.mockClear();
      await exportToCanvas({ elements: toExport(inShape(FILL)), files: null });
      expect(strokeText).not.toHaveBeenCalled();
    });

    it("comes in the editor when a shape around words loses its fill", async () => {
      const [shape, text] = inShape(FILL);
      act(() => API.setElements([shape, text]));
      expect(strokeText).not.toHaveBeenCalled();

      act(() =>
        API.setElements([
          newElementWith(shape, { backgroundColor: "transparent" }),
          text,
        ]),
      );

      expect(strokeText).toHaveBeenCalled();
    });
  });
});
