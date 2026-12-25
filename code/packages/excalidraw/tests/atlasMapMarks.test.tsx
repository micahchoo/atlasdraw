import React from "react";

import {
  LinearElementEditor,
  PIN_REACH_PX,
  PIN_SIZE,
  resizeTest,
} from "@atlasdraw/element";

import { lineSegment, pointFrom } from "@atlasdraw/math";

import type { ExcalidrawArrowElement } from "@atlasdraw/element/types";
import type { GlobalPoint } from "@atlasdraw/math";

import { eraserTest } from "../eraser";
import { Excalidraw, exportToCanvas } from "../index";

import { API } from "./helpers/api";
import { Pointer, UI } from "./helpers/ui";
import { render, unmountComponent } from "./test-utils";

import type { NormalizedZoomValue } from "../types";

// Atlasdraw addition. A pin is a point of the map: its dot has one size on the
// screen at every zoom, and every gesture agrees with that dot. A note too
// small to read is left to the map, which draws it as a label.

const { h } = window;
const mouse = new Pointer("mouse");
const finger = new Pointer("touch", 2);

const pinAt = (x: number, y: number) => ({
  ...API.createElement({
    type: "ellipse",
    x: x - PIN_SIZE / 2,
    y: y - PIN_SIZE / 2,
    width: PIN_SIZE,
    height: PIN_SIZE,
    strokeColor: "#1971c2",
    backgroundColor: "#74c0fc",
  }),
  customData: { tool: "pin" },
});

/** Zoom about the scene's origin, so a scene point is at `zoom` times it. */
const zoomTo = (zoom: number) =>
  API.setAppState({
    zoom: { value: zoom as NormalizedZoomValue },
    scrollX: 0,
    scrollY: 0,
  });

const middle = (el: { x: number; y: number }) => [
  el.x + PIN_SIZE / 2,
  el.y + PIN_SIZE / 2,
];

const ends = (id: string) => {
  const arrow = h.elements.find((e) => e.id === id) as ExcalidrawArrowElement;
  const map = h.app.scene.getNonDeletedElementsMap();
  return [0, -1].map((i) =>
    LinearElementEditor.getPointAtIndexGlobalCoordinates(arrow, i, map),
  );
};

describe("a pin", () => {
  beforeEach(async () => {
    await render(<Excalidraw screenSizedStyles />);
    mouse.reset();
    finger.reset();
  });
  afterEach(() => unmountComponent());

  it.each([1 / 8, 1, 8])(
    "at zoom %s, a press on its dot takes it, and one beside it does not",
    (zoom) => {
      API.setElements([pinAt(200 / zoom, 200 / zoom)]);
      zoomTo(zoom);
      const id = h.elements[0].id;
      mouse.clickAt(200 + PIN_REACH_PX - 1, 200);
      expect(h.state.selectedElementIds[id]).toBe(true);
      mouse.clickAt(300, 300);
      mouse.clickAt(200 + 25, 200);
      expect(h.state.selectedElementIds[id]).toBeUndefined();
    },
  );

  it("has no handles: a drag on a selected pin moves it, wherever it starts", () => {
    for (const [dx, dy] of [
      [0, 0],
      [9, 9],
      [-9, -9],
      [0, 9],
    ]) {
      const pin = pinAt(200, 200);
      API.setElements([pin]);
      API.setSelectedElements([pin]);
      for (const type of ["mouse", "touch"] as const) {
        expect(
          resizeTest(
            h.elements[0] as typeof pin,
            h.app.scene.getNonDeletedElementsMap(),
            h.state,
            200 + dx,
            200 + dy,
            h.state.zoom,
            type,
            h.app.editorInterface,
          ),
        ).toBe(false);
      }
      finger.downAt(200 + dx, 200 + dy);
      finger.moveTo(260 + dx, 240 + dy);
      finger.moveTo(300 + dx, 280 + dy);
      finger.upAt(300 + dx, 280 + dy);
      expect(middle(h.elements[0])).toEqual([300, 280]);
      expect(h.elements[0].width).toBe(PIN_SIZE);
    }
  });

  it("of two selected pins, a drag on one moves both", () => {
    const pins = [pinAt(200, 200), pinAt(300, 300)];
    API.setElements(pins);
    API.setSelectedElements(pins);
    mouse.downAt(304, 304);
    mouse.moveTo(320, 320);
    mouse.moveTo(344, 344);
    mouse.upAt(344, 344);
    expect(h.elements.map(middle)).toEqual([
      [240, 240],
      [340, 340],
    ]);
  });

  it("an eraser that crosses the dot takes it, at any zoom", () => {
    for (const zoom of [1 / 8, 8]) {
      const crosses = (px: number) =>
        eraserTest(
          lineSegment(
            pointFrom<GlobalPoint>(0, 200 + px / zoom),
            pointFrom<GlobalPoint>(400, 200 + px / zoom),
          ),
          pinAt(200, 200),
          new Map(),
          zoom,
        );
      expect(crosses(PIN_REACH_PX - 1)).toBe(true);
      expect(crosses(PIN_REACH_PX + 1)).toBe(false);
    }
  });

  it("an arrow drawn to it ends on it, and stays on it when the pin moves", () => {
    API.setElements([pinAt(300, 300), pinAt(500, 300)]);
    UI.clickTool("arrow");
    mouse.downAt(304, 300);
    mouse.moveTo(400, 310);
    mouse.moveTo(494, 303);
    mouse.upAt(494, 303);
    const arrow = h.elements[2];
    const [start, end] = ends(arrow.id);
    expect(start[0]).toBeCloseTo(300, 1);
    expect(start[1]).toBeCloseTo(300, 1);
    expect(end[0]).toBeCloseTo(500, 1);
    expect(end[1]).toBeCloseTo(300, 1);

    // The arrow is above the pin, and the press is still the pin's.
    mouse.clickAt(100, 100);
    mouse.downAt(500, 300);
    mouse.moveTo(500, 350);
    mouse.moveTo(520, 400);
    mouse.upAt(520, 400);
    expect(middle(h.elements[1])).toEqual([520, 400]);
    const moved = ends(arrow.id)[1];
    expect(moved[0]).toBeCloseTo(520, 1);
    expect(moved[1]).toBeCloseTo(400, 1);
  });
});

