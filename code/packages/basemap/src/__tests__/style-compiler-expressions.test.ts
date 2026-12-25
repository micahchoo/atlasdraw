// SPDX-License-Identifier: MIT
// Cover the data-driven expression branch of compileLayer, plus the determinism
// + fallback guarantees the compiler owes callers (StylePanel writes a
// LayerStyle; map render reads compileLayer output).

import { describe, expect, it } from "vitest";

import {
  compileLayer,
  compileLayers,
  compilePaint,
  defaultLayerStyle,
  outlineLayerId,
} from "../style-compiler";

import type { FeatureCollection } from "geojson";

import type { LayerStyle } from "../style";

describe("compileLayer — expressions (A6)", () => {
  it("compiles a categorical expression with 3 stops to a MapLibre match array", () => {
    const style: LayerStyle = {
      opacity: 0.7,
      expression: {
        kind: "categorical",
        property: "landuse",
        stops: [
          { value: "park", color: "#2ca02c" },
          { value: "water", color: "#1f77b4" },
          { value: "built", color: "#7f7f7f" },
        ],
        fallback: "#cccccc",
      },
    };

    const spec = compileLayer("dl:x", style, "fill");

    expect(spec.type).toBe("fill");
    const paint = (spec as any).paint;
    expect(paint["fill-color"]).toEqual([
      "match",
      ["get", "landuse"],
      "park",
      "#2ca02c",
      "water",
      "#1f77b4",
      "built",
      "#7f7f7f",
      "#cccccc",
    ]);
    expect(paint["fill-opacity"]).toBe(0.7);
  });

  it("compares as text when the style asks for it", () => {
    const paint = compilePaint(
      {
        expression: {
          kind: "categorical",
          property: "depth",
          asText: true,
          stops: [{ value: "1.5", color: "#2ca02c" }],
          fallback: "#cccccc",
        },
      },
      "circle",
    );
    expect(paint["circle-color"]).toEqual([
      "match",
      ["to-string", ["get", "depth"]],
      "1.5",
      "#2ca02c",
      "#cccccc",
    ]);
  });

  it("emits the fallback color (no match wrapper) when categorical stops are empty", () => {
    const style: LayerStyle = {
      expression: {
        kind: "categorical",
        property: "landuse",
        stops: [],
        fallback: "#abcdef",
      },
    };

    const spec = compileLayer("dl:y", style, "fill");
    const paint = (spec as any).paint;

    expect(paint["fill-color"]).toBe("#abcdef");
  });

  it("compiles a graduated linear expression with 4 stops to a MapLibre interpolate array", () => {
    const style: LayerStyle = {
      expression: {
        kind: "graduated",
        property: "population",
        method: "linear",
        stops: [
          { stop: 0, color: "#fef0d9" },
          { stop: 100, color: "#fdcc8a" },
          { stop: 500, color: "#fc8d59" },
          { stop: 1000, color: "#d7301f" },
        ],
        fallback: "#cccccc",
      },
    };

    const spec = compileLayer("dl:z", style, "fill");
    const paint = (spec as any).paint;

    expect(paint["fill-color"]).toEqual([
      "case",
      ["==", ["typeof", ["get", "population"]], "number"],
      [
        "interpolate",
        ["linear"],
        ["get", "population"],
        0,
        "#fef0d9",
        100,
        "#fdcc8a",
        500,
        "#fc8d59",
        1000,
        "#d7301f",
      ],
      "#cccccc",
    ]);
  });

  it("emits fallback when graduated stops are empty", () => {
    const style: LayerStyle = {
      expression: {
        kind: "graduated",
        property: "pop",
        method: "quantile",
        stops: [],
        fallback: "#dddddd",
      },
    };
    const spec = compileLayer("dl:empty", style, "circle");
    expect((spec as any).paint["circle-color"]).toBe("#dddddd");
  });

  it("preserves the literal-color path when expression is absent", () => {
    const style: LayerStyle = { fillColor: "#ff0000", opacity: 0.5 };
    const spec = compileLayer("dl:lit", style, "fill");
    const paint = (spec as any).paint;

    expect(paint["fill-color"]).toBe("#ff0000");
    expect(paint["fill-opacity"]).toBe(0.5);
  });

  it("applies the expression to line-color for line geometry", () => {
    const style: LayerStyle = {
      strokeWidth: 2,
      expression: {
        kind: "categorical",
        property: "class",
        stops: [{ value: "highway", color: "#ff0000" }],
        fallback: "#000000",
      },
    };
    const spec = compileLayer("dl:line", style, "line");
    const paint = (spec as any).paint;

    expect(spec.type).toBe("line");
    expect(paint["line-color"]).toEqual([
      "match",
      ["get", "class"],
      "highway",
      "#ff0000",
      "#000000",
    ]);
    expect(paint["line-width"]).toBe(2);
  });

  it("applies the expression to circle-color for circle geometry", () => {
    const style: LayerStyle = {
      expression: {
        kind: "graduated",
        property: "score",
        method: "linear",
        stops: [
          { stop: 0, color: "#000000" },
          { stop: 1, color: "#ffffff" },
        ],
        fallback: "#888888",
      },
    };
    const spec = compileLayer("dl:circ", style, "circle");
    const paint = (spec as any).paint;

    expect(spec.type).toBe("circle");
    expect(paint["circle-color"]).toEqual([
      "case",
      ["==", ["typeof", ["get", "score"]], "number"],
      ["interpolate", ["linear"], ["get", "score"], 0, "#000000", 1, "#ffffff"],
      "#888888",
    ]);
  });

  it("is deterministic: same LayerStyle in → byte-equal MapLibre output", () => {
    const style: LayerStyle = {
      opacity: 0.6,
      expression: {
        kind: "categorical",
        property: "kind",
        stops: [
          { value: "a", color: "#111111" },
          { value: 2, color: "#222222" },
        ],
        fallback: "#000000",
      },
    };

    const a = compileLayer("dl:det", style, "fill");
    const b = compileLayer("dl:det", style, "fill");

    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
    expect(a).toEqual(b);
  });
});

