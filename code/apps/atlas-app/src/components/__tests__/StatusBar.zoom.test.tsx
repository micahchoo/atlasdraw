// SPDX-License-Identifier: AGPL-3.0-only
//
// The status bar's zoom readout is the map's zoom level, written as a level
// ("z 4.0"), not as a magnification ("4.0×").

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { StatusBar } from "../StatusBar";

import type * as maplibregl from "maplibre-gl";

afterEach(cleanup);

function mapAt(zoom: number): maplibregl.Map {
  return {
    getCenter: () => ({ lng: 78.5, lat: 22 }),
    getZoom: () => zoom,
    on: () => undefined,
    off: () => undefined,
  } as unknown as maplibregl.Map;
}

describe("StatusBar zoom", () => {
  it("reads as a zoom level", () => {
    render(<StatusBar map={mapAt(4)} />);
    expect(screen.getByTestId("status-bar-zoom").textContent).toBe("z 4.0");
  });

  it("keeps one decimal", () => {
    render(<StatusBar map={mapAt(12.345)} />);
    expect(screen.getByTestId("status-bar-zoom").textContent).toBe("z 12.3");
  });
});

describe("StatusBar scale bar", () => {
  it("is a button that switches the units", () => {
    const toggle = vi.fn();
    render(<StatusBar map={mapAt(4)} units="metric" onToggleUnits={toggle} />);
    fireEvent.click(screen.getByRole("button", { name: /Switch to miles/ }));
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it("fits its place in the footer at every zoom", () => {
    for (let zoom = 0; zoom <= 22; zoom += 0.1) {
      render(<StatusBar map={mapAt(zoom)} />);
      const bar = screen.getByTestId("status-bar-scalebar")
        .firstElementChild as HTMLElement;
      const width = parseFloat(bar.style.width);
      expect(width, `zoom ${zoom.toFixed(1)}`).toBeGreaterThan(30);
      expect(width, `zoom ${zoom.toFixed(1)}`).toBeLessThanOrEqual(150);
      cleanup();
    }
  });
});
