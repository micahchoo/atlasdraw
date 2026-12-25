// SPDX-License-Identifier: MPL-2.0
// Substitution into the shipped styles is tested in resolver.test.ts and
// offline-basemaps.test.ts. These are the cases where buildStyle must not
// substitute, and the style it gives when there is no file.
import { describe, expect, it } from "vitest";

import { buildStyle } from "../style-builder";

import type { BasemapConfig } from "../BasemapRegistry";

// A shipped style that holds both tokens.
const localConfig: BasemapConfig = {
  id: "protomaps-light",
  label: "Light",
  styleFile: "protomaps-light.json",
  requiresRemote: false,
  attribution: "© Protomaps © OpenStreetMap",
};

describe("buildStyle", () => {
  it("does NOT substitute when basemap requires remote tiles", async () => {
    // The shipped remote styles hold no token, so they cannot show this.
    const style = await buildStyle(
      { ...localConfig, requiresRemote: true },
      { pmtilesPath: "/unused.pmtiles", assetsPath: "/unused-assets" },
    );
    const serialized = JSON.stringify(style);
    expect(serialized).toContain("__PMTILES_PATH__");
    expect(serialized).toContain("__BASEMAP_ASSETS__");
  });

  it("leaves the tokens in place when no paths are provided", async () => {
    const serialized = JSON.stringify(await buildStyle(localConfig));
    expect(serialized).toContain("__PMTILES_PATH__");
    expect(serialized).toContain("__BASEMAP_ASSETS__");
  });

  it("gives a placeholder that can draw when the style file is missing", async () => {
    const style = await buildStyle(
      { ...localConfig, styleFile: "does-not-exist.json" },
      { pmtilesPath: "/atlas.pmtiles" },
    );
    expect(style).toMatchObject({
      version: 8,
      sources: { "atlasdraw-pmtiles": { url: "pmtiles:///atlas.pmtiles" } },
      layers: [{ type: "background" }],
    });
  });
});
