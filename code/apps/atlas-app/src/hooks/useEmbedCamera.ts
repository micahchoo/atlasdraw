// SPDX-License-Identifier: AGPL-3.0-only
//
// useEmbedCamera — how the viewer's camera behaves.
//
// - Locked (lock=1): every gesture is off. The page scrolls through the map.
// - A page of its own (/m): the usual gestures. One finger pans.
// - Unlocked in a frame (/embed): MapLibre's cooperative gestures. The wheel zooms only with Ctrl
//   (⌘ on a Mac) and one finger does not pan on a touch screen, so a reader
//   who scrolls the article past the map keeps scrolling the article. The map
//   says how to move it when a gesture is held back.
// - view=fit with content: the camera fits the content at once on load, and
//   again each time the frame changes size, until the reader moves the map.
//   A move with an input event is the reader's; the fit's own move has none.
// - view=saved-or-fit: the same, but only when a part of the content is
//   outside the saved view.
// - The titles of the pins are content too: they are screen-sized text beside
//   a pin, so a fit of the places alone cuts the last one at the edge.
//
// The option meanings and the view decision are in lib/embed.ts.

import { useEffect } from "react";

import { disableCameraRotation } from "@atlasdraw/basemap";

import type { LngLatBox } from "@atlasdraw/geo";

import { fitMapToBox } from "../lib/fitMapToContent";
import { titleReach, type PinPlace } from "../lib/pinPlaces";

import type { EmbedOptions } from "../lib/embed";
import type { Feature, Point } from "geojson";
import type * as maplibregl from "maplibre-gl";

/** The parts of the map this hook uses. */
export type EmbedMap = Pick<
  maplibregl.Map,
  | "dragPan"
  | "scrollZoom"
  | "boxZoom"
  | "dragRotate"
  | "keyboard"
  | "doubleClickZoom"
  | "touchZoomRotate"
  | "cooperativeGestures"
  | "fitBounds"
  | "getBounds"
  | "getZoom"
  | "project"
  | "getContainer"
  | "on"
  | "off"
>;

const NO_PINS: readonly Feature<Point, PinPlace>[] = [];

/** How far the pins' titles go past the right edge of the map, in px. */
function titleOverflow(
  map: EmbedMap,
  pins: readonly Feature<Point, PinPlace>[],
): number {
  const width = pins.length > 0 ? map.getContainer().clientWidth : 0;
  return Math.max(
    0,
    ...pins.map(
      ({ geometry, properties }) =>
        map.project(geometry.coordinates as [number, number]).x +
        titleReach(properties, map.getZoom()) -
        width,
    ),
  );
}

export function useEmbedCamera(
  map: EmbedMap | null,
  options: EmbedOptions,
  box: LngLatBox | null,
  pins: readonly Feature<Point, PinPlace>[] = NO_PINS,
): void {
  const { lock, view, framed } = options;

  // Gestures: all off when locked; cooperative in a frame.
  useEffect(() => {
    if (!map) {
      return;
    }
    if (!lock && !framed) {
      return;
    }
    if (!lock) {
      map.cooperativeGestures.enable();
      return () => map.cooperativeGestures.disable();
    }
    const handlers = [
      map.dragPan,
      map.scrollZoom,
      map.boxZoom,
      map.dragRotate,
      map.keyboard,
      map.doubleClickZoom,
      map.touchZoomRotate,
    ];
    for (const h of handlers) {
      h?.disable?.();
    }
    return () => {
      for (const h of handlers) {
        h?.enable?.();
      }
      // The blanket enable above would bring back the rotation gestures
      // MapCanvas turned off at mount (the embed has no compass).
      disableCameraRotation(map as maplibregl.Map);
    };
  }, [map, lock, framed]);

  // The fit, on load and on each resize until the reader moves the map.
  useEffect(() => {
    if (!map || view === "saved" || !box) {
      return;
    }
    let readerMoved = false;
    const fit = () => {
      if (readerMoved) {
        return;
      }
      // A title keeps its size when the map zooms out, so each try gives it
      // the room it lacks. Half the map is the most the titles may take.
      const fitWithTitles = (maxZoom?: number) => {
        fitMapToBox(map, box, { animate: false, maxZoom });
        let roomRight = 0;
        for (let tries = 0; tries < 8; tries++) {
          const lacks = titleOverflow(map, pins);
          if (lacks === 0) {
            return;
          }
          roomRight = Math.min(
            roomRight + lacks,
            map.getContainer().clientWidth / 2,
          );
          fitMapToBox(map, box, { animate: false, maxZoom, roomRight });
        }
      };
      if (view === "fit") {
        fitWithTitles();
        return;
      }
      const seen = map.getBounds();
      const [west, east] = [seen.getWest(), seen.getEast()];
      const [south, north] = [seen.getSouth(), seen.getNorth()];
      if (
        box.west >= west &&
        box.east <= east &&
        box.south >= south &&
        box.north <= north &&
        titleOverflow(map, pins) === 0
      ) {
        return;
      }
      // When the author's view shows a part, a fit goes no closer than it:
      // a small shape at the edge must not lose the streets around it.
      const showsPart =
        box.west < east &&
        box.east > west &&
        box.south < north &&
        box.north > south;
      fitWithTitles(showsPart ? map.getZoom() : undefined);
    };
    const onMoveStart = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent) {
        readerMoved = true;
      }
    };
    fit();
    map.on("resize", fit);
    map.on("movestart", onMoveStart);
    return () => {
      map.off("resize", fit);
      map.off("movestart", onMoveStart);
    };
  }, [map, view, box, pins]);
}
