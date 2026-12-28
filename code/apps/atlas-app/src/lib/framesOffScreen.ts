// SPDX-License-Identifier: AGPL-3.0-only
//
// Let a map draw before the reader looks at it: an embed below the fold, and a
// shared map that opens in a background tab.
//
// The embed's loading="lazy" loads the page early, but Chromium gives a frame
// from another site no animation frames while it is off screen. MapLibre waits
// for one before it loads even an empty style, so the reader arrived at a
// blank box and only then did the map ask for its tiles. map.redraw() from a
// timer does not help: the style's own load waits for the browser's frame.
// A tab in the background gets no frames either.
//
// So a timer stands in for the browser until its first frame comes. After that,
// or after 30 s, the map does no work off screen.
//
// The price: a shared map that nobody looks at downloads 0.5 to 1.5 MB of
// tiles. A person who opens its link in the background usually means to read it.
// The editor, and an embed in a page in the background, wait for the reader.

import { parseRoute } from "../routes";

import type { AppConfig } from "../config/app-config";

const FRAME_WAIT_MS = 250;
const LIMIT_MS = 30_000;

/**
 * Call it before the first map is made. It acts only in a framed /embed, and in
 * a /m that is hidden now and has its own tab.
 */
export function drawOffScreen(
  { embedEnabled }: Pick<AppConfig, "embedEnabled">,
  location: { pathname: string; hash: string } = window.location,
): void {
  const framed = window.parent !== window;
  const { kind } = parseRoute(location);
  if (
    framed
      ? !embedEnabled || kind !== "embed"
      : kind !== "share" || document.visibilityState === "visible"
  ) {
    return;
  }
  const { requestAnimationFrame: ask, cancelAnimationFrame: cancel } = window;
  const timers = new Map<number, ReturnType<typeof setInterval>>();

  const stop = (id: number) => {
    clearInterval(timers.get(id));
    timers.delete(id);
  };
  const end = () => {
    clearTimeout(limit);
    // What still waits keeps the browser's frame that it asked for.
    [...timers.keys()].forEach(stop);
    window.requestAnimationFrame = ask;
    window.cancelAnimationFrame = cancel;
  };
  const limit = setTimeout(end, LIMIT_MS);

  window.requestAnimationFrame = (callback) => {
    const id = ask((time) => {
      end();
      callback(time);
    });
    const timer = setInterval(() => {
      // A page in the background starts none of the maps that it embeds.
      if (!framed || document.visibilityState === "visible") {
        stop(id);
        cancel(id);
        callback(performance.now());
      }
    }, FRAME_WAIT_MS);
    timers.set(id, timer);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    stop(id);
    cancel(id);
  };
}
