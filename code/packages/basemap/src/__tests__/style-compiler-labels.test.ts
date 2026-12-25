// SPDX-License-Identifier: MIT
// Labels from a property, and a filter by property. The compiler turns
// `style.label` into a symbol layer and `style.filter` into a filter
// expression on every layer of the data layer.

import { describe, expect, it } from "vitest";

import {
  compileFilter,
  compileLayers,
  compileSourceOptions,
  filterProblem,
  labelLayerId,
  labelProblem,
  outlineLayerId,
} from "../style-compiler";

import type { LayerStyle } from "../style";

const FONT = ["Noto Sans Regular"];

describe("compileFilter", () => {
  it('compares = and ≠ as text, so 2025 matches "2025"', () => {
    expect(
      compileFilter({ property: "year", op: "==", value: "2025" }),
    ).toEqual(["==", ["to-string", ["get", "year"]], "2025"]);
    expect(
      compileFilter({ property: "year", op: "!=", value: "2025" }),
    ).toEqual(["!=", ["to-string", ["get", "year"]], "2025"]);
  });

  it("takes any capitals for = and ≠ when asked, and only then", () => {
    expect(
      compileFilter({
        property: "kind",
        op: "!=",
        value: "Park",
        anyCase: true,
      }),
    ).toEqual(["!=", ["downcase", ["to-string", ["get", "kind"]]], "park"]);
  });

  it("compares < and > as numbers, and a feature without a number never matches", () => {
    expect(compileFilter({ property: "pop", op: "<", value: "10" })).toEqual([
      "all",
      ["!=", ["get", "pop"], null],
      ["<", ["to-number", ["get", "pop"], 1e308], 10],
    ]);
    expect(compileFilter({ property: "pop", op: ">", value: " 2.5 " })).toEqual(
      [
        "all",
        ["!=", ["get", "pop"], null],
        [">", ["to-number", ["get", "pop"], -1e308], 2.5],
      ],
    );
  });

  it("matches contains without regard to case", () => {
    expect(
      compileFilter({ property: "name", op: "contains", value: "Oak" }),
    ).toEqual(["in", "oak", ["downcase", ["to-string", ["get", "name"]]]]);
  });
});

describe("filterProblem", () => {
  it("is null for a filter the map can apply", () => {
    expect(filterProblem({ property: "n", op: "<", value: "3" })).toBeNull();
    expect(filterProblem({ property: "n", op: "==", value: "" })).toBeNull();
  });

  it("names what is missing or wrong", () => {
    expect(filterProblem({ property: "", op: "==", value: "x" })).toBe(
      "Choose a column to filter by.",
    );
    expect(filterProblem({ property: "n", op: ">", value: "ten" })).toBe(
      "Type a number to compare with < or >.",
    );
  });
});

describe("labelProblem", () => {
  it("names a missing property and a size out of range", () => {
    expect(labelProblem({ property: "name", size: 12, halo: true })).toBeNull();
    expect(labelProblem({ property: "", size: 12, halo: true })).toBe(
      "Choose a column for the labels.",
    );
    expect(labelProblem({ property: "name", size: 2, halo: true })).toBe(
      "Use a label size from 6 to 48.",
    );
    expect(
      labelProblem({
        property: "name",
        size: 12,
        halo: true,
        only: { property: "pop", op: "<", value: "many" },
      }),
    ).toBe("Type a number to compare with < or >.");
  });
});

