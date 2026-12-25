// SPDX-License-Identifier: AGPL-3.0-only
// StylePanel tests.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Color, createExpression } from "@maplibre/maplibre-gl-style-spec";

import { compilePaint } from "@atlasdraw/basemap";

import { StylePanel } from "../StylePanel";

import {
  createDocument,
  currentDocument,
  openDocument,
} from "../../state/document";

import type { FeatureCollection } from "geojson";

// Sample FC with both string and numeric properties for property-introspection.
const sampleFc: FeatureCollection = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { kind: "park", population: 100 },
      geometry: { type: "Point", coordinates: [0, 0] },
    },
    {
      type: "Feature",
      properties: { kind: "water", population: 500 },
      geometry: { type: "Point", coordinates: [1, 1] },
    },
    {
      type: "Feature",
      properties: { kind: "built", population: 900 },
      geometry: { type: "Point", coordinates: [2, 2] },
    },
  ],
};

// Resolved via dirname, not `new URL(…, import.meta.url)`: vite rewrites that
// literal pattern into a served asset URL (http://localhost:3000/…), which
// fileURLToPath rejects.
const STYLE_PANEL_CSS = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "styles",
  "StylePanel.module.css",
);

/**
 * Every declaration block whose selector mentions `.panel`, concatenated.
 *
 * The runtime cannot answer this question: vitest injects no CSS modules, so
 * `getComputedStyle(panel).position` is `""` whether or not the rule exists.
 * The stylesheet is the only place the dialog framing can come back, so the
 * stylesheet is what gets asserted.
 *
 * ALL matching blocks, not the first `^\.panel {`: a `@media` block, a
 * `.panel.foo` compound or a second `.panel` rule further down could put the
 * framing back without this test noticing, which is the same
 * looks-like-a-check-but-isn't problem that let the original version of this
 * test pass against `position: absolute`.
 */
function panelRuleBody(): string {
  const css = readFileSync(STYLE_PANEL_CSS, "utf8");
  const blocks = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)]
    .filter(([, selector]) => /(^|[\s,])\.panel\b/.test(selector))
    .map(([, , body]) => body);
  if (blocks.length === 0) {
    throw new Error(`no .panel rule found in ${STYLE_PANEL_CSS}`);
  }
  return blocks.join("\n");
}

/** Open a new map with one point layer that holds `fc`. */
function open(fc: FeatureCollection) {
  openDocument(createDocument());
  currentDocument().dispatch({
    type: "add-data-layer",
    id: "dl:t1",
    fc,
    label: "Test layer",
    style: { fillColor: "#0aa", opacity: 1 },
  });
}

/** The same, with one point for each row of columns. */
const seed = (rows: Array<Record<string, unknown>>) =>
  open({
    type: "FeatureCollection",
    features: rows.map((properties, i) => ({
      type: "Feature",
      properties,
      geometry: { type: "Point", coordinates: [i, i] },
    })),
  });

function style() {
  const entry = currentDocument()
    .snapshot()
    .overlays.find((e) => e.id === "dl:t1");
  if (entry?.kind !== "data") {
    throw new Error("the layer is gone");
  }
  return entry.style;
}

function categorical() {
  const { expression } = style();
  if (expression?.kind !== "categorical") {
    throw new Error("not colored by category");
  }
  return expression;
}

function graduated() {
  const { expression } = style();
  if (expression?.kind !== "graduated") {
    throw new Error("not colored by number");
  }
  return expression;
}

beforeEach(() => open(sampleFc));

afterEach(() => {
  cleanup();
});

