import React from "react";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { act, fireEvent, render, withExcalidrawDimensions } from "./test-utils";

// Atlasdraw: the Shape properties panel lies over the map. It folds to a
// button so that the map under it can be pressed, and a pin gets only the
// choices that change how a pin looks.

const DESKTOP = { width: 1366, height: 768 };

const panel = () => document.querySelector('[data-testid="collar-legend"]');
const panelButton = () =>
  panel()!.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
const groups = () =>
  Array.from(panel()!.querySelectorAll("legend, h3, label.control-label")).map(
    (el) => el.textContent!.trim(),
  );

const shape = (over: object = {}) =>
  API.createElement({ type: "ellipse", ...over });

const select = (element: { id: string } | null) =>
  act(() => {
    API.setAppState({
      selectedElementIds: element ? { [element.id]: true } : {},
    });
  });

describe("the Shape properties panel", () => {
  let host: HTMLElement;
  beforeEach(async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    await render(<Excalidraw collarToolbarTarget={host} />);
  });
  afterEach(() => host.remove());

  it("folds to a button, and stays folded for the next shape until it is opened", async () => {
    await withExcalidrawDimensions(DESKTOP, async () => {
      const [a, b] = [shape(), shape()];
      API.setElements([a, b]);
      select(a);
      expect(groups().join()).toContain("Opacity");

      fireEvent.click(panelButton());
      expect(groups()).toEqual([]);
      expect(panelButton().getAttribute("aria-expanded")).toBe("false");
      expect(panelButton().getAttribute("aria-label")).toBe("Shape properties");

      select(null);
      expect(panel()).toBe(null);
      select(b);
      expect(groups()).toEqual([]);

      fireEvent.click(panelButton());
      expect(groups().join()).toContain("Opacity");
    });
  });

  it("shows a pin's colors, order and delete, and nothing else", async () => {
    await withExcalidrawDimensions(DESKTOP, async () => {
      const pin = {
        ...shape({ backgroundColor: "#a5d8ff" }),
        customData: { tool: "pin" },
      };
      API.setElements([pin]);
      select(pin);

      expect(groups()).toEqual(["Stroke", "Background", "Order", "Actions"]);
      const actions = Array.from(
        panel()!.querySelectorAll("fieldset:last-of-type button"),
      ).map((el) => el.getAttribute("aria-label"));
      expect(actions).toEqual(["Delete"]);
    });
  });

  it("has no menu that holds one tool", async () => {
    await withExcalidrawDimensions(DESKTOP, async () => {
      expect(host.querySelector(".App-toolbar__extra-tools-trigger")).toBe(
        null,
      );
    });
  });
});
