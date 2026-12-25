// SPDX-License-Identifier: AGPL-3.0-only
//
// A click on a pin shows its words (FeaturePopup, which has their Edit
// button). Else a click on the map selects the layer under it: the topmost visible data
// layer (and its feature's attributes open in a popup), else the topmost
// visible raster, else nothing. The hand tool lets a click through to
// MapLibre; with the selection tool the drawing takes the press, and a click
// on empty canvas reaches the same handler (useCanvasClickThrough). A
// drawing tool's click draws and selects nothing.
//
// `openPin` is the drawing's `onOpen`: a double-click or Enter on a pin edits
// its details, where another shape starts a text.

import { useCallback, useEffect } from "react";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw";
import type { OpenTarget } from "@atlasdraw/excalidraw/types";

import { featureAt } from "../lib/featureHit";
import { askPinDetails } from "../session/view";
import { isPin, noteAtPoint, pinAtPoint } from "../state/pinDetails";

import { useCanvasClickThrough } from "./useCanvasClickThrough";
import { pinHitOf, useFeaturePopup, type PopupMap } from "./useFeaturePopup";

import type { ExcalidrawElement } from "@atlasdraw/element/types";

import type { EditorSession } from "../session/EditorSession";
import type { RasterLayerEntry } from "../state/document";
import type * as maplibregl from "maplibre-gl";

/** Ray casting, on projected (screen) points. */
export function pointInPolygon(
  point: { x: number; y: number },
  polygon: { x: number; y: number }[],
): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const { x: xi, y: yi } = polygon[i];
    const { x: xj, y: yj } = polygon[j];
    const iAbove = yi > point.y;
    const jAbove = yj > point.y;
    if (
      iAbove !== jAbove &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi
    ) {
      inside = !inside;
    }
  }
  return inside;
}

export function useMapSelect(
  session: EditorSession,
  map: maplibregl.Map | null,
  api: ExcalidrawImperativeAPI | null,
) {
  const popup = useFeaturePopup(map as unknown as PopupMap | null);
  const { show, close } = popup;

  const showPin = useCallback(
    (el: ExcalidrawElement, takesFocus: boolean) => {
      if (!api) {
        return;
      }
      const { world } = session.store.getState().doc.snapshot();
      const hit = pinHitOf(api, el, world);
      show(hit, hit.place, takesFocus);
    },
    [session, api, show],
  );

  const onMapClick = useCallback(
    (point: maplibregl.Point, lngLat: maplibregl.LngLat) => {
      if (!map) {
        return;
      }
      const view = session.view.getState();
      const { overlays, world } = session.store.getState().doc.snapshot();
      const pin = api && pinAtPoint(map, api.getSceneElements(), world, point);
      if (pin) {
        view.clearSelection();
        showPin(pin, true);
        return;
      }
      // A label is larger than the small note it stands for.
      const note = api && noteAtPoint(map, api.getSceneElements(), point);
      if (note) {
        close();
        view.select(note.id);
        return;
      }
      const hit = featureAt(map, overlays, point);
      if (hit) {
        view.select(hit.overlayId);
        show(hit, lngLat);
        return;
      }
      close();
      const rasters = overlays
        .filter((e): e is RasterLayerEntry => e.kind === "raster" && e.visible)
        .sort((a, b) => b.order - a.order);
      for (const r of rasters) {
        if (
          pointInPolygon(
            point,
            r.corners.map((c) => map.project(c)),
          )
        ) {
          view.select(r.id);
          return;
        }
      }
      view.clearSelection();
    },
    [session, map, api, show, showPin, close],
  );

  // With the selection tool the drawing takes a press on a pin and selects
  // it. The popup then lives until the pin is deselected or changes: Delete,
  // undo and Escape end it, and so does a nudge, which leaves its place.
  useEffect(() => {
    if (!api || typeof api.onPointerUp !== "function") {
      return;
    }
    let shown: { id: string; version: number } | null = null;
    const stops = [
      api.onPointerUp((tool, state) => {
        const el = state.hit.element;
        if (
          tool.type === "selection" &&
          el &&
          isPin(el) &&
          !state.drag.hasOccurred &&
          !state.boxSelection.hasOccurred &&
          // The second tap of a double tap ends over the pin's dialog.
          session.view.getState().dialog === null
        ) {
          shown = { id: el.id, version: el.version };
          showPin(el, false);
        }
      }),
      api.onChange((elements, appState) => {
        if (!shown) {
          return;
        }
        const { id, version } = shown;
        if (
          !appState.selectedElementIds[id] ||
          !elements.some(
            (e) => e.id === id && e.version === version && !e.isDeleted,
          )
        ) {
          shown = null;
          close();
        }
      }),
    ];
    return () => stops.forEach((stop) => stop());
  }, [session, api, showPin, close]);

  useEffect(() => {
    if (!map) {
      return;
    }
    const handler = (e: maplibregl.MapMouseEvent) => {
      const tool = api?.getAppState()?.activeTool?.type;
      if (tool && tool !== "selection" && tool !== "hand") {
        return;
      }
      onMapClick(e.point, e.lngLat);
    };
    map.on("click", handler);
    return () => {
      map.off("click", handler);
    };
  }, [map, api, onMapClick]);
  useCanvasClickThrough(api, map, onMapClick);

  const openPin = useCallback(
    (target: OpenTarget): boolean => {
      // A map that another tab holds is read only: the popup shows its pins.
      if (!map || !api || session.persistence.getState().readOnly) {
        return false;
      }
      let pin: ExcalidrawElement | null;
      let onNote = false;
      if ("element" in target) {
        pin = isPin(target.element) ? target.element : null;
      } else {
        const plate = map.getContainer().getBoundingClientRect();
        const { world } = session.store.getState().doc.snapshot();
        const elements = api.getSceneElements();
        const point = {
          x: target.at.clientX - plate.left,
          y: target.at.clientY - plate.top,
        };
        pin = pinAtPoint(map, elements, world, point);
        onNote = noteAtPoint(map, elements, point) !== null;
      }
      if (!pin) {
        // The first click selected the note; a second one starts no new text.
        return onNote;
      }
      close();
      askPinDetails(session.view)(pin.id);
      return true;
    },
    [session, map, api, close],
  );

  return { ...popup, openPin };
}
