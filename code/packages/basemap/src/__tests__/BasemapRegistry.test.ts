// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from "vitest";

import { BASEMAPS, getBasemap } from "../BasemapRegistry";

describe("BasemapRegistry", () => {
  it("contains the expected ids", () => {
    const ids = BASEMAPS.map((b) => b.id).sort();
    expect(ids).toEqual(
      [
        "openfreemap-bright",
        "osm-standard",
        "protomaps-dark",
        "protomaps-light",
      ].sort(),
    );
  });

  it("getBasemap returns the matching entry", () => {
    const light = getBasemap("protomaps-light");
    expect(light).toBeDefined();
    expect(light?.label).toBe("Light");
    expect(light?.styleFile).toBe("protomaps-light.json");
    expect(light?.requiresRemote).toBe(false);
  });

  it("requiresRemote matches expected per id", () => {
    expect(getBasemap("protomaps-light")?.requiresRemote).toBe(false);
    expect(getBasemap("protomaps-dark")?.requiresRemote).toBe(false);
    expect(getBasemap("openfreemap-bright")?.requiresRemote).toBe(true);
    expect(getBasemap("osm-standard")?.requiresRemote).toBe(true);
  });
});
