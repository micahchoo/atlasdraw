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
// that just came in.

import { useCallback, useEffect, useRef } from "react";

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
  const openPanel = useCallback(() => {
    if (autoOpened.current || userTouched.current || isPhoneScreen()) {
      return;
    }
    autoOpened.current = true;
    api?.toggleSidebar({
      name: DEFAULT_SIDEBAR.name,
      tab: "layers",
      force: true,
    });
  }, [api]);

  // After an import, the camera shows what came in.
  const onImported = useCallback(
    (box: LngLatBox | null) => {
      openPanel();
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
