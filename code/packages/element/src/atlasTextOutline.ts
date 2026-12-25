// Atlasdraw: words on the map have a thin light outline, so that the map's own
// words under them do not run through them. The canvas and the SVG both draw
// it, behind the letters.

import { isColorDark, isTransparent } from "@atlasdraw/common";

import { hasBackground } from "./comparisons";

import type { ExcalidrawElement, ExcalidrawTextElement } from "./types";

const COLOR = "#ffffff";

/** The part of the line that shows on each side of a letter, in ems. */
const SHOWN_EM = 0.1;

/** Letters lighter than this (0-255) would be lost in the outline. */
const LIGHTEST_LETTERS = 200;

/**
 * The outline of `text`, or null for none: a filled shape around the words
 * covers the map already.
 */
export const getTextOutline = (
  text: ExcalidrawTextElement,
  container: ExcalidrawElement | null,
): { color: string; width: number } | null => {
  const onFill =
    container !== null &&
    hasBackground(container.type) &&
    !isTransparent(container.backgroundColor);
  return onFill || !isColorDark(text.strokeColor, LIGHTEST_LETTERS)
    ? null
    : { color: COLOR, width: 2 * SHOWN_EM * text.fontSize };
};
