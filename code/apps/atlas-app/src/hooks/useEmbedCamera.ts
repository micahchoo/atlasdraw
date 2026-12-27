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
// - A reader who has moved away from the content gets a way back (`WayBack`)
//   to the view the map opened with.
// - The titles of the pins are content too: they are screen-sized text beside
//   a pin, so a fit of the places alone cuts the last one at the edge.
//
// The option meanings and the view decision are in lib/embed.ts.

import { useCallback, useEffect, useRef, useState } from "react";

import { disableCameraRotation } from "@atlasdraw/basemap";

import type { LngLatBox } from "@atlasdraw/geo";

import { fitWithTitles, showAllOf, showsAll } from "../lib/fitMapToContent";

import type { EmbedOptions } from "../lib/embed";
import type { PinPlace } from "../lib/pinPlaces";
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
  | "cameraForBounds"
  | "getBounds"
  | "getZoom"
  | "getCenter"
  | "jumpTo"
  | "project"
  | "getContainer"
  | "on"
  | "off"
>;

/** The way back to the first view. */
export interface WayBack {
  /**
   * The reader's view cuts the content, or shows it at half its first size.
   * False without a fit (view=saved, or a map with no content).
   */
  away: boolean;
  back: () => void;
}

const NO_PINS: readonly Feature<Point, PinPlace>[] = [];

export function useEmbedCamera(
  map: EmbedMap | null,
  options: EmbedOptions,
  box: LngLatBox | null,
  pins: readonly Feature<Point, PinPlace>[] = NO_PINS,
): WayBack {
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

  const [away, setAway] = useState(false);
  const openFirstView = useRef(() => {});
  const back = useCallback(() => openFirstView.current(), []);

  // The fit, on load and on each resize until the reader moves the map.
  useEffect(() => {
    if (!map || view === "saved" || !box) {
      return;
    }
    const saved = { center: map.getCenter(), zoom: map.getZoom() };
    let readerMoved = false;
    let firstZoom = saved.zoom;
    const fit = () => {
      if (readerMoved) {
        return;
      }
      if (view === "fit") {
        fitWithTitles(map, box, pins);
      } else {
        // From the author's view each time: the last fit was for a screen of
        // another shape.
        map.jumpTo(saved);
        showAllOf(map, box, pins);
      }
      firstZoom = map.getZoom();
    };
    openFirstView.current = () => {
      readerMoved = false;
      fit();
      setAway(false);
    };
    const onMoveStart = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent) {
        readerMoved = true;
      }
    };
    const onMoveEnd = () =>
      setAway(
        readerMoved && (map.getZoom() <= firstZoom - 1 || !showsAll(map, box)),
      );
    fit();
    map.on("resize", fit);
    map.on("movestart", onMoveStart);
    map.on("moveend", onMoveEnd);
    return () => {
      map.off("resize", fit);
      map.off("movestart", onMoveStart);
      map.off("moveend", onMoveEnd);
    };
  }, [map, view, box, pins]);

  return { away, back };
}
