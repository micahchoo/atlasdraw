// SPDX-License-Identifier: AGPL-3.0-only
//
// The two sources of the place search (hooks/useGeocoderSearch.ts):
//
// LocalPlaceIndex searches countries, regions and cities in
// public/data/places-index.json, built from the bundled world basemap
// (scripts/build-place-index.mjs). Nothing leaves the browser.
//
// PhotonSource searches streets and places on a Photon server. It is asked
// only when the user chooses to. OpenStreetMap holds one station as many
// things (the station, its platforms, its entrances), all with one name, so
// a hit says in plain words what it is and where, and a double is dropped.

import { PhotonGeocoder } from "@atlasdraw/data";
import { geodesicDistance } from "@atlasdraw/geo";

import type { PlaceCandidate, SearchArea } from "@atlasdraw/data";

/** A search result: where to fly and what to show. */
export interface PlaceHit {
  lng: number;
  lat: number;
  /** Display text (place name). */
  label: string;
  /** What it is, in plain words: "city", "station", "bus stop". */
  kind?: string;
  /** Where it is, in words: "Rua Ivens, Lisboa, Portugal". */
  area?: string;
  /** Ideal fly-to zoom for this result. */
  zoom: number;
}

export interface PlaceSearchSource {
  /**
   * Return up to `limit` candidates, best first; places around `near` come
   * first where the source can tell. Rejects on transport failure.
   */
  search(query: string, limit: number, near?: SearchArea): Promise<PlaceHit[]>;
  /** Get ready for the first search. Only for a source on our own origin. */
  warm?(): void;
}

/** Shape of an entry in places-index.json (short keys keep the asset small). */
interface IndexedPlace {
  n: string; // name
  x: number; // lng
  y: number; // lat
  k: string; // kind
  r: number; // population_rank
}

/** Fly-to zoom by place kind — a country frames the whole nation, a city a metro. */
export function zoomForKind(kind: string | undefined): number {
  switch (kind) {
    case "country":
      return 4;
    case "region":
      return 6;
    default:
      return 11; // locality / city / anything else
  }
}

/**
 * The nearest city larger than `place`, to tell it from a namesake: the index
 * has no country for a city.
 */
function nearLargerCity(
  places: readonly IndexedPlace[],
  place: IndexedPlace,
): string | undefined {
  const at = { lng: place.x, lat: place.y };
  let nearest: { n: string; d: number } | null = null;
  for (const p of places) {
    if (p.k === "locality" && p.r > place.r && p.n !== place.n) {
      const d = geodesicDistance(at, { lng: p.x, lat: p.y });
      if (!nearest || d < nearest.d) {
        nearest = { n: p.n, d };
      }
    }
  }
  return nearest ? `near ${nearest.n}` : undefined;
}

/** The letters in the index that Unicode does not split into letter + accent. */
const PLAIN_LETTERS: Record<string, string> = {
  ł: "l",
  ø: "o",
  đ: "d",
  ð: "d",
  ı: "i",
  "’": "'",
};

/**
 * `text` in lower case and without accents, so "sao paulo" finds "São Paulo".
 * Only the accents of U+0300–U+036F go: in other scripts a combining mark can
 * be a vowel.
 */
function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[łøđðı’]/g, (letter) => PLAIN_LETTERS[letter]);
}

/**
 * The folded names of each list, in its order. To fold 6,000 names takes a
 * phone longer than to search them, so it is done once, not on each key press.
 */
const foldedLists = new WeakMap<readonly IndexedPlace[], string[]>();

function foldedNames(places: readonly IndexedPlace[]): string[] {
  let names = foldedLists.get(places);
  if (!names) {
    names = places.map((p) => fold(p.n));
    foldedLists.set(places, names);
  }
  return names;
}

/** True if `a` and `b` are one name, whatever their case and accents. */
export function sameName(a: string, b: string): boolean {
  const [x, y] = [fold(a.trim()), fold(b.trim())];
  // The browser also knows letters that the index does not have: "ß" is "ss".
  return x.localeCompare(y, undefined, { sensitivity: "base" }) === 0;
}

/**
 * Pure, synchronous ranked search over a pre-loaded place list. The list is
 * assumed pre-sorted by importance (population_rank desc), so within each match
 * tier we preserve order. Tiering: exact name > prefix > substring, and in each
 * of these, names spelled as typed > names that differ by an accent: "mü" is
 * for Münster, not for Mumbai.
 */
export function searchPlaces(
  places: readonly IndexedPlace[],
  query: string,
  limit: number,
): PlaceHit[] {
  const typed = query.trim().toLowerCase();
  const q = fold(typed);
  if (q === "") {
    return [];
  }

  const tier = () => ({
    asTyped: [] as IndexedPlace[],
    folded: [] as IndexedPlace[],
  });
  const exact = tier();
  const prefix = tier();
  const substr = tier();

  const names = foldedNames(places);
  for (const [i, p] of places.entries()) {
    const name = names[i];
    if (!name.includes(q)) {
      continue;
    }
    const spelled = p.n.toLowerCase();
    if (name === q) {
      (spelled === typed ? exact.asTyped : exact.folded).push(p);
    } else if (name.startsWith(q)) {
      (spelled.startsWith(typed) ? prefix.asTyped : prefix.folded).push(p);
    } else {
      (spelled.includes(typed) ? substr.asTyped : substr.folded).push(p);
    }
  }

  const found = [exact, prefix, substr]
    .flatMap((t) => [...t.asTyped, ...t.folded])
    .slice(0, limit);
  return found.map((p, i) => {
    // The largest of the places with one name comes first and is the one
    // most people mean; the others say which one they are.
    const again = found.slice(0, i).some((q) => q.n === p.n && q.k === p.k);
    const area = again ? nearLargerCity(places, p) : undefined;
    return {
      lng: p.x,
      lat: p.y,
      label: p.n,
      // The basemap's word for a city or a town.
      kind: p.k === "locality" ? "city" : p.k,
      ...(area ? { area } : {}),
      zoom: zoomForKind(p.k),
    };
  });
}

