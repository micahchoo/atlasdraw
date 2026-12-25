import type {
  IMAGE_MIME_TYPES,
  UserIdleState,
  throttleRAF,
  MIME_TYPES,
  EditorInterface,
} from "@atlasdraw/common";

import type { LinearElementEditor } from "@atlasdraw/element";

import type { MaybeTransformHandleType } from "@atlasdraw/element";
import type { StampNewElements } from "@atlasdraw/element";

import type {
  PointerType,
  ExcalidrawLinearElement,
  NonDeletedExcalidrawElement,
  NonDeleted,
  TextAlign,
  ExcalidrawElement,
  GroupId,
  ExcalidrawBindableElement,
  Arrowhead,
  FontFamilyValues,
  FileId,
  Theme,
  StrokeRoundness,
  ExcalidrawMagicFrameElement,
  ExcalidrawFrameLikeElement,
  ExcalidrawElementType,
  ExcalidrawIframeLikeElement,
  OrderedExcalidrawElement,
  ExcalidrawNonSelectionElement,
  BindMode,
  ExcalidrawTextElement,
} from "@atlasdraw/element/types";

import type {
  Merge,
  MaybePromise,
  ValueOf,
  MakeBrand,
} from "@atlasdraw/common/utility-types";

import type {
  CaptureUpdateActionType,
  DurableIncrement,
  EphemeralIncrement,
} from "@atlasdraw/element";
import type { GlobalPoint } from "@atlasdraw/math";

import type { Action } from "./actions/types";
import type { Spreadsheet } from "./charts";
import type { ClipboardData } from "./clipboard";
import type App from "./components/App";
import type Library from "./data/library";
import type { ContextMenuItems } from "./components/ContextMenu";
import type { HistoryChange } from "./history";
import type { SnapLine } from "./snapping";
import type { ImportedDataState } from "./data/types";

import type { Language } from "./i18n";
import type { isOverScrollBars } from "./scene/scrollbars";
import type React from "react";
import type { JSX } from "react";

export type { HistoryChange };

export type { App };

export type SocketId = string & { _brand: "SocketId" };

export type Collaborator = Readonly<{
  pointer?: CollaboratorPointer;
  button?: "up" | "down";
  selectedElementIds?: AppState["selectedElementIds"];
  username?: string | null;
  userState?: UserIdleState;
  color?: {
    background: string;
    stroke: string;
  };
  // The url of the collaborator's avatar, defaults to username initials
  // if not present
  avatarUrl?: string;
  // user id. If supplied, we'll filter out duplicates when rendering user avatars.
  id?: string;
  socketId?: SocketId;
  isCurrentUser?: boolean;
  isInCall?: boolean;
  isSpeaking?: boolean;
  isMuted?: boolean;
}>;

export type CollaboratorPointer = {
  x: number;
  y: number;
  tool: "pointer" | "laser";
  /**
   * Whether to render cursor + username. Useful when you only want to render
   * laser trail.
   *
   * @default true
   */
  renderCursor?: boolean;
  /**
   * Explicit laser color.
   *
   * @default string collaborator's cursor color
   */
  laserColor?: string;
};

export type DataURL = string & { _brand: "DataURL" };

export type BinaryFileData = {
  mimeType:
    | ValueOf<typeof IMAGE_MIME_TYPES>
    // future user or unknown file type
    | typeof MIME_TYPES.binary;
  id: FileId;
  dataURL: DataURL;
  /**
   * Epoch timestamp in milliseconds
   */
  created: number;
  /**
   * Indicates when the file was last retrieved from storage to be loaded
   * onto the scene. We use this flag to determine whether to delete unused
   * files from storage.
   *
   * Epoch timestamp in milliseconds.
   */
  lastRetrieved?: number;
  /**
   * indicates the version of the file. This can be used to determine whether
   * the file dataURL has changed e.g. as part of restore due to schema update.
   */
  version?: number;
};

export type BinaryFileMetadata = Omit<BinaryFileData, "dataURL">;

export type BinaryFiles = Record<ExcalidrawElement["id"], BinaryFileData>;

export type ToolType =
  | "selection"
  | "lasso"
  | "rectangle"
  | "diamond"
  | "ellipse"
  | "arrow"
  | "line"
  | "freedraw"
  | "text"
  | "image"
  | "eraser"
  | "hand"
  | "frame"
  | "magicframe"
  | "embeddable"
  | "laser";

export type ElementOrToolType = ExcalidrawElementType | ToolType | "custom";

export type ActiveTool =
  | {
      type: ToolType;
      customType: null;
    }
  | {
      type: "custom";
      customType: string;
    };

export type SidebarName = string;
export type SidebarTabName = string;

export type UserToFollow = {
  socketId: SocketId;
  username: string;
};

type _CommonCanvasAppState = {
  zoom: AppState["zoom"];
  scrollX: AppState["scrollX"];
  scrollY: AppState["scrollY"];
  width: AppState["width"];
  height: AppState["height"];
  viewModeEnabled: AppState["viewModeEnabled"];
  openDialog: AppState["openDialog"];
  editingGroupId: AppState["editingGroupId"]; // TODO: move to interactive canvas if possible
  selectedElementIds: AppState["selectedElementIds"]; // TODO: move to interactive canvas if possible
  frameToHighlight: AppState["frameToHighlight"]; // TODO: move to interactive canvas if possible
  offsetLeft: AppState["offsetLeft"];
  offsetTop: AppState["offsetTop"];
  theme: AppState["theme"];
  // Atlasdraw: the link icon is drawn in the editor's unit.
  screenSizedStyles: AppState["screenSizedStyles"];
};

export type StaticCanvasAppState = Readonly<
  _CommonCanvasAppState & {
    shouldCacheIgnoreZoom: AppState["shouldCacheIgnoreZoom"];
    /** null indicates transparent bg */
    viewBackgroundColor: AppState["viewBackgroundColor"] | null;
    exportScale: AppState["exportScale"];
    selectedElementsAreBeingDragged: AppState["selectedElementsAreBeingDragged"];
    gridSize: AppState["gridSize"];
    gridStep: AppState["gridStep"];
    frameRendering: AppState["frameRendering"];
    currentHoveredFontFamily: AppState["currentHoveredFontFamily"];
    hoveredElementIds: AppState["hoveredElementIds"];
    suggestedBinding: AppState["suggestedBinding"];
    // Cropping
    croppingElementId: AppState["croppingElementId"];
  }
>;

