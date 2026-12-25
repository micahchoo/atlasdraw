// SPDX-License-Identifier: MIT
// packages/data/src/geocode.ts
// Photon-compatible geocoder client + in-process LRU cache.
//
// Pure module. Single dependency surface is the global `fetch`. No SDK,
// no node-fetch polyfill — Vite/jsdom/Node 18+ all provide native fetch.
//
// PRIVACY (docs/architecture/adr/0006-telemetry.md): this module has no
//   endpoint of its own; the caller gives one. The app calls it only when
//   the user asks for a street search or says yes to an address lookup.
//
// Photon API shape (https://photon.komoot.io/):
//   GET ${endpoint}/api?q=<encoded>&limit=<n>
//   → GeoJSON FeatureCollection. Each feature:
//        geometry.coordinates: [lng, lat]
//        properties.name, properties.city, properties.country
//        properties.osm_value: e.g. "city" | "town" | "street" | "yes" | ...
//
// Compatible servers: Nominatim's Photon fork, Pelias (with a thin shim —
// out of scope here; v1 targets Photon-shape JSON only).

/** A successful geocode result. */
export interface GeocodeResult {
  /** Longitude (WGS84). */
  lng: number;
  /** Latitude (WGS84). */
  lat: number;
  /** Human-readable place name assembled from Photon properties. */
  displayName: string;
  /**
   * 0..1 heuristic confidence derived from `osm_value`. NOT a standardized
   * Photon field — see `confidenceFromOsmValue` for the mapping table.
   */
  confidence: number;
}

/** One place of a list the user picks from, with what tells it from the rest. */
export interface PlaceCandidate extends GeocodeResult {
  /** The place's own name, or its number and street. */
  name: string;
  /** Where it is, the nearest first: street, district, city, state, country. */
  area: string;
  /** What OpenStreetMap says it is, e.g. "railway" and "station". */
  osmKey: string;
  osmValue: string;
  /** Photon's size of the place: "house", "street", "city", "country" … */
  type: string;
}

/** The part of the map a search prefers. */
export interface SearchArea {
  lng: number;
  lat: number;
  /** The map zoom, a whole number. A larger one prefers a smaller area. */
  zoom?: number;
}

/** Geocoder construction config. */
export interface GeocoderConfig {
  /**
   * Photon-compatible base URL — e.g. "https://photon.komoot.io" or a
   * self-hosted instance. NO trailing slash required; we strip one if
   * present. Required.
   */
  endpoint: string;
  /** Max in-memory cache entries. Default 500. */
  cacheSize?: number;
  /** Optional `limit` query param. Default 1 (we only consume the first). */
  limitPerQuery?: number;
}

/** Thrown when the underlying `fetch` rejects (offline, DNS, no answer in time, etc). */
export class GeocoderNetworkError extends Error {
  readonly cause?: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "GeocoderNetworkError";
    this.cause = cause;
  }
}

/** Thrown when the server returns a non-2xx response. */
export class GeocoderResponseError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "GeocoderResponseError";
    this.status = status;
  }
}

/**
 * Confidence heuristic. Photon doesn't return a confidence score, so we
 * synthesize one from `osm_value`. Tuned for the CSV-import use case:
 * a city/state/country match is "high confidence" because the geocoder
 * could anchor to an administrative boundary; a street match is medium
 * (block-level accuracy varies); anything else falls to the floor.
 *
 * Not standardized — consumers should treat the score as advisory.
 */
function confidenceFromOsmValue(osmValue: unknown): number {
  if (typeof osmValue !== "string") {
    return 0.4;
  }
  const v = osmValue.toLowerCase();
  if (v === "yes") {
    return 0.9;
  } // Photon's catch-all for high-confidence POIs
  if (
    v === "city" ||
    v === "town" ||
    v === "village" ||
    v === "state" ||
    v === "country" ||
    v === "administrative"
  ) {
    return 0.9;
  }
  if (
    v === "street" ||
    v === "residential" ||
    v === "tertiary" ||
    v === "secondary" ||
    v === "primary"
  ) {
    return 0.6;
  }
  return 0.4;
}

type Properties = Record<string, unknown> | undefined;

function text(props: Properties, key: string): string {
  const v = props?.[key];
  return typeof v === "string" ? v.trim() : "";
}

/** The parts that say something, each once: "Berlin, Berlin" is "Berlin". */
function joined(parts: readonly string[]): string {
  return parts.filter((p, n) => p && parts.indexOf(p) === n).join(", ");
}

/** The name, or the number and street. */
function placeName(props: Properties): string {
  return (
    text(props, "name") ||
    [text(props, "housenumber"), text(props, "street")].join(" ").trim()
  );
}

