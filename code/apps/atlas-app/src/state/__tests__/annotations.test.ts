// SPDX-License-Identifier: AGPL-3.0-only
//
// Annotations are scene elements. These tests run the row selector and the
// commands against a stateful scene stand-in, and read the scene back.

import { afterEach, describe, expect, it } from "vitest";

import { documentFrame, toScene } from "@atlasdraw/geo";

import {
  annotationRows,
  deleteAnnotation,
  moveAnnotation,
  renameAnnotation,
  setAnnotationVisible,
} from "../annotations";
import { bindScene, useSceneStore } from "../scene";

import { makeFakeExcalidraw } from "./fixtures/documentWorld";

import type { FakeSceneElement } from "./fixtures/documentWorld";

const frame = documentFrame(13.4, 52.5);

/**
 * A 100 × 80 rectangle in world coordinates, centred on (lng, lat), with
 * customData the panel does not own.
 */
function worldRect(id: string, lng = 13.4, lat = 52.5): FakeSceneElement {
  const c = toScene(frame, lng, lat);
  return {
    id,
    type: "rectangle",
    version: 3,
    versionNonce: 1,
    index: "a0",
    x: c.x - 50,
    y: c.y - 40,
    width: 100,
    height: 80,
    opacity: 100,
    isDeleted: false,
    customData: { _data: { source: "survey" } },
  };
}

const plain = (id: string, index: string): FakeSceneElement => ({
  id,
  type: "rectangle",
  version: 1,
  versionNonce: 1,
  index,
  isDeleted: false,
});

describe("annotationRows", () => {
  it("gives one row per live element, in scene order, with a generated label", () => {
    const rows = annotationRows([
      worldRect("a"),
      { ...plain("gone", "a1"), isDeleted: true },
      { ...plain("b", "a2"), type: "ellipse" },
    ]);

    expect(rows.map((r) => [r.id, r.label, r.order])).toEqual([
      ["a", "Rectangle", 0],
      ["b", "Ellipse", 1],
    ]);
    expect(rows[0]).toMatchObject({ visible: true, named: false });
  });

  it("carries the shape's fill, or its line when it has none; an image has neither", () => {
    const rows = annotationRows([
      {
        ...plain("filled", "a0"),
        strokeColor: "#1e1e1e",
        backgroundColor: "#ffc9c9",
      },
      {
        ...plain("open", "a1"),
        strokeColor: "#e03131",
        backgroundColor: "transparent",
      },
      { ...plain("photo", "a2"), type: "image", strokeColor: "transparent" },
    ]);
    expect(rows.map((r) => r.color)).toEqual(["#ffc9c9", "#e03131", null]);
  });

  it("gives a shape that draws no fill the colour of its line", () => {
    // Every new element gets the current background, drawn or not.
    const red = { strokeColor: "#1971c2", backgroundColor: "#ffc9c9" };
    const open: [number, number][] = [
      [0, 0],
      [100, 0],
      [100, 100],
    ];
    const rows = annotationRows([
      { ...plain("arrow", "a0"), ...red, type: "arrow", points: open },
      { ...plain("text", "a1"), ...red, type: "text" },
      { ...plain("path", "a2"), ...red, type: "line", points: open },
      {
        ...plain("area", "a3"),
        ...red,
        type: "line",
        points: [...open, [0, 0]],
      },
    ]);
    expect(rows.map((r) => r.color)).toEqual([
      "#1971c2",
      "#1971c2",
      "#1971c2",
      "#ffc9c9",
    ]);
  });

  it("names a pin by its title, or Pin: never by its shape or its place", () => {
    const pin = (id: string, customData: Record<string, unknown>) => ({
      ...worldRect(id),
      type: "ellipse",
      customData: { tool: "pin", ...customData },
    });
    const labels = annotationRows([
      pin("a", { pin: { title: "Lunch" } }),
      pin("b", {}),
      // A name from the panel of an older version, before the title.
      pin("c", { atlas: { label: "Gate" } }),
      pin("d", { atlas: { label: "Gate" }, pin: { title: "Parking" } }),
    ]).map((r) => r.label);
    expect(labels).toEqual(["Lunch", "Pin", "Gate", "Parking"]);
  });

  it("leaves out text bound to a container: it belongs to its container's row", () => {
    const rows = annotationRows([
      plain("box", "a0"),
      { ...plain("label", "a1"), type: "text", containerId: "box" },
    ]);

    expect(rows.map((r) => r.id)).toEqual(["box"]);
  });

  it("reads the user's label and the hidden flag from customData.atlas", () => {
    const el = {
      ...worldRect("a"),
      customData: {
        ...worldRect("a").customData,
        atlas: { label: "Ward 3", hidden: true },
      },
    };

    expect(annotationRows([el])[0]).toMatchObject({
      label: "Ward 3",
      named: true,
      visible: false,
    });
  });
});

