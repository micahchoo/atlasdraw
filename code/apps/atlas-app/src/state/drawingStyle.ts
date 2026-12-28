// SPDX-License-Identifier: AGPL-3.0-only
//
// The style of the next shape (colours, line, fill, text size): a per-user
// preference, kept in this browser, so a new visit draws as the last one did.
// It is not part of a map. A throwing Storage only loses the memory.
//
// Opacity is left out, and a see-through stroke colour is not restored: a
// forgotten 10% makes the next drawing almost invisible.

import {
  FONT_SIZES,
  ROUGHNESS,
  STROKE_WIDTH,
  colorToHex,
  normalizeInputColor,
} from "@atlasdraw/common";

import type { AppState } from "@atlasdraw/excalidraw/types";

export const DRAWING_STYLE_KEY = "atlasdraw:drawing-style";

const oneOf =
  <T>(...allowed: T[]) =>
  (value: unknown): T | undefined =>
    allowed.find((a) => a === value);

/** A colour as the picker's own text field takes it. */
const colour = (value: unknown): string | undefined =>
  typeof value === "string" && normalizeInputColor(value) === value
    ? value
    : undefined;

/** colorToHex gives "#rrggbb", and two more digits if the colour has alpha. */
const opaqueColour = (value: unknown): string | undefined => {
  const kept = colour(value);
  return kept && colorToHex(kept)?.length === 7 ? kept : undefined;
};

/** Each kept field, and what it reads from a stored value; undefined if bad. */
const FIELDS = {
  currentItemStrokeColor: opaqueColour,
  currentItemBackgroundColor: colour,
  currentItemFillStyle: oneOf<AppState["currentItemFillStyle"]>(
    "hachure",
    "cross-hatch",
    "solid",
    "zigzag",
  ),
  currentItemStrokeWidth: oneOf<number>(...Object.values(STROKE_WIDTH)),
  currentItemStrokeStyle: oneOf<AppState["currentItemStrokeStyle"]>(
    "solid",
    "dashed",
    "dotted",
  ),
  currentItemRoughness: oneOf<number>(...Object.values(ROUGHNESS)),
  // Only the picker's sizes: "larger" and "smaller" on a text drawn at another
  // zoom leave any number here. The picker's own can be off by a rounding
  // error, because the editor multiplies and divides it by the zoom.
  currentItemFontSize: (value: unknown): number | undefined =>
    typeof value === "number"
      ? Object.values(FONT_SIZES).find((size) => Math.abs(size - value) < 0.01)
      : undefined,
};

type Field = keyof typeof FIELDS;

const NAMES = Object.keys(FIELDS) as Field[];

/** The kept style; a field that is missing or bad is undefined. */
export function loadDrawingStyle(): Partial<Pick<AppState, Field>> {
  try {
    const kept = JSON.parse(localStorage.getItem(DRAWING_STYLE_KEY) ?? "{}");
    return Object.fromEntries(NAMES.map((n) => [n, FIELDS[n](kept[n])]));
  } catch {
    // Storage unavailable, or not our JSON: start with the defaults.
    return {};
  }
}

/**
 * Keeps the style each time it changes, at once: a visit can end right after
 * the press. The first style it is given is where the editor starts, not a
 * choice. The editor calls this on each camera frame, so it only compares
 * until a field differs.
 */
export function createDrawingStyleKeeper(
  mayKeep: () => boolean,
): (appState: AppState) => void {
  let last: AppState | null = null;
  return (appState) => {
    const before = last;
    if (before && NAMES.every((n) => before[n] === appState[n])) {
      return;
    }
    if (before && !mayKeep()) {
      return;
    }
    last = appState;
    if (before) {
      try {
        localStorage.setItem(
          DRAWING_STYLE_KEY,
          JSON.stringify(appState, NAMES),
        );
      } catch {
        // Storage unavailable: the choice applies for this visit only.
      }
    }
  };
}