export type InteractiveCanvasAppState = Readonly<
  _CommonCanvasAppState & {
    activeTool: AppState["activeTool"];
    // renderInteractiveScene
    activeEmbeddable: AppState["activeEmbeddable"];
    selectionElement: AppState["selectionElement"];
    selectedGroupIds: AppState["selectedGroupIds"];
    selectedLinearElement: AppState["selectedLinearElement"];
    multiElement: AppState["multiElement"];
    newElement: AppState["newElement"];
    isBindingEnabled: AppState["isBindingEnabled"];
    isMidpointSnappingEnabled: AppState["isMidpointSnappingEnabled"];
    suggestedBinding: AppState["suggestedBinding"];
    isRotating: AppState["isRotating"];
    elementsToHighlight: AppState["elementsToHighlight"];
    // Collaborators
    collaborators: AppState["collaborators"];
    // SnapLines
    snapLines: AppState["snapLines"];
    zenModeEnabled: AppState["zenModeEnabled"];
    editingTextElement: AppState["editingTextElement"];
    // Cropping
    isCropping: AppState["isCropping"];
    croppingElementId: AppState["croppingElementId"];
    // Search matches
    searchMatches: AppState["searchMatches"];
    activeLockedId: AppState["activeLockedId"];
    // Non-used but needed in binding highlight arrow overdraw
    hoveredElementIds: AppState["hoveredElementIds"];
    frameRendering: AppState["frameRendering"];
    shouldCacheIgnoreZoom: AppState["shouldCacheIgnoreZoom"];
    exportScale: AppState["exportScale"];
    currentItemArrowType: AppState["currentItemArrowType"];
  }
>;

export type ObservedAppState = ObservedStandaloneAppState &
  ObservedElementsAppState;

export type ObservedStandaloneAppState = {
  name: AppState["name"];
  viewBackgroundColor: AppState["viewBackgroundColor"];
};

export type ObservedElementsAppState = {
  editingGroupId: AppState["editingGroupId"];
  selectedElementIds: AppState["selectedElementIds"];
  selectedGroupIds: AppState["selectedGroupIds"];
  selectedLinearElement: {
    elementId: LinearElementEditor["elementId"];
    isEditing: boolean;
  } | null;
  croppingElementId: AppState["croppingElementId"];
  lockedMultiSelections: AppState["lockedMultiSelections"];
  activeLockedId: AppState["activeLockedId"];
};

export type BoxSelectionMode = "contain" | "overlap";

export interface AppState {
  contextMenu: {
    items: ContextMenuItems;
    top: number;
    left: number;
  } | null;
  showWelcomeScreen: boolean;
  isLoading: boolean;
  errorMessage: React.ReactNode;
  activeEmbeddable: {
    element: NonDeletedExcalidrawElement;
    state: "hover" | "active";
  } | null;
  /**
   * for a newly created element
   * - set on pointer down, updated during pointer move, used on pointer up
   */
  newElement: NonDeleted<ExcalidrawNonSelectionElement> | null;
  /**
   * for a single element that's being resized
   * - set on pointer down when it's selected and the active tool is selection
   */
  resizingElement: NonDeletedExcalidrawElement | null;
  /**
   * multiElement is for multi-point linear element that's created by clicking as opposed to dragging
   * - when set and present, the editor will handle linear element creation logic accordingly
   */
  multiElement: NonDeleted<ExcalidrawLinearElement> | null;
  /**
   * decoupled from newElement, dragging selection only creates selectionElement
   * - set on pointer down, updated during pointer move
   */
  selectionElement: NonDeletedExcalidrawElement | null;
  /**
   * tracking current arrow binding editor state (takes into account
   * `bindingPreference` and keyboard modifiers (ctrl/alt)
   */
  isBindingEnabled: boolean;
  /** user box selection preference; defaults to "contain" when unset */
  boxSelectionMode: BoxSelectionMode;
  /** user arrow binding preference */
  bindingPreference: "enabled" | "disabled";
  /** user preference whether arrow snap to midpoints while binding */
  isMidpointSnappingEnabled: boolean;
  /**
   * Atlasdraw (docs/architecture/adr/0015-world-coordinates-gate.md): the
   * `screenSizedStyles` prop. The editor's own distances (binding reach, nudge,
   * snaps) are then screen pixels at every zoom.
   */
  screenSizedStyles: boolean;
  /**
   * The bindable element the UI highlights for the user when an arrow is
   * dragged or otherwise its endpoint being close to said element.
   */
  suggestedBinding: {
    element: NonDeleted<ExcalidrawBindableElement>;
    midPoint?: GlobalPoint;
  } | null;
  frameToHighlight: NonDeleted<ExcalidrawFrameLikeElement> | null;
  frameRendering: {
    enabled: boolean;
    name: boolean;
    outline: boolean;
    clip: boolean;
  };
  editingFrame: string | null;
  elementsToHighlight: NonDeleted<ExcalidrawElement>[] | null;
  /**
   * set when a new text is created or when an existing text is being edited
   */
  editingTextElement: ExcalidrawTextElement | null;
  activeTool: {
    /**
     * indicates a previous tool we should revert back to if we deselect the
     * currently active tool. At the moment applies to `eraser` and `hand` tool.
     */
    lastActiveTool: ActiveTool | null;
    locked: boolean;
    // indicates if the current tool is temporarily switched on from the selection tool
    fromSelection: boolean;
  } & ActiveTool;
  preferredSelectionTool: {
    type: "selection" | "lasso";
    initialized: boolean;
  };

  // Pen handling
  penMode: boolean;
  penDetected: boolean;

  exportBackground: boolean;
  exportEmbedScene: boolean;
  exportWithDarkMode: boolean;
  exportScale: number;
  currentItemStrokeColor: string;
  currentItemBackgroundColor: string;
  currentItemFillStyle: ExcalidrawElement["fillStyle"];
  currentItemStrokeWidth: number;
  currentItemStrokeStyle: ExcalidrawElement["strokeStyle"];
  currentItemRoughness: number;
  currentItemOpacity: number;
  currentItemFontFamily: FontFamilyValues;
  currentItemFontSize: number;
  currentItemTextAlign: TextAlign;
  currentItemStartArrowhead: Arrowhead | null;
  currentItemEndArrowhead: Arrowhead | null;
  currentHoveredFontFamily: FontFamilyValues | null;
  currentItemRoundness: StrokeRoundness;
  currentItemArrowType: "sharp" | "round" | "elbow";
  viewBackgroundColor: string;
  scrollX: number;
  scrollY: number;
  cursorButton: "up" | "down";
  scrolledOutside: boolean;
  name: string | null;
  isResizing: boolean;
  isRotating: boolean;
  zoom: Zoom;
  openMenu: "canvas" | null;
  openPopup:
    | "canvasBackground"
    | "elementBackground"
    | "elementStroke"
    | "fontFamily"
    | "compactTextProperties"
    | "compactStrokeStyles"
    | "compactOtherProperties"
    | "compactArrowProperties"
    | null;
  openSidebar: { name: SidebarName; tab?: SidebarTabName } | null;
  openDialog:
    | null
    | { name: "imageExport" | "help" | "jsonExport" }
    | { name: "commandPalette" }
    | { name: "settings" }
    | { name: "elementLinkSelector"; sourceElementId: ExcalidrawElement["id"] }
    | { name: "charts"; data: Spreadsheet; rawText: string };
  /**
   * Reflects user preference for whether the default sidebar should be docked.
   *
   * NOTE this is only a user preference and does not reflect the actual docked
   * state of the sidebar, because the host apps can override this through
   * a DefaultSidebar prop, which is not reflected back to the appState.
   */
  defaultSidebarDockedPreference: boolean;

