// SPDX-License-Identifier: AGPL-3.0-only
// The read-only viewer: what it shows for each link, in each chrome.
// The drawing and the map canvas are stubbed. `map` stays null unless a test
// puts a ReaderMap in `ready`; the e2e known-red.spec.ts checks the real map
// and the drawing on it.
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, render, screen, cleanup } from "@testing-library/react";
import LZString from "lz-string";

import { FakeMapLibre } from "../lib/__tests__/fixtures/fakeMapLibre";
import { createDocument, openDocument } from "../state/document";
import { savedManifest } from "../state/__tests__/fixtures/documentWorld";
import { buildRoute, type SharedMap } from "../routes";

import { EmbedView } from "./EmbedView";

vi.mock("@atlasdraw/excalidraw/components/ReadOnlyScene", () => ({
  ReadOnlyScene: () => null,
}));

/** The map the canvas hands to the viewer, or null: it never loads. */
const ready = vi.hoisted(() => ({ map: null as unknown }));

vi.mock("@atlasdraw/basemap", async (importOriginal) => ({
  // The real basemap definitions (the credit is data on them) and layer styles.
  ...(await importOriginal<object>()),
  MapCanvas: ({ onMapReady }: { onMapReady: (map: unknown) => void }) => {
    React.useEffect(() => {
      if (ready.map) {
        onMapReady(ready.map);
      }
    }, [onMapReady]);
    return React.createElement("div", { "data-testid": "map-canvas-stub" });
  },
  registerPmtilesProtocol: vi.fn(),
  resolveStyle: vi.fn(() =>
    Promise.resolve({ version: 8, sources: {}, layers: [] }),
  ),
}));

afterEach(() => {
  cleanup();
  ready.map = null;
});

function gesture(on = true) {
  const g = {
    on,
    enable: () => {
      g.on = true;
    },
    disable: () => {
      g.on = false;
    },
  };
  return g;
}

/** A map with the gestures a reader has, that can be clicked. */
class ReaderMap extends FakeMapLibre {
  dragPan = gesture();
  scrollZoom = gesture();
  boxZoom = gesture();
  dragRotate = gesture();
  keyboard = gesture();
  doubleClickZoom = gesture();
  touchZoomRotate = { ...gesture(), disableRotation: () => {} };
  touchPitch = gesture();
  cooperativeGestures = gesture(false);
  private readonly clicks = new Set<(e: unknown) => void>();

  override on(type: string, fn: never): this {
    if (type === "click") {
      this.clicks.add(fn);
    }
    return super.on(type, fn);
  }

  override off(type: string, fn: never): this {
    if (type === "click") {
      this.clicks.delete(fn);
    }
    return super.off(type, fn);
  }

  click(lng: number, lat: number): void {
    const e = { point: this.project([lng, lat]), lngLat: { lng, lat } };
    this.clicks.forEach((fn) => fn(e));
  }

  setStyle(): void {}
  once = () => this;
  triggerRepaint(): void {}
  getContainer = () => document.createElement("div");
  getCenter = () => ({ lng: 40, lat: -30 });
  getZoom = () => 12;
  getBearing = () => 0;
}

const hashMap = (doc: unknown): SharedMap =>
  `v1:${LZString.compressToBase64(JSON.stringify(doc))}`;

// A link made before v2: the manifest and the drawing, as JSON.
const mapDoc = {
  manifest: savedManifest({
    title: "Wells of the Thar",
    basemap: { type: "registry", id: "openfreemap-bright" },
    camera: { center: [-122.42, 37.77], zoom: 12, bearing: 0, pitch: 0 },
    layers: [],
  }),
  scene: [],
};

