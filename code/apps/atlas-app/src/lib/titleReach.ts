// SPDX-License-Identifier: AGPL-3.0-only
//
// The size of the words that the map draws at a pin or a note (pinPlaces.ts),
// for the fit that leaves room for them. The page's inline script guesses that
// fit (firstView.ts), so keep every import small.

// By its own path: the package index brings the drawing code.
import { PIN_REACH_PX } from "@atlasdraw/element/atlasPin";

export const TEXT_SIZE = 15;
/** From the middle of the dot to a title beside it, in text sizes. */
export const TITLE_X = 0.4 + PIN_REACH_PX / TEXT_SIZE;
/** A longer title or note goes on a new line, in text sizes. */
export const TEXT_MAX_WIDTH = 12;
/** Between a title and the edge of the first view, in screen pixels. */
const TITLE_MARGIN = 8;

/**
 * How far right of its place a label reaches, in screen pixels: a title is
 * beside its pin when nothing is in the way, a note on its place. The width
 * is the browser's font, near the map's own, so it has a margin.
 */
export function titleReach(title: string, isNote = false): number {
  const ink = document.createElement("canvas").getContext("2d");
  if (!title || !ink) {
    return 0;
  }
  ink.font = `bold ${TEXT_SIZE}px "Noto Sans", sans-serif`;
  const width = (text: string) => ink.measureText(text).width;
  // A title wraps between words, so a long word can be wider than the line.
  const line =
    1.1 *
    Math.max(
      Math.min(width(title), TEXT_MAX_WIDTH * TEXT_SIZE),
      ...title.split(/\s+/).map(width),
    );
  return (isNote ? line / 2 : TITLE_X * TEXT_SIZE + line) + TITLE_MARGIN;
}