  lastPointerDownWith: PointerType;
  selectedElementIds: Readonly<{ [id: string]: true }>;
  hoveredElementIds: Readonly<{ [id: string]: true }>;
  previousSelectedElementIds: { [id: string]: true };
  selectedElementsAreBeingDragged: boolean;
  shouldCacheIgnoreZoom: boolean;
  toast: {
    message: React.ReactNode;
    closable?: boolean;
    duration?: number;
  } | null;
  zenModeEnabled: boolean;
  theme: Theme;
  /** grid cell px size */
  gridSize: number;
  gridStep: number;
  gridModeEnabled: boolean;
  viewModeEnabled: boolean;

  /** top-most selected groups (i.e. does not include nested groups) */
  selectedGroupIds: { [groupId: string]: boolean };
  /** group being edited when you drill down to its constituent element
    (e.g. when you double-click on a group's element) */
  editingGroupId: GroupId | null;
  width: number;
  height: number;
  offsetTop: number;
  offsetLeft: number;

  fileHandle: FileSystemFileHandle | null;
  collaborators: Map<SocketId, Collaborator>;
  stats: {
    open: boolean;
    /** bitmap. Use `STATS_PANELS` bit values */
    panels: number;
  };
  showHyperlinkPopup: false | "info" | "editor";
  selectedLinearElement: LinearElementEditor | null;
  snapLines: readonly SnapLine[];
  originSnapOffset: {
    x: number;
    y: number;
  } | null;
  objectsSnapModeEnabled: boolean;
  /** the user's socket id & username who is being followed on the canvas */
  userToFollow: UserToFollow | null;
  /** the socket ids of the users following the current user */
  followedBy: Set<SocketId>;

  /** image cropping */
  isCropping: boolean;
  croppingElementId: ExcalidrawElement["id"] | null;

  /** null if no search matches found / search closed */
  searchMatches: Readonly<{
    focusedId: ExcalidrawElement["id"] | null;
    matches: readonly SearchMatch[];
  }> | null;

  /** the locked element/group that's active and shows unlock popup */
  activeLockedId: string | null;
  // when locking multiple units of elements together, we assign a temporary
  // groupId to them so we can unlock them together;
  // as elements are unlocked, we remove the groupId from the elements
  // and also remove groupId from this map
  lockedMultiSelections: { [groupId: string]: true };
  // Stores the current bind mode which is detemined at various points during
  // a drag operation (like pointer position vs bindable element) but needed
  // globally for calculating the binding strategy
  bindMode: BindMode;
}

export type SearchMatch = {
  id: string;
  focus: boolean;
  matchedLines: {
    offsetX: number;
    offsetY: number;
    width: number;
    height: number;
    showOnCanvas: boolean;
  }[];
};

/**
 * Atlasdraw addition — one searchable item contributed by the host via
 * `ExcalidrawProps["searchSources"]`. See that prop for the rationale.
 */
export type SearchSourceEntry = {
  /** Stable across renders for the same item — used as the React key. */
  id: string;
  /**
   * The text to match against and preview. Every occurrence of the query in
   * it becomes its own result, exactly as for a scene text element.
   */
  text: string;
  /**
   * Run when the user picks this result. The editor does nothing else with a
   * host result — where to scroll, what to open and what to highlight are the
   * host's to decide, because the editor cannot know what the item is.
   */
  onSelect: () => void;
};

/** Atlasdraw addition — a named group of `SearchSourceEntry`. */
export type SearchSource = {
  /** Stable per source — React key, and must not collide with another source. */
  id: string;
  /** Group heading in the results list, e.g. "Comments". */
  label: string;
  /** Optional glyph beside the heading, matching the Frames/Texts groups. */
  icon?: React.ReactNode;
  entries: readonly SearchSourceEntry[];
};

export type UIAppState = Omit<AppState, "cursorButton" | "scrollX" | "scrollY">;

export type NormalizedZoomValue = number & { _brand: "normalizedZoom" };

export type Zoom = Readonly<{
  value: NormalizedZoomValue;
}>;

export type PointerCoords = Readonly<{
  x: number;
  y: number;
}>;

export type Gesture = {
  pointers: Map<number, PointerCoords>;
  lastCenter: { x: number; y: number } | null;
  initialDistance: number | null;
  initialScale: number | null;
};

export declare class GestureEvent extends UIEvent {
  readonly rotation: number;
  readonly scale: number;
}

// libraries
// -----------------------------------------------------------------------------
/** @deprecated legacy: do not use outside of migration paths */
export type LibraryItem_v1 = readonly NonDeleted<ExcalidrawElement>[];
/** @deprecated legacy: do not use outside of migration paths */
type LibraryItems_v1 = readonly LibraryItem_v1[];

/** v2 library item */
export type LibraryItem = {
  id: string;
  status: "published" | "unpublished";
  elements: readonly NonDeleted<ExcalidrawElement>[];
  /** timestamp in epoch (ms) */
  created: number;
  name?: string;
  error?: string;
};
export type LibraryItems = readonly LibraryItem[];
export type LibraryItems_anyVersion = LibraryItems | LibraryItems_v1;

export type LibraryItemsSource =
  | ((
      currentLibraryItems: LibraryItems,
    ) => MaybePromise<LibraryItems_anyVersion | Blob>)
  | MaybePromise<LibraryItems_anyVersion | Blob>;
// -----------------------------------------------------------------------------

export type ExcalidrawInitialDataState = Merge<
  ImportedDataState,
  {
    libraryItems?: MaybePromise<Required<ImportedDataState>["libraryItems"]>;
  }
>;

export type OnUserFollowedPayload = {
  userToFollow: UserToFollow;
  action: "FOLLOW" | "UNFOLLOW";
};

export type OnExportProgress = {
  type: "progress";
  message?: React.ReactNode;
  /** 0-1 range */
  progress?: number;
};

/** Atlasdraw addition: see `ExcalidrawProps.historyHost`. */
export interface HistoryHost {
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;
  /** Called after canUndo or canRedo may have changed. */
  subscribe(listener: () => void): () => void;
}

