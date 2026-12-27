// @vitest-environment node
// SPDX-License-Identifier: AGPL-3.0-only
//
// Every surface that shows the map prints its credits, and every one gets
// them from one function: lib/mapView#mapCredits, through `documentCredits`
// or a MapView's `credits`. Before, the editor's collar was the only surface
// that knew the credit by name, so the viewer and the embed printed MapLibre's
// own control, which credited "MapLibre" and not OpenStreetMap (ODbL asks for
// that credit; audit2-00 #8).
//
// The test of each surface shows its credit: StatusBar.credit, EmbedView,
// export, ExportDialog, and e2e/paper.spec.ts. This file finds a second reader.

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../..");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "__tests__" || name === "node_modules") {
        continue;
      }
      out.push(...sourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

const codeOf = (file: string) =>
  readFileSync(path.join(SRC, file), "utf8")
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join("\n");

/** The source files whose code matches, in order. */
const filesWith = (read: RegExp) =>
  sourceFiles(SRC)
    .map((full) => path.relative(SRC, full))
    .filter((rel) => read.test(codeOf(rel)))
    .sort();

describe("credit surfaces", () => {
  // Both lists hold their known readers, so an empty scan fails too.
  it("only lib/mapView.ts reads a basemap's credit", () => {
    expect(filesWith(/getBasemap\([^)]*\)\s*\??\.attribution\b/)).toEqual([
      "lib/mapView.ts",
    ]);
  });

  it("no other code reads a tile layer's credit to print it", () => {
    expect(filesWith(/\.attribution\b/)).toEqual([
      // Fills the form from the suggested layer.
      "components/AddTileLayerForm.tsx",
      // Carries the credit into the map's overlay. It prints nothing.
      "lib/mapOverlays.ts",
      // The one function that decides the credits.
      "lib/mapView.ts",
      // Reads its own print option, which `printViewOf` fills from the view.
      "lib/print-pdf.ts",
      // Keep the credit in the document and in its file.
      "state/document.ts",
      "state/documentIO.ts",
    ]);
  });

  it("the viewer and the embed hide MapLibre's own credit control", () => {
    // It reads the style's sources, which carry no credit: it would print
    // "MapLibre" alone, beside or instead of the real credit.
    expect(codeOf("components/EmbedView.tsx")).toMatch(/hideAttribution/);
  });
});