/** The name (or street and number), then the city, state and country. */
function buildDisplayName(props: Properties): string {
  return joined([
    placeName(props),
    ...["city", "state", "country"].map((key) => text(props, key)),
  ]);
}

/** The street, district, city, state and country, less what the name says. */
function buildArea(props: Properties): string {
  const name = placeName(props);
  const keys = ["district", "city", "state", "country"];
  if (text(props, "name")) {
    keys.unshift("street");
  }
  return joined(
    keys.map((key) => text(props, key)).filter((part) => part !== name),
  );
}

// ---------------------------------------------------------------------------
// Inline LRU — Map preserves insertion order, so re-inserting on access
// moves a key to "most recently used". When size > cap, delete the first
// (oldest) key. ~20 lines, no dep.

class LruCache<V> {
  private readonly cap: number;
  private readonly map = new Map<string, V>();
  hits = 0;
  misses = 0;

  constructor(cap: number) {
    this.cap = Math.max(1, cap);
  }

  get(key: string): V | undefined {
    const v = this.map.get(key);
    if (v === undefined) {
      this.misses++;
      return undefined;
    }
    // Move-to-most-recent.
    this.map.delete(key);
    this.map.set(key, v);
    this.hits++;
    return v;
  }

  set(key: string, value: V): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    }
    this.map.set(key, value);
    if (this.map.size > this.cap) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) {
        this.map.delete(oldest);
      }
    }
  }

  get size(): number {
    return this.map.size;
  }
}

// ---------------------------------------------------------------------------

const DEFAULT_CACHE_SIZE = 500;
const DEFAULT_LIMIT = 1;
// Without a limit, a service that accepts the request and stays silent never
// ends the search or the CSV import.
const ANSWER_LIMIT_MS = 10_000;

/**
 * Stateful Photon geocoder. Construct once per session and reuse — the
 * LRU cache lives inside the instance so repeated CSV imports of the
 * same address (common in real datasets) hit the cache.
 */
export class PhotonGeocoder {
  private readonly endpoint: string;
  private readonly limitPerQuery: number;
  private readonly cache: LruCache<GeocodeResult | null>;
  // Separate cache for candidate lists (geocodeCandidates) — the single-result
  // `cache` above stores GeocodeResult|null and can't hold arrays.
  private readonly candidatesCache: LruCache<PlaceCandidate[]>;
  // Allow tests to inject a fetch stub; defaults to globalThis.fetch.
  private readonly fetchImpl: typeof fetch;

