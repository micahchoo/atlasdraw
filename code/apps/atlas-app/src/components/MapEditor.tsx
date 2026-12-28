/**
 * MapEditor — the editor: MapLibre GL (bottom) and a transparent Excalidraw
 * (top) stacked in one container, inside the collar.
 *
 * It creates the editor's EditorSession and provides it to every view, and
 * it lays the views out. What the editor does lives in the session's modules,
 * the commands (commands/commands.ts) and the hooks it wires here.
 *
 * Who takes the pointer: every Excalidraw tool except the hand tool captures
 * pointer events (classifyTool). With the selection tool, a press on a shape
 * is the drawing's, and a drag on empty map moves the map: the drawing hands
 * that press over (lib/pressMap.ts). Shift+drag selects in a box. The hand
 * tool lets the pointer through to the map, and Space+drag pans with any
 * tool. Wheel and pinch always go to the map (useMapWheelRouter).
 *
 * The map owns the camera; Excalidraw's scroll and zoom follow it
 * (useCameraBridge, docs/architecture/adr/0015-world-coordinates-gate.md).
 * A drawn element is stored in world
 * coordinates, so no camera move rewrites it.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useStore } from "zustand";

import { MapCanvas, resetCameraNorth } from "@atlasdraw/basemap";
import { hintForPointer } from "@atlasdraw/common";
import { atlasStampNewElements } from "@atlasdraw/element";
import { Excalidraw, MainMenu } from "@atlasdraw/excalidraw";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw";

import { commandById, paletteKeyText } from "../commands/commands";
import { useCommandMenus } from "../commands/contextMenus";
import { useCommandKeys } from "../commands/useCommandKeys";
import { getAppConfig } from "../config/app-config";
import { useAtlasdrawTool } from "../hooks/useAtlasdrawTool";
import { useBasemapStyle } from "../hooks/useBasemapStyle";
import { useBrowserTabTitle } from "../hooks/useBrowserTabTitle";
import { useCameraBridge } from "../hooks/useCameraBridge";
import { useCameraRotation } from "../hooks/useCameraRotation";
import { useDevHandles } from "../hooks/useDevHandles";
import { useEditorHistory } from "../hooks/useEditorHistory";
import { useExcalidrawChangeHandler } from "../hooks/useExcalidrawChangeHandler";
import { useMapOverlays } from "../hooks/useMapOverlays";
import { useMapRef } from "../hooks/useMapRef";
import { useMapSelect } from "../hooks/useMapSelect";
import { useMapWheelRouter } from "../hooks/useMapWheelRouter";
import { usePersistenceWiring } from "../hooks/usePersistenceWiring";
import { useSelectionSync } from "../hooks/useSelectionSync";
import { useSessionImport } from "../hooks/useSessionImport";
import { useToolState } from "../hooks/useToolState";
import { LayersIcon, MeasureIcon } from "../lib/icons";
import { pressMap } from "../lib/pressMap";
import { createSession } from "../session/EditorSession";
import { historyHost } from "../session/history";
import { SessionProvider } from "../session/SessionContext";
import { openSceneFile, saveMap } from "../session/fileActions";
import { askPinDetails } from "../session/view";
import { useDocument, useDocumentStore } from "../state/document";
import {
  createDrawingStyleKeeper,
  loadDrawingStyle,
} from "../state/drawingStyle";
import { editorScene, useSceneBinding } from "../state/scene";
import styles from "../styles/MapEditor.module.css";

import { useAnnounce } from "./AriaAnnouncer";
import { Button } from "./Button";
import { CollarShell } from "./CollarShell";
import { EditorDialogs } from "./EditorDialogs";
import { EditorMenu } from "./EditorMenu";
import { FeaturePopup } from "./FeaturePopup";
import { GeoSearchControl } from "./GeoSearchControl";
import { LayerPanel } from "./LayerPanel";
import { MapCompass } from "./MapCompass";
import { MapNotes, NO_STREETS } from "./MapNotes";
import { MeasureLayer } from "./MeasureLayer";
import { MeasureToolButton } from "./MeasureToolButton";
import { PinToolButton } from "./PinToolButton";
import { PlaceMark } from "./PlaceMark";
import { PrintPage } from "./PrintPage";
import { SheetNameField } from "./SheetNameField";
import { SheetPanelResizer } from "./SheetPanelResizer";
import { SheetRail } from "./SheetRail";
import { StatusBar } from "./StatusBar";
import { useToast } from "./ToastProvider";
import { ToolOptionsBar } from "./ToolOptionsBar";
import { WhereIAmButton } from "./WhereIAmButton";

import type { SharedMap } from "../routes";

const excalidrawInitialData = () => ({
  appState: {
    ...loadDrawingStyle(),
    viewBackgroundColor: "transparent",
    // The sheet panel is the plate's right margin, not a floating overlay:
    // docked is the only state in which the editor reserves a column for it,
    // so the map reflows instead of being covered. A preference, so a user
    // who undocks keeps that choice.
    defaultSidebarDockedPreference: true,
  },
});

// The .atlasdraw file is the one way to save and open (session/
// fileActions.ts). These close Excalidraw's own load, save, export and help,
// with their keys and palette entries. Tested in the fork:
// packages/excalidraw/tests/closedExportDoors.test.tsx and
// closedHelpDoor.test.tsx. `clearCanvas` is closed because the editor's
// "Clear the drawing" keeps the layers and the canvas colour. `toggleTheme` is
// closed because the dark theme repaints the drawing, and the map stays light.
const EXCALIDRAW_UI_OPTIONS = {
  canvasActions: {
    loadScene: false,
    saveToActiveFile: false,
    export: false as const,
    saveAsImage: false,
    toggleShortcuts: false,
    clearCanvas: false,
    toggleTheme: false,
  },
  // The panel gets its own column when the drawing is wider than this. The
  // ruler and the rail take 88 px, so that is a window from 1019 px wide. A
  // tablet on its side (1024 px) must have the column: without it, each press
  // on the map closes the panel. A phone on its side (about 998 px at most)
  // must not: there the panel covers the end of the bottom tool strip, with
  // Undo, and a press on the map is the way to clear it.
  dockedSidebarBreakpoint: 930,
} as const;

type SheetPanelLayout = { open: boolean; shrunk: boolean; collar: boolean };

export interface MapEditorProps {
  /** A shared map to open as a copy when the editor starts (routes.ts). */
  open?: SharedMap | null;
}

