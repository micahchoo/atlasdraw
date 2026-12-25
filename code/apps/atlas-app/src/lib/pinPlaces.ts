// SPDX-License-Identifier: AGPL-3.0-only
//
// The pins of the drawing as map labels, so a map says what its pins mean
// without a click.
//
// A pin is a circle of the drawing: it shrinks as the map zooms out, and it
// has no text. The map draws two things for it: a dot of a fixed size under
// the circle, so the place never disappears, and the title beside it. As map
// layers they are in the viewer, the embed and every export, and the map
// keeps the titles from covering each other.

import { shapeCenter, toLngLat, type WorldFrame } from "@atlasdraw/geo";

import type { ExcalidrawElement } from "@atlasdraw/element/types";

import { atlasData } from "../state/annotations";
import { isPin, readPinDetails } from "../state/pinDetails";

import type { LayerSpecification } from "@maplibre/maplibre-gl-style-spec";
import type { FeatureCollection, Point } from "geojson";

/** The overlay id of the pins. No layer of a document has it. */
export const PINS_ID = "atlasdraw:pins";

const TEXT_SIZE = 15;
/** From the edge of the pin to its title, in text sizes. */
const TEXT_GAP = 0.4;

export interface PinPlace {
  title: string;
  color: string;
  /** The radius of the drawn circle, in screen pixels at zoom 22. */
  radius: number;
}

export function pinPlaces(
  elements: readonly ExcalidrawElement[],
  world: WorldFrame,
): FeatureCollection<Point, PinPlace> {
  return {
    type: "FeatureCollection",
    features: elements
      .filter(
        (el) => !el.isDeleted && isPin(el) && atlasData(el).hidden !== true,
      )
      .map((el) => {
        const { lng, lat } = toLngLat(world, shapeCenter(el));
        return {
          type: "Feature",
          geometry: { type: "Point", coordinates: [lng, lat] },
          properties: {
            title: readPinDetails(el.customData).title ?? "",
            color:
              el.backgroundColor === "transparent"
                ? el.strokeColor
                : el.backgroundColor,
            radius: Math.max(el.width, el.height) / 2,
          },
        };
      }),
  };
}

/** The layers of the pins. No title without a font: the map has no glyphs. */
export function pinLayers(font: string[] | null): LayerSpecification[] {
  // The circle doubles with each zoom level, and the title stays beside it.
  const offsetAt = (scale: number) => [
    "+",
    TEXT_GAP,
    ["/", ["max", 5, ["*", ["get", "radius"], scale]], TEXT_SIZE],
  ];
  const dot = {
    id: PINS_ID,
    type: "circle",
    source: PINS_ID,
    paint: {
      "circle-radius": 5,
      "circle-color": ["to-color", ["get", "color"], "#1971c2"],
      "circle-stroke-width": 1,
      "circle-stroke-color": "#ffffff",
    },
  };
  const title = {
    id: `${PINS_ID}:title`,
    type: "symbol",
    source: PINS_ID,
    layout: {
      "text-field": ["get", "title"],
      "text-font": font,
      "text-size": TEXT_SIZE,
      "text-max-width": 12,
      "text-justify": "auto",
      "text-variable-anchor": ["left", "right", "top", "bottom"],
      "text-radial-offset": [
        "interpolate",
        ["exponential", 2],
        ["zoom"],
        0,
        offsetAt(2 ** -22),
        24,
        offsetAt(4),
      ],
    },
    paint: {
      "text-color": "#212529",
      "text-halo-color": "#ffffff",
      "text-halo-width": 2,
    },
  };
  return (font ? [dot, title] : [dot]) as LayerSpecification[];
}