describe("annotation commands write the element", () => {
  it("rename sets customData.atlas.label, keeps the rest of customData, and raises the version", () => {
    const fx = makeFakeExcalidraw([worldRect("a")]);

    renameAnnotation(fx.api, "a", "Ward 3");

    const el = fx.all()[0];
    expect(el.customData?.atlas).toEqual({ label: "Ward 3" });
    expect(el.customData?._data).toEqual(worldRect("a").customData?._data);
    expect(el.version).toBe(4);
  });

  it("rename of a pin changes its title, which the map shows", () => {
    const fx = makeFakeExcalidraw([
      {
        ...worldRect("p"),
        type: "ellipse",
        customData: { tool: "pin", pin: { title: "Lunch", description: "x" } },
      },
    ]);
    renameAnnotation(fx.api, "p", "Late lunch");
    expect(fx.all()[0].customData).toEqual({
      tool: "pin",
      pin: { title: "Late lunch", description: "x" },
    });
    expect(annotationRows(fx.all())[0].label).toBe("Late lunch");
  });

  it("hide sets the flag and leaves opacity alone; show removes the flag", () => {
    const fx = makeFakeExcalidraw([worldRect("a")]);

    setAnnotationVisible(fx.api, "a", false);
    expect(fx.all()[0].customData?.atlas).toEqual({ hidden: true });
    expect(fx.all()[0].opacity).toBe(100);

    setAnnotationVisible(fx.api, "a", true);
    expect(fx.all()[0].customData?.atlas).toEqual({});
    expect(annotationRows(fx.all())[0].visible).toBe(true);
  });

  it("hiding takes the element and its bound text out of the selection", () => {
    const fx = makeFakeExcalidraw([
      plain("box", "a0"),
      { ...plain("label", "a1"), type: "text", containerId: "box" },
      plain("other", "a2"),
    ]);
    fx.api.updateScene({
      appState: {
        selectedElementIds: { box: true, label: true, other: true },
        selectedLinearElement: { elementId: "box" } as never,
      },
    });

    setAnnotationVisible(fx.api, "box", false);
    expect(fx.api.getAppState().selectedElementIds).toEqual({ other: true });
    expect(fx.api.getAppState().selectedLinearElement).toBeNull();

    setAnnotationVisible(fx.api, "box", true);
    expect(fx.api.getAppState().selectedElementIds).toEqual({ other: true });
  });

  it("delete marks the element and its bound text deleted", () => {
    const fx = makeFakeExcalidraw([
      plain("box", "a0"),
      { ...plain("label", "a1"), type: "text", containerId: "box" },
      plain("other", "a2"),
    ]);

    deleteAnnotation(fx.api, "box");

    expect(fx.api.getSceneElements().map((e) => e.id)).toEqual(["other"]);
  });

  it("move puts the element at the row position and keeps the indices ascending", () => {
    const fx = makeFakeExcalidraw([
      plain("a", "a0"),
      plain("b", "a1"),
      plain("c", "a2"),
    ]);

    moveAnnotation(fx.api, "a", 2);

    expect(annotationRows(fx.all()).map((r) => r.id)).toEqual(["b", "c", "a"]);
    const indices = fx.all().map((e) => e.index as string);
    expect([...indices].sort()).toEqual(indices);
  });

  it("an undo that puts the old element back brings back its label and hidden flag", () => {
    const fx = makeFakeExcalidraw([worldRect("a")]);
    renameAnnotation(fx.api, "a", "Ward 3");
    setAnnotationVisible(fx.api, "a", false);
    const before = fx.all()[0];

    fx.setElements([{ ...before, isDeleted: true }]);
    fx.setElements([before]);

    expect(annotationRows(fx.all())[0]).toMatchObject({
      label: "Ward 3",
      visible: false,
    });
  });
});

