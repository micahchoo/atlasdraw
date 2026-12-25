// SPDX-License-Identifier: AGPL-3.0-only
// Surface-level announcement tests.
//
// Asserts:
//  - Toggling layer visibility in LayerPanel triggers an aria-live
//    announcement.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";

import { AriaAnnouncer, useAnnouncerStore } from "../components/AriaAnnouncer";
import { LayerPanel } from "../components/LayerPanel";
import { withSession } from "../session/__tests__/sessionFixture";

import {
  createDocument,
  currentDocument,
  openDocument,
} from "../state/document";

import type { FeatureCollection } from "geojson";

const emptyFc = (count: number): FeatureCollection => ({
  type: "FeatureCollection",
  features: Array.from({ length: count }, () => ({
    type: "Feature",
    properties: {},
    geometry: { type: "Point", coordinates: [0, 0] },
  })),
});

beforeEach(() => {
  openDocument(createDocument());
  useAnnouncerStore.setState({ message: "", seq: 0 });
});

afterEach(() => {
  cleanup();
});

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 5));
  });
}

describe("aria-live: layer-visibility toggle", () => {
  it("toggling a data layer's visibility emits an announcement", async () => {
    currentDocument().dispatch({
      type: "add-data-layer",
      id: "dl:test-1",
      fc: emptyFc(1),
      label: "Roads",
      style: { fillColor: "#ff0000", opacity: 1 },
    });

    render(
      withSession(
        <>
          <LayerPanel />
          <AriaAnnouncer />
        </>,
      ),
    );

    // Pre-state: layer is visible. Click the eye → hide.
    fireEvent.click(screen.getByTestId("layer-visibility-dl:test-1"));
    await flush();
    expect(screen.getByTestId("aria-announcer").textContent).toContain(
      'Layer "Roads"',
    );
    expect(screen.getByTestId("aria-announcer").textContent).toContain(
      "hidden",
    );

    // Click again → show.
    fireEvent.click(screen.getByTestId("layer-visibility-dl:test-1"));
    await flush();
    expect(screen.getByTestId("aria-announcer").textContent).toContain("shown");
  });
});
