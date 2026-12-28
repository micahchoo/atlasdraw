// SPDX-License-Identifier: MPL-2.0
// A street tile that the page asks for before the map code is here. This file
// runs twice: in an inline script of the page, which asks, and in the map's
// code, which takes the tile over. So the tile is on the page, not in this
// module, and nothing here may import MapLibre.

interface EarlyTile {
  url: string;
  stop: AbortController;
  /** Not set until the download starts. */
  bytes?: Promise<ArrayBuffer | void>;
  /** The map's, from the moment it takes the tile over. */
  onBytes?: () => void;
}

const page = globalThis as { __atlasdrawEarlyTile?: EarlyTile };

/**
 * The whole body of an answer. Calls `onBytes` now, for the headers, and then
 * for each part of the body.
 */
export function readTile(
  answer: Response,
  onBytes: () => void,
): Promise<ArrayBuffer> {
  onBytes();
  const parts = answer.body?.pipeThrough(
    new TransformStream<BufferSource, BufferSource>({
      transform(part, body) {
        onBytes();
        body.enqueue(part);
      },
    }),
  );
  return new Response(parts).arrayBuffer();
}

/** A place on the map of the world, from 0 to 1 on each axis. */
export function worldAt(lng: number, lat: number): [x: number, y: number] {
  const y = Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI;
  return [(lng + 180) / 360, (1 - y) / 2];
}

/** The address of the tile that shows a place, as MapLibre works it out. */
export function tileAt(
  template: string,
  z: number,
  [x, y]: [x: number, y: number],
): string {
  // A view across the date line can have its middle outside 0 to 1. The world
  // repeats there, and so do its tiles.
  const at = (part: number) => `${Math.floor(part * 2 ** z) & (2 ** z - 1)}`;
  return template
    .replace("{z}", `${z}`)
    .replace("{x}", at(x))
    .replace("{y}", at(y));
}

/**
 * Start the download of the tile that the map will ask for first: now, or
 * after `line`, when the line is free for it. A map that asks before that
 * downloads the tile itself, and this download never starts.
 */
export async function askEarly(
  url: string,
  line?: Promise<void>,
): Promise<void> {
  const stop = new AbortController();
  const tile: EarlyTile = { url, stop };
  page.__atlasdrawEarlyTile = tile;
  if (line) {
    await line;
    if (page.__atlasdrawEarlyTile !== tile) {
      return;
    }
  }
  // Not at low priority: the tile host sends by priority, so the tile that was
  // asked for first came last. The later tiles and the icon sheet are low.
  tile.bytes = fetch(url, { signal: stop.signal })
    .then((answer) =>
      answer.ok ? readTile(answer, () => tile.onBytes?.()) : undefined,
    )
    // The map asks again itself, and handles every failure.
    .catch(() => {});
}

/**
 * Hand over the bytes of a tile that was asked for early, once. Undefined when
 * it was not, when its download has not started, or when it did not come.
 * `signal` stops the download. `onBytes` is called for each part that comes
 * from now on.
 */
export async function takeEarly(
  url: string,
  signal: AbortSignal,
  onBytes: () => void,
): Promise<ArrayBuffer | void> {
  const early = page.__atlasdrawEarlyTile;
  if (early?.url === url) {
    const { stop, bytes } = early;
    early.onBytes = onBytes;
    page.__atlasdrawEarlyTile = undefined;
    signal.addEventListener("abort", () => stop.abort());
    return bytes;
  }
}
