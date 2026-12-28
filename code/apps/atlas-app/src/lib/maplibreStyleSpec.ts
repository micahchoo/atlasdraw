// SPDX-License-Identifier: AGPL-3.0-only
//
// The two functions that layerStyle.ts takes from
// @maplibre/maplibre-gl-style-spec, as a module that gets them from MapLibre's
// own shared file. MapLibre carries a full copy of that package, so with this
// the build ships one copy, not two. See maplibreStyleSpecPlugin in
// vite.config.ts.
//
// Runs in Node, at build time.

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

export const MAPLIBRE_DIST = path.join(
  path.dirname(createRequire(__filename).resolve("maplibre-gl/package.json")),
  "dist",
);

/** What the npm package calls each function -> what MapLibre calls it. */
const FUNCTIONS = {
  validateStyleMin: "validateStyle",
  featureFilter: "featureFilter",
};

/** The text of the module. Throws when MapLibre does not export a function. */
export function styleSpecModule(
  sharedFile = path.join(MAPLIBRE_DIST, "maplibre-gl-shared-dev.mjs"),
): string {
  const code = fs.existsSync(sharedFile)
    ? fs.readFileSync(sharedFile, "utf8")
    : "";
  // `export { validateStyle as on, ... }`, the last statement. The short name
  // changes with each release; the long one is the name in MapLibre's source.
  const exported = code.slice(code.lastIndexOf("export {"));
  const names = Object.entries(FUNCTIONS).map(([ours, theirs]) => {
    const alias = new RegExp(`[{\\s]${theirs} as ([\\w$]+)`).exec(exported);
    if (!alias) {
      throw new Error(
        `${path.basename(sharedFile)} of maplibre-gl does not export ` +
          `${theirs}. Did an upgrade of maplibre-gl rename it? Then put the ` +
          "new name in src/lib/maplibreStyleSpec.ts. If the function or the " +
          "file is gone, take maplibreStyleSpecPlugin out of the plugins in " +
          "vite.config.ts: the build then works, and ships the style " +
          "validator twice (29 KB gzip more at boot).",
      );
    }
    return `${alias[1]} as ${ours}`;
  });
  return `export { ${names.join(", ")} } from ${JSON.stringify(sharedFile)};`;
}