export interface ExcalidrawProps {
  onChange?: (
    elements: readonly OrderedExcalidrawElement[],
    appState: AppState,
    files: BinaryFiles,
  ) => void;
  /**
   * note: only subscribes if the props.onIncrement is defined on initial render
   */
  onIncrement?: (event: DurableIncrement | EphemeralIncrement) => void;
  initialData?:
    | (() => MaybePromise<ExcalidrawInitialDataState | null>)
    | MaybePromise<ExcalidrawInitialDataState | null>;
  /**
   * Invoked as soon as the Excalidraw API is available
   * NOTE editor is not yet mounted, and state is not yet initialized
   */
  onExcalidrawAPI?: (api: ExcalidrawImperativeAPI | null) => void;
  /**
   * Invoked once the editor root is mounted.
   */
  onMount?: (payload: ExcalidrawMountPayload) => void;
  /**
   * Invoked when the editor root is unmounted.
   */
  onUnmount?: () => void;
  /**
   * Invoked once the initial scene is loaded.
   */
  onInitialize?: (api: ExcalidrawImperativeAPI) => void;
  isCollaborating?: boolean;
  onPointerUpdate?: (payload: {
    pointer: { x: number; y: number; tool: "pointer" | "laser" };
    button: "down" | "up";
    pointersMap: Gesture["pointers"];
  }) => void;
  onPaste?: (
    data: ClipboardData,
    event: ClipboardEvent | null,
  ) => Promise<boolean> | boolean;
  /**
   * Called when element(s) are duplicated so you can listen or modify as
   * needed.
   *
   * Called when duplicating via mouse-drag, keyboard, paste, library insert
   * etc.
   *
   * Returned elements will be used in place of the next elements
   * (you should return all elements, including deleted, and not mutate
   * the element if changes are made)
   */
  onDuplicate?: (
    nextElements: readonly ExcalidrawElement[],
    /** excludes the duplicated elements */
    prevElements: readonly ExcalidrawElement[],
  ) => ExcalidrawElement[] | void;
  renderTopLeftUI?: (
    isMobile: boolean,
    appState: UIAppState,
  ) => JSX.Element | null;
  renderTopRightUI?: (
    isMobile: boolean,
    appState: UIAppState,
  ) => JSX.Element | null;
  /**
   * Atlasdraw addition (docs/architecture/adr/0010-own-the-fork.md, fully-owned fork):
   * render custom content INSIDE the shapes toolbar Island, appended after the
   * tool buttons (see LayerUI). The atlas app mounts its geo-search control
   * here so it sits on the same toolbar as the drawing tools. Mirrors the
   * renderTopLeftUI / renderTopRightUI render-prop pattern. A phone
   * (`isMobile`) has room for one button, right after the selection tool.
   */
  renderToolbarExtras?: (
    isMobile: boolean,
    appState: UIAppState,
  ) => JSX.Element | null;
  /**
   * Atlasdraw addition: extra bodies of text the canvas search should cover,
   * beyond the scene's own text elements and frame names.
   *
   * The motivating case is anchored comments, which live in a separate Y.Doc
   * one layer up in atlas-app and are therefore unreachable from here.
   * Rather than teach the editor about comments, the host hands over plain
   * text + a callback and the editor keeps ownership of matching, previewing
   * and highlighting — so a host-supplied hit reads and counts exactly like a
   * native one.
   *
   * Pass a stable (memoized) array: `Excalidraw` is `React.memo`'d on a
   * shallow prop compare, so a fresh array every render re-renders the editor.
   */
  searchSources?: readonly SearchSource[];
  /**
   * Atlasdraw addition (docs/architecture/adr/0010-own-the-fork.md, Collar shell):
   * when set, the desktop editor chrome enters "collar mode" — the shapes
   * toolbar renders flush into this host element (a row of the app's Collar
   * frame) via a React portal instead of a floating Island. When null/undefined
   * the stock floating-island layout renders unchanged (vendored tests +
   * reference app unaffected). The mobile layout (MobileMenu) ignores collar
   * mode entirely.
   */
  collarToolbarTarget?: HTMLElement | null;
  /**
   * Atlasdraw addition (docs/architecture/adr/0010-own-the-fork.md, Collar shell):
   * host element for the main menu trigger + dropdown (typically the Collar
   * head bar). Only honored together with collar mode; when unset the menu
   * renders in its stock top-left position.
   */
  collarMenuTarget?: HTMLElement | null;
  /**
   * Atlasdraw addition (docs/architecture/adr/0010-own-the-fork.md, Collar shell):
   * when `true`, `DefaultSidebar` renders **without** its own tab-trigger row.
   * Opt-in, exactly like `collarToolbarTarget`/`collarMenuTarget` — default
   * (`false`/unset) leaves the stock trigger row and every vendored test
   * untouched.
   *
   * For hosts that drive the sidebar from their own persistent rail (see
   * {@link ExcalidrawImperativeAPI.getSidebarTabs}). Two rails onto one
   * surface is what produced the tab-header overlap glitch: the row is laid
   * out `repeat(auto-fit, minmax(0, 1fr))` inside a fixed 302px sidebar, so
   * every registered tab makes the labels clip harder.
   *
   * **Suppresses the whole row, deliberately** — including triggers the host
   * tunnels in via `DefaultSidebar.TabTriggers`. The row is one `role="tablist"`
   * and a host that opts in is declaring it owns the trigger surface entirely;
   * keeping the tablist alive just to host injected children would leave an
   * empty `role="tablist"` in the header in the (normal) case where nothing is
   * injected. Setting this *and* rendering `DefaultSidebar.TabTriggers` is a
   * contradiction, and the injected triggers will not render. Use
   * {@link ExcalidrawImperativeAPI.registerSidebarTab} +
   * {@link ExcalidrawImperativeAPI.getSidebarTabs} to put a tab on the host
   * rail instead.
   *
   * The header's dock + close buttons are unaffected. Tab *panels* are
   * unaffected too, except that they are given an explicit `aria-label` from
   * the tab's label — `RadixTabs.Content`'s `aria-labelledby` would otherwise
   * point at a trigger that no longer exists.
   */
  hideDefaultSidebarTabTriggers?: boolean;
  /**
   * Atlasdraw addition (docs/architecture/adr/0010-own-the-fork.md, Collar shell):
   * width of the right sidebar in px, clamped to `[RIGHT_SIDEBAR_MIN_WIDTH,
   * RIGHT_SIDEBAR_MAX_WIDTH]` by {@link clampRightSidebarWidth}. Unset ⇒
   * upstream's 302px, so vendored tests and the reference app are unaffected.
   *
   * The editor only *publishes* the value, as the `--right-sidebar-width`
   * custom property on the editor container. `Sidebar.scss`, the
   * `.layer-ui__wrapper` narrowing in `LayerUI` and the collar legend's offset
   * all already read it, so a host that owns a resize handle (and the
   * persistence for it) can drive the whole cascade from here. The editor
   * deliberately holds no width state of its own — one owner, no two-way sync.
   */
  rightSidebarWidth?: number;
  /**
   * Atlasdraw addition (docs/architecture/adr/0010-own-the-fork.md, Collar shell):
   * notifies the host when the right sidebar's *layout* changes, so the host
   * can reflow its own surfaces (in atlasdraw: narrow the MapLibre plate
   * instead of letting the panel cover it, and place the resize handle at the
   * panel's left edge).
   *
   * - `open` — a sidebar is open (docked or floating). Same `appState`
   *   expression the editor uses for its own narrowing, so it is "whatever
   *   sidebar owns the right edge", not specifically `DEFAULT_SIDEBAR`.
   * - `shrunk` — the editor has narrowed `.layer-ui__wrapper` out from under
   *   the sidebar, i.e. the sidebar occupies a reserved column rather than
   *   floating over the canvas. True only when open **and** docked **and**
   *   `editorInterface.canFitSidebar`.
   * - `collar` — the collar-mode sidebar treatment is in force, i.e. the box is
   *   exactly `--right-sidebar-width` wide (Sidebar.scss) rather than upstream's
   *   `width - space-factor * 2`. Hosts that place chrome AT the panel's edge
   *   need this: off collar mode (no toolbar target, or a phone) the edge is 8px
   *   further right than the width says, so atlasdraw's resize handle would
   *   float over the map instead of straddling the panel.
   *
   * `collar` is the phone gate as well as the treatment gate. It comes from
   * `isCollarMode()` in `collar.ts` — the same call that publishes
   * `.excalidraw--collar` from App.tsx, so the class and this field cannot
   * disagree, and a host never has to re-derive either.
   *
   * `shrunk` is read from the same expression that drives the wrapper's own
   * width and the collar legend's offset — deliberately, because computing
   * that condition twice is exactly what once double-offset the legend by
   * ~604px (see `LayerUI.collarLegend.test.tsx`). A host reflow derived from
   * an independent guess would be the third copy.
   *
   * Fired from an effect, so it is safe to `setState` in.
   */
  onSidebarLayoutChange?: (layout: {
    open: boolean;
    shrunk: boolean;
    collar: boolean;
  }) => void;
  /**
   * Atlasdraw addition: the host owns undo. The undo and redo keys and
   * buttons call the host, and the buttons are enabled by it. The host runs
   * the drawing's own entries through `api.history.undo()` / `redo()` when
   * they are the newest. The atlas app keeps one history over its document
   * and this drawing (apps/atlas-app/src/session/history.ts).
   */
  historyHost?: HistoryHost;
  /**
   * Atlasdraw addition (docs/architecture/adr/0015-world-coordinates-gate.md).
   * The scene is a world map at a fixed reference zoom, so one scene unit can
   * be far less than one pixel. When true, the stroke width and font size the
   * user picks are screen pixels: a new element, and a picker change, store
   * them divided by the zoom value, and the pickers show an element's sizes
   * times the zoom value.
   */
  screenSizedStyles?: boolean;
  /**
   * Atlasdraw addition (docs/architecture/adr/0015-world-coordinates-gate.md).
   * The one creation seam. Every path that puts a new element in the scene
   * calls it with how the element came in (`NewElementHow`: draw, text,
   * insert-image, duplicate, paste, library, import) and the zoom, and puts
   * in what it returns. Without it the elements go in as they are, as
   * upstream's do. The atlas app passes `atlasStampNewElements`
   * (element/src/atlasStamp.ts): the scene unit, and foreign content at its
   * screen size.
   */
  stampNewElements?: StampNewElements;
  /**
   * Atlasdraw addition. True while the host shows the canvases turned (a CSS
   * rotation that Excalidraw's screen-to-scene math does not know). A paste,
   * which lands at the cursor, and an arrow-key nudge, which moves along the
   * scene's axes, then do nothing. The host gates the pointer itself.
   */
  placementBlocked?: boolean;
  /**
   * Atlasdraw addition (docs/architecture/adr/0015-world-coordinates-gate.md).
   * False turns off flowchart creation with Ctrl/Cmd+Arrow: its gaps are fixed
   * scene units and its arrow has no style unit, so on a world map the new node
   * lands on the shape and the arrow has no head. The key then moves the
   * selection like an arrow key. Default true.
   */
  flowchart?: boolean;
  /**
   * Atlasdraw addition (docs/architecture/adr/0010-own-the-fork.md). False takes the
   * upstream toggles (grid, object and midpoint snapping, arrow binding, zen,
   * view mode, stats) out of the canvas right-click menu. A host whose canvas
   * is a map keeps the ones that work there as registered items
   * (`registerContextMenuItem` with `contexts: ["canvas"]`). Their keys stay.
   * Default true.
   */
  canvasMenuToggles?: boolean;
  /**
   * Atlasdraw addition (docs/architecture/adr/0015-world-coordinates-gate.md).
   * Called before a zoom action (zoom in, out, reset, fit) changes the
   * viewport. Return true when the host moved its own camera instead; the
   * action then does nothing. The atlas app's map owns the camera, and
   * Excalidraw's zoom steps and clamp do not fit a map zoom.
   */
  onZoomAction?: (action: ZoomAction) => boolean;
  /**
   * Atlasdraw addition (docs/architecture/adr/0015-world-coordinates-gate.md).
   * With it, a press of the selection tool on empty canvas is the host's to
   * pan with: the editor calls this and draws no selection box. Shift+drag
   * (and Ctrl/Cmd+drag) still draws one, and a press that does not move is
   * still a click that clears the selection. The atlas app hands the press to
   * the map. Phones then start with the selection tool, not the lasso.
   */
  onEmptyCanvasPress?: (press: PointerEvent) => void;
  langCode?: Language["code"];
  viewModeEnabled?: boolean;
  zenModeEnabled?: boolean;
  gridModeEnabled?: boolean;
  objectsSnapModeEnabled?: boolean;
  libraryReturnUrl?: string;
  theme?: Theme;
  // @TODO come with better API before v0.18.0
  name?: string;
  renderCustomStats?: (
    elements: readonly NonDeletedExcalidrawElement[],
    appState: UIAppState,
  ) => JSX.Element;
  UIOptions?: Partial<UIOptions>;
  detectScroll?: boolean;
  handleKeyboardGlobally?: boolean;
  onLibraryChange?: (libraryItems: LibraryItems) => void | Promise<any>;
  autoFocus?: boolean;
  generateIdForFile?: (file: File) => string | Promise<string>;
  generateLinkForSelection?: (id: string, type: "element" | "group") => string;
  onLinkOpen?: (
    element: NonDeletedExcalidrawElement,
    event: CustomEvent<{
      nativeEvent: MouseEvent | React.PointerEvent<HTMLCanvasElement>;
    }>,
  ) => void;
  onPointerDown?: (
    activeTool: AppState["activeTool"],
    pointerDownState: PointerDownState,
  ) => void;
  onPointerUp?: (
    activeTool: AppState["activeTool"],
    pointerDownState: PointerDownState,
  ) => void;
  onScrollChange?: (scrollX: number, scrollY: number, zoom: Zoom) => void;
  onUserFollow?: (payload: OnUserFollowedPayload) => void;
  children?: React.ReactNode;
  /**
   * Atlasdraw addition. A scene file dropped on the editor: an
   * `.excalidraw` file, or a PNG or SVG that carries a scene. The editor
   * never loads one into the open drawing; it hands the file here, and the
   * host opens it on its own terms (the atlas app: as a new map in world
   * coordinates, after asking about unsaved work). Without it, nothing
   * happens.
   *
   * Upstream's `validateEmbeddable` and `renderEmbeddable` are gone: the
   * editor renders no `iframe` or `embeddable` element as live HTML.
   */
  onSceneFileDrop?: (file: File) => void;
  showDeprecatedFonts?: boolean;
  renderScrollbars?: boolean;
  /**
   * Called before exporting to a file.
   *
   * Allows the host app to intercept and delay saving until async operations
   * (e.g., images are loaded) complete.
   *
   * If Promise/AsyncGenerator is returned, a progress toast will be shown
   * until the operation completes. Generator can yield progress updates.
   */
  onExport?: (
    /** type of export. Currently we only call for JSON exports or
     * JSON-embedded PNG (which is also identified as `json` type here)*/
    type: "json",
    data: {
      elements: readonly ExcalidrawElement[];
      appState: AppState;
      files: BinaryFiles;
    },
    options: {
      /** signal that gets aborted if user cancels the export (e.g. closes
       * the native file picker dialog). In that case, you can either
       * return immediately, or throw AbortError.
       */
      signal: AbortSignal;
    },
  ) => MaybePromise<void> | AsyncGenerator<OnExportProgress, void>;
}

