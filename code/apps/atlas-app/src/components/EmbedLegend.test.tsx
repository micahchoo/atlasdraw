// SPDX-License-Identifier: AGPL-3.0-only
// The embed's legend: the layers in view, as the PDF's legend lists them
// (lib/legend.ts), kept up to date as the reader moves the map.

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw";

import {
  createDocument,
  currentDocument,
  openDocument,
} from "../state/document";

import { EmbedLegend, type LegendMap } from "./EmbedLegend";

afterEach(() => {
  cleanup();
  openDocument(createDocument());
});

/** A map that paints the data layers in `painted`, and fires `idle` on demand. */
function fakeMap(painted: Set<string>) {
  const idle = new Set<() => void>();
  const map = {
    getCanvas: () => ({ clientWidth: 800, clientHeight: 600 }),
    getBearing: () => 0,
    project: () => ({ x: -1000, y: -1000 }),
    queryRenderedFeatures: (q: { layers: string[] }) =>
      painted.has(q.layers[0]) ? [{}] : [],
    on: (_: "idle", fn: () => void) => idle.add(fn),
    off: (_: "idle", fn: () => void) => idle.delete(fn),
    settle: () => idle.forEach((fn) => fn()),
  };
  return map;
}

/** A pin or a shape at a place in the view. */
const element = (id: string, type: string, customData: object) => ({
  id,
  type,
  x: 10,
  y: 10,
  width: 50,
  height: 50,
  strokeColor: "#e03131",
  customData,
});

const api = {
  getSceneElements: () => [],
  getAppState: () => ({ scrollX: 0, scrollY: 0, zoom: { value: 1 } }),
} as unknown as ExcalidrawImperativeAPI;

function addLayer(id: string, label: string, color: string) {
  currentDocument().dispatch({
    type: "add-data-layer",
    id,
    fc: { type: "FeatureCollection", features: [] },
    label,
    style: { fillColor: color },
  });
}

describe("EmbedLegend", () => {
  it("lists the data layers painted in view, with their colours", () => {
    addLayer("dl:wells", "Wells", "#1971c2");
    addLayer("dl:roads", "Roads", "#e03131");
    const painted = new Set(["dl:wells"]);
    const map = fakeMap(painted);
    render(<EmbedLegend map={map as unknown as LegendMap} api={api} />);

    const legend = screen.getByTestId("embed-legend");
    expect(legend.textContent).toContain("Legend");
    expect(screen.getByText("Wells")).toBeTruthy();
    expect(screen.queryByText("Roads")).toBeNull();

    // The reader pans; the next idle reads the view again.
    painted.add("dl:roads");
    act(() => map.settle());
    expect(screen.getByText("Roads")).toBeTruthy();
  });

  it("shows nothing when no layer is in view", () => {
    const map = fakeMap(new Set());
    render(<EmbedLegend map={map as unknown as LegendMap} api={api} />);
    expect(screen.queryByTestId("embed-legend")).toBeNull();
  });

  it("lists a drawn shape, and not a text note: the map shows its words", () => {
    const shape = (id: string, type: string) =>
      element(id, type, { atlas: { label: `My ${type}` } });
    render(
      <EmbedLegend
        map={fakeMap(new Set()) as unknown as LegendMap}
        api={
          {
            ...api,
            getSceneElements: () => [shape("a", "arrow"), shape("t", "text")],
          } as unknown as ExcalidrawImperativeAPI
        }
      />,
    );
    expect(screen.getByText("My arrow")).toBeTruthy();
    expect(screen.queryByText("My text")).toBeNull();
  });

  it("lists only what the map does not name: no generated name, no pin", () => {
    addLayer("dl:wells", "Wells", "#1971c2");
    render(
      <EmbedLegend
        map={fakeMap(new Set(["dl:wells"])) as unknown as LegendMap}
        api={
          {
            ...api,
            getSceneElements: () => [
              element("a", "arrow", {}),
              element("p", "ellipse", { tool: "pin", pin: { title: "Hotel" } }),
            ],
          } as unknown as ExcalidrawImperativeAPI
        }
      />,
    );
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(
      ["Wells"],
    );
  });
});

describe("the key of a shared map's own page", () => {
  const SIZE = {
    property: "visitors",
    min: 12,
    max: 1900,
    minRadius: 4,
    maxRadius: 20,
  };
  const key = (painted: string[], always = false) =>
    render(
      <EmbedLegend
        map={fakeMap(new Set(painted)) as unknown as LegendMap}
        api={api}
        ownPage
        always={always}
      />,
    );
  const layer = (id: string, style: object) =>
    currentDocument().dispatch({
      type: "add-data-layer",
      id,
      fc: {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: { visitors: 12 },
            geometry: { type: "Point", coordinates: [36, -1] },
          },
        ],
      },
      label: "Places",
      style,
    });

  it("is not there when no color or size has a meaning", () => {
    layer("dl:one", { fillColor: "#1971c2" });
    key(["dl:one"]);
    expect(screen.queryByTestId("embed-legend")).toBeNull();
    cleanup();
    key(["dl:one"], true);
    expect(screen.getByTestId("embed-legend").textContent).toContain("Key");
  });

  it("says what the size of a dot means", () => {
    layer("dl:sized", { fillColor: "#1971c2", size: SIZE });
    key(["dl:sized"]);
    const size = screen.getByTestId("legend-size");
    expect(size.textContent).toContain("visitors");
    expect(size.textContent).toContain("12");
    expect(size.textContent).toContain("1,900");
  });

  it("does not explain a size the map does not draw", () => {
    layer("dl:heat", { size: SIZE, points: "clusters" });
    key(["dl:heat"], true);
    expect(screen.queryByTestId("legend-size")).toBeNull();
  });
});
