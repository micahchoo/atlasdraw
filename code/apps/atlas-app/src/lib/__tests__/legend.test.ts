// SPDX-License-Identifier: AGPL-3.0-only
// The export legend must describe the exported page, not the document.

import { describe, it, expect, vi } from "vitest";

import { compilePaint } from "@atlasdraw/basemap";

import {
  buildLegendEntries,
  renderedFeatures,
  visibleAnnotationIds,
  type LegendSource,
  visibleRasterIds,
} from "../legend";

import type { OverlayEntry } from "../../state/document";

function dataLayer(
  id: string,
  overrides: Partial<Extract<OverlayEntry, { kind: "data" }>> = {},
): OverlayEntry {
  return {
    kind: "data",
    id,
    label: id,
    visible: true,
    order: 0,
    featureCount: 1,
    geometryKind: "fill",
    style: { fillColor: "#0aa" },
    ...overrides,
  } as OverlayEntry;
}

function annotation(
  id: string,
  color: string | null = null,
  named = true,
): LegendSource {
  return {
    kind: "annotation",
    id,
    label: id,
    visible: true,
    named,
    order: 0,
    color,
  };
}

function raster(
  id: string,
  overrides: Partial<Extract<OverlayEntry, { kind: "raster" }>> = {},
): OverlayEntry {
  return {
    kind: "raster",
    id,
    label: id,
    visible: true,
    order: 0,
    // A 1° square with its top-left at (0°, 1°N).
    corners: [
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ],
    opacity: 1,
    imageKey: "k",
    ...overrides,
  } as OverlayEntry;
}

const APPSTATE = { scrollX: 0, scrollY: 0, zoom: { value: 1 } };

/** The layers a map painted, from a stub that paints whole layers. */
const painted = (...ids: string[]) =>
  new Map(ids.map((id) => [id, [{ properties: {} }]]));

describe("renderedFeatures", () => {
  it("keeps only layers with a feature painted in the current view", () => {
    const map = {
      queryRenderedFeatures: vi.fn(({ layers }: { layers: string[] }) =>
        layers[0] === "dl:in" ? [{}] : [],
      ),
    } as unknown as import("maplibre-gl").Map;

    expect([...renderedFeatures(map, ["dl:in", "dl:out"]).keys()]).toEqual([
      "dl:in",
    ]);
  });

  it("asks per layer, so a stale id cannot blank the whole legend", () => {
    // Models MapLibre 4.7.1: an id absent from the style does not throw — it
    // fires an ErrorEvent and returns [] for the ENTIRE query. Batching all
    // ids into one call would therefore return nothing at all here.
    const map = {
      queryRenderedFeatures: vi.fn(({ layers }: { layers: string[] }) =>
        layers.includes("dl:gone") ? [] : [{}],
      ),
    } as unknown as import("maplibre-gl").Map;

    expect([
      ...renderedFeatures(map, ["dl:a", "dl:gone", "dl:b"]).keys(),
    ]).toEqual(["dl:a", "dl:b"]);
    // One call per id is the mechanism, not an implementation detail: assert
    // it, or a future "optimisation" back to a single call passes this test
    // while reintroducing the blanking bug.
    expect(map.queryRenderedFeatures).toHaveBeenCalledTimes(3);
  });

  it("survives a query that throws, for a future MapLibre that does", () => {
    const map = {
      queryRenderedFeatures: vi.fn(({ layers }: { layers: string[] }) => {
        if (layers[0] === "dl:gone") {
          throw new Error("Layer 'dl:gone' does not exist in the map's style");
        }
        return [{}];
      }),
    } as unknown as import("maplibre-gl").Map;

    expect([
      ...renderedFeatures(map, ["dl:a", "dl:gone", "dl:b"]).keys(),
    ]).toEqual(["dl:a", "dl:b"]);
  });
});