export type SceneData = {
  elements?: ImportedDataState["elements"];
  appState?: ImportedDataState["appState"];
  collaborators?: Map<SocketId, Collaborator>;
  captureUpdate?: CaptureUpdateActionType;
};

export type ExportOpts = {
  saveFileToDisk?: boolean;
  onExportToBackend?: (
    exportedElements: readonly NonDeletedExcalidrawElement[],
    appState: UIAppState,
    files: BinaryFiles,
  ) => void;
  renderCustomUI?: (
    exportedElements: readonly NonDeletedExcalidrawElement[],
    appState: UIAppState,
    files: BinaryFiles,
    canvas: HTMLCanvasElement,
  ) => JSX.Element;
};

// NOTE at the moment, if action name corresponds to canvasAction prop, its
// truthiness value will determine whether the action is rendered or not
// (see manager renderAction). We also override canvasAction values in
// Excalidraw package index.tsx.
export type CanvasActions = Partial<{
  changeViewBackgroundColor: boolean;
  clearCanvas: boolean;
  export: false | ExportOpts;
  loadScene: boolean;
  saveToActiveFile: boolean;
  toggleTheme: boolean | null;
  saveAsImage: boolean;
  /** The help dialog: the `?` key and the help buttons. */
  toggleShortcuts: boolean;
}>;

