// SPDX-License-Identifier: MIT
// packages/data/src/csv.ts
// CSV → GeoJSON parser with column auto-detection.
//
// Pure module. Text-in / FeatureCollection-out, no Yjs / MapLibre / Excalidraw.
//
// Geometry from a column of Well-Known Text: a column named wkt, geometry or
// the_geom (case-insensitive) holds the geometry of each row, and no
// lat/lng detection runs. That is the column the CSV export writes for
// lines and areas (export.ts `toCSV`). A row whose text is not a geometry
// is dropped and counted, like a row with no coordinates.
//
// Otherwise, detection strategy (in order, "first found wins"):
//   1. Header-name match — column named lat/latitude/y wins as lat, lng/lon/
//      long/longitude/x wins as lng. Case-insensitive. Name-based detection
//      is authoritative: a column named "lat" is the lat column even if
//      half its values are blank or out-of-range. This is the single most
//      common shape in user CSVs and we don't second-guess it.
//   2. Header pair — two headers with the words lat/latitude and lng/lon/
//      long/longitude that are the same apart from that word, such as
//      "Lat (WGS84)" and "Long (WGS84)". One word alone proves nothing:
//      "Long side (m)" is a length. See `pairByHeaderWord`.
//   3. Value-range fallback — if no header name matched, scan each column
//      and pick the one whose values are finite and in lat-/lng-range for
//      at least THRESHOLD of rows. An ID column is in range too, so it gives
//      way to a column with fractions; see `looksLikeId`.
//
// THRESHOLD: 0.8 (≥10 rows) / 1.0 (<10 rows). Small datasets get the strict
// 100% bar because the law of small numbers makes 0.8-of-5 unstable.
//
// A column whose every non-empty value is a number becomes numbers; see
// `numericColumns`.
//
// Address column detection is name-only (address|location|street|addr,
// case-insensitive) and feeds the geocoder below. The city, state, postcode
// and country columns go with it: a street name alone exists in many towns.
//
// Rows whose lat/lng fail to parse are dropped with no per-row warning; the
// caller gets the count through `onStats`. Empty file → EMPTY_FILE.
// No coord columns identifiable → NO_COORD_COLUMNS. Papa-level parse failure
// → PARSE_FAILED.
//
// Optional geocoder hook (CsvReadOptions.geocoder). When set AND the CSV has
// an address column, rows that don't already carry a valid lat/lng pair are
// resolved via the geocoder. Without it the reader makes no network call, and
// a CSV with addresses only → ONLY_ADDRESSES. A geocoder that fails from the
// start is not asked again; if no row has a place → GEOCODER_UNAVAILABLE.

import Papa from "papaparse";

import { GeocoderNetworkError, GeocoderResponseError } from "./geocode.js";
import { parseWKT } from "./wkt.js";

import type { Feature, FeatureCollection } from "geojson";

import type { GeocodeResult, PhotonGeocoder } from "./geocode.js";

/**
 * Optional parameters for `parseCSV`. A caller that passes nothing gets no
 * geocoding and no stats.
 */
export interface CsvReadOptions {
  /**
   * Photon-compatible geocoder used to resolve rows that have
   * an address column but no parseable lat/lng. When omitted, geocoding is
   * skipped entirely and the reader makes NO network calls.
   */
  geocoder?: PhotonGeocoder;
  /**
   * Called once, just before the FeatureCollection is returned, with the row
   * accounting for this import.
   *
   * CSV is the only format here that drops silently — a row whose lat/lng
   * won't parse and that can't be geocoded is skipped so one bad line can't
   * fail a 10k-row file. That is the right resilience trade, but it means the
   * FeatureCollection alone cannot say how much of the file made it. The
   * caller records `dropped` as layer provenance so the panel can show it
   * instead of the user discovering the gap by counting dots.
   */
  onStats?: (stats: CsvImportStats) => void;
  /** Called after each geocoded address, with the count done and the total. */
  onGeocodeProgress?: (done: number, total: number) => void;
}

