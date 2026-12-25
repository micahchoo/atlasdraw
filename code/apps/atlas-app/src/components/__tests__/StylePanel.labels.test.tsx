// SPDX-License-Identifier: AGPL-3.0-only
//
// StylePanel — labels from a property and a filter by property. The
// panel writes `style.label` and `style.filter` through a restyle command,
// refuses what the map cannot apply with the reason, and says when the
// basemap has no font to draw labels with.

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { StylePanel } from "../StylePanel";
import {
  createDocument,
  currentDocument,
  openDocument,
} from "../../state/document";
import { useOverlayReport } from "../../hooks/useMapOverlays";
import { shownFeatures } from "../../lib/layerStyle";

const style = () => {
  const entry = currentDocument()
    .snapshot()
    .overlays.find((e) => e.id === "dl:w");
  expect(entry?.kind).toBe("data");
  return entry?.kind === "data" ? entry.style : undefined;
};

const choose = (testId: string, value: string) =>
  fireEvent.change(screen.getByTestId(testId), { target: { value } });

const choices = (testId: string) =>
  [...(screen.getByTestId(testId) as HTMLSelectElement).options].map(
    (o) => o.textContent,
  );

beforeEach(() => {
  openDocument(createDocument());
  currentDocument().dispatch({
    type: "add-data-layer",
    id: "dl:w",
    fc: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { name: "Well 4", kind: "well", depth: 12 },
          geometry: { type: "Point", coordinates: [0, 0] },
        },
        ...["Well", "school", "park", "park"].map((kind, i) => ({
          type: "Feature" as const,
          properties: { name: `Place ${i}`, kind, depth: i },
          geometry: { type: "Point" as const, coordinates: [i, 0] },
        })),
      ],
    },
    label: "Wells",
    style: { fillColor: "#0aa" },
  });
  useOverlayReport.setState({ labelFont: ["Noto Sans Regular"] });
});

afterEach(() => {
  cleanup();
  useOverlayReport.setState({ labelFont: undefined });
});

describe("StylePanel — labels", () => {
  it("writes a label from the chosen property, size and halo", () => {
    render(<StylePanel layerId="dl:w" />);
    fireEvent.change(screen.getByTestId("label-property"), {
      target: { value: "name" },
    });
    fireEvent.change(screen.getByTestId("label-size"), {
      target: { value: "16" },
    });
    fireEvent.click(screen.getByTestId("label-halo"));

    expect(style()?.label).toEqual({ property: "name", size: 16, halo: false });
  });

  it("draws them as soon as a column is chosen, and asks nothing before", () => {
    render(<StylePanel layerId="dl:w" />);
    expect(screen.queryByTestId("label-size")).toBeNull();
    fireEvent.change(screen.getByTestId("label-property"), {
      target: { value: "name" },
    });
    expect(style()?.label).toEqual({ property: "name", size: 12, halo: true });
  });

  it("labels only one kind of place, and all of them again", () => {
    render(<StylePanel layerId="dl:w" />);
    choose("label-property", "name");
    choose("label-only-property", "kind");
    expect(style()?.label?.only).toBeUndefined();
    choose("label-only-value", "school");
    expect(style()?.label).toEqual({
      property: "name",
      size: 12,
      halo: true,
      only: { property: "kind", op: "==", value: "school", anyCase: true },
    });
    expect(style()?.filter).toBeUndefined();

    choose("label-only-property", "");
    expect(style()?.label?.only).toBeUndefined();
    expect(style()?.label?.property).toBe("name");
  });

  it("removes the labels", () => {
    currentDocument().dispatch({
      type: "restyle",
      id: "dl:w",
      patch: { label: { property: "name", size: 12, halo: true } },
    });
    render(<StylePanel layerId="dl:w" />);
    fireEvent.change(screen.getByTestId("label-property"), {
      target: { value: "" },
    });
    expect(style()?.label).toBeUndefined();
  });

  it("says so when the basemap has no label font, and not otherwise", () => {
    render(<StylePanel layerId="dl:w" />);
    expect(screen.queryByTestId("label-no-glyphs")).toBeNull();

    act(() => useOverlayReport.setState({ labelFont: null }));
    expect(screen.getByTestId("label-no-glyphs").textContent).toMatch(
      /background map has no font/i,
    );
  });
});