export type UIOptions = Partial<{
  dockedSidebarBreakpoint: number;
  canvasActions: CanvasActions;
  tools: {
    image: boolean;
  };
  /**
   * Optionally control the editor form factor and desktop UI mode from the host app.
   * If not provided, we will take care of it internally.
   */
  getFormFactor?: (
    editorWidth: number,
    editorHeight: number,
  ) => EditorInterface["formFactor"];
  /** @deprecated does nothing. Will be removed in 0.15 */
  welcomeScreen?: boolean;
}>;

export type AppProps = Merge<
  ExcalidrawProps,
  {
    UIOptions: Merge<
      UIOptions,
      {
        canvasActions: Required<CanvasActions> & { export: ExportOpts };
      }
    >;
    detectScroll: boolean;
    handleKeyboardGlobally: boolean;
    isCollaborating: boolean;
    children?: React.ReactNode;
  }
>;

/** A subset of App class properties that we need to use elsewhere
 * in the app, eg Manager. Factored out into a separate type to keep DRY. */
/** A zoom action, as `onZoomAction` receives it. */
export type ZoomAction =
  | { type: "zoomIn" }
  | { type: "zoomOut" }
  | { type: "resetZoom" }
  | {
      type: "zoomToFit";
      elements: readonly ExcalidrawElement[];
      /** False when the fit may zoom past 100% (fit-to-selection). */
      inViewport: boolean;
    };

export type AppClassProperties = {
  props: AppProps;
  state: AppState;
  api: App["api"];
  sessionExportThemeOverride: App["sessionExportThemeOverride"];
  interactiveCanvas: HTMLCanvasElement | null;
  /** static canvas */
  canvas: HTMLCanvasElement;
  focusContainer(): void;
  library: Library;
  imageCache: Map<
    FileId,
    {
      image: HTMLImageElement | Promise<HTMLImageElement>;
      mimeType: ValueOf<typeof IMAGE_MIME_TYPES>;
    }
  >;
  files: BinaryFiles;
  editorInterface: App["editorInterface"];
  scene: App["scene"];
  syncActionResult: App["syncActionResult"];
  fonts: App["fonts"];
  pasteFromClipboard: App["pasteFromClipboard"];
  id: App["id"];
  onInsertElements: App["onInsertElements"];
  stampNewElements: App["stampNewElements"];
  onExportImage: App["onExportImage"];
  lastViewportPosition: App["lastViewportPosition"];
  scrollToContent: App["scrollToContent"];
  addFiles: App["addFiles"];
  addElementsFromPasteOrLibrary: App["addElementsFromPasteOrLibrary"];
  togglePenMode: App["togglePenMode"];
  toggleLock: App["toggleLock"];
  setActiveTool: App["setActiveTool"];
  setOpenDialog: App["setOpenDialog"];
  getName: App["getName"];
  dismissLinearEditor: App["dismissLinearEditor"];
  flowChartCreator: App["flowChartCreator"];
  getEffectiveGridSize: App["getEffectiveGridSize"];
  getEditorUIOffsets: App["getEditorUIOffsets"];
  visibleElements: App["visibleElements"];
  excalidrawContainerValue: App["excalidrawContainerValue"];

  onPointerUpEmitter: App["onPointerUpEmitter"];
  updateEditorAtom: App["updateEditorAtom"];
  onPointerDownEmitter: App["onPointerDownEmitter"];
  onEvent: App["onEvent"];
  onStateChange: App["onStateChange"];

  lastPointerMoveCoords: App["lastPointerMoveCoords"];
  bindModeHandler: App["bindModeHandler"];

  setAppState: App["setAppState"];
};

