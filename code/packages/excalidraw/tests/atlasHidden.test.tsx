import { reseed } from "@atlasdraw/common";

import { exportToCanvas, exportToSvg } from "@atlasdraw/utils";

import { actionCopy, actionCut } from "../actions/actionClipboard";
import { actionDeleteSelected } from "../actions/actionDeleteSelected";
import { actionSelectAll } from "../actions/actionSelectAll";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard, Pointer } from "./helpers/ui";
import { act, render, unmountComponent } from "./test-utils";

unmountComponent();

const mouse = new Pointer("mouse");
const { h } = window;

const HIDDEN = { atlas: { hidden: true } };

/** API.createElement has no customData parameter; set it on the result. */
const hide = <T extends object>(el: T): T => ({ ...el, customData: HIDDEN });

describe("an element hidden by customData.atlas.hidden", () => {
  beforeEach(async () => {
    localStorage.clear();
    reseed(7);
    await render(<Excalidraw handleKeyboardGlobally={true} />);
    API.setElements([]);
  });

  it("is not drawn", () => {
    const shown = API.createElement({ type: "rectangle", id: "shown" });
    const hidden = hide(
      API.createElement({
        type: "rectangle",
        id: "hidden",
      }),
    );
    act(() => API.setElements([shown, hidden]));

    expect(h.app.visibleElements.map((e) => e.id)).toEqual(["shown"]);
  });

  it("does not take a click", () => {
    const hidden = hide(
      API.createElement({
        type: "rectangle",
        width: 100,
        backgroundColor: "red",
        fillStyle: "solid",
      }),
    );
    API.setElements([hidden]);

    mouse.clickAt(50, 50);

    expect(API.getSelectedElements()).toHaveLength(0);
  });

  it("is not caught by a box selection", () => {
    const hidden = hide(
      API.createElement({
        type: "rectangle",
        width: 100,
        x: 100,
        y: 100,
      }),
    );
    API.setElements([hidden]);

    mouse.downAt(50, 50);
    mouse.moveTo(250, 250);
    mouse.upAt(250, 250);

    expect(API.getSelectedElements()).toHaveLength(0);
  });

  it("hides the text bound to it", () => {
    const container = hide(
      API.createElement({
        type: "rectangle",
        id: "box",
      }),
    );
    const text = API.createElement({
      type: "text",
      id: "label",
      text: "Ward 3",
      containerId: "box",
    });
    act(() => API.setElements([container, text]));

    expect(h.app.visibleElements.map((e) => e.id)).toEqual([]);
  });

  it("is drawn again when the flag goes", () => {
    const el = hide(
      API.createElement({
        type: "rectangle",
        id: "el",
      }),
    );
    act(() => API.setElements([el]));
    act(() =>
      API.updateScene({
        elements: [{ ...el, customData: { atlas: {} }, version: 9 }],
      }),
    );

    expect(h.app.visibleElements.map((e) => e.id)).toEqual(["el"]);
  });
});

describe("a hidden element is left out of every whole-scene path", () => {
  beforeEach(async () => {
    localStorage.clear();
    reseed(7);
    await render(<Excalidraw handleKeyboardGlobally={true} />);
    API.setElements([]);
  });

  /** A 100x100 shape at the origin, and a hidden one far away. */
  const scene = () => [
    API.createElement({
      type: "rectangle",
      id: "shown",
      width: 100,
      height: 100,
    }),
    hide(
      API.createElement({
        type: "rectangle",
        id: "hidden",
        x: 500,
        y: 500,
        width: 100,
        height: 100,
      }),
    ),
  ];

  it("select all does not select it", () => {
    act(() => API.setElements(scene()));
    act(() => {
      h.app.actionManager.executeAction(actionSelectAll);
    });
    expect(API.getSelectedElements().map((e) => e.id)).toEqual(["shown"]);
  });

  it("a canvas export (PNG, PDF, copy as PNG) does not draw it", async () => {
    const canvas = await exportToCanvas({
      elements: scene(),
      files: null,
      exportPadding: 0,
    });
    expect([canvas.width, canvas.height]).toEqual([100, 100]);
  });

  it("an SVG export does not draw it", async () => {
    const svg = await exportToSvg({
      elements: scene(),
      files: null,
      exportPadding: 0,
    });
    expect(svg.getAttribute("width")).toBe("100");
  });

  it("a copy does not carry it", async () => {
    const [shown, hidden] = scene();
    // A group selection can hold a hidden member.
    act(() =>
      API.setElements([
        { ...shown, groupIds: ["g"] },
        { ...hidden, groupIds: ["g"] },
      ]),
    );
    API.setSelectedElements(h.elements.slice());
    const event = new ClipboardEvent("copy", {
      clipboardData: new DataTransfer(),
    });
    await act(() =>
      h.app.actionManager.executeAction(actionCopy, "keyboard", event),
    );
    const copied = JSON.parse(event.clipboardData!.getData("text/plain"));
    expect(copied.elements.map((e: { id: string }) => e.id)).toEqual(["shown"]);
  });
});

describe("delete and cut of a group with a hidden member", () => {
  beforeEach(async () => {
    localStorage.clear();
    reseed(7);
    await render(<Excalidraw handleKeyboardGlobally={true} />);
    API.setElements([]);
  });

  const box = (id: string, x: number) =>
    API.createElement({
      type: "rectangle",
      id,
      x,
      width: 100,
      height: 100,
      backgroundColor: "red",
      fillStyle: "solid",
      groupIds: ["g"],
    });

  const liveIds = () => h.elements.filter((e) => !e.isDeleted).map((e) => e.id);

  /** Two shown boxes and a hidden one with a label; a click selects them. */
  const clickGroup = () => {
    const label = API.createElement({
      type: "text",
      id: "label",
      text: "Ward 3",
      containerId: "hidden",
      groupIds: ["g"],
    });
    const hidden = {
      ...hide(box("hidden", 400)),
      boundElements: [{ type: "text" as const, id: "label" }],
    };
    API.setElements([box("a", 0), box("b", 200), hidden, label]);
    mouse.clickAt(50, 50);
    expect(API.getSelectedElements().map((e) => e.id)).toEqual(
      expect.arrayContaining(["a", "b", "hidden"]),
    );
  };

  it("delete keeps the hidden member and its label, and undo restores the rest", () => {
    clickGroup();
    Keyboard.keyPress("Delete");

    expect(liveIds()).toEqual(["hidden", "label"]);
    expect(API.getElement(h.elements[2]).customData).toEqual(HIDDEN);
    expect(API.getSelectedElements()).toHaveLength(0);

    Keyboard.undo();
    expect(liveIds()).toEqual(["a", "b", "hidden", "label"]);
  });

  it("cut keeps the hidden member, which the clipboard does not have", async () => {
    clickGroup();
    const event = new ClipboardEvent("cut", {
      clipboardData: new DataTransfer(),
    });
    await act(() =>
      h.app.actionManager.executeAction(actionCut, "keyboard", event),
    );

    const copied = JSON.parse(event.clipboardData!.getData("text/plain"));
    expect(copied.elements.map((e: { id: string }) => e.id)).toEqual([
      "a",
      "b",
    ]);
    expect(liveIds()).toEqual(["hidden", "label"]);
  });

  it("delete removes a hidden element that is selected alone", () => {
    const hidden = hide(box("hidden", 0));
    API.setElements([box("a", 200), hidden]);
    API.setSelectedElements([hidden]);
    act(() => {
      h.app.actionManager.executeAction(actionDeleteSelected);
    });

    expect(liveIds()).toEqual(["a"]);
  });
});
