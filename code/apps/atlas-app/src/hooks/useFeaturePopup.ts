// SPDX-License-Identifier: AGPL-3.0-only
//
// useFeaturePopup — the attribute popup's state for one map.
//
// The popup is anchored at the lng/lat of the click, not at a screen point:
// the camera can move while it is open, and the popup moves with the place
// it describes. `show` and `close` are stable, so a map "click" handler can
// hold them.
//
// usePopupOnClick — a map click opens the popup for the pin under the
// pointer, else for the topmost data layer, and closes it on empty map. A
// pin is drawn above every layer, so it wins. The viewer and embed use it,
// and turn it off for a locked embed (?lock=1). The editor does not: its own
// click handler (useMapSelect) also selects the layer, and calls show/close.

import { useCallback, useEffect, useState } from "react";

import { shapeCenter, toLngLat, type WorldFrame } from "@atlasdraw/geo";

import {
  featureAt,
  type FeatureHit,
  type QueryTarget,
} from "../lib/featureHit";
import { currentDocument } from "../state/document";

import {
  photoUrlOf,
  readPinDetails,
  type PinDetails,
} from "../state/pinDetails";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw";
import type { ExcalidrawElement } from "@atlasdraw/element/types";

/** How many rows the popup shows before "Show all". */
export const POPUP_ROWS = 8;

type LngLat = { lng: number; lat: number };

type MapEventListener = (event: never) => void;

/** The part of a MapLibre map the popup reads. */
export interface PopupMap extends QueryTarget {
  project(lngLat: [number, number]): { x: number; y: number };
  on(type: "move" | "click", listener: MapEventListener): unknown;
  off(type: "move" | "click", listener: MapEventListener): unknown;
}

/** A pin a click opened: its details and its photo's data URL. */
export interface PinHit {
  kind: "pin";
  id: string;
  details: PinDetails;
  /** A `data:image/…` URL of the drawing's own file, or null. */
  photoUrl: string | null;
  /** Where the pin is. The click that opened it can be on its title. */
  place: LngLat;
}

/** What a click on the pin `el` opens. */
export function pinHitOf(
  api: Pick<ExcalidrawImperativeAPI, "getFiles">,
  el: ExcalidrawElement,
  world: WorldFrame,
): PinHit {
  const details = readPinDetails(el.customData);
  return {
    kind: "pin",
    id: el.id,
    details,
    photoUrl: photoUrlOf(details, api.getFiles()),
    place: toLngLat(world, shapeCenter(el)),
  };
}

/** An open popup: what it shows, and where on screen its anchor is now. */
export interface OpenPopup {
  hit: FeatureHit | PinHit;
  lngLat: LngLat;
  x: number;
  y: number;
  /** False when the keys stay with the drawing: Delete on a selected pin. */
  takesFocus: boolean;
}

export interface FeaturePopupControl {
  popup: OpenPopup | null;
  show(hit: FeatureHit | PinHit, lngLat: LngLat, takesFocus?: boolean): void;
  close(): void;
}

export function useFeaturePopup(map: PopupMap | null): FeaturePopupControl {
  const [popup, setPopup] = useState<OpenPopup | null>(null);

  const show = useCallback(
    (hit: FeatureHit | PinHit, lngLat: LngLat, takesFocus = true) => {
      if (!map) {
        return;
      }
      const { x, y } = map.project([lngLat.lng, lngLat.lat]);
      setPopup({ hit, lngLat, x, y, takesFocus });
    },
    [map],
  );
  const close = useCallback(() => setPopup(null), []);

  const open = popup !== null;
  useEffect(() => {
    if (!map || !open) {
      return;
    }
    const onMove = () =>
      setPopup((p) => {
        if (!p) {
          return p;
        }
        const { x, y } = map.project([p.lngLat.lng, p.lngLat.lat]);
        return x === p.x && y === p.y ? p : { ...p, x, y };
      });
    map.on("move", onMove);
    return () => {
      map.off("move", onMove);
    };
  }, [map, open]);

  // Another map, or a map that went away: nothing to anchor to.
  useEffect(() => close, [map, close]);

  return { popup, show, close };
}

export function usePopupOnClick(
  map: PopupMap | null,
  enabled: boolean,
  { show, close }: Pick<FeaturePopupControl, "show" | "close">,
  /** The pin a click opens, or null. Absent: the map shows no pins. */
  pinAt?: (lngLat: LngLat, point: { x: number; y: number }) => PinHit | null,
): void {
  useEffect(() => {
    if (!map || !enabled) {
      return;
    }
    const onClick = (e: {
      point: { x: number; y: number };
      lngLat: LngLat;
    }) => {
      const pin = pinAt?.(e.lngLat, e.point);
      if (pin) {
        show(pin, e.lngLat);
        return;
      }
      const hit = featureAt(
        map,
        currentDocument().snapshot().overlays,
        e.point,
      );
      if (hit) {
        show(hit, e.lngLat);
      } else {
        close();
      }
    };
    map.on("click", onClick as MapEventListener);
    return () => {
      map.off("click", onClick as MapEventListener);
    };
  }, [map, enabled, show, close, pinAt]);
}
