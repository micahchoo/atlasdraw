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
// In a background tab Chromium runs the timers of the page once a second, and
// MapLibre needs several frames before it asks for its first tile. The timers of
// a worker keep their pace, so a worker beats there. The page's own timer still
// runs: it draws the map if the browser refuses the worker. A MessageChannel is
// not slowed either, but it has no pause, and an empty map asks for a frame in
// every frame.
//
// The price: a shared map that nobody looks at downloads 0.5 to 1.5 MB of
// tiles. A person who opens its link in the background usually means to read it.
// The editor, and an embed in a page in the background, wait for the reader.

import { parseRoute } from "../routes";

import type { AppConfig } from "../config/app-config";

const FRAME_WAIT_MS = 250;
const WORKER_WAIT_MS = 100;
const LIMIT_MS = 30_000;

/** Sends each number back after WORKER_WAIT_MS. */
const BEAT = `self.onmessage = (event) => setTimeout(() => self.postMessage(event.data), ${WORKER_WAIT_MS})`;

/** Undefined if the browser refuses it. */
function startBeat(onBeat: (id: number) => void) {
  const url = URL.createObjectURL(new Blob([BEAT]));
  try {
    const worker = new Worker(url);
    worker.onmessage = ({ data }) => onBeat(data);
    return {
      ask: (id: number) => worker.postMessage(id),
      end: () => {
        worker.terminate();
        URL.revokeObjectURL(url);
      },
    };
  } catch {
    URL.revokeObjectURL(url);
    return undefined;
  }
}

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
  const waiting = new Map<
    number,
    { timer: ReturnType<typeof setInterval>; run: () => void }
  >();
  const beat = framed ? undefined : startBeat((id) => waiting.get(id)?.run());

  const stop = (id: number) => {
    clearInterval(waiting.get(id)?.timer);
    waiting.delete(id);
  };
  const end = () => {
    clearTimeout(limit);
    beat?.end();
    // What still waits keeps the browser's frame that it asked for.
    [...waiting.keys()].forEach(stop);
    window.requestAnimationFrame = ask;
    window.cancelAnimationFrame = cancel;
  };
  const limit = setTimeout(end, LIMIT_MS);

  window.requestAnimationFrame = (callback) => {
    const id = ask((time) => {
      end();
      callback(time);
    });
    const run = () => {
      // A page in the background starts none of the maps that it embeds.
      if (!framed || document.visibilityState === "visible") {
        stop(id);
        cancel(id);
        callback(performance.now());
      }
    };
    waiting.set(id, { timer: setInterval(run, FRAME_WAIT_MS), run });
    beat?.ask(id);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    stop(id);
    cancel(id);
  };
}