describe("visibleAnnotationIds", () => {
  const inside = { id: "in", x: 10, y: 10, width: 50, height: 50 };
  const offRight = { id: "right", x: 900, y: 10, width: 20, height: 20 };
  const offTop = { id: "top", x: 10, y: -200, width: 20, height: 20 };
  const straddling = { id: "straddle", x: -10, y: 10, width: 40, height: 40 };

  it("keeps elements inside or straddling the frame, drops those outside", () => {
    const ids = visibleAnnotationIds(
      [inside, offRight, offTop, straddling],
      APPSTATE,
      800,
      600,
    );
    expect(ids).toEqual(new Set(["in", "straddle"]));
  });

  it("turns the frame with the map: a turned export shows other corners", () => {
    // 800 x 600 frame, turned 90 degrees about its centre (400, 300).
    // Off the top when north is up, on the left edge when turned.
    const offTopNorthUp = {
      id: "top-in",
      x: 380,
      y: -100,
      width: 40,
      height: 40,
    };
    // In the top-right corner when north is up, off the top when turned.
    const corner = { id: "corner", x: 720, y: 20, width: 60, height: 40 };
    expect(
      visibleAnnotationIds([offTopNorthUp, corner], APPSTATE, 800, 600),
    ).toEqual(new Set(["corner"]));
    expect(
      visibleAnnotationIds([offTopNorthUp, corner], APPSTATE, 800, 600, 90),
    ).toEqual(new Set(["top-in"]));
  });

  it("applies scroll and zoom, not raw scene coordinates", () => {
    // Scene x=900 is off-frame at scroll 0, but scrolling the canvas left by
    // 400 brings it to screen x=500 — inside an 800px frame.
    const ids = visibleAnnotationIds(
      [offRight],
      { scrollX: -400, scrollY: 0, zoom: { value: 1 } },
      800,
      600,
    );
    expect(ids).toEqual(new Set(["right"]));

    // At 0.5 zoom the same element lands at screen x=250, also inside.
    const zoomed = visibleAnnotationIds(
      [offRight],
      { scrollX: 0, scrollY: 0, zoom: { value: 0.5 } },
      800,
      600,
    );
    expect(zoomed).toEqual(new Set(["right"]));
  });

  it("ignores deleted elements", () => {
    const ids = visibleAnnotationIds(
      [{ ...inside, isDeleted: true }],
      APPSTATE,
      800,
      600,
    );
    expect(ids.size).toBe(0);
  });
});

describe("visibleRasterIds", () => {
  // 100 screen px per degree, lng right and lat up, origin at (0°, 0°) + offset.
  const project =
    (offsetX: number, offsetY: number) =>
    ([lng, lat]: [number, number]) => ({
      x: offsetX + lng * 100,
      y: offsetY - lat * 100,
    });

  it("keeps a raster whose corners overlap the frame, drops one beside it", () => {
    const entries = [raster("rl:in"), raster("rl:hidden", { visible: false })];
    // The square spans x 50..150, y 100..200 in an 800 × 600 frame.
    expect(visibleRasterIds(entries, project(50, 200), 800, 600)).toEqual(
      new Set(["rl:in", "rl:hidden"]),
    );
    // Moved to x 900..1000: wholly right of the frame.
    expect(visibleRasterIds(entries, project(900, 200), 800, 600)).toEqual(
      new Set(),
    );
  });

  it("keeps a raster that covers the whole frame", () => {
    const big = raster("rl:big", {
      corners: [
        [-10, 10],
        [10, 10],
        [10, -10],
        [-10, -10],
      ],
    });
    expect(visibleRasterIds([big], project(400, 300), 800, 600)).toEqual(
      new Set(["rl:big"]),
    );
  });
});