export type PointerDownState = Readonly<{
  // The first position at which pointerDown happened
  origin: Readonly<{ x: number; y: number }>;
  // Same as "origin" but snapped to the grid, if grid is on
  originInGrid: Readonly<{ x: number; y: number }>;
  // Scrollbar checks
  scrollbars: ReturnType<typeof isOverScrollBars>;
  // The previous pointer position
  lastCoords: { x: number; y: number };
  // original element frozen snapshots so we can access the original
  // element attribute values at time of pointerdown
  originalElements: Map<string, NonDeleted<ExcalidrawElement>>;
  resize: {
    // Handle when resizing, might change during the pointer interaction
    handleType: MaybeTransformHandleType;
    // This is determined on the initial pointer down event
    isResizing: boolean;
    // This is determined on the initial pointer down event
    offset: { x: number; y: number };
    // This is determined on the initial pointer down event
    arrowDirection: "origin" | "end";
    // This is a center point of selected elements determined on the initial pointer down event (for rotation only)
    center: { x: number; y: number };
  };
  hit: {
    // The element the pointer is "hitting", is determined on the initial
    // pointer down event
    element: NonDeleted<ExcalidrawElement> | null;
    // The elements the pointer is "hitting", is determined on the initial
    // pointer down event
    allHitElements: NonDeleted<ExcalidrawElement>[];
    // This is determined on the initial pointer down event
    wasAddedToSelection: boolean;
    // Whether selected element(s) were duplicated, might change during the
    // pointer interaction
    hasBeenDuplicated: boolean;
    // Whether the pointer is hitting the common bounding box of selected
    // elements, which is useful for discriminating between selecitng
    // the entire selection vs a specific element
    hasHitCommonBoundingBoxOfSelectedElements: boolean;
  };
  // This is determined on the initial pointer down event to
  // set various interaction modalities
  withCmdOrCtrl: boolean;
  drag: {
    // Might change during the pointer interaction
    hasOccurred: boolean;
    // Might change during the pointer interaction
    offset: { x: number; y: number } | null;
    // by default same as PointerDownState.origin. On alt-duplication, reset
    // to current pointer position at time of duplication.
    origin: { x: number; y: number };
    // explicit flag for specific scenarios such as:
    // - after lasso selection until the next pointer down
    blockDragging: boolean;
  };
  // We need to have these in the state so that we can unsubscribe them
  eventListeners: {
    // It's defined on the initial pointer down event
    onMove: null | ReturnType<typeof throttleRAF>;
    // It's defined on the initial pointer down event
    onUp: null | ((event: PointerEvent) => void);
    // It's defined on the initial pointer down event
    onKeyDown: null | ((event: KeyboardEvent) => void);
    // It's defined on the initial pointer down event
    onKeyUp: null | ((event: KeyboardEvent) => void);
  };
  boxSelection: {
    // If the box selection tool is activated on pointer down
    hasOccurred: boolean;
  };
}>;

export type UnsubscribeCallback = () => void;

export type ExcalidrawMountPayload = {
  excalidrawAPI: ExcalidrawImperativeAPI;
  /*
   *Excalidraw container.
   * should never be null, but just to be safe
   */
  container: HTMLDivElement | null;
};

export type ExcalidrawImperativeAPIEventMap = {
  "editor:mount": [payload: ExcalidrawMountPayload];
  "editor:initialize": [api: ExcalidrawImperativeAPI];
  "editor:unmount": [];
};

/** The right-click menus a host item can be in: on no shape, or on shapes. */
export type ProjectContextMenuContext = "canvas" | "element";

/** Where the right-click menu opened, in viewport pixels. */
export type ContextMenuPoint = { clientX: number; clientY: number };

/**
 * Atlasdraw fork extension — host-app-defined item spliced into the
 * right-click context menus (App.tsx `getContextMenuItems`).
 *
 * Not an Excalidraw `Action`: project items skip the action registry
 * (no keyboard / command-palette surface) and run their `perform`
 * synchronously on click. Returned `ActionResult`-shaped object flows
 * through Excalidraw's standard `syncActionResult` updater.
 *
 * Multiple registrations with the same `name` are deduped (last-write
 * wins); the unregister function only removes the specific item it
 * created (referential equality).
 */
export type ProjectContextMenuItem = {
  /** Unique id within the project. Also used as DOM `data-testid`. */
  name: string;
  /** Visible label. */
  label: string;
  /** The menus that list the item. Without it: the element menu only. */
  contexts?: readonly ProjectContextMenuContext[];
  /** When false, the item is hidden for the current selection. */
  predicate: (
    elements: readonly ExcalidrawElement[],
    appState: Readonly<AppState>,
    at: ContextMenuPoint,
  ) => boolean;
  /**
   * Click handler. Return an `ActionResult`-shaped object to mutate
   * scene/appState/files via Excalidraw's standard updater path; return
   * `false` (or `undefined`) to no-op.
   */
  perform: (
    elements: readonly ExcalidrawElement[],
    appState: Readonly<AppState>,
    at: ContextMenuPoint,
  ) =>
    | {
        elements?: readonly ExcalidrawElement[] | null;
        appState?: Partial<AppState> | null;
        captureUpdate: CaptureUpdateActionType;
      }
    | false
    | void;
  /** A toggle: true draws a check mark beside the label. */
  checked?: (appState: Readonly<AppState>) => boolean;
  /** Optional leading icon. */
  icon?: React.ReactNode;
};

/**
 * Atlasdraw fork extension — host-app-defined tab spliced into
 * Excalidraw's `DefaultSidebar` (the sidebar that hosts the Library
 * and canvas Search tabs). Lets host apps share the existing
 * SidebarTrigger button + dockable shell instead of mounting a
 * parallel sidebar that competes for the same screen space.
 *
 * Tabs are addressable by `name` for `excalidrawAPI.toggleSidebar(
 *   { name: DEFAULT_SIDEBAR.name, tab: <name> })`.
 *
 * Multiple registrations with the same `name` are deduped (last-write
 * wins); the unregister function only removes the specific item it
 * created (referential equality).
 */
export type ProjectSidebarTab = {
  /** Unique id within the project. Also used as the SidebarTab's `tab`
   *  value (the addressable handle for `toggleSidebar({tab})`). */
  name: string;
  /** Visible trigger label (rendered inside the tab-trigger button
   *  next to the optional icon). */
  label: string;
  /** Tab body. Rendered inside the existing DefaultSidebar shell, so
   *  no `<Sidebar>` / `<Sidebar.Tab>` wrapper is needed (this content
   *  becomes the body of a `<Sidebar.Tab>` automatically). */
  content: React.ReactNode;
  /** Optional leading icon for the tab trigger. */
  icon?: React.ReactNode;
};

/**
 * Atlasdraw fork addition — a read-only description of one tab of
 * `DefaultSidebar`, as surfaced to the host app by
 * {@link ExcalidrawImperativeAPI.getSidebarTabs}.
 *
 * Covers Excalidraw's own tabs (`search`, `library`) as well as tabs the
 * host registered via `registerSidebarTab`, in the same order
 * `DefaultSidebar` renders its triggers. This exists so a host-app trigger
 * rail rendered *outside* the editor's React tree (where the
 * `ProjectSidebarTabsContext` is unreachable) can mirror the real tab list
 * instead of hardcoding one that silently drifts.
 */
export type SidebarTabDescriptor = {
  /** `tab` value for `toggleSidebar({ name: DEFAULT_SIDEBAR.name, tab })`. */
  name: string;
  /** Human label. Doubles as the accessible name for an icon-only trigger. */
  label: string;
  /** Trigger icon, if the tab has one. Stock tabs always do. */
  icon?: React.ReactNode;
  /**
   * `true` for Excalidraw's own hardcoded tabs, `false` for tabs the host
   * registered. Hosts that want to present the two groups differently (or
   * omit stock tabs) can filter on this rather than string-matching names.
   */
  stock: boolean;
};

