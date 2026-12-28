// SPDX-License-Identifier: AGPL-3.0-only
//
// Ask again for what the network did not bring. MapLibre asks for a tile
// once: a tile that fails stays blank until it leaves the view.

import type * as maplibregl from "maplibre-gl";

const FIRST_MS = 2_000;
const LONGEST_MS = 60_000;

/**
 * After `later()`, runs `ask` in 2 s, then 4, 8, up to 60 s apart, and at once
 * when the browser is online again or the reader comes back to the page. When
 * `ask` resolves true, runs `act`. `ask` must not reject.
 */
export function askAgain(ask: () => Promise<boolean>, act: () => void) {
  let tries = 0;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const later = () => {
    timer ??= setTimeout(run, Math.min(LONGEST_MS, FIRST_MS * 2 ** tries++));
  };
  const run = async () => {
    clearTimeout(timer);
    timer = undefined;
    const answered = await ask();
    if (stopped) {
      return;
    }
    if (answered) {
      act();
    } else {
      later();
    }
  };
  const now = () => {
    tries = 0;
    if (timer !== undefined) {
      void run();
    }
  };
  // A weak network often sends no "online": the browser never saw it go.
  const onVisibility = () => {
    if (document.visibilityState === "visible") {
      now();
    }
  };
  window.addEventListener("online", now);
  document.addEventListener("visibilitychange", onVisibility);

  return {
    later,
    /** The network works: the next wait is short again. */
    reset() {
      tries = 0;
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener("online", now);
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}

interface FailedTile {
  source: string;
  id: { z: number; x: number; y: number };
  url: string;
}

/**
 * Loads each failed tile of `sources` again when its host answers. Returns
 * the stop function.
 */
export function askAgainForTiles(
  map: maplibregl.Map,
  sources: readonly string[],
): () => void {
  const failed = new Map<string, FailedTile>();

  // One small request, not a refresh of every tile: while MapLibre loads a
  // failed tile again, it hides the coarser tile that the reader still sees.
  const hostAnswers = async () => {
    const [first] = failed;
    if (!first) {
      return true;
    }
    // To the end of the line, so one bad tile does not hold back the others.
    const [key, tile] = first;
    failed.delete(key);
    failed.set(key, tile);
    try {
      const signal = AbortSignal.timeout(10_000);
      const { ok, status } = await fetch(tile.url, { method: "HEAD", signal });
      // 404 is an answer: the host has no such tile, and MapLibre accepts that.
      return ok || status === 404;
    } catch {
      return false;
    }
  };
  const host = askAgain(hostAnswers, () => {
    const tiles = [...failed.values()];
    failed.clear();
    for (const { source, id } of tiles) {
      // Named, because a refresh of the whole source skips a failed tile.
      map.refreshTiles(source, [id]);
    }
  });

  const keyOf = (sourceId: string, { x, y, z }: FailedTile["id"]) =>
    `${sourceId}/${z}/${x}/${y}`;

  const onError = (
    event: maplibregl.ErrorEvent & {
      tile?: maplibregl.Tile;
      sourceId?: string;
    },
  ) => {
    // MapLibre prints an error only when nothing listens for it.
    console.error(event.error);
    const { tile, sourceId } = event;
    if (!tile || !sourceId || !sources.includes(sourceId)) {
      return;
    }
    const source = map.getSource<maplibregl.VectorTileSource>(sourceId);
    if (!source) {
      return;
    }
    const { canonical } = tile.tileID;
    const { x, y, z } = canonical;
    failed.set(keyOf(sourceId, canonical), {
      source: sourceId,
      id: { x, y, z },
      url: canonical
        .url(source.tiles, map.getPixelRatio(), source.scheme)
        // A tile in a PMTiles archive: ask for the archive.
        .replace(/^pmtiles:\/\/(.+)(\/\d+){3}$/, "$1"),
    });
    host.later();
  };
  const onData = ({ tile, sourceId }: maplibregl.MapSourceDataEvent) => {
    if (tile && sources.includes(sourceId)) {
      failed.delete(keyOf(sourceId, tile.tileID.canonical));
      host.reset();
    }
  };
  map.on("error", onError);
  map.on("sourcedata", onData);
  return () => {
    map.off("error", onError);
    map.off("sourcedata", onData);
    host.stop();
  };
}