export function MapEditor({ open }: MapEditorProps) {
  const toast = useToast();
  const [session] = useState(() =>
    createSession({
      store: useDocumentStore,
      scene: editorScene,
      notify: { success: toast.success, error: toast.error },
    }),
  );
  const { view } = session;
  // Once per editor: Excalidraw reads it at its mount, and is memoized on a
  // shallow prop compare.
  const [initialData] = useState(excalidrawInitialData);
  const [keepStyle] = useState(() =>
    createDrawingStyleKeeper(() => !session.persistence.getState().readOnly),
  );
  const onSceneFileDrop = useCallback(
    (file: File, handle: FileSystemFileHandle | null = null) =>
      void openSceneFile(session, file, handle),
    [session],
  );
  const { map, onMapReady } = useMapRef();
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  useEffect(() => {
    view.getState().setMap(map);
    view.getState().setApi(api);
  }, [view, map, api]);
  useEffect(() => () => view.setState({ map: null, api: null }), [view]);

  const rootRef = useRef<HTMLDivElement>(null);
  // State, not refs: Excalidraw renders its toolbar and menu trigger into
  // these collar hosts, and must render again once they mount.
  const [toolStripHost, setToolStripHost] = useState<HTMLDivElement | null>(
    null,
  );
  const [menuHost, setMenuHost] = useState<HTMLDivElement | null>(null);
  const [drawingLayer, setDrawingLayer] = useState<HTMLDivElement | null>(null);

  // The sheet panel's width is the session's; whether the plate gives up a
  // column for it comes back from the editor's own `isUIShrunkForSidebar`,
  // the expression that also narrows the UI and moves the collar legend.
  const sheetPanelWidth = useStore(view, (s) => s.sheetPanelWidth);
  const [panel, setPanel] = useState<SheetPanelLayout>({
    open: false,
    shrunk: false,
    collar: false,
  });
  // On a phone the open sheet panel lies over the map.
  const sheetIsClear = !panel.open || panel.collar;
  // Stable: <Excalidraw> is memoized on a shallow prop compare.
  const onSidebarLayoutChange = useCallback(
    (next: SheetPanelLayout) =>
      setPanel((prev) =>
        prev.open === next.open &&
        prev.shrunk === next.shrunk &&
        prev.collar === next.collar
          ? prev
          : next,
      ),
    [],
  );

  const { bridge, onZoomAction } = useCameraBridge(map, api, drawingLayer);
  // Stable: <Excalidraw> is memoized on a shallow prop compare.
  const onEmptyCanvasPress = useCallback(
    (press: PointerEvent) => map && pressMap(map, press),
    [map],
  );
  useBrowserTabTitle();
  useSelectionSync(view, api);
  const popup = useMapSelect(session, map, api);
  useDevHandles(session, map, api, bridge);
  useEditorHistory(session, api);
  // Stable: <Excalidraw> is memoized on a shallow prop compare.
  const drawingHistoryHost = useMemo(
    () => historyHost(session.history),
    [session],
  );
  // Stable: the wiring starts again when it changes.
  const { problem } = toast;
  const saveNotify = useMemo(
    () => ({
      ...session.notify,
      notSaved: (trying: boolean) =>
        problem(
          trying
            ? "This browser could not save your map. Atlasdraw keeps trying. To be safe, save the map as a file."
            : "This browser could not save your map, and this tab is read-only now. To keep your work, save the map as a file.",
          {
            label: "Save as a file",
            onClick: () => void saveMap(session, session.notify),
          },
        ),
    }),
    [session, problem],
  );
  usePersistenceWiring(session, api, saveNotify, open);
  // Not before the saved map is open: the blank document that holds its place
  // is on a remote basemap (state/persistenceState.ts#settled).
  const settled = useStore(session.persistence, (s) => s.settled);
  const basemap = useDocument((s) => s.basemap);
  const streetsMissing = useBasemapStyle(
    settled ? map : null,
    basemap,
    getAppConfig().allowRemoteBasemaps,
  );
  useSceneBinding(api);
  useMapWheelRouter(rootRef.current, map);
  // The only writer of the overlay part of the map style.
  useMapOverlays(map, api);
  useSessionImport(session, rootRef, api, panel.open, panel.shrunk);
  useCommandMenus(session, api);
  useCommandKeys(session);

  // Drawing is off while the camera is turned. Unprojecting the corners of a
  // rectangle dragged at 30° gives a north-aligned box that is not the box
  // the user dragged, so the plate refuses the drag and the hint below
  // offers the way back. Blocked, the drag reaches MapLibre, so a turned
  // plate still pans and zooms. A pin is a point, exact at any rotation, so
  // the atlas tools stay on.
  const { isDrawingMode: toolWantsToDraw } = useToolState(api);
  const rotation = useCameraRotation(map);
  const drawingBlocked = rotation.isRotated;
  const isDrawingMode = toolWantsToDraw && !drawingBlocked;

  const { activeAtlasTool, setActiveAtlasTool, dispatchPointerDown } =
    useAtlasdrawTool(view, map, api);
  // As a press on the drawing does: the undo keys are the drawing's, and a
  // dialog that opens now gives focus back here.
  const focusDrawing = () =>
    drawingLayer?.querySelector<HTMLElement>(".excalidraw-container")?.focus();
  const isDirty = useSyncExternalStore(
    session.history.subscribe,
    () => session.history.dirty,
  );
  // Another tab holds the open map (session/mapOwnership.ts).
  const readOnly = useStore(session.persistence, (s) => s.readOnly);
  // An armed Pin would still place one.
  useEffect(() => {
    if (readOnly) {
      view.getState().setAtlasTool(null);
    }
  }, [readOnly, view]);
  const announce = useAnnounce();
  const onDrawingChange = useExcalidrawChangeHandler({
    excalidrawAPI: api,
    announceMapEditor: announce,
    setMapBg: useCallback(
      (color: string) => view.setState({ mapBackground: color }),
      [view],
    ),
    keepStyle,
    view,
  });
  const measuring = useStore(view, (s) => s.measuring);
  const mapBackground = useStore(view, (s) => s.mapBackground);
  const units = useStore(view, (s) => s.units);
  const toggleUnits = useStore(view, (s) => s.toggleUnits);
  const palette = commandById("app.palette")!;

  // The Layers panel is a tab of Excalidraw's sidebar. It renders inside
  // <Excalidraw>, so it reads the session from the provider below.
  useEffect(
    () =>
      api?.registerSidebarTab({
        name: "layers",
        label: "Layers",
        icon: <LayersIcon />,
        content: <LayerPanel />,
      }),
    [api],
  );

  return (
    <SessionProvider session={session}>
      <CollarShell
        map={map}
        sheetName={<SheetNameField readOnly={readOnly} />}
        headExtras={
          <>
            <GeoSearchControl />
            <Button
              variant="primary"
              size="sm"
              onClick={() => commandById("file.share")!.run(session)}
            >
              Share
            </Button>
          </>
        }
        toolExtras={
          <Button size="sm" onClick={() => palette.run(session)}>
            {palette.label}
            <kbd className={styles.paletteKey} aria-hidden="true">
              {paletteKeyText()}
            </kbd>
          </Button>
        }
        toolStripHostRef={setToolStripHost}
        menuHostRef={setMenuHost}
        tabs={<SheetRail excalidrawAPI={api} />}
        panelInset={panel.shrunk ? sheetPanelWidth : 0}
        foot={
          <StatusBar
            map={map}
            dirty={isDirty}
            units={units}
            onToggleUnits={toggleUnits}
          />
        }
      >
        <div
          ref={rootRef}
          className={styles.root}
          style={{ backgroundColor: mapBackground }}
          data-testid="map-editor-root"
          // The drawing gate as state a test can read.
          data-drawing-blocked={drawingBlocked ? "true" : undefined}
        >
          <div
            className={styles.mapLayer}
            // A press on the map must not leave the keys with it: undo and
            // the tool keys are the drawing's.
            onMouseUp={focusDrawing}
          >
            <MapCanvas
              onMapReady={onMapReady}
              className={styles.fullSize}
              // The collar's foot prints the attribution.
              hideAttribution
              // The editor ships a compass, so it is the one view that turns.
              allowRotation
            />
          </div>

          {/* pointer-events: none until a drawing tool is active. */}
          <div
            ref={setDrawingLayer}
            className={[
              styles.excalidrawLayer,
              // An atlas tool's overlay is under the drawing, so that a
              // phone's toolbar, drawn over the map, still answers.
              isDrawingMode && !activeAtlasTool && !measuring
                ? styles.excalidrawLayerActive
                : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <Excalidraw
              initialData={initialData}
              gridModeEnabled={false}
              viewModeEnabled={readOnly}
              // Zen mode hides the drawing's panels into the map and has no
              // way back over it; the prop also turns its key off. The canvas
              // menu keeps only the settings that work over a map, as
              // commands (.claude/rules/menus.md).
              zenModeEnabled={false}
              canvasMenuToggles={false}
              onExcalidrawAPI={setApi}
              onChange={onDrawingChange}
              onScrollChange={bridge?.onScrollChange}
              onZoomAction={onZoomAction}
              onEmptyCanvasPress={onEmptyCanvasPress}
              onOpen={popup.openPin}
              // A dropped map or .excalidraw file (or an image with a scene)
              // opens as Open does, never into the open map.
              onSceneFileDrop={onSceneFileDrop}
              screenSizedStyles
              // Every new element records its unit; foreign content comes
              // in at its screen size (element/src/atlasStamp.ts).
              stampNewElements={atlasStampNewElements}
              // The keyboard half of the drawing gate: paste and nudge use
              // Excalidraw's unturned screen math.
              placementBlocked={drawingBlocked}
              // One history over the document and the drawing: the undo
              // and redo keys and buttons go to it (session/history.ts).
              historyHost={drawingHistoryHost}
              // Its fixed gaps and unitless arrows do not fit world
              // coordinates (packages/excalidraw/tests/flowchartOff.test.tsx).
              flowchart={false}
              UIOptions={EXCALIDRAW_UI_OPTIONS}
              collarToolbarTarget={toolStripHost}
              collarMenuTarget={menuHost}
              // SheetRail is the sidebar's one trigger surface.
              hideDefaultSidebarTabTriggers
              rightSidebarWidth={sheetPanelWidth}
              onSidebarLayoutChange={onSidebarLayoutChange}
              renderToolbarExtras={(place) => (
                <>
                  {place !== "phone-menu" && (
                    <PinToolButton
                      active={activeAtlasTool?.id === "pin"}
                      onToggle={() => commandById("tools.pin")!.run(session)}
                    />
                  )}
                  {place === "toolbar" && <MeasureToolButton />}
                  {place === "phone-menu" && (
                    <MainMenu.Item
                      icon={<MeasureIcon />}
                      selected={measuring}
                      onSelect={() =>
                        commandById("tools.measure")!.run(session)
                      }
                      data-testid="measure-tool-item"
                    >
                      {commandById("tools.measure")!.label}
                    </MainMenu.Item>
                  )}
                </>
              )}
            >
              <EditorMenu />
            </Excalidraw>
          </div>

          {sheetIsClear && <PlaceMark onLeave={focusDrawing} />}

          <div className={styles.floating}>
            {/* Always mounted: it is the one mouse gesture that turns the map. */}
            <MapCompass map={map} rotation={rotation} />
            {sheetIsClear && <WhereIAmButton />}
            <MapNotes notes={[streetsMissing ? NO_STREETS : null]} />
            {/* After the compass, which would paint over its words. */}
            <FeaturePopup
              popup={popup.popup}
              onClose={popup.close}
              onEditPin={
                readOnly
                  ? undefined
                  : (pinId) => {
                      focusDrawing();
                      askPinDetails(view)(pinId);
                    }
              }
            />

            {drawingBlocked && toolWantsToDraw && !activeAtlasTool && (
              <div
                className={styles.drawBlockedHint}
                role="status"
                data-testid="draw-blocked-hint"
              >
                Drawing is off while the map is turned
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => map && resetCameraNorth(map)}
                >
                  Reset north
                </Button>
              </div>
            )}
          </div>

          {/* The handle sits at the panel's edge, which exists only while the
          panel is open, and only under the collar: on a phone the sidebar
          takes another width and the handle would float over the map. */}
          {panel.open && panel.collar && (
            <SheetPanelResizer
              width={sheetPanelWidth}
              onWidth={view.getState().setSheetPanelWidth}
              onReset={view.getState().resetSheetPanelWidth}
            />
          )}

          {/* Over the map while an atlas tool is active, and the drawing lets
          presses through: the click goes to the tool, not to Excalidraw's
          selection. */}
          {activeAtlasTool && (
            <>
              <div
                className={styles.atlasToolOverlay}
                data-testid="atlas-tool-overlay"
                // A click, so a pinch or a swipe with the tool armed places
                // nothing, and a phone opens its keyboard for the title.
                onClick={(e) => {
                  focusDrawing();
                  dispatchPointerDown({
                    clientX: e.clientX,
                    clientY: e.clientY,
                    pointerId: 1,
                    pointerType: "mouse",
                    button: e.button,
                    shiftKey: e.shiftKey,
                    altKey: e.altKey,
                    ctrlKey: e.ctrlKey,
                    metaKey: e.metaKey,
                  });
                }}
                style={{ cursor: activeAtlasTool.cursor }}
              />
              <ToolOptionsBar
                label={activeAtlasTool.label}
                onExit={() => setActiveAtlasTool(null)}
                hint={hintForPointer("Click the map to place a pin")}
              />
            </>
          )}

          <MeasureLayer
            map={map}
            excalidrawAPI={api}
            otherToolActive={activeAtlasTool !== null}
            onStart={() => setActiveAtlasTool(null)}
          />
        </div>
      </CollarShell>
      {/* Outside the plate, whose stacking context would put a dialog under
      the frame around it. */}
      <EditorDialogs />
      <PrintPage map={map} api={api} layer={drawingLayer} />
    </SessionProvider>
  );
}