/** What was drawn: the circles in output px, and the words. */
const drawn = async (
  elements: Parameters<typeof exportToCanvas>[0]["elements"],
  zoom: number,
  appState = {},
) => {
  const canvas = await exportToCanvas({
    elements,
    files: null,
    appState: { exportBackground: false, ...appState },
    viewport: {
      width: 400,
      height: 400,
      scrollX: 0,
      scrollY: 0,
      zoom: { value: zoom as NormalizedZoomValue },
    },
    getDimensions: () => ({ width: 400, height: 400, scale: 1 }),
  });
  const calls = canvas.getContext("2d") as unknown as {
    __getDrawCalls(): {
      type: string;
      props: Record<string, any>;
      transform: number[];
    }[];
    __getEvents(): {
      type: string;
      props: Record<string, any>;
      transform: number[];
    }[];
  };
  return {
    circles: calls
      .__getEvents()
      .filter((e) => e.type === "arc")
      .map(({ props, transform }) => ({
        x: props.x * transform[0] + transform[4],
        r: props.radius * transform[0],
      })),
    /** How far right the lines go. */
    widest: Math.max(
      0,
      ...calls
        .__getEvents()
        .filter((e) => e.type === "bezierCurveTo")
        .map(({ props, transform }) => props.x * transform[0] + transform[4]),
    ),
    words: calls
      .__getDrawCalls()
      .filter((c) => c.type === "fillText")
      .map((c) => c.props.text),
  };
};

describe("what an image of the map draws", () => {
  it.each([1 / 64, 1, 8])("a pin of one size at zoom %s", async (zoom) => {
    const { circles } = await drawn([pinAt(200 / zoom, 200 / zoom)], zoom);
    expect(circles.length).toBeGreaterThan(0);
    for (const { x, r } of circles) {
      expect(x).toBeCloseTo(200);
      expect(r).toBeGreaterThan(5);
      expect(r).toBeLessThanOrEqual(PIN_REACH_PX);
    }
  });

  it("leaves a note too small to read to the map, when the map draws it", async () => {
    const note = API.createElement({
      type: "text",
      text: "Meet",
      fontSize: 20,
    });
    const onMap = { smallNotesOnMap: true };
    expect((await drawn([note], 1, onMap)).words).toEqual(["Meet"]);
    expect((await drawn([note], 1 / 2, onMap)).words).toEqual([]);
    // Another host has no map to draw it.
    expect((await drawn([note], 1 / 2)).words).toEqual(["Meet"]);
  });

  it("an arrow as long as the way from one city to the next", async () => {
    const [from, to] = [pinAt(0, 0), pinAt(4e7, 3e7)];
    const arrow = API.createElement({
      type: "arrow",
      points: [pointFrom(0, 0), pointFrom(4e7, 3e7)],
      startBinding: {
        elementId: from.id,
        fixedPoint: [0.5, 0.5],
        mode: "orbit",
      },
      endBinding: { elementId: to.id, fixedPoint: [0.5, 0.5], mode: "orbit" },
    });
    const { widest } = await drawn([from, to, arrow], 400 / 4e7);
    expect(widest).toBeGreaterThan(390);
  });

  it("keeps the words of a shape in the shape", async () => {
    const [box, text] = API.createTextContainer();
    expect(
      (await drawn([box, text], 1 / 4, { smallNotesOnMap: true })).words.length,
    ).toBeGreaterThan(0);
  });
});
