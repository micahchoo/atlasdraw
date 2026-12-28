// SPDX-License-Identifier: AGPL-3.0-only
//
// The editor's data import: a drop on the plate, and the "Import data…"
// command, through one pipeline (useDataFileImport). Imported layers go
// into the map the import was started in: when the user opens another map,
// the import stops. It stops too when another tab takes the map.
//
// A first import opens the Layers panel, once per editor, unless the user
// has opened or closed the panel already: after that, their choice wins.
// Not on a phone: there the panel lies over the map, and so over the places
// that just came in, or, on the widest phones, it takes a third of the map.
//
// Where the opened panel takes a column of the map, the camera shows the
// import a second time, on the narrower map. Not after the user has done
// something: then the view is theirs.

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

import { DEFAULT_SIDEBAR } from "@atlasdraw/common";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw";
import type { LngLatBox } from "@atlasdraw/geo";

import { fitMapToBox } from "../lib/fitMapToContent";
import { isPhoneScreen } from "../lib/phoneScreen";

import { useDataFileImport } from "./useDataFileImport";

import { onMapLeft } from "../state/document";

import type { EditorSession } from "../session/EditorSession";
import type { DocumentCommand } from "../state/document";

type AddData = Omit<
  Extract<DocumentCommand, { type: "add-data-layer" }>,
  "type"
>;
type AddRaster = Omit<
  Extract<DocumentCommand, { type: "add-raster-layer" }>,
  "type"
>;

export function useSessionImport(
  session: EditorSession,
  rootRef: React.RefObject<HTMLDivElement | null>,
  api: ExcalidrawImperativeAPI | null,
  /** True while the sheet panel is open. */
  panelOpen: boolean,
  /** True while the open panel takes a column of the map. */
  panelDocked: boolean,
): void {
  const addDataLayer = useCallback(
    (layer: AddData) =>
      session.store
        .getState()
        .doc.dispatch({ type: "add-data-layer", ...layer }),
    [session],
  );
  const addRasterLayer = useCallback(
    (layer: AddRaster) =>
      session.store
        .getState()
        .doc.dispatch({ type: "add-raster-layer", ...layer }),
    [session],
  );

  const autoOpened = useRef(false);
  const userTouched = useRef(false);
  useEffect(() => {
    if (panelOpen) {
      userTouched.current = true;
    }
  }, [panelOpen]);
  /** Returns true when it opened the panel. */
  const openPanel = useCallback(() => {
    if (autoOpened.current || userTouched.current || isPhoneScreen()) {
      return false;
    }
    autoOpened.current = true;
    api?.toggleSidebar({
      name: DEFAULT_SIDEBAR.name,
      tab: "layers",
      force: true,
    });
    return true;
  }, [api]);

  // The import that opened the panel, until the map has made room for it.
  const showAgain = useRef<LngLatBox | null>(null);
  useEffect(() => {
    const forget = () => {
      showAgain.current = null;
    };
    const inputs = ["pointerdown", "wheel", "keydown"] as const;
    inputs.forEach((type) => window.addEventListener(type, forget, true));
    return () =>
      inputs.forEach((type) => window.removeEventListener(type, forget, true));
  }, []);
  // A layout effect: it listens before MapLibre sees that the map is narrower.
  useLayoutEffect(() => {
    const { map } = session.view.getState();
    if (!panelDocked || !showAgain.current || !map) {
      return;
    }
    const onResize = () => {
      const box = showAgain.current;
      showAgain.current = null;
      if (box) {
        fitMapToBox(map, box);
      }
    };
    map.once("resize", onResize);
    return () => void map.off("resize", onResize);
  }, [panelDocked, session]);

  // After an import, the camera shows what came in.
  const onImported = useCallback(
    (box: LngLatBox | null) => {
      showAgain.current = openPanel() ? box : null;
      if (box) {
        fitMapToBox(session.view.getState().map, box);
      }
    },
    [openPanel, session],
  );

  const watchMapLeft = useCallback(
    (listener: () => void) => onMapLeft(session.store, listener),
    [session],
  );

  const isReadOnly = useCallback(
    () => session.persistence.getState().readOnly,
    [session],
  );

  const { importFile } = useDataFileImport(
    rootRef,
    addDataLayer,
    onImported,
    addRasterLayer,
    session.view.getState().ask,
    watchMapLeft,
    isReadOnly,
  );
  useEffect(() => {
    session.view.setState({ importFile });
    return () => session.view.setState({ importFile: null });
  }, [session, importFile]);
}