/** Row accounting for one `parseCSV` call. `read = emitted + dropped`. */
export interface CsvImportStats {
  /** Data rows Papa produced (header excluded, blank lines skipped). */
  read: number;
  /** Features in the returned FeatureCollection. */
  emitted: number;
  /** Rows with no usable coordinates, geocoded or otherwise. */
  dropped: number;
}

/**
 * Max in-flight geocoder requests during a single CSV import. Keeps Photon
 * happy (Komoot's public instance is rate-limited) and bounds memory.
 */
const GEOCODE_MAX_CONCURRENCY = 5;

/**
 * Service failures before the first answer that end the lookups. Twice the
 * concurrency, so one lost batch of requests does not.
 */
const GEOCODE_MAX_FAILURES = 2 * GEOCODE_MAX_CONCURRENCY;

export const CSV_HEURISTIC_THRESHOLD = 0.8;
export const CSV_HEURISTIC_THRESHOLD_SMALL_DATASET = 1.0;

const LAT_NAME_RE = /^(lat|latitude|y)$/i;
const LNG_NAME_RE = /^(lng|lon|long|longitude|x)$/i;
const LAT_WORD_RE = /(^|[^a-z])(lat|latitude)(?![a-z])/i;
const LNG_WORD_RE = /(^|[^a-z])(lng|lon|long|longitude)(?![a-z])/i;
const ADDRESS_NAME_RE = /^(address|location|street|addr)$/i;
/**
 * The columns that say where an address is, in the order they are sent. Not
 * "region": in a business file that is often a sales region.
 */
const PLACE_NAME_RES = [
  /^(city|town)$/i,
  /^(state|province)$/i,
  /^(post[ _]?code|postal[ _]code|zip|zip[ _]code)$/i,
];
const COUNTRY_NAME_RE = /^country$/i;
const WKT_NAME_RE = /^(wkt|geometry|the_geom)$/i;

type CSVErrorCode =
  | "EMPTY_FILE"
  | "NO_COORD_COLUMNS"
  /** There is an address column, but no coordinates and no geocoder. */
  | "ONLY_ADDRESSES"
  /** The geocoder failed, never answered a lookup, and no row has a place. */
  | "GEOCODER_UNAVAILABLE"
  | "NO_VALID_WKT"
  | "PARSE_FAILED"
  | "PROJECTED_COORDINATES";

export class CSVParseError extends Error {
  readonly code: CSVErrorCode;

  constructor(code: CSVErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = "CSVParseError";
  }
}

type Row = Record<string, unknown>;