describe("StylePanel — the eye beside a class", () => {
  it("hides the class and shows it again", () => {
    render(<StylePanel layerId="dl:w" />);
    fireEvent.click(screen.getByTestId("style-tab-categorical"));
    choose("cat-property", "kind");
    const { features } =
      currentDocument().snapshot().featureCollections["dl:w"];
    const kinds = () =>
      shownFeatures(features, style()!).map((f) => f.properties?.kind);
    fireEvent.click(screen.getByRole("button", { name: "Hide park" }));
    expect(kinds()).toEqual(["well", "Well", "school"]);
    fireEvent.click(screen.getByRole("button", { name: "Hide school" }));
    expect(kinds()).toEqual(["well", "Well"]);
    fireEvent.click(screen.getByRole("button", { name: "Show park" }));
    expect(kinds()).toEqual(["well", "Well", "park", "park"]);
  });
});

describe("StylePanel — filter", () => {
  it("writes a filter from property, comparison and value", () => {
    render(<StylePanel layerId="dl:w" />);
    fireEvent.change(screen.getByTestId("filter-property"), {
      target: { value: "depth" },
    });
    fireEvent.change(screen.getByTestId("filter-op"), {
      target: { value: ">" },
    });
    fireEvent.change(screen.getByTestId("filter-value"), {
      target: { value: "10" },
    });

    expect(style()?.filter).toEqual({
      property: "depth",
      op: ">",
      value: "10",
    });
  });

  it("is off, and records no step, until it has a value", () => {
    render(<StylePanel layerId="dl:w" />);
    const steps: string[] = [];
    const stop = currentDocument().onCommand(({ command }) =>
      steps.push(command.type),
    );
    fireEvent.change(screen.getByTestId("filter-property"), {
      target: { value: "depth" },
    });
    fireEvent.change(screen.getByTestId("filter-op"), {
      target: { value: ">" },
    });
    expect(steps).toEqual([]);
    expect(screen.queryByTestId("style-rejected")).toBeNull();
    stop();
  });

  it("offers the words of the column, each once, and finds them in any capitals", () => {
    render(<StylePanel layerId="dl:w" />);
    choose("filter-property", "kind");
    // The most frequent first, as the color list has them.
    expect(choices("filter-value")).toEqual([
      "Choose…",
      "park",
      "school",
      "well",
    ]);
    choose("filter-value", "well");
    const { features } =
      currentDocument().snapshot().featureCollections["dl:w"];
    expect(
      shownFeatures(features, style()!).map((f) => f.properties?.kind),
    ).toEqual(["well", "Well"]);

    // Another column has other values.
    choose("filter-property", "name");
    expect(style()?.filter).toBeUndefined();
    expect(choices("filter-value")).toContain("Well 4");
  });

  it("shows a saved filter as it is, and an exact one stays exact", () => {
    const filter = { property: "kind", op: "==", value: "Park" } as const;
    currentDocument().dispatch({
      type: "restyle",
      id: "dl:w",
      patch: { filter },
    });
    render(<StylePanel layerId="dl:w" />);
    expect(
      (screen.getByTestId("filter-value") as HTMLSelectElement).value,
    ).toBe("Park");
    const { features } =
      currentDocument().snapshot().featureCollections["dl:w"];
    expect(shownFeatures(features, style()!)).toEqual([]);
  });

  it("offers =, ≠, <, > and contains", () => {
    render(<StylePanel layerId="dl:w" />);
    fireEvent.change(screen.getByTestId("filter-property"), {
      target: { value: "depth" },
    });
    const op = screen.getByTestId("filter-op") as HTMLSelectElement;
    expect(Array.from(op.options).map((o) => o.textContent)).toEqual([
      "=",
      "≠",
      "<",
      ">",
      "contains",
    ]);
  });

  it("refuses < with a value that is not a number, keeps what was typed, and says why", () => {
    render(<StylePanel layerId="dl:w" />);
    fireEvent.change(screen.getByTestId("filter-property"), {
      target: { value: "depth" },
    });
    fireEvent.change(screen.getByTestId("filter-op"), {
      target: { value: "<" },
    });
    fireEvent.change(screen.getByTestId("filter-value"), {
      target: { value: "deep" },
    });

    expect(style()?.filter).toBeUndefined();
    expect((screen.getByTestId("filter-value") as HTMLInputElement).value).toBe(
      "deep",
    );
    expect(screen.getByTestId("style-rejected").textContent).toContain(
      "Type a number to compare with < or >.",
    );
  });

  it("removes the filter", () => {
    currentDocument().dispatch({
      type: "restyle",
      id: "dl:w",
      patch: { filter: { property: "name", op: "contains", value: "well" } },
    });
    render(<StylePanel layerId="dl:w" />);
    expect((screen.getByTestId("filter-value") as HTMLInputElement).value).toBe(
      "well",
    );
    fireEvent.change(screen.getByTestId("filter-property"), {
      target: { value: "" },
    });
    expect(style()?.filter).toBeUndefined();
  });
});