describe("StylePanel", () => {
  it("opens on one color, and each way to color applies when it is chosen", () => {
    render(<StylePanel layerId="dl:t1" />);
    const selected = (tab: string) =>
      screen.getByTestId(`style-tab-${tab}`).getAttribute("aria-pressed");
    expect(selected("single")).toBe("true");

    fireEvent.click(screen.getByTestId("style-tab-categorical"));
    expect(selected("categorical")).toBe("true");
    expect(style().expression?.kind).toBe("categorical");

    fireEvent.click(screen.getByTestId("style-tab-graduated"));
    expect(selected("graduated")).toBe("true");
    expect(style().expression?.kind).toBe("graduated");

    fireEvent.click(screen.getByTestId("style-tab-single"));
    expect(selected("single")).toBe("true");
    expect(style().expression).toBeUndefined();
  });

  it("the color applies when it changes", () => {
    render(<StylePanel layerId="dl:t1" />);
    fireEvent.change(screen.getByTestId("style-single-color"), {
      target: { value: "#ff8800" },
    });
    expect(style().fillColor).toBe("#ff8800");
  });

  it("by category fills in the values of the column, the most frequent first, each with its own color", () => {
    seed(
      ["fire", "noise", "fire", "burglary", "noise", "fire"].map((type, i) => ({
        date: `2026-01-0${i + 1}`,
        type,
      })),
    );
    render(<StylePanel layerId="dl:t1" />);
    // It starts with a column whose values repeat, not with 6 dates.
    fireEvent.click(screen.getByTestId("style-tab-categorical"));

    const { stops, property } = categorical();
    expect(property).toBe("type");
    expect(stops.map((s) => s.value)).toEqual(["fire", "noise", "burglary"]);
    expect(new Set(stops.map((s) => s.color)).size).toBe(3);
    expect(screen.getByTestId("cat-stop-list").textContent).toContain("noise");
    // Every row has a type, so nothing is "Other".
    expect(screen.queryByTestId("cat-fallback")).toBeNull();

    fireEvent.change(screen.getByTestId("cat-property"), {
      target: { value: "date" },
    });
    expect(categorical().stops).toHaveLength(6);

    fireEvent.change(screen.getByTestId("cat-stop-color-1"), {
      target: { value: "#123456" },
    });
    expect(categorical().stops[1].color).toBe("#123456");
  });

  it("names 12 values, and the rest and the empty ones are Other", () => {
    seed([
      ...Array.from({ length: 14 }, (_, i) => ({ ward: `W${i}` })),
      { ward: "W13" },
      { ward: "" },
    ]);
    render(<StylePanel layerId="dl:t1" />);
    fireEvent.click(screen.getByTestId("style-tab-categorical"));
    const values = categorical().stops.map((s) => s.value);
    expect(values).toHaveLength(12);
    expect(values[0]).toBe("W13");
    expect(values).not.toContain("");
    expect(screen.getByTestId("cat-fallback")).toBeTruthy();
  });

  it("colors numbers, decimals and yes/no values by category too", () => {
    const draws = (value: unknown) => {
      const color = compilePaint(style(), "circle")["circle-color"];
      const made = createExpression(color, "circle-color", {
        type: "color",
      } as never);
      if (made.result === "error") {
        throw new Error(made.value.map((e) => e.message).join());
      }
      const drawn = made.value.evaluate({ zoom: 5 }, {
        type: 1,
        properties: { v: value },
      } as never);
      return categorical().stops.findIndex(
        (s) => String(Color.parse(s.color)) === String(drawn),
      );
    };
    seed([{ v: 1.5 }, { v: 1.5 }, { v: true }, { v: "x" }]);
    render(<StylePanel layerId="dl:t1" />);
    fireEvent.click(screen.getByTestId("style-tab-categorical"));
    expect([1.5, true, "x"].map(draws).sort()).toEqual([0, 1, 2]);
    expect(draws("not in the data")).toBe(-1);
  });

  it("by number fills in even steps over the layer's own range", () => {
    render(<StylePanel layerId="dl:t1" />);
    fireEvent.click(screen.getByTestId("style-tab-graduated"));
    // "population" is the only number column.
    expect(graduated().property).toBe("population");
    expect(graduated().stops.map((s) => s.stop)).toEqual([100, 500, 900]);
    expect(screen.getByTestId("grad-preview").children.length).toBe(3);
    expect(screen.queryByTestId("grad-fallback")).toBeNull();
  });

  it("steps are round numbers, or each hold the same number of rows", () => {
    seed([1, 2, 3, 4, 6, 9, 987].map((n) => ({ n })));
    render(<StylePanel layerId="dl:t1" />);
    fireEvent.click(screen.getByTestId("style-tab-graduated"));
    expect(graduated().stops.map((s) => s.stop)).toEqual([
      1, 250, 490, 740, 987,
    ]);
    const colors = graduated().stops.map((s) => s.color);

    fireEvent.change(screen.getByTestId("grad-method"), {
      target: { value: "quantile" },
    });
    expect(graduated().stops.map((s) => s.stop)).toEqual([1, 3, 4, 9, 987]);
    expect(graduated().stops.map((s) => s.color)).toEqual(colors);

    fireEvent.click(screen.getByTestId("ramp-Viridis"));
    expect(graduated().stops.map((s) => s.color)).not.toEqual(colors);
    expect(graduated().stops.map((s) => s.stop)).toEqual([1, 3, 4, 9, 987]);
  });

  it("a number column with an empty cell is still a number column, and the empty cell is Other", () => {
    seed([{ depth: null }, { depth: 4 }, { depth: 9 }]);
    render(<StylePanel layerId="dl:t1" />);
    fireEvent.click(screen.getByTestId("style-tab-graduated"));
    expect(graduated().property).toBe("depth");
    expect(screen.getByTestId("grad-fallback")).toBeTruthy();
  });

  it("a layer with no number column does not offer By number", () => {
    seed([{ name: "a" }]);
    render(<StylePanel layerId="dl:t1" />);
    expect(
      (screen.getByTestId("style-tab-graduated") as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("shows what an undo put back", () => {
    render(<StylePanel layerId="dl:t1" />);
    fireEvent.click(screen.getByTestId("style-tab-categorical"));
    act(() => {
      currentDocument().dispatch({
        type: "restyle",
        id: "dl:t1",
        patch: { expression: undefined },
      });
    });
    expect(
      screen.getByTestId("style-tab-single").getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("a map saved with typed-in values keeps them", () => {
    const saved = {
      kind: "categorical" as const,
      property: "kind",
      stops: [{ value: "park", color: "#112233" }],
      fallback: "#cccccc",
    };
    currentDocument().dispatch({
      type: "restyle",
      id: "dl:t1",
      patch: { expression: saved },
    });
    render(<StylePanel layerId="dl:t1" />);
    expect(style().expression).toEqual(saved);
    // "water" and "built" have no color of their own.
    expect(screen.getByTestId("cat-fallback")).toBeTruthy();
    fireEvent.change(screen.getByTestId("cat-stop-color-0"), {
      target: { value: "#445566" },
    });
    expect(style().expression).toEqual({
      ...saved,
      stops: [{ value: "park", color: "#445566" }],
    });
  });

  // This component is a section of the layer card: there is no dialog to
  // close and nothing to trap focus in — the card's disclosure owns
  // open/closed (see LayerPanel.card.test.tsx). Pin that the surface is NOT a
  // dialog, because dialog framing (a 280px absolutely-positioned box inside
  // a 294px overflow:hidden sidebar) is clipped and occluded at once.
  it("renders in normal flow — no dialog role, no fixed width, no z-index", () => {
    render(<StylePanel layerId="dl:t1" />);

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByTestId("style-close")).toBeNull();

    // Ties the rule below to the element actually rendered — asserting the
    // stylesheet is only a guard while `.panel` is still the panel's class.
    expect(screen.getByTestId("style-panel").className).toContain("panel");

    const rule = panelRuleBody();
    // The hazard is the whole dialog framing: `position: absolute` +
    // `right: 20px` + `z-index: 100` + `width: 280px`, a box wider than its
    // container and under a stacking context above itself. Each part is named,
    // rather than banning `position` outright — a `position: relative` for an
    // absolutely-positioned child is not this bug, and a test that forbids it
    // will get deleted the first time someone needs one.
    expect(rule).not.toMatch(/position\s*:\s*(absolute|fixed)/);
    expect(rule).not.toMatch(/(^|[\s;])z-index\s*:/);
    expect(rule).not.toMatch(/(^|[\s;])(top|right|bottom|left)\s*:/);
    // `width: 100%` is fine — it's the card's width. A px width is the defect:
    // 280px inside a 294px `overflow: hidden` sidebar body.
    expect(rule).not.toMatch(/width\s*:\s*\d+px/);
  });

  it("does not swallow Escape — the sidebar's own handlers still see it", () => {
    render(<StylePanel layerId="dl:t1" />);

    const onEscape = vi.fn();
    window.addEventListener("keydown", onEscape);
    fireEvent.keyDown(window, { key: "Escape" });
    window.removeEventListener("keydown", onEscape);

    expect(onEscape).toHaveBeenCalledTimes(1);
    // Still mounted: Escape is not this component's business.
    expect(screen.getByTestId("style-panel")).toBeTruthy();
  });

  it("renders nothing when the layer vanishes from the registry mid-render", () => {
    const { container } = render(<StylePanel layerId="dl:gone" />);
    expect(container.innerHTML).toBe("");
  });
});