describe("compileLayers — labels and filter", () => {
  const filtered: LayerStyle = {
    fillColor: "#0aa",
    filter: { property: "kind", op: "==", value: "school" },
  };

  it("puts the filter on every layer of the data layer", () => {
    const layers = compileLayers("dl:a", filtered, "fill");
    expect(layers.map((l) => l.id)).toEqual(["dl:a", outlineLayerId("dl:a")]);
    for (const layer of layers) {
      expect((layer as { filter?: unknown }).filter).toEqual([
        "==",
        ["to-string", ["get", "kind"]],
        "school",
      ]);
    }
  });

  it("adds no filter for a style without one", () => {
    const [layer] = compileLayers("dl:a", { fillColor: "#0aa" }, "circle");
    expect("filter" in layer).toBe(false);
  });

  it("adds a symbol layer on top for a label, in the basemap's font", () => {
    const style: LayerStyle = {
      ...filtered,
      label: { property: "name", size: 14, halo: true },
    };
    const layers = compileLayers("dl:a", style, "circle", { labelFont: FONT });
    expect(layers.map((l) => l.id)).toEqual(["dl:a", labelLayerId("dl:a")]);
    expect(layers[1]).toEqual({
      id: labelLayerId("dl:a"),
      type: "symbol",
      source: "dl:a",
      filter: ["==", ["to-string", ["get", "kind"]], "school"],
      layout: {
        "text-field": ["to-string", ["get", "name"]],
        "text-font": FONT,
        "text-size": 14,
        "text-variable-anchor": ["top", "left", "right", "bottom"],
        "text-justify": "auto",
        // The gap, then the dot's radius and outline, in text sizes.
        "text-radial-offset": ["+", 0.4, ["/", ["+", 5, 1], 14]],
      },
      paint: {
        "text-color": "#212529",
        "text-halo-color": "#ffffff",
        "text-halo-width": 1.5,
      },
    });
  });

  it("keeps a label clear of a dot that is sized by the data", () => {
    const [dot, label] = compileLayers(
      "dl:a",
      {
        strokeWidth: 2,
        size: { property: "n", min: 0, max: 9, minRadius: 3, maxRadius: 15 },
        label: { property: "name", size: 10, halo: true },
      },
      "circle",
      { labelFont: FONT },
    ) as Array<{ paint: Record<string, unknown>; layout: unknown }>;
    expect(label.layout).toMatchObject({
      "text-radial-offset": [
        "+",
        0.4,
        ["/", ["+", dot.paint["circle-radius"], 2], 10],
      ],
    });
  });

  it("labels only what passes the label's own filter", () => {
    const only = { property: "kind", op: "==", value: "school" } as const;
    const label = { property: "name", size: 12, halo: true, only };
    const [dot, text] = compileLayers("dl:a", { label }, "circle", {
      labelFont: FONT,
    }) as Array<{ filter?: unknown }>;
    expect(dot.filter).toBeUndefined();
    expect(text.filter).toEqual(compileFilter(only));

    const both = compileLayers(
      "dl:a",
      { label, points: "clusters", filter: filtered.filter },
      "circle",
      { labelFont: FONT },
    ).at(-1) as { filter?: unknown };
    expect(both.filter).toEqual([
      "all",
      ["!", ["has", "point_count"]],
      compileFilter(only),
    ]);
  });

  it("leaves out a hidden class, on every layer and in the clusters", () => {
    const style: LayerStyle = {
      expression: {
        kind: "categorical",
        property: "kind",
        asText: true,
        stops: [
          { value: "school", color: "#111" },
          { value: "park", color: "#222", hidden: true },
        ],
        fallback: "#999",
      },
    };
    const shown = [
      "!",
      ["in", ["to-string", ["get", "kind"]], ["literal", ["park"]]],
    ];
    const [dot] = compileLayers("dl:a", style, "circle");
    expect(dot).toMatchObject({ filter: shown });
    const narrowed = compileLayers(
      "dl:a",
      { ...style, filter: filtered.filter },
      "fill",
    );
    for (const layer of narrowed) {
      expect(layer).toMatchObject({
        filter: ["all", compileFilter(filtered.filter!), shown],
      });
    }
    expect(
      compileSourceOptions({ ...style, points: "clusters" }, "circle"),
    ).toMatchObject({ filter: shown });
  });

  it("runs a line's label along the line, and draws no halo when it is off", () => {
    const style: LayerStyle = {
      label: { property: "ref", size: 11, halo: false },
    };
    const label = compileLayers("dl:r", style, "line", { labelFont: FONT })[1];
    expect(label).toMatchObject({
      layout: { "symbol-placement": "line" },
      paint: { "text-halo-width": 0 },
    });
  });

  it("draws no label without a font: the basemap has no labels", () => {
    const style: LayerStyle = {
      label: { property: "name", size: 12, halo: true },
    };
    expect(compileLayers("dl:a", style, "fill").map((l) => l.id)).toEqual([
      "dl:a",
      outlineLayerId("dl:a"),
    ]);
  });
});