/**
 * Offline place search over the prebuilt index JSON. Fetches once and caches
 * the parsed list; a failed fetch clears the cache so the next search retries.
 */
export class LocalPlaceIndex implements PlaceSearchSource {
  private placesPromise: Promise<readonly IndexedPlace[]> | null = null;

  constructor(
    private readonly url: string,
    // Bind the default to the global: calling `this.fetchImpl(...)` with an
    // unbound `window.fetch` throws "Illegal invocation" (fetch needs a window
    // `this`). Tests inject their own fetchImpl and are unaffected.
    private readonly fetchImpl: typeof fetch = globalThis.fetch.bind(
      globalThis,
    ),
  ) {}

  private load(): Promise<readonly IndexedPlace[]> {
    if (!this.placesPromise) {
      this.placesPromise = this.fetchImpl(this.url)
        .then((res) => {
          if (!res.ok) {
            throw new Error(`place index HTTP ${res.status}`);
          }
          return res.json();
        })
        .then((body) =>
          body && Array.isArray(body.places)
            ? (body.places as IndexedPlace[])
            : [],
        )
        .catch((err) => {
          this.placesPromise = null; // allow retry on next search
          throw err;
        });
    }
    return this.placesPromise;
  }

  /** Start the download now; if it fails, the next search tries again. */
  warm(): void {
    this.load().catch(() => {});
  }

  async search(query: string, limit: number): Promise<PlaceHit[]> {
    const places = await this.load();
    return searchPlaces(places, query, limit);
  }
}

/** Where the plain word is not OpenStreetMap's own ("fast_food" is fine). */
const PLAIN_WORDS: Readonly<Record<string, string>> = {
  "aeroway=aerodrome": "airport",
  "amenity=atm": "cash machine",
  "amenity=parking": "car park",
  "building=train_station": "station",
  "highway=bus_stop": "bus stop",
  "highway=elevator": "lift",
  "place=house": "address",
  "place=locality": "area",
  "public_transport=stop_position": "platform",
  "railway=halt": "station",
  "railway=stop": "platform",
  "railway=subway_entrance": "station entrance",
};

/** What Photon calls the size of a place, as the user says it. */
const PLAIN_SIZES: Readonly<Record<string, string>> = {
  state: "region",
  house: "address",
};

function plainKind({ osmKey, osmValue, type }: PlaceCandidate): string {
  const own = PLAIN_WORDS[`${osmKey}=${osmValue}`];
  if (own) {
    return own;
  }
  // "suburb", "administrative" and "residential" are not words for a user;
  // the size of the place, or that it is a street, is.
  const sized = type !== "house" && type !== "locality";
  const word =
    sized || osmValue === ""
      ? PLAIN_SIZES[type] ?? type
      : osmValue === "yes"
      ? osmKey
      : osmValue;
  return word.replaceAll("_", " ");
}

/** Close enough to see a place of this size. */
function zoomForSize(type: string): number {
  switch (type) {
    case "country":
      return 4;
    case "state":
      return 6;
    case "county":
      return 9;
    case "city":
      return 11;
    case "district":
      return 14;
    case "locality":
    case "street":
      return 16;
    default:
      return 17;
  }
}

/** Two things of one name and kind this near are one place to a reader. */
const SAME_PLACE_M = 200;
/** Asked for on top of the rows to show, because doubles are dropped. */
const SPARE_HITS = 12;

/** Around the middle of the map, as far as Photon's own `zoom` prefers. */
const nearRadius = (zoom: number) => 250 * 2 ** (18 - zoom);

/** Streets and places, from a Photon server. Calls out. */
export class PhotonSource implements PlaceSearchSource {
  private readonly geocoder: PhotonGeocoder;

  constructor(endpoint: string) {
    this.geocoder = new PhotonGeocoder({ endpoint });
  }

  async search(
    query: string,
    limit: number,
    near?: SearchArea,
  ): Promise<PlaceHit[]> {
    const found = await this.geocoder.geocodeCandidates(
      query,
      limit + SPARE_HITS,
      near,
    );
    const hits: PlaceHit[] = [];
    for (const place of found) {
      const hit: PlaceHit = {
        lng: place.lng,
        lat: place.lat,
        label: place.name,
        kind: plainKind(place),
        area: place.area,
        zoom: zoomForSize(place.type),
      };
      const double = hits.some(
        (h) =>
          h.label === hit.label &&
          h.kind === hit.kind &&
          (h.area === hit.area || geodesicDistance(h, hit) < SAME_PLACE_M),
      );
      if (!double) {
        hits.push(hit);
      }
    }
    // Photon prefers the area but puts an exact name on another continent
    // over it. Sort is stable: its order holds inside each half.
    if (near?.zoom !== undefined) {
      const radius = nearRadius(near.zoom);
      const far = (h: PlaceHit) => Number(geodesicDistance(near, h) > radius);
      hits.sort((a, b) => far(a) - far(b));
    }
    return hits.slice(0, limit);
  }
}
