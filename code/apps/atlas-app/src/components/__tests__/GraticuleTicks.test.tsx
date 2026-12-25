// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { GraticuleTicks } from "../GraticuleTicks";

import type * as maplibregl from "maplibre-gl";

it("prints no longitude beside a world that is narrower than the screen", () => {
  const map = {
    getBounds: () => ({ getWest: () => -200, getEast: () => 200 }),
    on: () => {},
    off: () => {},
  } as unknown as maplibregl.Map;
  render(<GraticuleTicks map={map} axis="lon" />);
  const labels = [...screen.getByTestId("graticule-lon").children].map(
    (label) => label.textContent,
  );
  expect(labels).toEqual(["", "100.000°W", "0.000°E", "100.000°E", ""]);
});
