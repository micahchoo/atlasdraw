// SPDX-License-Identifier: AGPL-3.0-only
//
// useMapOverlays — draw the open document's overlays on a map.
//
// The document is the input, and the drawing's pins and notes
// (lib/pinPlaces.ts);
// lib/mapOverlays is the only writer. This hook builds the spec, hands it to
// the map's reconciler, and publishes what landed for the layer panel. It
// applies again:
//   - when a pin or a small note is added, moved, named or removed, or a
//     zoom makes a note too small to read;
//   - after every document change and when another document opens;
//   - on every "styledata", so a new basemap style, which drops every custom
//     layer, gets the overlays back. The reconciler is level-triggered, so an
//     apply with nothing to change writes nothing.
//
// Labels need the basemap's glyphs. Each apply reads a label font from the
// map (labelFontOf) and publishes it: null tells the style panel that this
// basemap cannot draw labels.

import { useEffect, useRef } from "react";
import { create } from "zustand";

import { currentDocument, followDocument } from "../state/document";
import { sceneSignature } from "../state/sceneSignature";
import { PINS_ID, isLabelAt, pinPlaces, type PinPlace } from "../lib/pinPlaces";
import {
  createMapOverlays,
  labelFontOf,
  overlaySpec,
  pinFontOf,
  type FontSource,
  type ApplyReport,
  type LayerOutcome,
  type MapOverlays,
  type OverlaySpec,
  type StyleTarget,
} from "../lib/mapOverlays";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw";

import type { ExcalidrawElement } from "@atlasdraw/element/types";

import type { FeatureCollection, Point } from "geojson";
import type * as maplibregl from "maplibre-gl";

/** The part of the drawing the pins and notes are read from. */
export type PinSource = Pick<
  ExcalidrawImperativeAPI,
  "getAppState" | "getSceneElements" | "onChange" | "updateScene"
>;

/** One reconciler per map, so a remount does not lose what is on the map. */
const reconcilers = new WeakMap<object, MapOverlays>();

function overlaysFor(map: maplibregl.Map): MapOverlays {
  let overlays = reconcilers.get(map);
  if (!overlays) {
    overlays = createMapOverlays(map as unknown as StyleTarget);
    reconcilers.set(map, overlays);
  }
  return overlays;
}

/**
 * What the last apply did to each overlay, for the layer panel, and the
 * font labels are drawn in: undefined before a map has a style, null when
 * the basemap has no glyphs.
 */
export const useOverlayReport = create<{
  report: ApplyReport;
  labelFont?: string[] | null;
}>(() => ({
  report: new Map(),
}));

/** The outcome for one overlay, or undefined before it was applied. */
export function useOverlayOutcome(id: string): LayerOutcome | undefined {
  return useOverlayReport((s) => s.report.get(id));
}

export function useMapOverlays(
  map: maplibregl.Map | null,
  api: PinSource | null = null,
): void {
  const lastSpec = useRef<OverlaySpec | null>(null);
  /** The words the map draws now: the pins, and the notes small at its zoom. */
  const pins = useRef<FeatureCollection<Point, PinPlace> | null>(null);

  const apply = (target: maplibregl.Map, spec: OverlaySpec): void => {
    lastSpec.current = spec;
    useOverlayReport.setState({ report: overlaysFor(target).apply(spec) });
  };
  /** Build the spec for the open document on this map's basemap, apply it. */
  const applyDocument = (target: maplibregl.Map): void => {
    const labelFont = labelFontOf(target as unknown as FontSource);
    const before = useOverlayReport.getState().labelFont;
    if (JSON.stringify(before) !== JSON.stringify(labelFont)) {
      useOverlayReport.setState({ labelFont });
    }
    apply(
      target,
      overlaySpec(currentDocument().snapshot(), {
        labelFont,
        pins: pins.current ?? undefined,
        pinFont: pinFontOf(target as unknown as FontSource),
      }),
    );
  };
  const applyRef = useRef(applyDocument);
  applyRef.current = applyDocument;

  useEffect(() => {
    if (!map) {
      return;
    }
    const unfollow = followDocument(() => applyRef.current(map));
    // A new style can bring or take away glyphs: build the spec again.
    const onStyleData = () => {
      if (lastSpec.current) {
        applyRef.current(map);
      }
    };
    map.on("styledata", onStyleData);
    return () => {
      unfollow();
      map.off("styledata", onStyleData);
    };
  }, [map]);

  useEffect(() => {
    if (!map) {
      return;
    }
    applyRef.current(map);
  }, [map]);

  useEffect(() => {
    if (!map || !api) {
      return;
    }
    let drawing: number | null = null;
    let all: ReturnType<typeof pinPlaces> | null = null;
    let shown = "";
    const show = () => {
      if (!all) {
        return;
      }
      const zoom = map.getZoom();
      const features = all.features.filter((f) =>
        isLabelAt(f.properties, zoom),
      );
      const now = JSON.stringify(features);
      if (now !== shown) {
        shown = now;
        pins.current = { ...all, features };
        applyRef.current(map);
      }
      // The drawing leaves out a small note only when the map has its words.
      // A new scene resets this, so it is compared each time.
      const smallNotesOnMap =
        useOverlayReport.getState().report.get(PINS_ID)?.status === "landed";
      if (api.getAppState().smallNotesOnMap !== smallNotesOnMap) {
        api.updateScene({ appState: { smallNotesOnMap } });
      }
    };
    // onChange fires for each camera frame too, and then only a note that
    // became small, or large, changes what the map shows.
    const follow = (elements: readonly ExcalidrawElement[]) => {
      const now = sceneSignature(elements);
      if (now !== drawing) {
        drawing = now;
        all = pinPlaces(elements, currentDocument().snapshot().world);
      }
      show();
    };
    follow(api.getSceneElements());
    return api.onChange(follow);
  }, [map, api]);
}
