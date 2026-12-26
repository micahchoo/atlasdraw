// Excalidraw's "reset zoom" (Ctrl+0) is its 100%, which in world coordinates
// is map zoom 22 (docs/architecture/adr/0015-world-coordinates-gate.md) — not
// a view anyone wants. On the map
// it frames everything drawn, as zoom-to-fit does.

import { LngLatBounds } from "maplibre-gl";
import { describe, expect, it, vi } from "vitest";

import {
  createDocument,
  currentDocument,
  openDocument,
} from "../../state/document";
import { zoomActionOnMap } from "../useCameraBridge";

const rect = {
  type: "rectangle",
  x: 1000,
  y: 2000,
  width: 500,
  height: 300,
  angle: 0,
  isDeleted: false,
} as const;

const stubMap = () => ({
  zoomIn: vi.fn(),
  zoomOut: vi.fn(),
  fitBounds: vi.fn(),
  cameraForBounds: () => undefined,
  getZoom: () => 10,
  getBounds: () => new LngLatBounds([-180, -85, 180, 85]),
});

describe("zoomActionOnMap", () => {
  it("reset zoom frames every drawn element, as zoom-to-fit does", () => {
    const reset = stubMap();
    expect(
      zoomActionOnMap(reset, { type: "resetZoom" }, () => [rect as never]),
    ).toBe(true);
    const fit = stubMap();
    zoomActionOnMap(fit, {
      type: "zoomToFit",
      elements: [rect as never],
      inViewport: true,
    });
    expect(reset.fitBounds).toHaveBeenCalledTimes(1);
    expect(reset.fitBounds.mock.calls[0]).toEqual(fit.fitBounds.mock.calls[0]);
  });

  it("reset zoom frames the data layers too", () => {
    const map = stubMap();
    openDocument(createDocument());
    currentDocument().dispatch({
      type: "add-data-layer",
      id: "dl:a",
      label: "A",
      style: {},
      fc: {
        type: "FeatureCollection",
        features: [
          [10, 1],
          [12, 3],
        ].map((coordinates) => ({
          type: "Feature",
          properties: {},
          geometry: { type: "Point", coordinates },
        })),
      },
    });
    zoomActionOnMap(map, { type: "resetZoom" }, () => []);
    expect(map.fitBounds.mock.calls[0][0]).toEqual([
      [10, 1],
      [12, 3],
    ]);
    openDocument(createDocument());
  });

  it("reset zoom with nothing on the map leaves the camera where it is", () => {
    const map = stubMap();
    expect(zoomActionOnMap(map, { type: "resetZoom" }, () => [])).toBe(true);
    expect(map.fitBounds).not.toHaveBeenCalled();
    expect(map.zoomIn).not.toHaveBeenCalled();
    expect(map.zoomOut).not.toHaveBeenCalled();
  });
});
