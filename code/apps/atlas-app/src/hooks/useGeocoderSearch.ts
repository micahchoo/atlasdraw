// SPDX-License-Identifier: AGPL-3.0-only
//
// The place search: words in, places out, and the camera flies to the one
// picked. GeoSearchControl.tsx is the picture of it.
//
// While the user types, the search is offline: countries, regions and cities
// from the bundled index. Streets and addresses are on a server
// (VITE_GEOCODER_ENDPOINT), so that search runs only when the user asks for
// it (searchStreets), and never as they type.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { GeocoderNetworkError } from "@atlasdraw/data";

import { getAppConfig } from "../config/app-config";
import {
  LocalPlaceIndex,
  PhotonSource,
  type PlaceHit,
  type PlaceSearchSource,
} from "../services/placeSearch";

import type * as maplibregl from "maplibre-gl";

export type { PlaceHit } from "../services/placeSearch";

export type GeoSearchStatus =
  | "idle" // query too short / empty
  | "loading" // request in flight (or debounce pending)
  | "success" // >=1 candidate
  | "empty" // request returned no matches
  | "error"; // load / network failure

export interface UseGeocoderSearchResult {
  query: string;
  /** Update the query; schedules a debounced candidate search. */
  setQuery: (query: string) => void;
  results: readonly PlaceHit[];
  status: GeoSearchStatus;
  errorMessage: string | null;
  /**
   * Search streets and addresses for the words in the box, on `streetHost`.
   * Null when there is no such service, or the results on show are its own.
   */
  searchStreets: (() => void) | null;
  streetHost: string | null;
  /** Animate the map camera to a chosen candidate (kind-aware zoom). */
  flyTo: (hit: PlaceHit) => void;
  reset: () => void;
}

const DEBOUNCE_MS = 250; // local index is in-memory; short debounce feels snappy
const MIN_QUERY_LENGTH = 2;
const CANDIDATE_LIMIT = 8;

export interface PlaceSources {
  /** Offline; searched as the user types. */
  places: PlaceSearchSource;
  /** On a server; searched when the user asks. */
  streets: { source: PlaceSearchSource; host: string } | null;
}

function defaultSources(): PlaceSources {
  const base = import.meta.env.BASE_URL || "/";
  const endpoint = getAppConfig().geocoder?.endpoint;
  return {
    places: new LocalPlaceIndex(`${base}data/places-index.json`),
    streets: endpoint
      ? { source: new PhotonSource(endpoint), host: new URL(endpoint).host }
      : null,
  };
}

/** The middle of the view to 0.1 degree: enough to find the right town. */
function roughCenter(map: maplibregl.Map | null) {
  const center = map?.getCenter();
  return (
    center && {
      lng: Math.round(center.lng * 10) / 10,
      lat: Math.round(center.lat * 10) / 10,
    }
  );
}

export function useGeocoderSearch(
  map: maplibregl.Map | null,
  sourcesOverride?: PlaceSources,
): UseGeocoderSearchResult {
  const { places, streets } = useMemo(
    () => sourcesOverride ?? defaultSources(),
    [sourcesOverride],
  );

  const [query, setQueryState] = useState("");
  const [results, setResults] = useState<readonly PlaceHit[]>([]);
  const [status, setStatus] = useState<GeoSearchStatus>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  /** Which search the results on show came from. */
  const [searched, setSearched] = useState<"places" | "streets">("places");

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Monotonic id so a slow response for a stale query can't clobber a newer one.
  const queryIdRef = useRef(0);

  const runSearch = useCallback(
    async (search: () => Promise<PlaceHit[]>, queryId: number) => {
      try {
        const found = await search();
        if (queryId !== queryIdRef.current) {
          return; // superseded
        }
        setResults(found);
        setStatus(found.length === 0 ? "empty" : "success");
        setErrorMessage(null);
      } catch (err) {
        if (queryId !== queryIdRef.current) {
          return;
        }
        setResults([]);
        setStatus("error");
        setErrorMessage(
          err instanceof GeocoderNetworkError
            ? "The street search did not answer. Check your connection and try again."
            : "The search failed. Try again.",
        );
      }
    },
    [],
  );

  const setQuery = useCallback(
    (next: string) => {
      setQueryState(next);
      setSearched("places");
      const trimmed = next.trim();
      const queryId = ++queryIdRef.current;

      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }

      if (trimmed.length < MIN_QUERY_LENGTH) {
        setResults([]);
        setStatus("idle");
        setErrorMessage(null);
        return;
      }

      setStatus("loading");
      debounceRef.current = setTimeout(() => {
        void runSearch(() => places.search(trimmed, CANDIDATE_LIMIT), queryId);
      }, DEBOUNCE_MS);
    },
    [places, runSearch],
  );

  const trimmedQuery = query.trim();
  const searchStreets = useMemo(() => {
    if (
      !streets ||
      searched === "streets" ||
      trimmedQuery.length < MIN_QUERY_LENGTH
    ) {
      return null;
    }
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      const queryId = ++queryIdRef.current;
      setSearched("streets");
      setStatus("loading");
      void runSearch(
        () =>
          streets.source.search(
            trimmedQuery,
            CANDIDATE_LIMIT,
            roughCenter(map),
          ),
        queryId,
      );
    };
  }, [map, runSearch, searched, streets, trimmedQuery]);

  const flyTo = useCallback(
    (hit: PlaceHit) => {
      if (!map) {
        return;
      }
      map.flyTo({ center: [hit.lng, hit.lat], zoom: hit.zoom });
    },
    [map],
  );

  const reset = useCallback(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    queryIdRef.current++; // invalidate any in-flight response
    setQueryState("");
    setSearched("places");
    setResults([]);
    setStatus("idle");
    setErrorMessage(null);
  }, []);

  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    };
  }, []);

  return {
    query,
    setQuery,
    results,
    status,
    errorMessage,
    searchStreets,
    streetHost: streets?.host ?? null,
    flyTo,
    reset,
  };
}
