// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from "vitest";

import { FONT_FAMILY } from "@atlasdraw/common";
import { getDefaultAppState } from "@atlasdraw/excalidraw/appState";

import type { AppState } from "@atlasdraw/excalidraw/types";

import {
  DRAWING_STYLE_KEY,
  createDrawingStyleKeeper,
  loadDrawingStyle,
} from "../drawingStyle";

const DEFAULTS = getDefaultAppState() as AppState;
const CHOSEN = {
  currentItemStrokeColor: "#e03131",
  currentItemBackgroundColor: "#ffec99",
  currentItemFillStyle: "hachure",
  currentItemStrokeWidth: 4,
  currentItemStrokeStyle: "dashed",
  currentItemRoughness: 0,
  currentItemFontSize: 28,
  currentItemRoundness: "sharp",
  currentItemArrowType: "elbow",
  currentItemStartArrowhead: "circle",
  currentItemEndArrowhead: null,
  currentItemFontFamily: FONT_FAMILY.Nunito,
  currentItemTextAlign: "center",
} as const;

const writes = () => vi.spyOn(Storage.prototype, "setItem");

afterEach(() => vi.restoreAllMocks());

describe("the drawing style kept in this browser", () => {
  it("is what the user chose last, without the opacity", () => {
    const keep = createDrawingStyleKeeper(() => true);
    keep(DEFAULTS);
    keep({ ...DEFAULTS, ...CHOSEN, currentItemOpacity: 10 });

    expect(loadDrawingStyle()).toEqual(CHOSEN);
  });

  it("is not replaced by the style an editor starts with", () => {
    localStorage.setItem(DRAWING_STYLE_KEY, JSON.stringify(CHOSEN));
    createDrawingStyleKeeper(() => true)(DEFAULTS);

    expect(loadDrawingStyle()).toEqual(CHOSEN);
  });

  it("is written once per change, and not when the camera moves", () => {
    const setItem = writes();
    const keep = createDrawingStyleKeeper(() => true);
    keep(DEFAULTS);
    keep({ ...DEFAULTS, scrollX: 10 });
    expect(setItem).not.toHaveBeenCalled();

    keep({ ...DEFAULTS, ...CHOSEN });
    keep({ ...DEFAULTS, ...CHOSEN, scrollX: 20 });
    expect(setItem).toHaveBeenCalledTimes(1);
  });

  it("is not written while the map is read-only", () => {
    const setItem = writes();
    const keep = createDrawingStyleKeeper(() => false);
    keep(DEFAULTS);
    keep({ ...DEFAULTS, ...CHOSEN });

    expect(setItem).not.toHaveBeenCalled();
  });

  it.each(["{", "null", "7", '"red"', "[]"])(
    "is empty when the stored text is %s",
    (stored) => {
      localStorage.setItem(DRAWING_STYLE_KEY, stored);
      expect(loadDrawingStyle()).toEqual({});
    },
  );

  it.each([
    ["currentItemStrokeColor", "no colour"],
    ["currentItemStrokeColor", "transparent"],
    ["currentItemStrokeColor", "#e0313110"],
    ["currentItemBackgroundColor", 7],
    ["currentItemFillStyle", "tartan"],
    ["currentItemStrokeWidth", "4"],
    ["currentItemStrokeStyle", null],
    ["currentItemRoughness", 9],
    ["currentItemFontSize", 9000],
    ["currentItemRoundness", "blunt"],
    ["currentItemArrowType", null],
    ["currentItemStartArrowhead", "dot"],
    ["currentItemEndArrowhead", 1],
    ["currentItemFontFamily", 999],
    ["currentItemTextAlign", "justify"],
  ])("loses only %s when that value is %s", (field, bad) => {
    localStorage.setItem(
      DRAWING_STYLE_KEY,
      JSON.stringify({ ...CHOSEN, [field]: bad }),
    );
    expect(loadDrawingStyle()).toEqual({ ...CHOSEN, [field]: undefined });
  });

  it("takes a text size that zoom arithmetic moved off the picker's number", () => {
    localStorage.setItem(
      DRAWING_STYLE_KEY,
      JSON.stringify({ currentItemFontSize: 28.000000000000004 }),
    );
    expect(loadDrawingStyle()).toEqual({ currentItemFontSize: 28 });
  });

  it("does not throw when storage is blocked or full", () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    writes().mockImplementation(blocked);
    const keep = createDrawingStyleKeeper(() => true);
    keep(DEFAULTS);

    expect(() => keep({ ...DEFAULTS, ...CHOSEN })).not.toThrow();
    expect(loadDrawingStyle()).toEqual({});
  });
});
