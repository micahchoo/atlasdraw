// Atlasdraw: a note of the map, a text that is in no shape.
//
// A drawing shrinks with the map, and a note a few pixels high is a smudge.
// Below SMALL_NOTE_PX the map draws the note's words as a label of a readable
// size (apps/atlas-app/src/lib/pinPlaces.ts), and the drawing leaves them out.
// Both ask this one predicate. The drawing asks it only when the host says its
// map has the labels (`AppState.smallNotesOnMap`).

import { isTextElement } from "./typeChecks";

import type { ExcalidrawElement, ExcalidrawTextElement } from "./types";

/** Letters smaller than this on the screen are hard to read, in pixels. */
export const SMALL_NOTE_PX = 11;

export const isSmallNote = (
  element: ExcalidrawElement,
  zoom: number,
): element is ExcalidrawTextElement =>
  isTextElement(element) &&
  !element.containerId &&
  element.fontSize * zoom < SMALL_NOTE_PX;
