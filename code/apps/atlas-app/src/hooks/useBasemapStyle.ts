// SPDX-License-Identifier: AGPL-3.0-only
//
// Apply the resolved MapLibre style when the active basemap changes.
//
// setStyle() replaces the whole style document, which drops every overlay.
// This hook does not put them back: useMapOverlays re-applies the overlays
// on the "styledata" event that follows.
import { useEffect } from "react";

import {
  registerPmtilesProtocol,
  resolveStyle,
  BasemapRemoteGatedError,
} from "@atlasdraw/basemap";

import { getAppConfig } from "../config/app-config";
import { askAgain, askAgainForTiles } from "../lib/askAgain";
// For its effect: MapLibre's worker URL, set before the first map is made.
import "../lib/maplibreWorker";

import type * as maplibregl from "maplibre-gl";

/** The basemap this build carries, for when a remote one is out of reach. */
const BUNDLED_BASEMAP_ID = "protomaps-light";

/**
 * Whether every tile index the style names by URL answers. MapLibre only
 * logs an index that fails, and then draws an empty map.
 */
async function isReachable(
  style: maplibregl.StyleSpecification,
): Promise<boolean> {
  const indexes = Object.values(style.sources).flatMap((source) =>
    "url" in source && source.url?.startsWith("https:") ? [source.url] : [],
  );
  try {
    // The body is read too: a Wi-Fi login page answers 200 with no index.
    await Promise.all(
      indexes.map(async (url) => {
        const answer = await fetch(url, { signal: AbortSignal.timeout(5000) });
        if (!answer.ok) {
          throw new Error(`HTTP ${answer.status}`);
        }
        await answer.json();
      }),
    );
    return true;
  } catch {
    return false;
  }
}

export function useBasemapStyle(
  map: maplibregl.Map | null,
  activeBasemapId: string,
  allowRemote: boolean,
): void {
  useEffect(() => {
    if (!map) {
      return;
    }
    registerPmtilesProtocol();

    // A second basemap change cancels this run, so a style resolved late is
    // never applied over a newer one.
    let cancelled = false;
    let stopAsking = () => {};

    const draw = (style: maplibregl.StyleSpecification) => {
      stopAsking();
      stopAsking = askAgainForTiles(map, Object.keys(style.sources));
      try {
        map.setStyle(style);
      } catch (err) {
        console.error(
          `[basemap] Failed to apply style '${activeBasemapId}':`,
          err,
        );
      }
    };

    const apply = async () => {
      let style: maplibregl.StyleSpecification;
      let missed: maplibregl.StyleSpecification | undefined;
      try {
        const { pmtilesPath, basemapAssetsPath } = getAppConfig();
        const options = {
          allowRemote,
          pmtilesPath,
          // MapLibre refuses a relative sprite URL ("must be absolute") and
          // then draws no icons, so the folder is resolved against the page.
          assetsPath: new URL(basemapAssetsPath, window.location.href).href,
        };
        style = await resolveStyle(activeBasemapId, options);
        if (!(await isReachable(style))) {
          console.warn(
            `[basemap] '${activeBasemapId}' does not answer; drawing the bundled basemap`,
          );
          missed = style;
          style = await resolveStyle(BUNDLED_BASEMAP_ID, options);
        }
      } catch (err) {
        if (err instanceof BasemapRemoteGatedError) {
          console.warn(
            `[basemap] Skipping '${err.basemapId}': remote tiles disabled`,
          );
          return;
        }
        // `void apply()` below is fire-and-forget; a rethrow here would be an
        // unhandled promise rejection that nobody sees.
        console.error(
          `[basemap] Failed to apply style '${activeBasemapId}':`,
          err,
        );
        return;
      }
      if (cancelled) {
        return;
      }
      draw(style);
      if (missed) {
        const wanted = missed;
        const stopTiles = stopAsking;
        const index = askAgain(
          () => isReachable(wanted),
          () => draw(wanted),
        );
        index.later();
        stopAsking = () => {
          stopTiles();
          index.stop();
        };
      }
    };
    void apply();

    return () => {
      cancelled = true;
      stopAsking();
    };
  }, [map, activeBasemapId, allowRemote]);
}
