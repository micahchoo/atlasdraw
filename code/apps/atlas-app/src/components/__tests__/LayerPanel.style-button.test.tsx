// SPDX-License-Identifier: AGPL-3.0-only
// LayerPanel ↔ StylePanel wiring.
//
// The style is a section of the expanded card. The invariant: exactly one
// layer's style is on screen, and it is the one the user opened.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { LayerPanel } from "../LayerPanel";
import { withSession } from "../../session/__tests__/sessionFixture";

import {
  createDocument,
  currentDocument,
  openDocument,
} from "../../state/document";

import type { FeatureCollection } from "geojson";

const emptyFc = (): FeatureCollection => ({
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { name: "A" },
      geometry: { type: "Point", coordinates: [0, 0] },
    },
  ],
});

beforeEach(() => {
  openDocument(createDocument());
});

afterEach(() => {
  cleanup();
});

describe("LayerPanel — the style inside the card", () => {
  it("expanding a card mounts StylePanel for that layer and no other", () => {
    currentDocument().dispatch({
      type: "add-data-layer",
      id: "dl:row-a",
      fc: emptyFc(),
      label: "Layer A",
      style: { fillColor: "#000" },
    });
    currentDocument().dispatch({
      type: "add-data-layer",
      id: "dl:row-b",
      fc: emptyFc(),
      label: "Layer B",
      style: { fillColor: "#111" },
    });

    render(withSession(<LayerPanel />));

    // Collapsed: no style anywhere.
    expect(screen.queryByTestId("style-panel")).toBeNull();

    fireEvent.click(screen.getByTestId("layer-disclosure-dl:row-b"));

    expect(screen.getAllByTestId("style-panel")).toHaveLength(1);
    expect(
      screen
        .getByTestId("layer-detail-dl:row-b")
        .contains(screen.getByTestId("style-panel")),
    ).toBe(true);
    expect(screen.queryByTestId("layer-detail-dl:row-a")).toBeNull();
  });

  it("collapsing the card unmounts the style section", () => {
    currentDocument().dispatch({
      type: "add-data-layer",
      id: "dl:row-c",
      fc: emptyFc(),
      label: "Layer C",
      style: {},
    });

    render(withSession(<LayerPanel />));
    fireEvent.click(screen.getByTestId("layer-disclosure-dl:row-c"));
    expect(screen.getByTestId("style-panel")).toBeTruthy();

    fireEvent.click(screen.getByTestId("layer-disclosure-dl:row-c"));
    expect(screen.queryByTestId("style-panel")).toBeNull();
  });

  it("StylePanel's color choice still works from inside the card", () => {
    currentDocument().dispatch({
      type: "add-data-layer",
      id: "dl:row-d",
      fc: emptyFc(),
      label: "Layer D",
      style: {},
    });

    render(withSession(<LayerPanel />));
    fireEvent.click(screen.getByTestId("layer-disclosure-dl:row-d"));

    fireEvent.click(screen.getByTestId("style-tab-categorical"));
    expect(
      screen.getByTestId("style-tab-categorical").getAttribute("aria-pressed"),
    ).toBe("true");
    // By category introspects the FC — proof the fold-in kept the
    // component's data wiring, not just its markup.
    expect(
      (screen.getByTestId("cat-property") as HTMLSelectElement).value,
    ).toBe("name");
  });
});