  constructor(config: GeocoderConfig, fetchImpl?: typeof fetch) {
    if (!config.endpoint || typeof config.endpoint !== "string") {
      throw new Error(
        "PhotonGeocoder: endpoint is required. " +
          "The caller chooses the server.",
      );
    }
    this.endpoint = config.endpoint.replace(/\/+$/, "");
    this.limitPerQuery = config.limitPerQuery ?? DEFAULT_LIMIT;
    this.cache = new LruCache<GeocodeResult | null>(
      config.cacheSize ?? DEFAULT_CACHE_SIZE,
    );
    this.candidatesCache = new LruCache<PlaceCandidate[]>(
      config.cacheSize ?? DEFAULT_CACHE_SIZE,
    );
    this.fetchImpl = fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  /**
   * Geocode a free-text address. Returns `null` when the server returns
   * an empty feature collection. Throws `GeocoderNetworkError` on transport
   * failure, which includes no complete answer in 10 s, and
   * `GeocoderResponseError` on non-2xx or a body that is not JSON.
   *
   * Cache key: `query.toLowerCase().trim()`. Null results ARE cached so a
   * known-bad address doesn't hammer the endpoint on every retry.
   */
  async geocode(query: string): Promise<GeocodeResult | null> {
    const key = query.toLowerCase().trim();
    if (key === "") {
      return null;
    }

    const cached = this.cache.get(key);
    if (cached !== undefined) {
      return cached;
    }

    const body = await this.fetchPhotonBody(query, this.limitPerQuery);
    const result = parsePhotonResponse(body);
    this.cache.set(key, result);
    return result;
  }

  /**
   * Geocode a free-text query to a ranked list of candidate places (best
   * first) — for interactive place-search UIs where the user disambiguates
   * (e.g. "Portland, OR" vs "Portland, ME"). Same endpoint and error contract
   * as {@link geocode}: throws `GeocoderNetworkError` / `GeocoderResponseError`,
   * returns `[]` for an empty query or an empty result set. Results are
   * LRU-cached per `(limit, query, near)`, keyed separately from `geocode`'s
   * cache. `near` puts the places around it first: most street names exist in
   * thousands of towns.
   */
  async geocodeCandidates(
    query: string,
    limit = 5,
    near?: SearchArea,
  ): Promise<PlaceCandidate[]> {
    if (query.trim() === "") {
      return [];
    }
    const bias = near
      ? `&lat=${near.lat}&lon=${near.lng}${
          near.zoom === undefined ? "" : `&zoom=${near.zoom}`
        }`
      : "";
    const key = `${limit}:${bias}:${query.toLowerCase().trim()}`;

    const cached = this.candidatesCache.get(key);
    if (cached !== undefined) {
      return cached;
    }

    const body = await this.fetchPhotonBody(query, limit, bias);
    const results = parsePhotonFeatures(body);
    this.candidatesCache.set(key, results);
    return results;
  }

  /**
   * Shared transport for {@link geocode} and {@link geocodeCandidates}: builds
   * the Photon URL, fetches, and returns the parsed JSON body.
   */
  private async fetchPhotonBody(
    query: string,
    limit: number,
    bias = "",
  ): Promise<unknown> {
    const url = `${this.endpoint}/api?q=${encodeURIComponent(
      query,
    )}&limit=${limit}${bias}`;

    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        signal: AbortSignal.timeout(ANSWER_LIMIT_MS),
      });
    } catch (err) {
      throw new GeocoderNetworkError(
        `Geocoder fetch failed for ${JSON.stringify(query)}: ${
          err instanceof Error ? err.message : String(err)
        }`,
        err,
      );
    }

    if (!res.ok) {
      throw new GeocoderResponseError(
        res.status,
        `Geocoder returned HTTP ${res.status} for ${JSON.stringify(query)}.`,
      );
    }

    try {
      return await res.json();
    } catch (err) {
      // The limit, or a lost connection, can also end the body halfway.
      if (!(err instanceof SyntaxError)) {
        throw new GeocoderNetworkError(
          `Geocoder answer stopped for ${JSON.stringify(query)}: ${
            err instanceof Error ? err.message : String(err)
          }`,
          err,
        );
      }
      throw new GeocoderResponseError(
        res.status,
        `Geocoder returned non-JSON body: ${err.message}`,
      );
    }
  }

  /** Cache stats for tests / debug. */
  cacheStats(): { size: number; hits: number; misses: number } {
    return {
      size: this.cache.size,
      hits: this.cache.hits,
      misses: this.cache.misses,
    };
  }
}

// ---------------------------------------------------------------------------
// internal

interface PhotonFeature {
  geometry?: { coordinates?: unknown };
  properties?: Record<string, unknown>;
}

function parsePhotonResponse(body: unknown): GeocodeResult | null {
  if (!body || typeof body !== "object") {
    return null;
  }
  const features = (body as { features?: unknown }).features;
  if (!Array.isArray(features) || features.length === 0) {
    return null;
  }

  const first = features[0] as PhotonFeature;
  const coords = first.geometry?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) {
    return null;
  }
  const lng = coords[0];
  const lat = coords[1];
  if (typeof lng !== "number" || typeof lat !== "number") {
    return null;
  }
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    return null;
  }

  return {
    lng,
    lat,
    displayName: buildDisplayName(first.properties),
    confidence: confidenceFromOsmValue(first.properties?.osm_value),
  };
}

/**
 * Parse ALL valid features from a Photon FeatureCollection into ranked
 * candidates (server order preserved, best first). Features with missing or
 * non-finite coordinates are skipped rather than failing the whole list.
 * Kept separate from `parsePhotonResponse` so the single-result `geocode`
 * path's semantics stay exactly as they were.
 */
function parsePhotonFeatures(body: unknown): PlaceCandidate[] {
  if (!body || typeof body !== "object") {
    return [];
  }
  const features = (body as { features?: unknown }).features;
  if (!Array.isArray(features)) {
    return [];
  }

  const results: PlaceCandidate[] = [];
  for (const f of features) {
    const feature = f as PhotonFeature;
    const coords = feature.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) {
      continue;
    }
    const lng = coords[0];
    const lat = coords[1];
    if (typeof lng !== "number" || typeof lat !== "number") {
      continue;
    }
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      continue;
    }
    results.push({
      lng,
      lat,
      displayName: buildDisplayName(feature.properties),
      confidence: confidenceFromOsmValue(feature.properties?.osm_value),
      name: placeName(feature.properties),
      area: buildArea(feature.properties),
      osmKey: text(feature.properties, "osm_key"),
      osmValue: text(feature.properties, "osm_value"),
      type: text(feature.properties, "type"),
    });
  }
  return results;
}
