// SPDX-License-Identifier: AGPL-3.0-only
//
// The words of the drawing that the map draws. How MapLibre places them is
// in the browser test, e2e/pins-and-notes.spec.ts.

import { describe, expect, it } from "vitest";

import { documentFrame, sceneUnitsPerPixel, toScene } from "@atlasdraw/geo";

import type { ExcalidrawElement } from "@atlasdraw/element/types";

import { validateLayers } from "./layerStyle";
import { isLabelAt, pinLayers, pinPlaces } from "./pinPlaces";

const frame = documentFrame(13.4, 52.5);
const at = toScene(frame, 13.4, 52.5);
const MADE_AT = 14;

const element = (extra: Record<string, unknown>) =>
  ({
    id: "e",
    type: "text",
    x: at.x - 50,
    y: at.y - 10,
    width: 100,
    height: 20,
    angle: 0,
    isDeleted: false,
    strokeColor: "#e03131",
    containerId: null,
    text: "Bring\nthe van",
    originalText: "Bring the van",
    textAlign: "left",
    fontSize: 20 * sceneUnitsPerPixel(frame, MADE_AT),
    ...extra,
  } as unknown as ExcalidrawElement);

const places = (...elements: ExcalidrawElement[]) =>
  pinPlaces(elements, frame).features;

describe("pinPlaces", () => {
  it("gives a note its place, its own words and its color", () => {
    const [note] = places(element({}));
    expect(note.geometry.coordinates[0]).toBeCloseTo(13.4, 5);
    expect(note.geometry.coordinates[1]).toBeCloseTo(52.5, 5);
    expect(note.properties).toMatchObject({
      id: "e",
      title: "Bring the van",
      note: { color: "#e03131", align: "left" },
    });
  });

  it("leaves out the words of a shape, and what is hidden or deleted", () => {
    expect(
      places(
        element({ containerId: "box" }),
        element({ customData: { atlas: { hidden: true } } }),
        element({ isDeleted: true }),
        element({ type: "ellipse" }),
      ),
    ).toEqual([]);
  });
});

describe("isLabelAt", () => {
  it("a note is a label only where its letters are small; a title always is", () => {
    const [note] = places(element({}));
    expect(isLabelAt(note.properties, MADE_AT)).toBe(false);
    expect(isLabelAt(note.properties, MADE_AT - 0.5)).toBe(false);
    expect(isLabelAt(note.properties, MADE_AT - 1)).toBe(true);
    const [pin] = places(
      element({ type: "ellipse", customData: { tool: "pin" } }),
    );
    expect(isLabelAt(pin.properties, 22)).toBe(true);
  });
});

describe("pinLayers", () => {
  it("are layers that MapLibre takes", () => {
    expect(validateLayers(pinLayers(["Noto Sans Bold"]), "geojson")).toEqual(
      [],
    );
  });
});