export interface ExcalidrawImperativeAPI {
  /** Whether the editor has been unmounted and the API is no longer usable. */
  isDestroyed: boolean;
  updateScene: InstanceType<typeof App>["updateScene"];
  applyDeltas: InstanceType<typeof App>["applyDeltas"];
  mutateElement: InstanceType<typeof App>["mutateElement"];
  updateLibrary: InstanceType<typeof Library>["updateLibrary"];
  resetScene: InstanceType<typeof App>["resetScene"];
  getSceneElementsIncludingDeleted: InstanceType<
    typeof App
  >["getSceneElementsIncludingDeleted"];
  getSceneElementsMapIncludingDeleted: InstanceType<
    typeof App
  >["getSceneElementsMapIncludingDeleted"];
  history: {
    clear: InstanceType<typeof App>["resetHistory"];
    /**
     * Atlasdraw addition: undo or redo the drawing's own newest entry, as
     * its key would without a `historyHost`. Nothing happens while a shape
     * is being drawn or dragged.
     */
    undo: () => void;
    redo: () => void;
    /** Atlasdraw addition: how many entries each stack holds. */
    depth: () => { undo: number; redo: number };
    /** Atlasdraw addition: drop the redo entries, keep the undo entries. */
    clearRedo: () => void;
    /** Atlasdraw addition: hear every change to the stacks. */
    subscribe: (
      listener: (change: HistoryChange) => void,
    ) => UnsubscribeCallback;
  };
  getSceneElements: InstanceType<typeof App>["getSceneElements"];
  getAppState: () => InstanceType<typeof App>["state"];
  getFiles: () => InstanceType<typeof App>["files"];
  getName: InstanceType<typeof App>["getName"];
  scrollToContent: InstanceType<typeof App>["scrollToContent"];
  registerAction: (action: Action) => void;
  /**
   * Atlasdraw fork extension — register a project-defined item that
   * appears at the end of the right-click menus its `contexts` name
   * (default: the element menu), gated by the supplied `predicate`.
   * Returns an unregister function.
   *
   * Item shape: see {@link ProjectContextMenuItem}. Items are appended
   * after Excalidraw's own items, behind a separator. Not surfaced in
   * viewMode.
   */
  registerContextMenuItem: (item: ProjectContextMenuItem) => () => void;
  /**
   * Atlasdraw fork extension — register a project-defined tab inside
   * Excalidraw's `DefaultSidebar` (the sidebar hosting Library and
   * canvas Search). The tab shares DefaultSidebar's trigger button and
   * dockable shell, so host apps avoid mounting a parallel sidebar
   * that competes for the same screen surface. Returns an unregister
   * function.
   *
   * Activate the tab from outside: `toggleSidebar({ name:
   *   DEFAULT_SIDEBAR.name, tab: <ProjectSidebarTab.name> })`.
   *
   * Item shape: see {@link ProjectSidebarTab}. Registrations are
   * deduped by `name` (last-write wins) so a re-running effect
   * doesn't multiply tabs.
   *
   * Names reserved by `DefaultSidebar`'s own tabs (`search`, `library`) are
   * rejected with a console warning and a no-op unregister — registering one
   * would render a second trigger and a second panel for the same Radix tab
   * value (duplicate React keys, ambiguous panel) rather than override it.
   */
  registerSidebarTab: (tab: ProjectSidebarTab) => () => void;
  /**
   * Atlasdraw fork extension — the full `DefaultSidebar` tab list (stock
   * `search` + `library` first, then host registrations in registration
   * order), in the same order the sidebar renders its triggers.
   *
   * The returned array reference is stable until the registration list
   * mutates, so it is safe to use directly as a `useSyncExternalStore`
   * snapshot together with {@link onSidebarTabsChange}.
   *
   * Motivation: `useProjectSidebarTabs` is React-context-backed and only
   * reachable from inside the editor tree. A host app rendering its own
   * trigger rail in its own shell (see `collarToolbarTarget`) needs the same
   * list without that context — otherwise it has to hardcode one, which
   * drifts the moment anyone calls `registerSidebarTab`.
   */
  getSidebarTabs: () => readonly SidebarTabDescriptor[];
  /**
   * Atlasdraw fork extension — subscribe to `DefaultSidebar` tab-list
   * changes (register / unregister). Returns an unsubscribe function.
   * Pairs with {@link getSidebarTabs}.
   */
  onSidebarTabsChange: (cb: () => void) => () => void;
  refresh: InstanceType<typeof App>["refresh"];
  setToast: InstanceType<typeof App>["setToast"];
  addFiles: (data: BinaryFileData[]) => void;
  id: string;
  setActiveTool: InstanceType<typeof App>["setActiveTool"];
  setCursor: InstanceType<typeof App>["setCursor"];
  resetCursor: InstanceType<typeof App>["resetCursor"];
  toggleSidebar: InstanceType<typeof App>["toggleSidebar"];
  getEditorInterface: () => EditorInterface;
  /**
   * Disables rendering of frames (including element clipping), but currently
   * the frames are still interactive in edit mode. As such, this API should be
   * used in conjunction with view mode (props.viewModeEnabled).
   */
  updateFrameRendering: InstanceType<typeof App>["updateFrameRendering"];
  onChange: (
    callback: (
      elements: readonly ExcalidrawElement[],
      appState: AppState,
      files: BinaryFiles,
    ) => void,
  ) => UnsubscribeCallback;
  onIncrement: (
    callback: (event: DurableIncrement | EphemeralIncrement) => void,
  ) => UnsubscribeCallback;
  onPointerDown: (
    callback: (
      activeTool: AppState["activeTool"],
      pointerDownState: PointerDownState,
      event: React.PointerEvent<HTMLElement>,
    ) => void,
  ) => UnsubscribeCallback;
  onPointerUp: (
    callback: (
      activeTool: AppState["activeTool"],
      pointerDownState: PointerDownState,
      event: PointerEvent,
    ) => void,
  ) => UnsubscribeCallback;
  onScrollChange: (
    callback: (scrollX: number, scrollY: number, zoom: Zoom) => void,
  ) => UnsubscribeCallback;
  onUserFollow: (
    callback: (payload: OnUserFollowedPayload) => void,
  ) => UnsubscribeCallback;
  onStateChange: InstanceType<typeof App>["onStateChange"];
  onEvent: InstanceType<typeof App>["onEvent"];
}

export type FrameNameBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
};

export type FrameNameBoundsCache = {
  get: (
    frameElement: ExcalidrawFrameLikeElement | ExcalidrawMagicFrameElement,
  ) => FrameNameBounds | null;
  _cache: Map<
    string,
    FrameNameBounds & {
      zoom: AppState["zoom"]["value"];
      versionNonce: ExcalidrawFrameLikeElement["versionNonce"];
    }
  >;
};

export type KeyboardModifiersObject = {
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
};

export type Primitive =
  | number
  | string
  | boolean
  | bigint
  | symbol
  | null
  | undefined;

export type JSONValue = string | number | boolean | null | object;

export type EmbedsValidationStatus = Map<
  ExcalidrawIframeLikeElement["id"],
  boolean
>;

export type ElementsPendingErasure = Set<ExcalidrawElement["id"]>;

export type PendingExcalidrawElements = ExcalidrawElement[];

/** Runtime gridSize value. Null indicates disabled grid. */
export type NullableGridSize =
  | (AppState["gridSize"] & MakeBrand<"NullableGridSize">)
  | null;

export type Offsets = Partial<{
  top: number;
  right: number;
  bottom: number;
  left: number;
}>;
