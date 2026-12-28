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
  getBasemap,
} from "@atlasdraw/basemap";

import { NO_MAP, NO_STREETS } from "../components/MapNotes";
import { getAppConfig } from "../config/app-config";
import { askAgain, askAgainForTiles } from "../lib/askAgain";
import { tileIndex } from "../lib/keptTileIndex";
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
 *
 * `kept` names the sources whose index is from an earlier visit. `askHost`
 * takes none of those.
 */
async function withTileIndexes(
  style: maplibregl.StyleSpecification,
  askHost: boolean,
): Promise<
  { style: maplibregl.StyleSpecification; kept: string[] } | undefined
> {
  const kept: string[] = [];
  try {
    const sources = await Promise.all(
      Object.entries(style.sources).map(async ([id, source]) => {
        if (!("url" in source) || !source.url?.startsWith("https:")) {
          return [id, source];
        }
        const { url, ...rest } = source;
        const found = await tileIndex(url, {
          askHost,
          signal: AbortSignal.timeout(5000),
        });
        if (found.kept) {
          kept.push(id);
        }
        return [id, { ...found.index, ...rest }];
      }),
    );
    return { style: { ...style, sources: Object.fromEntries(sources) }, kept };
  } catch {
    return undefined;
  }
}

/** How a tile ended. "gone": the host answered that it has no such tile. */
type TileEnd = "came" | "failed" | "gone";

/** Calls `onEnd` for each tile of `sources`. Returns the stop function. */
function onTileEnd(
  map: maplibregl.Map,
  sources: readonly string[],
  onEnd: (end: TileEnd) => void,
): () => void {
  const listen = (event: {
    type: string;
    tile?: maplibregl.Tile;
    sourceId?: string;
  }) => {
    if (event.tile && sources.includes(event.sourceId!)) {
      if (event.type === "error") {
        onEnd("failed");
      } else {
        // MapLibre reports a 404 as a tile that came, with nothing in it.
        onEnd(event.tile.latestFeatureIndex ? "came" : "gone");
      }
    }
  };
  map.on("error", listen);
  map.on("sourcedata", listen);
  return () => {
    map.off("error", listen);
    map.off("sourcedata", listen);
  };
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
          // Low: behind the early tile (warmBasemap.ts), on the same host.
          const answer = await fetch(file + extension, {
            priority: "low",
            signal,
          });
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
 * Returns the note for MapNotes, or null when there is nothing to say.
 *
 * NO_MAP: the style's own file did not come, so nothing new is drawn.
 *
 * NO_STREETS: the bundled map stands in for the chosen one, because the chosen
 * one's tile index does not come. It waits for a second try to fail, so
 * a slow line shows no message that goes away at once. Tiles that fail after
 * the index came do not count. When the index is a kept one and no tile of it
 * came, the host is asked for the index, and that answer counts.
 */
export function useBasemapStyle(
  map: maplibregl.Map | null,
  activeBasemapId: string,
  allowRemote: boolean,
  onDrawn?: () => void,
): string | null {
  const [note, setNote] = useState<string | null>(null);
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

    /** A tile of a kept tile index came, so the reader sees some streets. */
    let hasStreets = false;
    /** The host no longer has a tile that a kept tile index names. */
    let isGone = false;
    /** The host was asked for the index again. */
    let isAsked = false;

    // With `drawn`, a second run: the style on the map has a kept tile index,
    // and one of its tiles did not come.
    const apply = async (drawn?: maplibregl.StyleSpecification) => {
      let style: maplibregl.StyleSpecification;
      let kept: string[] = [];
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
        const filled = await withTileIndexes(style, !!drawn);
        if (hasStreets && !(filled && isGone)) {
          // A new style takes these streets away and loads the view again.
          // askAgainForTiles still asks for the tile that failed.
          isAsked = false;
          return;
        }
        if (filled) {
          ({ style, kept } = filled);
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
        // A reload does not help a basemap that this build does not know.
        if (!cancelled && !hasStreets && getBasemap(activeBasemapId)) {
          setNote(NO_MAP);
        }
        return;
      }
      if (cancelled) {
        return;
      }
      // The same index again: askAgainForTiles still asks for its tiles.
      if (JSON.stringify(style.sources) === JSON.stringify(drawn?.sources)) {
        return;
      }
      draw(style);
      if (kept.length) {
        const stopTiles = stopAsking;
        const stopKept = onTileEnd(map, kept, (end) => {
          if (end === "came") {
            hasStreets = true;
            // The bundled map did not come either, and then the network did.
            setNote(null);
            return;
          }
          isGone ||= end === "gone";
          if (!isAsked && (end === "gone" || !hasStreets)) {
            isAsked = true;
            void apply(style);
          }
        });
        stopAsking = () => {
          stopTiles();
          stopKept();
        };
      }
      if (missed) {
        const wanted = missed;
        const stopTiles = stopAsking;
        let filled: maplibregl.StyleSpecification | undefined;
        const index = askAgain(
          async () => {
            filled = (await withTileIndexes(wanted, true))?.style;
            // Not on the map's "idle": a data layer whose host hangs too
            // would hold the message back.
            if (!filled && !cancelled) {
              setNote(NO_STREETS);
            }
            return !!filled;
          },
          () => {
            setNote(null);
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
      setNote(null);
      if (onDrawn) {
        map.off("idle", onDrawn);
      }
    };
  }, [map, activeBasemapId, allowRemote, onDrawn]);

  return note;
}
