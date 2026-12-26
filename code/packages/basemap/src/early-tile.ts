// SPDX-License-Identifier: MPL-2.0
// A street tile that the page asks for before the map code is here. The page's
// entry imports this file by its own path, so nothing here may import MapLibre.

let early:
  | { url: string; stop: AbortController; bytes: Promise<ArrayBuffer | void> }
  | undefined;

/** Start the download of the tile that the map will ask for first. */
export function askEarly(url: string): void {
  const stop = new AbortController();
  const bytes = fetch(url, { priority: "low", signal: stop.signal })
    .then((answer) => (answer.ok ? answer.arrayBuffer() : undefined))
    // The map asks again itself, and handles every failure.
    .catch(() => {});
  early = { url, stop, bytes };
}

/**
 * Hand over the bytes of a tile that was asked for early, once. Undefined when
 * it was not, or when it did not come. `signal` stops the download.
 */
export async function takeEarly(
  url: string,
  signal: AbortSignal,
): Promise<ArrayBuffer | void> {
  if (early?.url === url) {
    const { stop, bytes } = early;
    early = undefined;
    signal.addEventListener("abort", () => stop.abort());
    return bytes;
  }
}