describe("the scene store", () => {
  let unbind: () => void = () => {};
  afterEach(() => unbind());

  it("publishes a new elements list when the drawing changes, and not for a pan", () => {
    const fx = makeFakeExcalidraw([worldRect("a")]);
    unbind = bindScene(fx.api);
    let published = 0;
    const unsub = useSceneStore.subscribe(() => {
      published += 1;
    });

    // A viewport change: onChange with the same elements.
    fx.setElements([...fx.all()]);
    expect(published).toBe(0);

    renameAnnotation(fx.api, "a", "Ward 3");
    expect(published).toBe(1);
    expect(annotationRows(useSceneStore.getState().elements)[0].label).toBe(
      "Ward 3",
    );
    unsub();
  });
});

describe("the name of a shape the user has not named", () => {
  const names = (...elements: FakeSceneElement[]) =>
    annotationRows(elements).map((r) => [r.label, r.named]);
  const words = (text: string): FakeSceneElement => ({
    ...plain("t", "a0"),
    type: "text",
    text,
  });

  it("is its kind, with a number from the second one on, and never a place", () => {
    expect(
      names(
        worldRect("a"),
        { ...plain("b", "a1"), type: "arrow" },
        worldRect("c", -74, 40.7),
        { ...plain("d", "a3"), type: "freedraw" },
        worldRect("e", 0, 0),
      ),
    ).toEqual([
      ["Rectangle", false],
      ["Arrow", false],
      ["Rectangle 2", false],
      ["Freehand line", false],
      ["Rectangle 3", false],
    ]);
  });

  it("skips a number that a name of the user's already has", () => {
    const named = {
      ...worldRect("a"),
      customData: { atlas: { label: "Rectangle 2" } },
    };
    expect(names(worldRect("b"), named, worldRect("c"))).toEqual([
      ["Rectangle", false],
      ["Rectangle 2", true],
      ["Rectangle 3", false],
    ]);
  });

  it("is the words the shape holds", () => {
    const label = (text: string, extra = {}) => ({
      ...plain("label", "a1"),
      type: "text",
      containerId: "box",
      text,
      ...extra,
    });
    expect(
      names(
        plain("box", "a0"),
        // Broken to fit the box; the user's own line has no break.
        label("PARK\nING\nallowed here", {
          originalText: "PARKING allowed here",
        }),
      ),
    ).toEqual([["PARKING allowed here", true]]);
    expect(names(plain("box", "a0"), label(" "))).toEqual([
      ["Rectangle", false],
    ]);
    expect(
      names(plain("box", "a0"), label("Gone", { isDeleted: true })),
    ).toEqual([["Rectangle", false]]);
  });

  it("is a text note's own first words", () => {
    expect(names(words("Fires cluster\n  near the centre"))).toEqual([
      ["Fires cluster near the centre", true],
    ]);
    expect(
      names(words("Meet at the north gate, not the main one, at ten o'clock")),
    ).toEqual([["Meet at the north gate, not the main…", true]]);
    expect(names(words("a".repeat(60)))).toEqual([
      [`${"a".repeat(40)}…`, true],
    ]);
    expect(names(words(" "))).toEqual([["Text", false]]);
  });
});
