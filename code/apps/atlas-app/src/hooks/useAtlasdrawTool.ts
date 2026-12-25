// apps/atlas-app/src/hooks/useAtlasdrawTool.ts
// SPDX-License-Identifier: AGPL-3.0-only
// The atlas-side dispatcher for AtlasdrawTool instances.
//
// PinTool (and future tools) live in @atlasdraw/tools as plain objects. They
// don't register with Excalidraw's tool system (v0.18 has no `customTools`
// prop). This hook owns the active-tool state and the ToolContext factory
// that gives each tool access to map / scene / ui.
//
// Lifecycle:
//   user clicks Pin button   → setActiveAtlasTool(PinTool)
//   user clicks map          → MapEditor's overlay calls dispatchPointerDown
//                              → activeAtlasTool.onPointerDown(e, ctx)
//                              → the new pin's details open, to be named
//                              → setActiveAtlasTool(null)        // one-shot
//   activeAtlasTool === null → overlay is unmounted, map gets pointer events
//
// One-shot semantics: each Pin button click places exactly one pin. To place
// multiple pins, click the button between each placement. This matches stock
// Excalidraw's "one shape, then back to selection" behaviour.

import { useCallback, useEffect, useMemo } from "react";
import { useStore } from "zustand";

import { CaptureUpdateAction, syncInvalidIndices } from "@atlasdraw/element";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw";

import type { WorldFrame } from "@atlasdraw/geo";

import type {
  AtlasdrawTool,
  AtlasdrawElementSeed,
  ToolContext,
  ToolPointerEvent,
} from "@atlasdraw/tools";

import { seedToElement } from "../tools/seedToElement";
import { currentDocument } from "../state/document";
import { askPinDetails, type ViewStore } from "../session/view";

import type * as maplibregl from "maplibre-gl";

export interface UseAtlasdrawToolResult {
  /** Currently active tool, or null when no atlas-tool is engaged. */
  activeAtlasTool: AtlasdrawTool | null;
  /** Setter — exposed so MapEditor's button can toggle. */
  setActiveAtlasTool: (t: AtlasdrawTool | null) => void;
  /**
   * Forwarded by the interaction overlay when a press ends, as a click. Not
   * on pointerdown: the overlay goes and a dialog comes, so the mouse events
   * that follow a tap would press the dialog's scrim and close it.
   * No-op if either dep is null.
   */
  dispatchPointerDown: (e: ToolPointerEvent) => void;
}

/**
 * Build a `ToolContext` that bridges a tool to the live MapLibre and Excalidraw
 * instances. A plain function, outside the React hook, so it can be
 * unit-tested with mocked deps (no React renderer required).
 *
 * @param map           - MapLibre Map instance.
 * @param excalidrawAPI - Excalidraw imperative API.
 * @param onPlaced      - Asks about each element a tool places. The answer
 *                        makes it a step of the history, or takes it away.
 * @param frame         - The open document's world frame, read per element.
 */