export async function parseCSV(
  blob: Blob,
  opts?: CsvReadOptions,
): Promise<FeatureCollection> {
  const text = await blob.text();

  let parsed: Papa.ParseResult<Row>;
  try {
    parsed = Papa.parse<Row>(text, {
      header: true,
      // Also a row of empty cells (",,"), which a spreadsheet export can end with.
      skipEmptyLines: "greedy",
      dynamicTyping: false,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new CSVParseError("PARSE_FAILED", `CSV parse failed: ${detail}`);
  }

  const headers = parsed.meta?.fields ?? [];
  if (headers.length === 0) {
    throw new CSVParseError(
      "EMPTY_FILE",
      "CSV has no header row; cannot identify columns.",
    );
  }

  const rows = parsed.data ?? [];
  if (rows.length === 0) {
    throw new CSVParseError("EMPTY_FILE", "CSV has a header but no data rows.");
  }

  const wktCol = headers.find((h) => WKT_NAME_RE.test(h.trim()));
  if (wktCol !== undefined) {
    return readWktRows(headers, rows, wktCol, opts);
  }

  // Detection order matters: lng has the wider [-180, 180] range and would
  // also accept any column that satisfies lat's [-90, 90]. If we picked lat
  // first by name match and then asked lng to scan everything, lng would
  // happily reuse the same column. We pass the already-picked column as an
  // exclusion so the second pick lands on a different one. Symmetric for
  // the inverse (lng named, lat by value).
  const latNamed = headers.find((h) => LAT_NAME_RE.test(h)) ?? null;
  const lngNamed = headers.find((h) => LNG_NAME_RE.test(h)) ?? null;

  const [latCol, lngCol] =
    (latNamed === null || lngNamed === null
      ? pairByHeaderWord(headers, rows, latNamed, lngNamed)
      : null) ?? pairByValue(headers, rows, latNamed, lngNamed);

  const addressCol = headers.find((h) => ADDRESS_NAME_RE.test(h));
  const hasCoordCols = latCol !== null && lngCol !== null && latCol !== lngCol;

  // If there are no coord columns but a geocoder + address column are
  // available, fall through to the geocoder pass instead of throwing.
  // Without a geocoder, throw.
  if (!hasCoordCols && addressCol !== undefined && !opts?.geocoder) {
    throw new CSVParseError(
      "ONLY_ADDRESSES",
      `It has addresses in the column "${addressCol}", but no latitude and longitude columns.`,
    );
  }
  if (!hasCoordCols && addressCol === undefined) {
    throw new CSVParseError(
      "NO_COORD_COLUMNS",
      "Could not identify latitude and longitude columns. " +
        "Use headers like lat/lng or include columns whose values fall in " +
        "[-90,90] / [-180,180] for the majority of rows.",
    );
  }

  // Pass 1: emit features that already have valid lat/lng. Track rows that
  // are missing coords but carry an address — pass 2 geocodes those.
  interface PendingRow {
    properties: Record<string, unknown>;
    /** What to ask, in order, until one finds a place. */
    queries: string[];
  }
  const columnNamed = (name: RegExp) =>
    headers.find((h) => name.test(h.trim()));
  const placeCols = PLACE_NAME_RES.map(columnNamed);
  const countryCol = columnNamed(COUNTRY_NAME_RE);
  const features: Feature[] = [];
  const pending: PendingRow[] = [];
  const numberColumns = numericColumns(headers, rows);
  /** A row whose coordinates are numbers off the globe, for the message. */
  let offGlobe: { lng: number; lat: number } | null = null;

  for (const row of rows) {
    const lat = hasCoordCols ? toFiniteNumber(row[latCol!]) : null;
    const lng = hasCoordCols ? toFiniteNumber(row[lngCol!]) : null;
    const latOk = lat !== null && lat >= -90 && lat <= 90;
    const lngOk = lng !== null && lng >= -180 && lng <= 180;

    const properties: Record<string, unknown> = {};
    for (const key of headers) {
      if (hasCoordCols && (key === latCol || key === lngCol)) {
        continue;
      }
      properties[key] = numberColumns.has(key)
        ? toFiniteNumber(row[key])
        : row[key];
    }

    if (!(latOk && lngOk) && lat !== null && lng !== null) {
      offGlobe ??= { lng, lat };
    }
    if (latOk && lngOk) {
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: [lng!, lat!] },
        properties,
      });
      continue;
    }

    // Missing/invalid coords. If a geocoder is wired and we have an
    // address value, defer to pass 2. Otherwise the row is dropped.
    if (opts?.geocoder && addressCol !== undefined) {
      const addr = row[addressCol];
      if (typeof addr === "string" && addr.trim() !== "") {
        const cell = (col: string | undefined) =>
          col === undefined ? "" : String(row[col] ?? "");
        pending.push({
          properties,
          queries: addressQueries(addr, placeCols.map(cell), cell(countryCol)),
        });
      }
    }
  }

  // Pass 2: geocode pending rows. Concurrency-capped — Komoot rate-limits
  // the public Photon instance, and self-hosted instances appreciate the
  // courtesy too. Null geocoder results drop the row (do NOT throw).
  // Per-row network errors also drop the row to keep imports resilient, but
  // a service that fails from the start is not asked for the rest. One that
  // has answered is always asked: its failures can be a short rate limit.
  let answered = false;
  let failures = 0;
  if (opts?.geocoder && pending.length > 0) {
    let geocoded = 0;
    opts.onGeocodeProgress?.(0, pending.length);
    const resolved = await runWithConcurrency(
      pending,
      GEOCODE_MAX_CONCURRENCY,
      async (p) => {
        if (!answered && failures >= GEOCODE_MAX_FAILURES) {
          return null;
        }
        try {
          let r: GeocodeResult | null = null;
          for (const query of p.queries) {
            r = await opts.geocoder!.geocode(query);
            answered = true;
            if (r) {
              break;
            }
          }
          opts.onGeocodeProgress?.(++geocoded, pending.length);
          if (!r) {
            return null;
          }
          const feat: Feature = {
            type: "Feature",
            geometry: { type: "Point", coordinates: [r.lng, r.lat] },
            properties: {
              ...p.properties,
              _geocoded_v1: true,
              _geocodeConfidence_v1: r.confidence,
              _geocodeDisplayName_v1: r.displayName,
            },
          };
          return feat;
        } catch (err) {
          if (isServiceFailure(err)) {
            failures++;
          }
          opts.onGeocodeProgress?.(++geocoded, pending.length);
          return null;
        }
      },
    );
    for (const feat of resolved) {
      if (feat) {
        features.push(feat);
      }
    }
  }

  if (features.length === 0 && offGlobe) {
    throw new CSVParseError(
      "PROJECTED_COORDINATES",
      `The columns ${lngCol} and ${latCol} hold values like ${offGlobe.lng}, ${offGlobe.lat}: ` +
        "these look like metres in a projected system, not longitude and " +
        "latitude. Convert the coordinates to longitude and latitude " +
        "(EPSG:4326) and import the file again.",
    );
  }
  if (features.length === 0 && !answered && failures > 0) {
    throw new CSVParseError(
      "GEOCODER_UNAVAILABLE",
      "The address service did not answer. Check your connection, or try again later.",
    );
  }

  opts?.onStats?.({
    read: rows.length,
    emitted: features.length,
    dropped: rows.length - features.length,
  });

  return { type: "FeatureCollection", features };
}