describe("EmbedView", () => {
  it("says a damaged link is invalid", async () => {
    render(<EmbedView chrome="share" map={null} />);
    expect(await screen.findByTestId("viewer-error")).toBeTruthy();
  });

  it("mounts the map stack for a hash link", async () => {
    render(<EmbedView chrome="minimal" map={hashMap(mapDoc)} />);
    expect(await screen.findByTestId("viewer-canvas")).toBeTruthy();
    expect(screen.getByTestId("map-canvas-stub")).toBeTruthy();
  });

  it("prints the basemap's credit and each visible tile layer's credit, as the editor does", async () => {
    // ODbL: the OpenStreetMap credit must be on every map that shows its
    // data, an embed on another site included (audit2-05 H5).
    const withTiles = {
      ...mapDoc,
      manifest: {
        ...mapDoc.manifest,
        tileLayers: [
          {
            kind: "tile",
            id: "tl:a",
            label: "Aerial",
            visible: true,
            opacity: 1,
            url: "https://tiles.example/{z}/{x}/{y}.png",
            attribution: "© Aerial Co",
          },
          {
            kind: "tile",
            id: "tl:b",
            label: "Hidden",
            visible: false,
            opacity: 1,
            url: "https://tiles.example/{z}/{x}/{y}.png",
            attribution: "© Hidden Co",
          },
        ],
      },
    };
    for (const chrome of ["minimal", "share"] as const) {
      render(<EmbedView chrome={chrome} map={hashMap(withTiles)} />);
      const credit = await screen.findByTestId("viewer-credit");
      expect(credit.textContent).toBe(
        "© OpenFreeMap © OpenMapTiles © OpenStreetMap · © Aerial Co",
      );
      cleanup();
    }
  });

  it("tells the reader what was left out, in both chromes", async () => {
    const image = {
      id: "img",
      type: "image",
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      version: 1,
      versionNonce: 1,
      isDeleted: false,
      fileId: "gone",
    };
    const holed = { ...mapDoc, scene: [{ id: "a", type: "hologram" }, image] };
    for (const chrome of ["minimal", "share"] as const) {
      render(<EmbedView chrome={chrome} map={hashMap(holed)} />);
      const notes = await screen.findByRole("status");
      expect(notes.textContent).toBe(
        "Some parts of this map could not be read and were left out: 1 drawing element, 1 image.",
      );
      cleanup();
    }
    render(<EmbedView chrome="share" map={hashMap(mapDoc)} />);
    expect((await screen.findByRole("status")).textContent).toBe("");
  });

  it("minimal chrome shows the map alone", async () => {
    render(<EmbedView chrome="minimal" map={hashMap(mapDoc)} />);
    await screen.findByTestId("viewer-canvas");
    expect(screen.queryByTestId("viewer-head")).toBeNull();
  });

  it("share chrome shows the map's title and a link that opens a copy in the editor", async () => {
    const map = hashMap(mapDoc);
    render(<EmbedView chrome="share" map={map} />);
    await screen.findByTestId("viewer-canvas");
    expect(screen.getByTestId("viewer-head").textContent).toContain(
      "Wells of the Thar",
    );
    const open = screen.getByRole("link", { name: "Open in Atlasdraw" });
    expect(open.getAttribute("href")).toBe(
      buildRoute({ kind: "editor", open: map }),
    );
  });

  it("?lock=1 holds the map still, and a click on a feature opens nothing", async () => {
    const open = async (search: string) => {
      const doc = createDocument();
      doc.dispatch({
        type: "add-data-layer",
        id: "dl:wells",
        fc: {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: { name: "Well 4" },
              geometry: { type: "Point", coordinates: [40, -30] },
            },
          ],
        },
        label: "Wells",
        style: { fillColor: "#0aa" },
      });
      openDocument(doc);
      const map = new ReaderMap();
      map.drawUnderPointer("dl:wells", [{ properties: { name: "Well 4" } }]);
      ready.map = map;
      render(
        <EmbedView chrome="minimal" map={hashMap(mapDoc)} search={search} />,
      );
      await screen.findByTestId("scale-bar");
      act(() => map.click(40, -30));
      return {
        drags: map.dragPan.on,
        zooms: map.scrollZoom.on,
        popup: screen.queryByTestId("feature-popup") !== null,
      };
    };

    expect(await open("")).toEqual({ drags: true, zooms: true, popup: true });
    cleanup();
    expect(await open("?lock=1")).toEqual({
      drags: false,
      zooms: false,
      popup: false,
    });
  });
});
