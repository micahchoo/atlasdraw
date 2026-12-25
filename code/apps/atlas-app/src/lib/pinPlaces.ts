// SPDX-License-Identifier: AGPL-3.0-only
//
// The words of the drawing as map labels, so that every reader can read them
// at every zoom: the title of each pin, and each note that is too small to
// read where it is drawn (element/src/atlasNote.ts).
//
// The drawing draws a pin's dot (element/src/atlasPin.ts); the map only keeps
// the place of the dot free. As map layers the words are in the viewer, the
// embed and every export, and the map finds a free side for each one.

import {
  PIN_REACH_PX,
  SMALL_NOTE_PX,
  isAtlasHidden,
  isTextElement,
} from "@atlasdraw/element";
import {
  REFERENCE_ZOOM,
  shapeCenter,
  toLngLat,
  type WorldFrame,
} from "@atlasdraw/geo";

import type { ExcalidrawElement } from "@atlasdraw/element/types";

import {
  PIN_NOTES_ID,
  PIN_TITLES_ID,
  isPin,
  readPinDetails,
} from "../state/pinDetails";

import type { LayerSpecification } from "@maplibre/maplibre-gl-style-spec";
import type { FeatureCollection, Point } from "geojson";

/** The overlay id of the pins and notes. No layer of a document has it. */
export const PINS_ID = "atlasdraw:pins";

const TEXT_SIZE = 15;
/** From the middle of the dot to a title beside it, in text sizes. */
const TITLE_X = 0.4 + PIN_REACH_PX / TEXT_SIZE;
/** The same for a title above or below it. */
const TITLE_Y = 1.2;
/** A longer title or note goes on a new line, in text sizes. */
const TEXT_MAX_WIDTH = 12;

/** Between a title and the edge of the first view, in screen pixels. */
const TITLE_MARGIN = 8;

export interface PinPlace {
  /** The element, so a click on its words finds it. */
  id: string;
  /** The title of a pin, or the words of a note. */
  title: string;
  /** Only a note has these: how its author drew it. */
  note?: {
    color: string;
    align: string;
    /** In screen pixels at the reference zoom. */
    fontSize: number;
  };
}

/** The pins, and the notes that are in no shape, that the user did not hide. */
export function pinPlaces(
  elements: readonly ExcalidrawElement[],
  world: WorldFrame,
): FeatureCollection<Point, PinPlace> {
  const features = [];
  for (const el of elements) {
    if (el.isDeleted || isAtlasHidden(el)) {
      continue;
    }
    let place: PinPlace;
    if (isPin(el)) {
      const title = readPinDetails(el.customData).title ?? "";
      place = { id: el.id, title };
    } else if (isTextElement(el) && !el.containerId) {
      const { strokeColor: color, textAlign: align, fontSize } = el;
      // Not `text`: that has the line breaks of the drawn box.
      const title = el.originalText;
      place = { id: el.id, title, note: { color, align, fontSize } };
    } else {
      continue;
    }
    const { lng, lat } = toLngLat(world, shapeCenter(el));
    features.push({
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: [lng, lat] },
      properties: place,
    });
  }
  return { type: "FeatureCollection", features };
}

/** True when the map draws these words at a zoom: a note only when small. */
export function isLabelAt({ note }: PinPlace, zoom: number): boolean {
  return !note || note.fontSize * 2 ** (zoom - REFERENCE_ZOOM) < SMALL_NOTE_PX;
}

/** The layers of the words, bottom first. */
export function pinLayers(font: string[]): LayerSpecification[] {
  const isNote = ["has", "note"];
  const words = {
    type: "symbol",
    source: PINS_ID,
    layout: {
      "text-field": ["get", "title"],
      "text-font": font,
      "text-size": TEXT_SIZE,
      "text-max-width": TEXT_MAX_WIDTH,
      // The map tries each side for a free place. If there is none it draws
      // the words all the same: a pin without its name misleads the reader.
      "text-overlap": "always",
    },
    paint: {
      "text-color": "#212529",
      "text-halo-color": "#ffffff",
      "text-halo-width": 2,
    },
  };
  return [
    {
      ...words,
      id: PIN_TITLES_ID,
      filter: ["!", isNote],
      layout: {
        ...words.layout,
        "text-justify": "auto",
        // To the right first: the first look at a map leaves room there
        // (titleReach). Above and below are far enough that two pins side by
        // side can have a title each.
        "text-variable-anchor-offset": [
          ["left", [TITLE_X, 0]],
          ["top-left", [0, TITLE_Y]],
          ["bottom-left", [0, -TITLE_Y]],
          ["top", [0, TITLE_Y]],
          ["bottom", [0, -TITLE_Y]],
          ["right", [-TITLE_X, 0]],
          ["top-right", [0, TITLE_Y]],
          ["bottom-right", [0, -TITLE_Y]],
          // A crowd of pins: the next line is better than words on words.
          ["top-left", [0, 2 * TITLE_Y]],
          ["bottom-left", [0, -2 * TITLE_Y]],
        ].flat(),
      },
    },
    {
      ...words,
      id: PIN_NOTES_ID,
      filter: isNote,
      layout: {
        ...words.layout,
        "text-justify": ["get", "align", ["get", "note"]],
        "text-variable-anchor": ["center", "top", "bottom", "left", "right"],
        "text-radial-offset": 1,
      },
      paint: {
        ...words.paint,
        "text-color": [
          "to-color",
          ["get", "color", ["get", "note"]],
          "#212529",
        ],
      },
    },
    // A letter nobody sees, as large as the dot. The map places the top layer
    // first, so no title, note or street name lies over a pin.
    {
      id: `${PINS_ID}:dot`,
      type: "symbol",
      source: PINS_ID,
      filter: ["!", isNote],
      layout: {
        "text-field": "O",
        "text-font": font,
        "text-size": 2 * PIN_REACH_PX,
        "text-padding": 0,
        "text-overlap": "always",
      },
      paint: { "text-opacity": 0 },
    },
  ] as LayerSpecification[];
}

/**
 * How far right of its place a label reaches at a zoom, in screen pixels: a
 * title is beside its pin when nothing is in the way, a note on its place.
 * The width is the browser's font, near the map's own, so it has a margin.
 */
export function titleReach(place: PinPlace, zoom: number): number {
  const { title, note } = place;
  const ink = document.createElement("canvas").getContext("2d");
  if (!title || !ink || !isLabelAt(place, zoom)) {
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
  return (note ? line / 2 : TITLE_X * TEXT_SIZE + line) + TITLE_MARGIN;
}