export function buildToolContext(
  map: Pick<
    maplibregl.Map,
    "project" | "unproject" | "getContainer" | "getZoom" | "getBounds"
  >,
  excalidrawAPI: ExcalidrawImperativeAPI,
  onPlaced?: (elementId: string) => void,
  frame: () => WorldFrame = () => currentDocument().snapshot().world,
): ToolContext {
  return {
    map: {
      project: (lngLat) => {
        const p = map.project(lngLat);
        return { x: p.x, y: p.y };
      },
      unproject: (point) => {
        const container = map.getContainer();
        const rect = container.getBoundingClientRect();
        const ll = map.unproject([point[0] - rect.left, point[1] - rect.top]);
        return { lng: ll.lng, lat: ll.lat };
      },
      getZoom: () => map.getZoom(),
      getBounds: () => {
        const b = map.getBounds();
        return {
          getNorth: () => b.getNorth(),
          getSouth: () => b.getSouth(),
          getEast: () => b.getEast(),
          getWest: () => b.getWest(),
        };
      },
    },
    excalidraw: {
      addElement: (seed: AtlasdrawElementSeed) => {
        const drawing = excalidrawAPI.getSceneElementsIncludingDeleted();
        const newEl = seedToElement(seed, frame());
        // syncInvalidIndices assigns fractional indices to newly-inserted
        // elements (the seed factory leaves `index` undefined). Excalidraw's
        // Scene.replaceAllElements validates indices and throws
        // InvalidFractionalIndexError if any neighbor is unset. Mirror the
        // pattern used in code/packages/excalidraw/data/restore.ts:704.
        // Deleted elements stay in the scene: undo needs them.
        const nextElements = syncInvalidIndices([...drawing, newEl]);
        excalidrawAPI.updateScene({
          elements: nextElements,
          // A user action, so a step for undo; but one the user is still
          // asked about is none yet: Cancel must leave nothing to redo.
          captureUpdate: onPlaced
            ? CaptureUpdateAction.EVENTUALLY
            : CaptureUpdateAction.IMMEDIATELY,
        });
        onPlaced?.(newEl.id);
        return newEl.id;
      },
      getActiveTool: () =>
        excalidrawAPI.getAppState()?.activeTool?.type ?? "selection",
    },
    ui: {
      // Stubs: no tool shows a popup or a status message, so these only log.
      showPopup: (lngLat, content) => {
        // eslint-disable-next-line no-console
        console.info("[ui.showPopup]", lngLat, content);
      },
      setStatusBarMessage: (msg) => {
        // eslint-disable-next-line no-console
        console.info("[ui.statusBar]", msg);
      },
    },
  };
}

/**
 * useAtlasdrawTool — the active atlas tool (session view state) and a
 * dispatcher for the interaction overlay.
 *
 * @param view          - The session view that holds the active tool.
 * @param map           - MapLibre Map instance, or null while loading.
 * @param excalidrawAPI - Excalidraw imperative API, or null while loading.
 */
export function useAtlasdrawTool(
  view: ViewStore,
  map: maplibregl.Map | null,
  excalidrawAPI: ExcalidrawImperativeAPI | null,
): UseAtlasdrawToolResult {
  const activeAtlasTool = useStore(view, (s) => s.atlasTool);
  const setActiveAtlasTool = useStore(view, (s) => s.setAtlasTool);

  // While the Pin or Measure is on, the drawing's own tool is "custom", so
  // its toolbar lights no second tool, and the selection is let go, as for
  // any tool that draws: its panel would cover places on the map. Taking a
  // tool of the drawing leaves ours; leaving ours gives back the tool that
  // was on.
  const measuring = useStore(view, (s) => s.measuring);
  const armed = activeAtlasTool !== null || measuring;
  useEffect(() => {
    const before = excalidrawAPI?.getAppState()?.activeTool;
    if (!armed || !excalidrawAPI || !before) {
      return;
    }
    excalidrawAPI.setActiveTool({ type: "custom", customType: "atlas" });
    const unfollow = excalidrawAPI.onChange((_elements, appState) => {
      if (appState.activeTool.type !== "custom") {
        view.getState().setAtlasTool(null);
        view.getState().setMeasuring(false);
      }
    });
    return () => {
      unfollow();
      if (excalidrawAPI.getAppState().activeTool.type === "custom") {
        excalidrawAPI.updateScene({ appState: { activeTool: before } });
      }
    };
  }, [armed, excalidrawAPI, view]);

  // ToolContext factory — re-built when (map, api) changes. The context is a
  // thin façade around the live deps; tools call its methods, never the deps
  // directly.
  const ctx = useMemo<ToolContext | null>(() => {
    if (!map || !excalidrawAPI) {
      return null;
    }
    return buildToolContext(map, excalidrawAPI, askPinDetails(view, "dropped"));
  }, [map, excalidrawAPI, view]);

  const dispatchPointerDown = useCallback(
    (e: ToolPointerEvent) => {
      if (!activeAtlasTool || !ctx) {
        return;
      }
      activeAtlasTool.onPointerDown(e, ctx);
      // One-shot: deactivate after commit. Click the Pin button again to place
      // another. (See lifecycle docstring above.)
      setActiveAtlasTool(null);
    },
    [activeAtlasTool, ctx, setActiveAtlasTool],
  );

  return { activeAtlasTool, setActiveAtlasTool, dispatchPointerDown };
}
