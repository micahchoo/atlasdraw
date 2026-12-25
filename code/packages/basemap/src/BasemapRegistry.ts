// SPDX-License-Identifier: MPL-2.0
// The catalog of basemap configurations atlas-app offers. Style JSON files
// live in packages/basemap/src/styles/*.json; this module references them
// by filename only.

export interface BasemapConfig {
  id: string;
  /** Human-facing label (used in basemap picker UI). */
  label: string;
  /** Filename of the vendored style JSON in `./styles/`, NOT a URL. */
  styleFile: string;
  /** True if the style references remote tile endpoints (no pmtiles substitution). */
  requiresRemote: boolean;
  /**
   * Data credit for this basemap, shown in the map marginalia (StatusBar).
   * Matches the actual tiles/data each style loads — the Protomaps styles
   * render Protomaps vector tiles built from OpenStreetMap, so crediting only
   * OSM (or worse, a raster-OSM string) would be wrong. Keep in sync with the
   * source declared in `./styles/<styleFile>`.
   */
  attribution: string;
}

export const BASEMAPS: ReadonlyArray<BasemapConfig> = [
  {
    id: "protomaps-light",
    label: "Light",
    styleFile: "protomaps-light.json",
    requiresRemote: false,
    attribution: "© Protomaps © OpenStreetMap",
  },
  {
    id: "protomaps-dark",
    label: "Dark",
    styleFile: "protomaps-dark.json",
    requiresRemote: false,
    attribution: "© Protomaps © OpenStreetMap",
  },
  {
    id: "openfreemap-bright",
    label: "Bright",
    styleFile: "openfreemap-bright.json",
    requiresRemote: true,
    attribution: "© OpenFreeMap © OpenMapTiles © OpenStreetMap",
  },
  {
    id: "osm-standard",
    label: "OSM",
    styleFile: "osm-standard.json",
    requiresRemote: true,
    attribution: "© OpenStreetMap contributors",
  },
] as const;

export function getBasemap(id: BasemapConfig["id"]): BasemapConfig | undefined {
  return BASEMAPS.find((basemap) => basemap.id === id);
}