describe("buildLegendEntries", () => {
  it("draws a line layer's swatch in its stroke colour, the colour on the map", () => {
    const entries = buildLegendEntries(
      [
        dataLayer("dl:roads", {
          geometryKind: "line",
          style: { fillColor: "#0aa", strokeColor: "#c00" },
        }),
        dataLayer("dl:parcels", {
          style: { fillColor: "#0aa", strokeColor: "#c00" },
        }),
      ],
      {
        rendered: painted("dl:roads", "dl:parcels"),
        visibleAnnotationIds: new Set(),
        visibleRasterIds: new Set(),
      },
    );
    expect(entries.map((e) => [e.id, e.color])).toEqual([
      ["dl:roads", "#c00"],
      ["dl:parcels", "#0aa"],
    ]);
  });

  const ctx = {
    rendered: painted("dl:painted"),
    visibleAnnotationIds: new Set(["ann-in"]),
    visibleRasterIds: new Set(["rl:in"]),
  };

  it("never lists a tile layer: it is a backdrop, credited in the attribution", () => {
    const entries = buildLegendEntries(
      [
        {
          kind: "tile",
          id: "tl:aerial",
          label: "Aerial",
          visible: true,
          order: 0,
          opacity: 1,
          url: "https://t.example.org/{z}/{x}/{y}.png",
        },
        dataLayer("dl:painted"),
      ],
      {
        ...ctx,
        // Even an id that some other set holds by mistake.
        visibleAnnotationIds: new Set(["tl:aerial"]),
      },
    );
    expect(entries.map((e) => e.id)).toEqual(["dl:painted"]);
  });

  it("lists a visible raster in view and drops one out of view", () => {
    const entries = buildLegendEntries(
      [raster("rl:in"), raster("rl:out")],
      ctx,
    );
    expect(entries.map((e) => e.id)).toEqual(["rl:in"]);
  });

  it("drops hidden layers even when they are in view", () => {
    const entries = buildLegendEntries(
      [dataLayer("dl:painted", { visible: false })],
      ctx,
    );
    expect(entries).toEqual([]);
  });

  it("drops visible layers that painted nothing in this view", () => {
    const entries = buildLegendEntries(
      [dataLayer("dl:painted"), dataLayer("dl:elsewhere")],
      ctx,
    );
    expect(entries.map((e) => e.id)).toEqual(["dl:painted"]);
  });

  it("drops annotations outside the exported frame", () => {
    const entries = buildLegendEntries(
      [annotation("ann-in"), annotation("ann-out")],
      ctx,
    );
    expect(entries.map((e) => e.id)).toEqual(["ann-in"]);
  });

  it("drops a shape that nobody named: its kind is no meaning", () => {
    const entries = buildLegendEntries(
      [annotation("ann-in", "#e03131", false)],
      ctx,
    );
    expect(entries).toEqual([]);
  });

  it("says what the size of a dot means, once for the layer", () => {
    const size = {
      property: "visitors_per_day",
      min: 12,
      max: 3400,
      minRadius: 3,
      maxRadius: 15,
    };
    const names = (points?: "heatmap") =>
      buildLegendEntries(
        [
          dataLayer("dl:painted", {
            label: "Places",
            geometryKind: "circle",
            style: { fillColor: "#0aa", size, points },
          }),
        ],
        ctx,
      ).map((e) => [e.name, e.color]);
    expect(names()).toEqual([
      ["Places", "#0aa"],
      ["Dot size: visitors_per_day, 12 to 3,400", null],
    ]);
    // A heatmap has no dots.
    expect(names("heatmap")).toEqual([["Places", null]]);
  });

  it("carries the colour of the data layer and of the drawn shape", () => {
    const entries = buildLegendEntries(
      [
        dataLayer("dl:painted", { style: { fillColor: "#3a3" } }),
        annotation("ann-in", "#e03131"),
      ],
      ctx,
    );
    expect(entries).toEqual([
      { id: "dl:painted", name: "dl:painted", color: "#3a3" },
      { id: "ann-in", name: "ann-in", color: "#e03131" },
    ]);
  });

  it("gives a data layer with no fill the colour the map gives it", () => {
    const [entry] = buildLegendEntries(
      [dataLayer("dl:painted", { style: {} })],
      ctx,
    );
    expect(entry.color).toBe(compilePaint({}, "fill")["fill-color"]);
  });

  const byType = (id: string, label: string) =>
    dataLayer(id, {
      label,
      geometryKind: "circle",
      style: {
        fillColor: "#0aa",
        expression: {
          kind: "categorical",
          property: "type",
          asText: true,
          stops: [
            { value: "school", color: "#1971c2" },
            { value: "clinic", color: "#e03131" },
            { value: "depot", color: "#2f9e44" },
          ],
          fallback: "#cccccc",
        },
      },
    });
  const typed = (...types: Array<string | null>) =>
    types.map((type) => ({ properties: { type } }));

  it("lists the classes on the page, and Other only when something is in it", () => {
    const layers = [byType("dl:painted", "Sites")];
    const names = (...types: Array<string | null>) =>
      buildLegendEntries(layers, {
        ...ctx,
        rendered: new Map([["dl:painted", typed(...types)]]),
      }).map((e) => [e.name, e.color]);
    expect(names("clinic", "school", "clinic")).toEqual([
      ["school", "#1971c2"],
      ["clinic", "#e03131"],
    ]);
    expect(names("clinic", null)).toEqual([
      ["clinic", "#e03131"],
      ["Other", "#cccccc"],
    ]);
  });

  it("names the layer beside a class only when two layers have classes", () => {
    const entries = buildLegendEntries(
      [byType("dl:painted", "Sites"), byType("dl:old", "Sites 1990")],
      {
        ...ctx,
        rendered: new Map([
          ["dl:painted", typed("school")],
          ["dl:old", typed("school")],
        ]),
      },
    );
    expect(entries.map((e) => e.name)).toEqual([
      "school (Sites)",
      "school (Sites 1990)",
    ]);
    expect(new Set(entries.map((e) => e.id)).size).toBe(2);
  });

  it("lists the steps of a layer coloured by a number", () => {
    const entries = buildLegendEntries(
      [
        dataLayer("dl:painted", {
          label: "Wards",
          style: {
            expression: {
              kind: "graduated",
              property: "people",
              method: "linear",
              stops: [
                { stop: 0, color: "#fff" },
                { stop: 12000, color: "#08306b" },
              ],
              fallback: "#cccccc",
            },
          },
        }),
      ],
      {
        ...ctx,
        rendered: new Map([["dl:painted", [{ properties: { people: 5 } }]]]),
      },
    );
    expect(entries.map((e) => [e.name, e.color])).toEqual([
      ["people 0", "#fff"],
      ["people 12,000", "#08306b"],
    ]);
  });

  it("gives no swatch to an image or a heatmap: no one colour is theirs", () => {
    const entries = buildLegendEntries(
      [
        raster("rl:in"),
        dataLayer("dl:painted", {
          geometryKind: "circle",
          style: { fillColor: "#0aa", points: "heatmap" },
        }),
      ],
      ctx,
    );
    expect(entries.map((e) => e.color)).toEqual([null, null]);
  });
});
