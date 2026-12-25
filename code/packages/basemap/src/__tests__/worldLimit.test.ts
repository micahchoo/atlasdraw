// SPDX-License-Identifier: MIT
import { LngLat } from "maplibre-gl";
import { describe, expect, it } from "vitest";

import { worldLimit } from "../worldLimit";

const phone = worldLimit(() => ({ width: 256, height: 700 }));

describe("worldLimit", () => {
  it("lets a tall screen zoom out to the whole world, in its middle", () => {
    const { center, zoom } = phone(new LngLat(78, 22), -5);
    expect(zoom).toBe(-1);
    expect(center.lng).toBeCloseTo(0);
    expect(center.lat).toBeCloseTo(0);
  });

  it("gives back a camera inside the world as it was", () => {
    const at = new LngLat(78.123456789, 22.987654321);
    const { center, zoom } = phone(at, 12.25);
    expect([center.lng, center.lat, zoom]).toEqual([at.lng, at.lat, 12.25]);
  });

  it("does not go past the edge of the world, or nearer than zoom 22", () => {
    // At zoom 1 the world is 1024 px: the screen's middle stays 350 px in.
    const { center } = phone(new LngLat(179, 84), 1);
    expect(center.lng).toBeCloseTo(180 - (128 / 1024) * 360);
    expect(center.lat).toBeLessThan(60);
    expect(phone(new LngLat(0, 0), 30).zoom).toBe(22);
  });
});
