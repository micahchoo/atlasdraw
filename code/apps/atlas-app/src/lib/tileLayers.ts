// SPDX-License-Identifier: AGPL-3.0-only
//
// XYZ tile layers: map tiles from a URL template, such as aerial
// imagery or a scanned historic map served as tiles.
//
//   validateTileTemplate(text)    the template the editor accepts, or the
//                                 reason it refuses it
//   blockedTileOrigin(url, …)     the tile server's origin when the page's
//                                 content security policy refuses it
//
// A tile layer's credit is printed by every surface that shows the map
// (lib/mapView#mapCredits).
//
// The editor makes no call to a tile server until the user adds a layer, and
// it ships no tile URL and no key: the person who adds a layer chooses the
// server. https is required so that a map page served over https does not
// load mixed content; a server on this computer (localhost) may use http,
// which is how an operator tests a local tile server.

export type TileTemplateCheck =
  | { ok: true; url: string }
  | { ok: false; reason: string };

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function validateTileTemplate(text: string): TileTemplateCheck {
  const url = text.trim();
  let parsed: URL;
  try {
    // The braces are not valid in a host name; fill them in to parse.
    parsed = new URL(url.replace(/\{[a-z]\}/g, "0"));
  } catch {
    return {
      ok: false,
      reason: "Type a web address that starts with https://.",
    };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      ok: false,
      reason: "Type a web address that starts with https://.",
    };
  }
  if (parsed.protocol === "http:" && !LOCAL_HOSTS.has(parsed.hostname)) {
    return {
      ok: false,
      reason:
        "Use https. Only a server on this computer (localhost) can use http.",
    };
  }
  if (url.includes("{s}")) {
    return {
      ok: false,
      reason: "Replace {s} with one server name, for example a.",
    };
  }
  if (!["{z}", "{x}", "{y}"].every((p) => url.includes(p))) {
    return { ok: false, reason: "The URL must contain {z}, {x} and {y}." };
  }
  return { ok: true, url };
}

/** The sources of one directive of a policy, or null when it is absent. */
function directiveSources(policy: string, name: string): string[] | null {
  for (const part of policy.split(";")) {
    const [directive, ...sources] = part.trim().split(/\s+/);
    if (directive?.toLowerCase() === name) {
      return sources;
    }
  }
  return null;
}

/**
 * The origin of the tile server when the page's content security policy
 * refuses it; null when the map may fetch from it, or when the page has no
 * policy (the dev server). MapLibre fetches raster tiles, so connect-src
 * decides, or default-src when connect-src is absent.
 *
 * A refused tile is no error MapLibre reports: the layer stays blank. The
 * production policy lists only exact origins (lib/contentSecurityPolicy.ts),
 * so this reads exact origins, 'self', scheme sources and `*`.
 */
export function blockedTileOrigin(
  url: string,
  policy: string | null,
  pageOrigin: string,
): string | null {
  if (!policy) {
    return null;
  }
  let target: URL;
  try {
    target = new URL(url.replace(/\{[a-z]\}/g, "0"));
  } catch {
    return null;
  }
  const sources =
    directiveSources(policy, "connect-src") ??
    directiveSources(policy, "default-src");
  if (!sources) {
    return null;
  }
  const allowed = sources.some(
    (source) =>
      source === "*" ||
      source === target.protocol ||
      (source === "'self'" && target.origin === pageOrigin) ||
      source.replace(/\/$/, "") === target.origin,
  );
  return allowed ? null : target.origin;
}

/**
 * USGS The National Map, imagery only. Read 2026-10-01 from the service's
 * own description (MapServer?f=pjson): 256 px tiles, no token,
 * public-domain orthoimagery (NAIP for the conterminous United States).
 * The description lists levels 0–23, but its maxScale is 1:9,028, which is
 * level 16: level 17 answers 404 (checked 2026-12-26).
 * ArcGIS tile URLs put the row before the column: {z}/{y}/{x}.
 */
export const USGS_IMAGERY = {
  label: "USGS aerial imagery (United States)",
  url: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}",
  attribution: "USDA, USGS The National Map: Orthoimagery",
  maxzoom: 16,
} as const;

/**
 * Tile layers the editor offers by name. The page's content security policy
 * lets the map reach their servers (lib/contentSecurityPolicy.ts).
 */
export const SUGGESTED_TILE_LAYERS = [USGS_IMAGERY] as const;