/**
 * What to ask for one address: with the places and the country beside it,
 * then without the country, because Photon can find nothing for a short form
 * such as "UK". There is no second try when it would be only a street: the
 * street exists in other towns too, and a wrong pin looks right. A part the
 * address already has is not repeated; an address with nothing to add is sent
 * as it is.
 */
function addressQueries(
  address: string,
  places: string[],
  country: string,
): string[] {
  const own = address
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const known = new Set(own.map((part) => part.toLowerCase()));
  const added = (parts: string[]) =>
    parts
      .map((part) => part.trim())
      .filter((part) => part && !known.has(part.toLowerCase()));

  const beside = added(places);
  const [land] = added([country]);
  const withPlaces = beside.length > 0 ? [...own, ...beside].join(", ") : null;
  if (land === undefined) {
    return [withPlaces ?? address];
  }
  const full = [...own, ...beside, land].join(", ");
  // An address with a comma is taken to name its town, which "Flat 2, 12 High
  // Street" does not. One without, and with no place beside it, is taken to be
  // only the street.
  return own.length > 1 || withPlaces !== null
    ? [full, withPlaces ?? address]
    : [full];
}

/** The service is at fault, not the address: a 400 is about one address. */
function isServiceFailure(err: unknown): boolean {
  return (
    err instanceof GeocoderNetworkError ||
    (err instanceof GeocoderResponseError &&
      (err.status === 429 || err.status >= 500))
  );
}

