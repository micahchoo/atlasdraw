// SPDX-License-Identifier: AGPL-3.0-only
//
// Apply the resolved MapLibre style when the active basemap changes.
//
// setStyle() replaces the whole style document, which drops every overlay.
// This hook does not put them back: useMapOverlays re-applies the overlays
// on the "styledata" event that follows.
import { useEffect, useState } from "react";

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
 * A copy of the style with each tile index that it names by URL written in,
 * or undefined when one does not answer. MapLibre only logs an index that
 * fails, and then draws an empty map. Given a URL, it also asks for the index
 * again each time the browser took the map's WebGL context away, which a phone
 * can do in its sleep and before its network is back.
 */
async function withTileIndexes(
  style: maplibregl.StyleSpecification,
): Promise<maplibregl.StyleSpecification | undefined> {
  try {
    const sources = await Promise.all(
      Object.entries(style.sources).map(async ([id, source]) => {
        if (!("url" in source) || !source.url?.startsWith("https:")) {
          return [id, source];
        }
        const { url, ...rest } = source;
        const answer = await fetch(url, { signal: AbortSignal.timeout(5000) });
        if (!answer.ok) {
          throw new Error(`HTTP ${answer.status}`);
        }
        // A Wi-Fi login page answers 200 with no index.
        return [id, { ...(await answer.json()), ...rest }];
      }),
    );
    return { ...style, sources: Object.fromEntries(sources) };
  } catch {
    return undefined;
  }
}

/**
 * Adds a sprite to a map that already draws. Returns the stop function.
 *
 * MapLibre holds back a whole tile, roads and names too, until the style's
 * sprite has come or failed, with no time limit. So the files are fetched
 * into the HTTP cache first, and MapLibre is told of the sprite after that.
 */
function addSpriteLater(map: maplibregl.Map, sprite: string): () => void {
  const stop = new AbortController();
  const { signal } = stop;
  const add = () => map.addSprite("default", sprite);

  const load = async () => {
    // The same choice of file as MapLibre makes.
    const file = sprite + (map.getPixelRatio() > 1 ? "@2x" : "");
    try {
      await Promise.all(
        [".json", ".png"].map(async (extension) => {
          const answer = await fetch(file + extension, { signal });
          if (!answer.ok) {
            throw new Error(`HTTP ${answer.status}`);
          }
          await answer.arrayBuffer();
        }),
      );
    } catch (err) {
      if (!signal.aborted) {
        console.warn("[basemap] The map has no icons:", err);
      }
      return;
    }
    if (signal.aborted) {
      return;
    }
    // addSprite throws while the style loads. MapLibre loads it again after
    // the browser took the map's WebGL context away.
    if (map.getStyle()) {
      add();
    } else {
      map.once("style.load", add);
    }
  };
  void load();

  return () => {
    stop.abort();
    map.off("style.load", add);
  };
}

/**
 * `onDrawn` is called when the map has first drawn the basemap, or has none to
 * draw. It is not called while tiles do not answer. Pass a stable function.
 *
 * Returns true while the bundled map is on the screen in place of the chosen
 * one. It waits for a second try to fail, so a slow line shows no message
 * that goes away at once.
 */
export function useBasemapStyle(
  map: maplibregl.Map | null,
  activeBasemapId: string,
  allowRemote: boolean,
  onDrawn?: () => void,
): boolean {
  const [isFallback, setIsFallback] = useState(false);
  useEffect(() => {
    if (!map) {
      return;
    }
    registerPmtilesProtocol();

    // A second basemap change cancels this run, so a style resolved late is
    // never applied over a newer one.
    let cancelled = false;
    let stopAsking = () => {};
    const onFallbackDrawn = () => setIsFallback(true);

    const draw = (style: maplibregl.StyleSpecification) => {
      stopAsking();
      const stopTiles = askAgainForTiles(map, Object.keys(style.sources));
      stopAsking = stopTiles;
      const { sprite, ...withoutSprite } = style;
      try {
        if (
          typeof sprite === "string" &&
          new URL(sprite).origin !== window.location.origin
        ) {
          map.setStyle(withoutSprite);
          const stopSprite = addSpriteLater(map, sprite);
          stopAsking = () => {
            stopTiles();
            stopSprite();
          };
        } else {
          map.setStyle(style);
        }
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
        const filled = await withTileIndexes(style);
        if (filled) {
          style = filled;
        } else {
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
        let filled: maplibregl.StyleSpecification | undefined;
        let told = false;
        const index = askAgain(
          async () => {
            filled = await withTileIndexes(wanted);
            if (!filled && !told && !cancelled) {
              told = true;
              map.once("idle", onFallbackDrawn);
              map.triggerRepaint();
            }
            return !!filled;
          },
          () => {
            map.off("idle", onFallbackDrawn);
            setIsFallback(false);
            draw(filled!);
          },
        );
        index.later();
        stopAsking = () => {
          stopTiles();
          index.stop();
        };
      }
    };
    void apply().then(() => {
      // MapCanvas keeps the empty map from going idle. End that here, on every
      // way out of apply(), or the map draws on every screen refresh.
      map.repaint = false;
      // Not before: the map is also idle while it waits for its style.
      if (onDrawn && !cancelled) {
        map.once("idle", onDrawn);
        // A map that got no style is idle already, and would not say so again.
        map.triggerRepaint();
      }
    });

    return () => {
      cancelled = true;
      stopAsking();
      map.off("idle", onFallbackDrawn);
      setIsFallback(false);
      if (onDrawn) {
        map.off("idle", onDrawn);
      }
    };
  }, [map, activeBasemapId, allowRemote, onDrawn]);

  return isFallback;
}
