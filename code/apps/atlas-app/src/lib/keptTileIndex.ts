// SPDX-License-Identifier: AGPL-3.0-only
//
// The tile index of a basemap, kept in this browser between visits. The tile
// host puts the date of a release in the path of each tile, and makes a new
// release about once a week. With the new index, a reader who comes back
// downloads again tiles that the browser still has.
//
// Import nothing here: warmBasemap.ts puts this file in the page's HTML.

/** Streets on this device can be this old. */
const KEPT_MS = 14 * 24 * 60 * 60 * 1000;

export interface TileIndex {
  tiles: string[];
  maxzoom: number;
}

/**
 * The tile index at `url`, and whether it is a kept one. No host promises to
 * keep the tiles that a kept one names: when they do not come, call again with
 * `askHost`.
 * Rejects when the host does not answer with an index.
 */
export async function tileIndex(
  url: string,
  { askHost = false, signal }: { askHost?: boolean; signal?: AbortSignal } = {},
): Promise<{ index: TileIndex; kept: boolean }> {
  const key = `atlasdraw:tile-index:${url}`;
  if (!askHost) {
    try {
      const { at, index } = JSON.parse(localStorage.getItem(key)!);
      const age = Date.now() - at;
      if (age >= 0 && age < KEPT_MS && index.tiles[0]) {
        return { index, kept: true };
      }
    } catch {
      // Nothing kept, or the browser refuses storage.
    }
  }
  const answer = await fetch(url, { signal });
  if (!answer.ok) {
    throw new Error(`HTTP ${answer.status}`);
  }
  // A Wi-Fi login page answers 200 with no index.
  const index: TileIndex = await answer.json();
  if (!index.tiles?.[0]) {
    throw new Error("No tiles in the index");
  }
  try {
    localStorage.setItem(key, JSON.stringify({ at: Date.now(), index }));
  } catch {
    // Full, or refused. The next visit asks the host.
  }
  return { index, kept: false };
}