// ---------------------------------------------------------------------------
// compilePaint — the paint block, split out so incremental style edits
// (atlas-app's setPaintProperty diff) share ONE translation with addLayer.
// ---------------------------------------------------------------------------

describe("compilePaint — single source of paint truth", () => {
  const STYLE: LayerStyle = {
    fillColor: "#0aa",
    strokeColor: "#077",
    strokeWidth: 2,
    opacity: 0.4,
  };

  it.each(["fill", "line", "circle"] as const)(
    "matches the paint block compileLayer emits for %s",
    (geometryType) => {
      const spec = compileLayer("dl:x", STYLE, geometryType);
      expect(compilePaint(STYLE, geometryType)).toEqual((spec as any).paint);
    },
  );

  it("always emits every property so two paints are diffable", () => {
    expect(Object.keys(compilePaint({}, "fill"))).toEqual([
      "fill-color",
      "fill-opacity",
    ]);
  });
});

describe("compileLayers — every layer of one data layer", () => {
  const STYLE: LayerStyle = {
    fillColor: "#0aa",
    strokeColor: "#123456",
    strokeWidth: 3,
    opacity: 0.4,
  };

  it("gives a polygon layer an outline line in the stroke colour and width", () => {
    const layers = compileLayers("dl:p", STYLE, "fill");
    expect(layers.map((l) => [l.id, l.type])).toEqual([
      ["dl:p", "fill"],
      [outlineLayerId("dl:p"), "line"],
    ]);
    expect(layers[1]).toMatchObject({
      source: "dl:p",
      paint: { "line-color": "#123456", "line-width": 3, "line-opacity": 1 },
    });
  });

  it("draws a line layer in the stroke colour", () => {
    const layers = compileLayers("dl:l", STYLE, "line");
    expect(layers).toHaveLength(1);
    expect(layers[0]).toMatchObject({
      type: "line",
      paint: { "line-color": "#123456", "line-width": 3 },
    });
  });

  it("gives a point layer one circle layer", () => {
    expect(compileLayers("dl:c", STYLE, "circle").map((l) => l.type)).toEqual([
      "circle",
    ]);
  });
});

describe("defaultLayerStyle", () => {
  const layer = (type: string) =>
    ({
      type: "FeatureCollection",
      features: [
        { type: "Feature", properties: {}, geometry: null },
        {
          type: "Feature",
          properties: {},
          geometry: { type, coordinates: [] },
        },
      ],
    } as unknown as FeatureCollection);

  it("starts points solid, and lets the map show through an area", () => {
    expect(defaultLayerStyle(layer("Point")).opacity).toBe(1);
    expect(defaultLayerStyle(layer("MultiPoint")).opacity).toBe(1);
    expect(defaultLayerStyle(layer("Polygon")).opacity).toBe(0.5);
  });
});