/**
 * One feature per row whose `wktCol` cell is a geometry; the other columns
 * are its properties. A row whose cell is not a geometry is dropped and
 * counted. A file with no geometry in the column at all is refused.
 */
function readWktRows(
  headers: string[],
  rows: Row[],
  wktCol: string,
  opts: CsvReadOptions | undefined,
): FeatureCollection {
  const numberColumns = numericColumns(headers, rows);
  const features: Feature[] = [];
  for (const row of rows) {
    const cell = row[wktCol];
    const geometry = typeof cell === "string" ? parseWKT(cell) : null;
    if (!geometry) {
      continue;
    }
    const properties: Record<string, unknown> = {};
    for (const key of headers) {
      if (key !== wktCol) {
        properties[key] = numberColumns.has(key)
          ? toFiniteNumber(row[key])
          : row[key];
      }
    }
    features.push({ type: "Feature", geometry, properties });
  }
  if (features.length === 0) {
    throw new CSVParseError(
      "NO_VALID_WKT",
      `No row of the column "${wktCol}" holds a geometry in Well-Known ` +
        "Text, for example POINT (30 10) or LINESTRING (30 10, 10 30).",
    );
  }
  opts?.onStats?.({
    read: rows.length,
    emitted: features.length,
    dropped: rows.length - features.length,
  });
  return { type: "FeatureCollection", features };
}

/**
 * Promise-pool semaphore. `worker` runs against each item; at most `cap`
 * worker invocations are in-flight at any time. Results are returned in
 * the same order as `items`.
 */
async function runWithConcurrency<T, R>(
  items: T[],
  cap: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const runners: Promise<void>[] = [];
  const workers = Math.max(1, Math.min(cap, items.length));
  for (let w = 0; w < workers; w++) {
    runners.push(
      (async () => {
        while (true) {
          const i = next++;
          if (i >= items.length) {
            return;
          }
          results[i] = await worker(items[i]!);
        }
      })(),
    );
  }
  await Promise.all(runners);
  return results;
}

// ---------------------------------------------------------------------------
// internal

const NUMBER_LITERAL_RE = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;
/** "02134" is a code, not a number: the zero would be lost. */
const LEADING_ZERO_RE = /^[-+]?0\d/;

/**
 * The columns whose every non-empty value is a number. Their values become
 * numbers (an empty cell becomes null), so a graduated style can use them.
 * A column with a code such as "02134" stays text.
 */
function numericColumns(headers: string[], rows: Row[]): Set<string> {
  const out = new Set<string>();
  for (const col of headers) {
    let any = false;
    let numeric = true;
    for (const row of rows) {
      const v = row[col];
      const text = typeof v === "string" ? v.trim() : "";
      if (text === "") {
        continue;
      }
      if (!NUMBER_LITERAL_RE.test(text) || LEADING_ZERO_RE.test(text)) {
        numeric = false;
        break;
      }
      any = true;
    }
    if (any && numeric) {
      out.add(col);
    }
  }
  return out;
}

/**
 * The first lat and lng headers that differ only in the word for the axis,
 * its letter or its direction, as in "Latitude (N)" and "Longitude (E)". Each
 * column must hold a value in range. A column named exactly keeps its axis.
 */
function pairByHeaderWord(
  headers: string[],
  rows: Row[],
  latNamed: string | null,
  lngNamed: string | null,
): [string, string] | null {
  // "siteLat" is two words.
  const split = (header: string) =>
    header.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2");
  const rest = (header: string, word: RegExp) =>
    split(header)
      .replace(word, " ")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((part) => !/^[nsewxy]?$/.test(part))
      .join(" ");
  const candidates = (named: string | null, word: RegExp, max: number) =>
    (named === null ? headers : [named]).filter(
      (h) => word.test(split(h)) && shareInRange(rows, h, -max, max) > 0,
    );

  const lngs = candidates(lngNamed, LNG_WORD_RE, 180);
  for (const lat of candidates(latNamed, LAT_WORD_RE, 90)) {
    const lng = lngs.find(
      (h) => h !== lat && rest(h, LNG_WORD_RE) === rest(lat, LAT_WORD_RE),
    );
    if (lng !== undefined) {
      return [lat, lng];
    }
  }
  return null;
}

