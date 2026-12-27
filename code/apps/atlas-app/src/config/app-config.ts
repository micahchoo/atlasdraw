// SPDX-License-Identifier: AGPL-3.0-only
//
// The app's configuration: every VITE_* variable, read through one schema.
// Vite puts the variables in import.meta.env at build time. Read them through
// getAppConfig(), never import.meta.env, so a wrong value fails at boot with
// the name of the variable.

import * as z from "zod/mini";

import { normalizeBase } from "../routes";

/** Photon, a free street search on OpenStreetMap data, run by komoot. */
export const DEFAULT_GEOCODER = "https://photon.komoot.io";

// zod/mini has no message texts of its own.
const Flag = z.enum(["true", "false"], 'expected "true" or "false"');

const EnvSchema = z.object({
  // The search of all streets and places: a Photon server, asked only when
  // the user chooses it in the search box. Empty turns it off. See the dated update in
  // docs/architecture/adr/0006-telemetry.md.
  VITE_GEOCODER_ENDPOINT: z._default(z.string(), DEFAULT_GEOCODER),
  // Remote basemap tiles (OpenFreeMap, OSM). On by default; see the dated
  // update in docs/architecture/adr/0006-telemetry.md.
  VITE_ALLOW_REMOTE_BASEMAPS: z._default(Flag, "true"),
  // The /embed route. On by default.
  VITE_EMBED_ENABLED: z._default(Flag, "true"),
  // The offline basemap archive. Default: data/ under the base path.
  VITE_PMTILES_PATH: z.optional(z.string()),
  VITE_APP_VERSION: z._default(z.string(), "unknown"),
  VITE_GIT_HASH: z._default(z.string(), "unknown"),
  // Set by Vite: the path the build serves under.
  BASE_URL: z._default(z.string(), "/"),
});

export type AppConfig = {
  /** The street search; undefined means it is off and nothing is fetched. */
  geocoder?: { endpoint: string };
  allowRemoteBasemaps: boolean;
  /** Whether /embed shows the viewer; otherwise it opens the editor. */
  embedEnabled: boolean;
  /** The URL of the offline basemap archive. */
  pmtilesPath: string;
  /**
   * The folder of the offline basemaps' label glyphs and sprites
   * (public/basemap/), under the base path. Not configurable: a self-host
   * build serves them itself, so a label never needs another host.
   */
  basemapAssetsPath: string;
  appVersion: string;
  gitHash: string;
};

export type Env = Record<string, string | boolean | undefined>;

/** The config from a set of env variables. Throws, naming the bad variable. */
export function loadAppConfig(env: Env = import.meta.env): AppConfig {
  const known = Object.fromEntries(
    Object.keys(EnvSchema.shape).map((key) => [
      key,
      typeof env[key] === "string" ? env[key] : undefined,
    ]),
  );
  const parsed = EnvSchema.safeParse(known);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const name = String(issue.path[0]);
    throw new Error(
      `Invalid ${name}=${JSON.stringify(known[name])}: ${issue.message}`,
    );
  }
  const e = parsed.data;
  const geocoderEndpoint = e.VITE_GEOCODER_ENDPOINT.trim();
  return {
    geocoder:
      geocoderEndpoint === "" ? undefined : { endpoint: geocoderEndpoint },
    allowRemoteBasemaps: e.VITE_ALLOW_REMOTE_BASEMAPS === "true",
    embedEnabled: e.VITE_EMBED_ENABLED === "true",
    pmtilesPath:
      e.VITE_PMTILES_PATH ??
      `${normalizeBase(e.BASE_URL)}data/world-low-zoom.pmtiles`,
    basemapAssetsPath: `${normalizeBase(e.BASE_URL)}basemap`,
    appVersion: e.VITE_APP_VERSION,
    gitHash: e.VITE_GIT_HASH,
  };
}

let cached: AppConfig | undefined;

export function getAppConfig(): AppConfig {
  if (!cached) {
    cached = loadAppConfig();
  }
  return cached;
}

// Test-only — never call from production paths.
export function __resetAppConfigForTests(): void {
  cached = undefined;
}
