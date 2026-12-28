// @vitest-environment node
// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import * as npmCopy from "@maplibre/maplibre-gl-style-spec";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MAPLIBRE_DIST, styleSpecModule } from "./maplibreStyleSpec";

import type {
  FilterSpecification,
  StyleSpecification,
} from "@maplibre/maplibre-gl-style-spec";

const line = (paint: object, rest: object = {}) => ({
  id: "x",
  type: "line",
  source: "s",
  paint,
  ...rest,
});

const LAYERS: Record<string, object> = {
  "a good line": line({ "line-color": "#f00", "line-width": 2 }),
  "a bad color": line({ "line-color": "no-color" }),
  "a bad number": line({ "line-width": "wide", "line-opacity": 3 }),
  "a bad expression": line({ "line-width": ["interpolate", ["linear"], 1] }),
  "an unknown operator": line({ "line-color": ["nope", 1] }),
  "an unknown property": line({ "line-colour": "#f00" }),
  "a bad filter": line({}, { filter: ["==", ["get"], 1] }),
  "a missing source": line({}, { source: "gone" }),
  "a bad layout": line({}, { layout: { "line-cap": "pointed" } }),
  "a label": {
    id: "x",
    type: "symbol",
    source: "s",
    layout: { "text-field": ["get", "name"], "text-size": -1 },
  },
  "an unknown type": { id: "x", type: "blob", source: "s" },
};

const FILTERS: unknown[] = [
  ["==", ["get", "kind"], "road"],
  ["all", ["has", "n"], [">=", ["to-number", ["get", "n"]], 3]],
  ["in", "kind", "road", "path"],
  ["!", ["==", ["downcase", ["to-string", ["get", "kind"]]], "path"]],
];

const FEATURES = [
  { type: 1 as const, properties: { kind: "road", n: "4" } },
  { type: 1 as const, properties: { kind: "Path", n: 2 } },
  { type: 1 as const, properties: {} },
];

const style = (layer: object) =>
  ({
    version: 8,
    glyphs: "https://example.org/{fontstack}/{range}.pbf",
    sources: {
      s: {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      },
    },
    layers: [layer],
  } as unknown as StyleSpecification);

describe("the style functions that the build takes from MapLibre", () => {
  let dir: string;
  let shipped: Pick<typeof npmCopy, "validateStyleMin" | "featureFilter">;

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "style-spec-"));
    const file = path.join(dir, "module.mjs");
    writeFileSync(file, styleSpecModule());
    shipped = await import(/* @vite-ignore */ file);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.each(Object.entries(LAYERS))(
    "say the same as the npm package about %s",
    (name, layer) => {
      const messages = shipped
        .validateStyleMin(style(layer))
        .map((e) => e.message);

      expect(messages).toEqual(
        npmCopy.validateStyleMin(style(layer)).map((e) => e.message),
      );
      expect(messages.length > 0).toBe(name !== "a good line");
    },
  );

  it("pass the same features through a filter", () => {
    const passed = (copy: typeof shipped) =>
      FILTERS.map((filter) => {
        const f = copy.featureFilter(filter as FilterSpecification, "filter");
        return FEATURES.map((feature) => f.filter({ zoom: 0 }, feature));
      });

    expect(passed(shipped)).toEqual(passed(npmCopy));
    expect(passed(shipped)[0]).toEqual([true, false, false]);
  });

  it("stop the build with what to do when MapLibre no longer has them", () => {
    for (const file of ["maplibre-gl-shared.mjs", "not-there.mjs"]) {
      expect(() => styleSpecModule(path.join(MAPLIBRE_DIST, file))).toThrow(
        /validateStyle.*maplibreStyleSpecPlugin/s,
      );
    }
  });
});