/** The axes that have no named column, found by the range of the values. */
function pairByValue(
  headers: string[],
  rows: Row[],
  latNamed: string | null,
  lngNamed: string | null,
): [string | null, string | null] {
  const pick = (from: string[]): [string | null, string | null] => {
    const lat = latNamed ?? pickColumnByValue(from, rows, -90, 90, [lngNamed]);
    const lng = lngNamed ?? pickColumnByValue(from, rows, -180, 180, [lat]);
    return [lat, lng];
  };

  const [lat, lng] = pick(headers);
  if (lat === null || lng === null) {
    return [lat, lng];
  }
  // Only an ID to the left of a coordinate with fractions gives way, and only
  // to another column with fractions. Whole-degree coordinates beside a rating
  // or a price keep their place.
  const [left, right] =
    headers.indexOf(lat) < headers.indexOf(lng) ? [lat, lng] : [lng, lat];
  if (looksLikeId(rows, left) && hasFractions(rows, right)) {
    const [lat2, lng2] = pick(headers.filter((h) => hasFractions(rows, h)));
    if (lat2 !== null && lng2 !== null) {
      return [lat2, lng2];
    }
  }
  return [lat, lng];
}

function hasFractions(rows: Row[], col: string): boolean {
  return rows.some((row) => {
    const n = toFiniteNumber(row[col]);
    return n !== null && !Number.isInteger(n);
  });
}

/** Whole numbers that count up by one. One row alone cannot show that. */
function looksLikeId(rows: Row[], col: string): boolean {
  const first = toFiniteNumber(rows[0]?.[col]);
  return (
    rows.length > 1 &&
    first !== null &&
    first >= 0 &&
    Number.isInteger(first) &&
    rows.every((row, i) => toFiniteNumber(row[col]) === first + i)
  );
}

/** The share of the rows whose `col` is a number from `min` to `max`. */
function shareInRange(
  rows: Row[],
  col: string,
  min: number,
  max: number,
): number {
  let inRange = 0;
  for (const row of rows) {
    const n = toFiniteNumber(row[col]);
    if (n !== null && n >= min && n <= max) {
      inRange++;
    }
  }
  return inRange / rows.length;
}

function pickColumnByValue(
  headers: string[],
  rows: Row[],
  min: number,
  max: number,
  excluded: (string | null)[],
): string | null {
  const exclude = new Set(excluded.filter((c): c is string => c !== null));
  const threshold =
    rows.length >= 10
      ? CSV_HEURISTIC_THRESHOLD
      : CSV_HEURISTIC_THRESHOLD_SMALL_DATASET;

  let best: { col: string; score: number } | null = null;
  for (const col of headers) {
    if (exclude.has(col)) {
      continue;
    }
    const score = shareInRange(rows, col, min, max);
    if (score >= threshold && (best === null || score > best.score)) {
      best = { col, score };
    }
  }
  return best?.col ?? null;
}

function toFiniteNumber(v: unknown): number | null {
  if (typeof v === "number") {
    return Number.isFinite(v) ? v : null;
  }
  if (typeof v !== "string") {
    return null;
  }
  const trimmed = v.trim();
  if (trimmed === "") {
    return null;
  }
  const n = Number.parseFloat(trimmed);
  // parseFloat("12abc") === 12. Reject strings whose entire trimmed body
  // isn't a numeric literal — otherwise "United States" might score as 0
  // but "32 St" would score as 32 and corrupt the lat detector.
  if (!/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(trimmed)) {
    return null;
  }
  return Number.isFinite(n) ? n : null;
}
