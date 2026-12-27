// SPDX-License-Identifier: AGPL-3.0-only
// What a route downloads before its map paints, read from the build's manifest.
//
// A route's boot payload is the page entry (index.html's script and styles),
// the route root's chunk and MapLibre's worker, each with every chunk it
// imports STATICALLY.
// A dynamic import is a separate download that happens later, on demand, so
// it is not in the payload. scripts/check-boot-size.ts sums these files and
// holds each route to a budget; this module is the pure half, tested.

export interface ManifestChunk {
  file: string;
  name?: string;
  isEntry?: boolean;
  isDynamicEntry?: boolean;
  imports?: string[];
  dynamicImports?: string[];
  css?: string[];
}

/** `dist/.vite/manifest.json`, as `vite build --manifest` writes it. */
export type Manifest = Record<string, ManifestChunk>;

const PAGE_ENTRY = "index.html";

/** The chunk name vite.config.ts gives MapLibre's worker. */
const WORKER = "maplibre-gl-worker";

/**
 * The manifest key of the route root whose chunk is named `name`. The name,
 * not the key: Vite files a dynamic entry that another chunk also imports
 * under a shared-chunk key such as `_MapEditor-DNxfw9gU.js`.
 */
function rootKey(manifest: Manifest, name: string): string {
  const keys = Object.keys(manifest).filter(
    (k) => manifest[k].isDynamicEntry && manifest[k].name === name,
  );
  if (keys.length !== 1) {
    throw new Error(
      `The build has ${keys.length} route roots named ${name}; expected 1.`,
    );
  }
  return keys[0];
}

/**
 * The manifest key of MapLibre's worker. A build that bundles the worker on
 * its own leaves it out of the manifest.
 */
function workerKey(manifest: Manifest): string {
  const key = Object.keys(manifest).find((k) => manifest[k].name === WORKER);
  if (key === undefined) {
    throw new Error(
      `The build has no ${WORKER} chunk, so the worker's bytes are not counted.`,
    );
  }
  return key;
}

/**
 * The files (JS and CSS, relative to dist/) that the page entry, the route
 * root named `route` (the chunk name, such as "MapEditor") and the map's
 * worker load before the map can paint. Each file is listed once, in the
 * order the walk meets it. Throws when the worker shares no chunk with the
 * page: then it carries its own copy of MapLibre's shared module.
 */
export function routePayload(manifest: Manifest, route: string): string[] {
  const files: string[] = [];
  const seen = new Set<string>();
  const add = (file: string): void => {
    if (!seen.has(file)) {
      seen.add(file);
      files.push(file);
    }
  };
  const walk = (key: string): void => {
    const chunk = manifest[key];
    if (!chunk) {
      throw new Error(`The build has no chunk for ${key}.`);
    }
    if (seen.has(chunk.file)) {
      return;
    }
    add(chunk.file);
    for (const css of chunk.css ?? []) {
      add(css);
    }
    for (const dep of chunk.imports ?? []) {
      walk(dep);
    }
  };
  walk(PAGE_ENTRY);
  walk(rootKey(manifest, route));
  const worker = workerKey(manifest);
  const shared = (manifest[worker].imports ?? []).some((key) =>
    seen.has(manifest[key]?.file),
  );
  if (!shared) {
    throw new Error(
      `The ${WORKER} chunk shares no chunk with ${route}, so MapLibre's shared module ships twice.`,
    );
  }
  walk(worker);
  return files;
}

/**
 * The files that import the page entry statically; the build must have none.
 * The entry changes in almost every deploy. Its name is then new, so each of
 * these files also gets new content and a new name, and a returning visitor
 * downloads it again. `stableChunks` in vite.config.ts keeps the list empty.
 */
export function chunksThatImportTheEntry(manifest: Manifest): string[] {
  return Object.values(manifest)
    .filter((chunk) => chunk.imports?.includes(PAGE_ENTRY))
    .map((chunk) => chunk.file);
}

/** The part of a Rollup output chunk that `appModulesLoadedBy` reads. */
export interface BuiltChunk {
  fileName: string;
  facadeModuleId: string | null;
  imports: string[];
  moduleIds: string[];
}

/** The app's own code and styles, which change in almost every deploy. */
const APP_MODULE =
  /\/apps\/atlas-app\/src\/|\/packages\/(basemap|data|geo|tools)\//;

/**
 * The app's modules in the chunk of `root` and in each chunk that it imports
 * statically. For the fork's editor the build must have none: a change in one
 * gives the drawing engine and the editor, about 350 KB gzip, new names, and
 * a returning visitor downloads them again.
 */
export function appModulesLoadedBy(
  chunks: BuiltChunk[],
  root: string,
): string[] {
  const start = chunks.find((c) => c.facadeModuleId === root);
  if (!start) {
    throw new Error(`The build has no chunk for ${root}.`);
  }
  const loaded = new Set([start]);
  // A Set also visits what is added while it is walked.
  for (const chunk of loaded) {
    chunks
      .filter((c) => chunk.imports.includes(c.fileName))
      .forEach((c) => loaded.add(c));
  }
  return [...loaded]
    .flatMap((c) => c.moduleIds)
    .filter((id) => APP_MODULE.test(id));
}

export interface BudgetRow {
  route: string;
  bytes: number;
  budget: number | undefined;
  pass: boolean;
}

/**
 * Hold each measured route to its budget, in bytes. A route with no budget
 * fails: a new route must be given a number before it can ship unmeasured.
 */
export function checkBudgets(
  sizes: Record<string, number>,
  budgets: Record<string, number>,
): BudgetRow[] {
  return Object.entries(sizes).map(([route, bytes]) => {
    const budget = budgets[route];
    return {
      route,
      bytes,
      budget,
      pass: budget !== undefined && bytes <= budget,
    };
  });
}
