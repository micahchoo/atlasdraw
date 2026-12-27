// SPDX-License-Identifier: AGPL-3.0-only
// LayerPanel.
//
// Annotation rows are computed from the Excalidraw scene (state/annotations.ts)
// and their commands write the element. Data and raster rows are the open
// document's layers (state/document.ts) and their commands are document
// commands. Renders the panel BODY only — no Sidebar wrapper. The
// parent surface (DefaultSidebar via the atlasdraw fork's
// `excalidrawAPI.registerSidebarTab` API) provides the dockable shell,
// trigger button, and tab routing. MapEditor registers this component
// as the "layers" tab. Do not render a `<Sidebar name="layers">` here: a
// parallel sidebar has no trigger button and competes with DefaultSidebar
// for the same screen surface.
//
// A data layer is a CARD that expands in place. Three things follow from
// that, each with a reason:
//
//   * One card open at a time (accordion). A vertical column is zero-sum;
//     letting every card stay open is the QGIS legend explosion.
//   * The filter field appears at >= FILTER_THRESHOLD data layers, not
//     before. QGIS force-collapses at >= 10 nodes and ArcGIS Online reveals
//     layer search at >= 10 — two products picked the same number
//     independently, which is about as strong as UI precedent gets.
//   * The style is StylePanel, inline in the card, in normal flow (see
//     StylePanel.tsx's header): a floating dialog is clipped by this
//     panel's own overflow.
//
// Annotation rows are NOT data layers: no style, no FeatureCollection, no
// attributes. They keep a plain row rather than a card with four empty
// sections.
//
// Conventions: .claude/skills/atlasdraw-ui-conventions/SKILL.md

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { BASEMAPS, getBasemap } from "@atlasdraw/basemap";

import { usePersistence, useSession, useView } from "../session/SessionContext";
import { currentDocument, dispatch, useDocument } from "../state/document";
import { useSceneStore } from "../state/scene";
import {
  deleteAnnotation,
  moveAnnotation,
  renameAnnotation,
  setAnnotationVisible,
  useAnnotationRows,
} from "../state/annotations";
import {
  fitMapToBox,
  fitMapToContent,
  fitMapToLayer,
} from "../lib/fitMapToContent";
import { useOverlayOutcome } from "../hooks/useMapOverlays";
import { READ_ONLY_REASON } from "../state/persistenceState";

import styles from "../styles/LayerPanel.module.css";

import {
  dataLayerFile,
  exportChoices,
  type DataExportFormat,
} from "../lib/dataLayerExport";

import { downloadBlob } from "../lib/download";
import { shownFeatures } from "../lib/layerStyle";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  DotsIcon,
  EyeClosedIcon,
  EyeIcon,
  FilterIcon,
  GripIcon,
} from "../lib/icons";

import { useAnnounce } from "./AriaAnnouncer";
import { Button } from "./Button";
import { StylePanel } from "./StylePanel";
import { AddTileLayerForm } from "./AddTileLayerForm";

import type {
  DataLayerEntry,
  OverlayEntry,
  RasterLayerEntry,
  TileLayerEntry,
} from "../state/document";
import type { AnnotationRow } from "../state/annotations";
import type { Feature, FeatureCollection } from "geojson";

/**
 * Data-layer count at which the filter field appears. QGIS force-collapses its
 * legend at >= 10 nodes; ArcGIS Online only surfaces layer search at >= 10.
 * Showing it earlier spends a row of a 294px panel on a control that would
 * never beat scanning three labels.
 */
const FILTER_THRESHOLD = 10;

/** Attribute-preview size: rows sampled, and columns that fit the panel width. */
const ATTR_PREVIEW_ROWS = 3;
const ATTR_PREVIEW_COLS = 4;

/** Between a row's menu and the edge of the window, in px. */
const MENU_MARGIN = 8;

function joinClass(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(" ");
}

// ---------------------------------------------------------------------------
// Provenance + attribute helpers (pure — no store, no DOM)
// ---------------------------------------------------------------------------

/**
 * Property keys to show in the attribute preview, capped at ATTR_PREVIEW_COLS.
 * Unions the keys across the sampled rows rather than trusting feature 0 —
 * GeoJSON does not require a uniform property set, and a sparse first feature
 * would otherwise render an empty table over a perfectly good layer.
 */
function previewColumns(features: FeatureCollection["features"]): string[] {
  const keys: string[] = [];
  for (const f of features) {
    for (const k of Object.keys(f.properties ?? {})) {
      if (!keys.includes(k)) {
        keys.push(k);
      }
    }
  }
  return keys.slice(0, ATTR_PREVIEW_COLS);
}

/** Render a property value compactly; objects/arrays collapse to JSON. */
function formatCell(value: unknown): string {
  if (value === null || value === undefined) {
    return "—";
  }
  if (typeof value === "object") {
    return JSON.stringify(value);
  }
  return String(value);
}

// ---------------------------------------------------------------------------
// Row / card infrastructure
// ---------------------------------------------------------------------------

type Mutators = {
  setVisibility: (id: string, visible: boolean) => void;
  /** `newOrder` is the target index within the row's own section (= its kind). */
  reorder: (id: string, newOrder: number) => void;
};

/** The per-layer actions of the ⋯ menu and the expanded card. */
type LayerActions = {
  rename: (id: string, label: string) => void;
  remove: (id: string) => void;
  zoomTo: (id: string) => void;
  /** Save a data layer as a file. Other kinds have no vector data. */
  exportData: (id: string, format: DataExportFormat) => void;
  /** Open a data layer's attribute table. */
  showTable: (id: string) => void;
};

/** A row in any section: a document layer, or an annotation from the scene. */
type PanelEntry = OverlayEntry | AnnotationRow;

/**
 * Whether a row's ⋯ menu is open. The row holds it, so the row's two other
 * triggers (a right-click, and the context-menu keys) open the one menu.
 */
const RowMenu = createContext<{
  open: boolean;
  setOpen: (open: boolean) => void;
}>({ open: false, setOpen: () => {} });

/** A text field keeps the browser's own menu, for cut, copy and paste. */
function isTextField(target: EventTarget): boolean {
  return (
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement &&
      !["button", "checkbox", "color", "radio", "range"].includes(target.type))
  );
}

interface LayerRowProps {
  entry: PanelEntry;
  mutators: Mutators;
  allIds: string[];
}

/**
 * Wraps a layer row with HTML5 drag-and-drop reorder support.
 *
 * `draggable` sits on the grip and nowhere else. The browser looks *up* the
 * tree for a draggable ancestor when a press starts, so a draggable row makes
 * every control inside the card a drag source too: the row expands into a
 * card, and reaching for the colour input or sweeping across the rename box
 * would begin a layer reorder with the whole expanded card as the drag image.
 * One drag source, and it is the thing that looks like one.
 *
 * Drop target stays the row — you aim at a row, not at its grip. Dropping above
 * the midpoint sends the dragged item before the target; below sends it after.
 *
 * Keyboard reorder via up/down arrow buttons is preserved as a fallback.
 */
function SortableRow({
  entry,
  mutators,
  allIds,
  children,
  body,
  expanded = false,
}: LayerRowProps & {
  /** Header content — shares one flex line with the grip and reorder arrows. */
  children: React.ReactNode;
  /**
   * Expanded card body. A sibling BELOW the header line, not a child of it, so
   * it gets the row's full width instead of the ~150px left over between the
   * grip and the reorder arrows.
   */
  body?: React.ReactNode;
  /**
   * This row is the open one. Two consequences, both of them "keep the card you
   * just opened usable in a list that now scrolls":
   *
   *   - the header line sticks to the top of the scroll port while the card's
   *     own body scrolls past it, so the layer's name is still on screen when
   *     you reach Apply. The 25-layer prototype's specific complaint was the
   *     name scrolling off the top.
   *   - opening scrolls the header into view, because the ninth card of 25
   *     opens below the fold and the useful part of it is further down still.
   */
  expanded?: boolean;
}) {
  const { id } = entry;
  const readOnly = usePersistence((s) => s.readOnly);
  // Position inside this section's list. `allIds` is the one section's ids, and
  // the store's reorder is kind-scoped, so this index is the only coordinate
  // system in play — reading entry.order directly would be the same number
  // today, but this keeps the row honest about what it can address.
  //
  // Note `allIds` stays the UNFILTERED section list even when the filter field
  // is hiding rows: reorder addresses real stack positions, and filtered
  // indices would move the wrong layer.
  const index = allIds.indexOf(id);
  const [menuOpen, setMenuOpen] = useState(false);
  const rowMenu = useMemo(
    () => ({ open: menuOpen, setOpen: setMenuOpen }),
    [menuOpen],
  );
  const rowRef = useRef<HTMLDivElement>(null);
  const rowTopRef = useRef<HTMLDivElement>(null);
  const [dragOverPos, setDragOverPos] = useState<"above" | "below" | null>(
    null,
  );

  // Reveal on open, not on every render: `expanded` is the dependency, so
  // re-renders from a style edit inside the open card do not yank the scroll
  // position back. `block: "nearest"` because a card that is already fully in
  // view must not move at all — the first three cards of three should feel
  // like nothing happened.
  //
  // Guarded because jsdom does not implement scrollIntoView; the panel's tests
  // render the real component and would throw on the first expand.
  useEffect(() => {
    const el = rowRef.current;
    if (!expanded || !el || typeof el.scrollIntoView !== "function") {
      return;
    }
    el.scrollIntoView({ block: "nearest" });
  }, [expanded]);

  const handleDragStart = useCallback(
    (e: React.DragEvent) => {
      e.stopPropagation();
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", id);
      // The header line, not `e.currentTarget` and not the row. The grip alone
      // is a 12px smudge you cannot aim with, and the row is the whole expanded
      // card. The header is what carries the layer's name, which is the thing
      // you are moving. Guarded because jsdom implements neither setDragImage
      // nor a laid-out ref, and the panel's tests fire real drag events.
      const image = rowTopRef.current;
      if (image && typeof e.dataTransfer.setDragImage === "function") {
        e.dataTransfer.setDragImage(image, 0, 0);
      }
    },
    [id],
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const midY = rect.top + rect.height / 2;
    setDragOverPos(e.clientY < midY ? "above" : "below");
  }, []);

  const handleDragLeave = useCallback(() => {
    setDragOverPos(null);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOverPos(null);
      const draggedId = e.dataTransfer.getData("text/plain");
      // Another tab can take the map in the middle of a drag.
      if (!draggedId || draggedId === id || readOnly) {
        return;
      }

      const draggedIndex = allIds.indexOf(draggedId);
      const targetIndex = allIds.indexOf(id);
      if (draggedIndex === -1 || targetIndex === -1) {
        return;
      }

      // Insertion point in the list as it looks *now*: above the target means
      // taking the target's slot, below means the slot after it. The store
      // pulls the dragged row out first, which shifts everything past it down
      // one — so an insertion point beyond the dragged row loses one.
      const insertBefore =
        dragOverPos === "above" ? targetIndex : targetIndex + 1;
      const nextIndex =
        insertBefore > draggedIndex ? insertBefore - 1 : insertBefore;

      mutators.reorder(draggedId, nextIndex);
    },
    [id, allIds, mutators, dragOverPos, readOnly],
  );

  // Bounds are the section's, not the whole panel's: a row can only move within
  // its own kind, so the top data layer and the top annotation are both
  // "first". The up/down buttons are kept for keyboard-only users and as a
  // discoverable alternative to drag.
  const isFirst = index <= 0;
  const isLast = allIds.length <= 1 || index === allIds.length - 1;

  const rowClass = joinClass(
    styles.row,
    dragOverPos === "above" && styles.dragOverAbove,
    dragOverPos === "below" && styles.dragOverBelow,
  );

  return (
    <div
      ref={rowRef}
      data-testid={`layer-row-${id}`}
      className={rowClass}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      // The row's context menu is its ⋯ menu: a right-click, Shift+F10 or
      // the ContextMenu key on anything in the row opens it.
      onContextMenu={(e) => {
        if (!isTextField(e.target)) {
          e.preventDefault();
          setMenuOpen(true);
        }
      }}
      onKeyDown={(e) => {
        if (
          (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) &&
          !isTextField(e.target)
        ) {
          e.preventDefault();
          setMenuOpen(true);
        }
      }}
    >
      <RowMenu.Provider value={rowMenu}>
        <div
          ref={rowTopRef}
          className={joinClass(styles.rowTop, expanded && styles.rowTopSticky)}
          data-sticky={expanded ? "" : undefined}
        >
          <span
            className={styles.dragHandle}
            aria-label={`Drag to reorder ${entry.label}`}
            data-testid={`layer-drag-${id}`}
            role="button"
            aria-disabled={readOnly || undefined}
            tabIndex={0}
            draggable={!readOnly}
            onDragStart={handleDragStart}
          >
            <GripIcon className={styles.icon} />
          </span>
          {children}
          {/* Stacked as one 32px-tall control cluster rather than two 32px
            squares. Adding the disclosure caret and the ⋯ trigger put nine
            controls in a 302px row; side-by-side arrows left the label about
            40px, which turns "parcels_2026.geojson" into "parc…". Same
            buttons, same keyboard path, same bounds — half the width. */}
          <div className={styles.reorderStack}>
            <button
              type="button"
              className={styles.reorderBtn}
              aria-label={`Move ${entry.label} up`}
              data-testid={`layer-up-${id}`}
              disabled={isFirst || readOnly}
              onClick={(e) => {
                e.stopPropagation();
                mutators.reorder(id, index - 1);
              }}
            >
              <ChevronUpIcon className={styles.icon} />
            </button>
            <button
              type="button"
              className={styles.reorderBtn}
              aria-label={`Move ${entry.label} down`}
              data-testid={`layer-down-${id}`}
              disabled={isLast || readOnly}
              onClick={(e) => {
                e.stopPropagation();
                mutators.reorder(id, index + 1);
              }}
            >
              <ChevronDownIcon className={styles.icon} />
            </button>
          </div>
        </div>
        {body}
      </RowMenu.Provider>
    </div>
  );
}

// Layer name — read-only label; the ⋯ menu is the rename door
// ---------------------------------------------------------------------------

/**
 * The input half of LayerNameField, split out so the draft seeds from `initial`
 * in a useState initializer at mount. Editing is a mount, cancelling is an
 * unmount, and the "current label changed underneath the open editor" case
 * can't arise — which an effect that copied `label` into the draft would have
 * to handle.
 *
 * Interaction contract is SheetNameField's, deliberately: the collar head bar
 * and the layer list should not disagree about what renaming feels like.
 */
function LayerNameInput({
  id,
  initial,
  onCommit,
  onCancel,
}: {
  id: string;
  initial: string;
  onCommit: (label: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);

  const focusAndSelect = useCallback((el: HTMLInputElement | null) => {
    el?.focus();
    el?.select();
  }, []);

  const commit = () => {
    const next = draft.trim();
    // Blank is a cancel, not a reset: clearing the box is how you retype.
    if (next !== "" && next !== initial) {
      onCommit(next);
    }
    onCancel();
  };

  return (
    <input
      type="text"
      ref={focusAndSelect}
      className={styles.renameInput}
      aria-label={`Rename ${initial}`}
      data-testid={`layer-rename-input-${id}`}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape") {
          // The panel sits inside the Excalidraw sidebar; a bubbling Escape
          // closes it, and losing the whole panel is not what cancelling a
          // rename should cost.
          e.stopPropagation();
          onCancel();
        }
      }}
    />
  );
}

/**
 * A layer's name: a read-only label in the panel, or the inline editor itself.
 *
 * The label is deliberately inert — a row click is the select gesture, so the
 * name must not fight it with a click of its own. Renaming happens only
 * through the ⋯ menu's "Rename…" item, or the expanded card's Rename button
 * for data layers.
 *
 * `editing` is the parent's, not this component's, because a data layer can
 * enter the state from the ⋯ menu and from the expanded card's Rename button —
 * two doors into one editor.
 */
function LayerNameField({
  id,
  label,
  editing,
  onEditingChange,
  onCommit,
}: {
  id: string;
  label: string;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  onCommit: (label: string) => void;
}) {
  const readOnly = usePersistence((s) => s.readOnly);
  if (editing && !readOnly) {
    return (
      <LayerNameInput
        id={id}
        initial={label}
        onCommit={onCommit}
        onCancel={() => onEditingChange(false)}
      />
    );
  }

  return (
    <span className={styles.label} data-testid={`layer-name-${id}`}>
      {label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// The ⋯ overflow menu
// ---------------------------------------------------------------------------

/**
 * Per-layer overflow menu. Reachable whether or not the card is expanded, so
 * "zoom to this layer" — the universal gesture after an import — never costs a
 * disclosure click first. It is also the row's context menu: the row holds the
 * open state (`RowMenu`), and a right-click or the context-menu keys open it.
 *
 * Delete is two-step inside the menu: a single mis-click sits 4px from
 * Rename. Undo brings a deleted layer back (session/history.ts), so the
 * question names the way back instead of a warning.
 */
function OverflowMenu({
  entry,
  actions,
  onStartRename,
}: {
  entry: PanelEntry;
  actions: LayerActions;
  onStartRename: () => void;
}) {
  const { open, setOpen } = useContext(RowMenu);
  const readOnly = usePersistence((s) => s.readOnly);
  const [deleteAsked, setConfirmingDelete] = useState(false);
  const confirmingDelete = deleteAsked && !readOnly;
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemsRef = useRef<Array<HTMLButtonElement | null>>([]);
  const [focusIndex, setFocusIndex] = useState(0);

  const close = useCallback(() => {
    setOpen(false);
    setConfirmingDelete(false);
  }, [setOpen]);

  /**
   * "Zoom to layer" is a universal gesture across kinds today: data layers and
   * rasters hand fitMapToLayer real geometry, and a geo-anchored annotation
   * reaches its anchor the same way — zoomTo announces "no geometry" instead
   * of crashing for a layer with neither. The kind check stays explicit so a
   * future kind without bounds doesn't inherit the item by accident.
   */
  /**
   * Read only while the menu is open: the CSV label walks every feature, and
   * every card renders this component.
   */
  const exports =
    open && entry.kind === "data"
      ? exportChoices(
          entry,
          currentDocument().snapshot().featureCollections[entry.id],
        )
      : [];

  const canZoom =
    entry.kind === "data" ||
    entry.kind === "raster" ||
    entry.kind === "annotation";

  /**
   * The menu's items, as data. Rendering them from a list rather than as three
   * hand-written buttons is what makes the roving tabindex below one loop
   * instead of one `tabIndex` expression per button — and the two views have
   * different lengths, which is precisely the thing hand-written indices get
   * wrong.
   */
  const items = confirmingDelete
    ? [
        {
          key: "cancel",
          testid: `layer-delete-cancel-${entry.id}`,
          label: "Cancel",
          danger: false,
          onSelect: () => setConfirmingDelete(false),
        },
        {
          key: "confirm",
          testid: `layer-delete-confirm-${entry.id}`,
          label: "Delete layer",
          danger: true,
          onSelect: () => {
            close();
            actions.remove(entry.id);
          },
        },
      ]
    : [
        ...(canZoom
          ? [
              {
                key: "zoom",
                testid: `layer-zoom-${entry.id}`,
                label: "Zoom to layer",
                danger: false,
                onSelect: () => {
                  close();
                  actions.zoomTo(entry.id);
                },
              },
            ]
          : []),
        ...(entry.kind === "data"
          ? [
              {
                key: "table",
                testid: `layer-table-${entry.id}`,
                label: "Show table",
                danger: false,
                onSelect: () => {
                  close();
                  actions.showTable(entry.id);
                },
              },
            ]
          : []),
        ...(readOnly
          ? []
          : [
              {
                key: "rename",
                testid: `layer-rename-${entry.id}`,
                label: "Rename…",
                danger: false,
                onSelect: () => {
                  close();
                  onStartRename();
                },
              },
            ]),
        // Only a data layer has features to write. A raster is a
        // picture and a tile layer stays on its server, so neither is offered.
        ...exports.map(({ format, label }) => ({
          key: `export-${format}`,
          testid: `layer-export-${format}-${entry.id}`,
          label,
          danger: false,
          onSelect: () => {
            close();
            actions.exportData(entry.id, format);
          },
        })),
        ...(readOnly
          ? []
          : [
              {
                key: "delete",
                testid: `layer-delete-${entry.id}`,
                label: "Delete…",
                danger: true,
                onSelect: () => setConfirmingDelete(true),
              },
            ]),
      ];

  // The menu is in the browser's top layer: the panel cuts off what goes past
  // its edge. It opens under its button, or over it when the window ends
  // first. Where there is no top layer, the menu still has its place.
  useLayoutEffect(() => {
    if (open) {
      menuRef.current?.showPopover?.();
    }
  }, [open]);
  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    const place = () => {
      const menu = menuRef.current;
      const at = triggerRef.current?.getBoundingClientRect();
      if (!menu || !at) {
        return;
      }
      const height = menu.offsetHeight;
      const lowest = window.innerHeight - MENU_MARGIN - height;
      const top = at.bottom <= lowest ? at.bottom : at.top - height;
      menu.style.top = `${Math.max(MENU_MARGIN, top)}px`;
      menu.style.right = `${document.documentElement.clientWidth - at.right}px`;
    };
    place();
    // The menu goes with its button when the panel scrolls.
    document.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, items.length]);

  // Focus the first item on open, and again when the confirm step swaps the
  // list out from under it. Without the second half, stepping into "Delete…"
  // leaves focus on a button that no longer exists and the confirm step is
  // keyboard-unreachable — which would make the two-step guard a keyboard trap
  // rather than a safety net.
  //
  // `items.length` rather than `items` as the dependency: the array is rebuilt
  // every render, so the identity changes on every keystroke and would re-steal
  // focus mid-navigation. Its LENGTH changes exactly when the view swaps.
  useEffect(() => {
    if (!open) {
      return;
    }
    setFocusIndex(0);
    itemsRef.current[0]?.focus();
  }, [open, items.length]);

  const moveFocus = useCallback((index: number) => {
    setFocusIndex(index);
    itemsRef.current[index]?.focus();
  }, []);

  // Same arrow/Home/End contract as the sheet rail (SheetRail.tsx).
  const onItemKeyDown = (event: React.KeyboardEvent, index: number) => {
    const last = items.length - 1;
    switch (event.key) {
      case "ArrowDown":
        moveFocus(index === last ? 0 : index + 1);
        break;
      case "ArrowUp":
        moveFocus(index === 0 ? last : index - 1);
        break;
      case "Home":
        moveFocus(0);
        break;
      case "End":
        moveFocus(last);
        break;
      case "Escape":
        // Here, not only on the document: the drawing's undocked sidebar
        // closes on any Escape that reaches the document, and the menu's
        // Escape must not take the Layers panel with it.
        close();
        triggerRef.current?.focus();
        break;
      default:
        // Tab, Enter and Space stay with the browser and with the dismiss
        // handler below.
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  // Dismiss on outside pointer-down and on Escape. Escape also returns focus
  // to the trigger — otherwise focus lands on <body> and a keyboard user has
  // to tab back through every row above.
  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) {
        close();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        close();
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, close]);

  return (
    <div className={styles.menuWrap} ref={wrapRef}>
      <Button
        ref={triggerRef}
        variant="ghost-icon"
        aria-label={`Actions for ${entry.label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid={`layer-menu-${entry.id}`}
        // A web map in a read-only tab has no action left.
        disabled={items.length === 0}
        onClick={(e) => {
          e.stopPropagation();
          open ? close() : setOpen(true);
        }}
      >
        <DotsIcon className={styles.icon} />
      </Button>
      {open && items.length > 0 && (
        <div
          ref={menuRef}
          popover="manual"
          role="menu"
          aria-label={`Actions for ${entry.label}`}
          className={styles.menu}
          data-testid={`layer-menu-list-${entry.id}`}
        >
          {confirmingDelete && (
            <p className={styles.menuConfirmText}>
              Delete “{entry.label}”? Undo brings it back.
            </p>
          )}
          {items.map((item, index) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              ref={(el) => {
                itemsRef.current[index] = el;
              }}
              className={joinClass(
                styles.menuItem,
                item.danger && styles.menuItemDanger,
              )}
              data-testid={item.testid}
              tabIndex={index === focusIndex ? 0 : -1}
              onKeyDown={(e) => onItemKeyDown(e, index)}
              onClick={(e) => {
                e.stopPropagation();
                item.onSelect();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Expanded-card sections
// ---------------------------------------------------------------------------

/**
 * Which file the layer came from, and how many of its rows are not on the
 * map. A toast is gone in seconds, and `label` stops answering "which file?"
 * the first time anyone renames a layer. A layer that no file made says
 * nothing.
 */
function ProvenanceSection({ entry }: { entry: DataLayerEntry }) {
  const { provenance } = entry;
  if (!provenance) {
    return null;
  }
  const { sourceFile, droppedCount } = provenance;
  return (
    <div
      className={styles.provenance}
      data-testid={`layer-provenance-${entry.id}`}
    >
      <p>{`From ${sourceFile}`}</p>
      {droppedCount > 0 && (
        <p>
          {`${droppedCount} ${
            droppedCount === 1 ? "row" : "rows"
          } had no place`}
        </p>
      )}
    </div>
  );
}

/**
 * The first few rows on the map — "is this the data I meant to import?", and
 * with a filter, "are these the rows I asked for?"
 */
function AttributePreview({
  entry,
  features,
}: {
  entry: DataLayerEntry;
  /** What the layer's filter shows. */
  features: readonly Feature[];
}) {
  const rows = useMemo(() => features.slice(0, ATTR_PREVIEW_ROWS), [features]);
  const columns = useMemo(() => previewColumns(rows), [rows]);
  const hidden = entry.featureCount - features.length;

  if (rows.length === 0 || columns.length === 0) {
    return (
      <p className={styles.attrHint} data-testid={`layer-attrs-${entry.id}`}>
        {rows.length > 0
          ? "This layer has no columns."
          : hidden > 0
          ? `All ${hidden} rows are hidden.`
          : "This layer is empty."}
      </p>
    );
  }

  return (
    <div className={styles.attrTable} data-testid={`layer-attrs-${entry.id}`}>
      <table>
        <caption className={styles.srOnly}>
          {`The first rows of ${entry.label}`}
        </caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((f, i) => (
            <tr key={i}>
              {columns.map((c) => (
                <td key={c} title={formatCell(f.properties?.[c])}>
                  {formatCell(f.properties?.[c])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className={styles.attrHint}>
        {`Showing ${rows.length} of ${features.length}${
          hidden > 0 ? `. ${hidden} hidden.` : ""
        }`}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The data layer card
// ---------------------------------------------------------------------------

function DataLayerCard({
  entry,
  mutators,
  actions,
  allIds,
  expanded,
  onToggleExpanded,
  selected = false,
  onSelect,
}: {
  entry: DataLayerEntry;
  mutators: Mutators;
  actions: LayerActions;
  allIds: string[];
  expanded: boolean;
  onToggleExpanded: () => void;
  selected?: boolean;
  onSelect?: () => void;
}) {
  const { setVisibility } = mutators;
  const { id, label, visible, featureCount } = entry;
  const fc = useDocument((s) => s.featureCollections[id]);
  const { style } = entry;
  const shown = useMemo(
    () => shownFeatures(fc?.features ?? [], style),
    [fc, style],
  );
  const narrowed =
    style.filter !== undefined || shown.length < (fc?.features.length ?? 0);
  const readOnly = usePersistence((s) => s.readOnly);
  const [renaming, setRenaming] = useState(false);
  const bodyId = `layer-card-body-${id}`;

  return (
    <SortableRow
      entry={entry}
      mutators={mutators}
      allIds={allIds}
      expanded={expanded}
      body={
        expanded ? (
          <div
            className={styles.detail}
            id={bodyId}
            data-testid={`layer-detail-${id}`}
          >
            <ProvenanceSection entry={entry} />

            <h4 className={styles.detailHeading}>Style</h4>
            {/* In normal flow: a floating dialog is clipped by this panel's
                own overflow. See StylePanel.tsx's header. */}
            <fieldset className={styles.edits} disabled={readOnly}>
              <StylePanel layerId={id} />
            </fieldset>

            <h4 className={styles.detailHeading}>Table</h4>
            <AttributePreview entry={entry} features={shown} />

            <div className={styles.detailActions}>
              <Button
                size="sm"
                data-testid={`layer-zoom-inline-${id}`}
                onClick={() => actions.zoomTo(id)}
              >
                Zoom to layer
              </Button>
              <Button
                size="sm"
                data-testid={`layer-rename-inline-${id}`}
                disabled={readOnly}
                onClick={() => setRenaming(true)}
              >
                Rename
              </Button>
            </div>
          </div>
        ) : null
      }
    >
      <div
        className={joinClass(styles.rowHeader, selected && styles.rowSelected)}
        onClick={onSelect}
        data-testid={`layer-row-header-${id}`}
      >
        {/* The disclosure is the button, not the whole row: the header's click
            selects the layer, so the eye / ⋯ / disclosure controls inside it
            stop propagation — a toggle must not move the selection highlight,
            and a div-with-onClick is not reachable by keyboard at all. */}
        <button
          type="button"
          className={styles.disclosure}
          aria-expanded={expanded}
          aria-controls={bodyId}
          aria-label={`${expanded ? "Collapse" : "Expand"} ${label}`}
          data-testid={`layer-disclosure-${id}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpanded();
          }}
        >
          {expanded ? (
            <ChevronDownIcon className={styles.icon} />
          ) : (
            <ChevronRightIcon className={styles.icon} />
          )}
        </button>
        <RejectedBadge id={id} />
        <div
          className={joinClass(
            styles.nameAndCount,
            narrowed && styles.filtered,
          )}
        >
          <LayerNameField
            id={id}
            label={label}
            editing={renaming}
            onEditingChange={setRenaming}
            onCommit={(next) => actions.rename(id, next)}
          />
          <span
            className={styles.featureCount}
            title={
              narrowed
                ? `${shown.length} of ${featureCount} rows are on the map`
                : `${featureCount} rows`
            }
            data-testid={`layer-count-${id}`}
          >
            {narrowed && <FilterIcon className={styles.icon} />}
            {narrowed ? `${shown.length} of ${featureCount}` : featureCount}
          </span>
        </div>
        <Button
          variant="ghost-icon"
          aria-label={visible ? `Hide ${label}` : `Show ${label}`}
          pressed={visible}
          disabled={readOnly}
          data-testid={`layer-visibility-${id}`}
          onClick={(e) => {
            e.stopPropagation();
            setVisibility(id, !visible);
          }}
        >
          {visible ? (
            <EyeIcon className={styles.icon} />
          ) : (
            <EyeClosedIcon className={styles.icon} />
          )}
        </Button>
        <OverflowMenu
          entry={entry}
          actions={actions}
          onStartRename={() => setRenaming(true)}
        />
      </div>
    </SortableRow>
  );
}

/**
 * Shown when the map did not draw this overlay, with MapLibre's reason. The
 * row stays: the layer is still in the document, and the user can fix or
 * delete it.
 */
function RejectedBadge({ id }: { id: string }) {
  const outcome = useOverlayOutcome(id);
  if (outcome?.status !== "rejected") {
    return null;
  }
  return (
    <span
      role="img"
      aria-label={`Not drawn: ${outcome.reason}`}
      title={`Not drawn: ${outcome.reason}`}
      className={styles.rejectedBadge}
      data-testid={`layer-rejected-${id}`}
    >
      !
    </span>
  );
}

function AnnotationLayerRow({
  entry,
  mutators,
  actions,
  allIds,
  selected = false,
  onSelect,
}: {
  entry: AnnotationRow;
  mutators: Mutators;
  actions: LayerActions;
  allIds: string[];
  selected?: boolean;
  onSelect?: () => void;
}) {
  const { setVisibility } = mutators;
  const { id, label, visible } = entry;
  const readOnly = usePersistence((s) => s.readOnly);
  const [renaming, setRenaming] = useState(false);

  // An annotation has no style, no FeatureCollection and no attributes, so it
  // gets a row rather than a card — four empty sections would be worse than
  // none. Its mutators write the scene element.
  return (
    <SortableRow entry={entry} mutators={mutators} allIds={allIds}>
      <div
        className={joinClass(
          styles.rowAnnotation,
          selected && styles.rowSelected,
        )}
        onClick={onSelect}
      >
        <Button
          variant="ghost-icon"
          aria-label={visible ? `Hide ${label}` : `Show ${label}`}
          pressed={visible}
          disabled={readOnly}
          data-testid={`layer-visibility-${id}`}
          onClick={(e) => {
            e.stopPropagation();
            setVisibility(id, !visible);
          }}
        >
          {visible ? (
            <EyeIcon className={styles.icon} />
          ) : (
            <EyeClosedIcon className={styles.icon} />
          )}
        </Button>
        <LayerNameField
          id={id}
          label={label}
          editing={renaming}
          onEditingChange={setRenaming}
          onCommit={(next) => actions.rename(id, next)}
        />
        <OverflowMenu
          entry={entry}
          actions={actions}
          onStartRename={() => setRenaming(true)}
        />
      </div>
    </SortableRow>
  );
}

/**
 * A raster row.
 *
 * A row, not a card, for the same reason an annotation gets one: a card's four
 * sections are provenance, style, table and actions, and a raster has
 * exactly one of those. The style of a picture is an opacity slider, and the
 * raster row has none yet (`opacity` is stored).
 *
 * Delete lives in the ⋯ overflow menu with the same two-step confirm every
 * layer gets — a scanned sheet may be the only digital copy of the drawing,
 * and a mis-click 4px from "Rename…" shouldn't cost the import.
 */
function RasterLayerRow({
  entry,
  mutators,
  actions,
  allIds,
  selected = false,
  onSelect,
}: {
  entry: RasterLayerEntry;
  mutators: Mutators;
  actions: LayerActions;
  allIds: string[];
  selected?: boolean;
  onSelect?: () => void;
}) {
  const { setVisibility } = mutators;
  const { id, label, visible } = entry;
  const readOnly = usePersistence((s) => s.readOnly);
  const [renaming, setRenaming] = useState(false);

  return (
    <SortableRow entry={entry} mutators={mutators} allIds={allIds}>
      <div
        className={joinClass(
          styles.rowAnnotation,
          selected && styles.rowSelected,
        )}
        onClick={onSelect}
      >
        <Button
          variant="ghost-icon"
          aria-label={visible ? `Hide ${label}` : `Show ${label}`}
          pressed={visible}
          disabled={readOnly}
          data-testid={`layer-visibility-${id}`}
          onClick={(e) => {
            e.stopPropagation();
            setVisibility(id, !visible);
          }}
        >
          {visible ? (
            <EyeIcon className={styles.icon} />
          ) : (
            <EyeClosedIcon className={styles.icon} />
          )}
        </Button>
        <RejectedBadge id={id} />
        <LayerNameField
          id={id}
          label={label}
          editing={renaming}
          onEditingChange={setRenaming}
          onCommit={(next) => actions.rename(id, next)}
        />
        <OverflowMenu
          entry={entry}
          actions={actions}
          onStartRename={() => setRenaming(true)}
        />
      </div>
    </SortableRow>
  );
}

/**
 * A tile layer row. A row like a raster's, plus its one style: an
 * opacity slider, so a user can fade aerial imagery under their own data.
 * No "Zoom to layer": tiles cover the whole world, so there is no extent.
 */
function TileLayerRow({
  entry,
  mutators,
  actions,
  allIds,
  selected = false,
  onSelect,
}: {
  entry: TileLayerEntry;
  mutators: Mutators;
  actions: LayerActions;
  allIds: string[];
  selected?: boolean;
  onSelect?: () => void;
}) {
  const { setVisibility } = mutators;
  const { id, label, visible, opacity } = entry;
  const readOnly = usePersistence((s) => s.readOnly);
  const [renaming, setRenaming] = useState(false);

  return (
    <SortableRow
      entry={entry}
      mutators={mutators}
      allIds={allIds}
      body={
        <label className={styles.tileOpacity}>
          <span className={styles.styleGridLabel}>Opacity</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={opacity}
            disabled={readOnly}
            aria-label={`Opacity of ${label}`}
            data-testid={`layer-opacity-${id}`}
            onChange={(e) =>
              dispatch({
                type: "set-opacity",
                id,
                opacity: Number(e.target.value),
              })
            }
          />
        </label>
      }
    >
      <div
        className={joinClass(
          styles.rowAnnotation,
          selected && styles.rowSelected,
        )}
        onClick={onSelect}
      >
        <Button
          variant="ghost-icon"
          aria-label={visible ? `Hide ${label}` : `Show ${label}`}
          pressed={visible}
          disabled={readOnly}
          data-testid={`layer-visibility-${id}`}
          onClick={(e) => {
            e.stopPropagation();
            setVisibility(id, !visible);
          }}
        >
          {visible ? (
            <EyeIcon className={styles.icon} />
          ) : (
            <EyeClosedIcon className={styles.icon} />
          )}
        </Button>
        <RejectedBadge id={id} />
        <LayerNameField
          id={id}
          label={label}
          editing={renaming}
          onEditingChange={setRenaming}
          onCommit={(next) => actions.rename(id, next)}
        />
        <OverflowMenu
          entry={entry}
          actions={actions}
          onStartRename={() => setRenaming(true)}
        />
      </div>
    </SortableRow>
  );
}

/**
 * Tile layers: XYZ map tiles (aerial imagery, historic maps). The bottom
 * band of the overlays, so the section sits just above the basemap. Always
 * shown, because "Add a web map…" is here.
 */
function TileLayersSection({
  tiles,
  mutators,
  actions,
  selectedLayerIds,
  selectLayer,
}: {
  tiles: TileLayerEntry[];
  mutators: Mutators;
  actions: LayerActions;
  selectedLayerIds: Readonly<Record<string, true>>;
  selectLayer: (id: string) => void;
}) {
  const readOnly = usePersistence((s) => s.readOnly);
  const [adding, setAdding] = useState(false);
  const tileIds = tiles.map((e) => e.id);
  return (
    <section aria-label="Web maps" className={styles.section}>
      <h3 className={styles.heading}>Web maps</h3>
      {tiles.map((entry) => (
        <TileLayerRow
          key={entry.id}
          entry={entry}
          mutators={mutators}
          actions={actions}
          allIds={tileIds}
          selected={!!selectedLayerIds[entry.id]}
          onSelect={() => selectLayer(entry.id)}
        />
      ))}
      {adding ? (
        <fieldset className={styles.edits} disabled={readOnly}>
          <AddTileLayerForm onDone={() => setAdding(false)} />
        </fieldset>
      ) : (
        <div className={styles.tileAddRow}>
          <Button
            size="sm"
            data-testid="tile-add-open"
            disabled={readOnly}
            onClick={() => setAdding(true)}
          >
            Add a web map…
          </Button>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Basemap section: the basemap is the bottom of the layer stack, and this is
// the one place to choose it. The choice is part of the document.
// ---------------------------------------------------------------------------

function BasemapSection() {
  const activeBasemapId = useDocument((s) => s.basemap);
  const setActiveBasemapId = (id: string) =>
    dispatch({ type: "set-basemap", id });
  const readOnly = usePersistence((s) => s.readOnly);
  const [pickerOpen, setPickerOpen] = useState(false);

  const active = getBasemap(activeBasemapId);

  return (
    <section aria-label="Background map" className={styles.section}>
      <h3 className={styles.heading}>Background map</h3>
      <div className={styles.basemapRow} data-testid="layer-basemap-row">
        <button
          type="button"
          className={styles.basemapToggle}
          disabled={readOnly}
          onClick={() => setPickerOpen((p) => !p)}
          aria-expanded={pickerOpen}
          data-testid="layer-basemap-toggle"
          title={pickerOpen ? "Hide the choices" : "Change the background map"}
        >
          <span className={styles.basemapName}>
            {active?.label ?? activeBasemapId}
          </span>
        </button>
      </div>
      {pickerOpen && !readOnly && (
        <div
          className={styles.basemapOptions}
          role="listbox"
          aria-label="Background map"
        >
          {BASEMAPS.map((b) => {
            const isActive = b.id === activeBasemapId;
            return (
              <button
                key={b.id}
                type="button"
                role="option"
                aria-selected={isActive}
                className={joinClass(
                  styles.basemapOption,
                  isActive && styles.basemapOptionActive,
                )}
                onClick={() => {
                  setActiveBasemapId(b.id);
                  setPickerOpen(false);
                }}
                data-testid={`basemap-option-${b.id}`}
              >
                <span className={styles.basemapName}>{b.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// LayerPanel
// ---------------------------------------------------------------------------

/**
 * The top of the map's stack first. The document numbers each stack from the
 * bottom (order 0 draws first), so the list reverses it.
 */
const topFirst = (a: OverlayEntry, b: OverlayEntry) => b.order - a.order;

export function LayerPanel() {
  const session = useSession();
  const readOnly = usePersistence((s) => s.readOnly);
  const entries = useDocument((s) => s.overlays);
  /** `index` is the row's position in its top-first section. */
  const reorder = (id: string, index: number) => {
    const kind = entries.find((e) => e.id === id)?.kind;
    const count = entries.filter((e) => e.kind === kind).length;
    dispatch({ type: "reorder", id, order: count - 1 - index });
  };
  const remove = (id: string) => dispatch({ type: "remove-layer", id });
  const renameLayer = (id: string, label: string) =>
    dispatch({ type: "rename-layer", id, label });

  const annotations = useAnnotationRows();
  const isAnnotation = (id: string) => annotations.some((r) => r.id === id);
  const labelOf = (id: string) =>
    (entries.find((e) => e.id === id) ?? annotations.find((r) => r.id === id))
      ?.label ?? id;
  /** The scene, for the annotation commands. Null before Excalidraw mounts. */
  const scene = () => useSceneStore.getState().api;

  const selectedLayerIds = useView((s) => s.selection);
  const selectLayer = useView((s) => s.select);

  // Accordion: at most one card open. See the header note — multi-open is the
  // unbounded-growth failure mode this design is most exposed to.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [filter, setFilter] = useState("");

  // aria-live announcements on layer-visibility toggles. The panel is the
  // surface that decides when to announce; the document only records.
  const announce = useAnnounce();
  const announcingSetVisibility = React.useCallback(
    (id: string, visible: boolean) => {
      const entry = entries.find((e) => e.id === id);
      const name = entry?.label ?? id;
      dispatch({ type: "set-visibility", id, visible });
      announce(`Layer "${name}" ${visible ? "shown" : "hidden"}`);
    },
    [entries, announce],
  );

  const mutators: Mutators = {
    setVisibility: announcingSetVisibility,
    reorder,
  };

  // An annotation row writes its scene element. The element's version rises
  // and Excalidraw records an undo step for each command.
  const annotationMutators: Mutators = {
    setVisibility: (id, visible) => {
      const api = scene();
      if (api) {
        setAnnotationVisible(api, id, visible);
        announce(`Layer "${labelOf(id)}" ${visible ? "shown" : "hidden"}`);
      }
    },
    reorder: (id, newOrder) => {
      const api = scene();
      if (api) {
        moveAnnotation(api, id, newOrder);
      }
    },
  };

  const actions: LayerActions = {
    showTable: (id) =>
      session.view
        .getState()
        .openDialog({ kind: "attribute-table", layerId: id }),
    exportData: (id, format) => {
      const file = dataLayerFile(currentDocument().snapshot(), id, format);
      if (file) {
        downloadBlob(new Blob([file.text], { type: file.type }), file.fileName);
        announce(`Exported "${labelOf(id)}" as ${file.fileName}`);
      }
    },
    rename: (id, label) => {
      const api = scene();
      if (isAnnotation(id)) {
        if (api) {
          renameAnnotation(api, id, label);
        }
      } else {
        renameLayer(id, label);
      }
      announce(`Layer renamed to "${label}"`);
    },
    remove: (id) => {
      const name = labelOf(id);
      // Collapse first: a card left "expanded" by id would re-open the next
      // layer that happens to reuse the slot.
      setExpandedId((cur) => (cur === id ? null : cur));
      const api = scene();
      if (isAnnotation(id)) {
        if (api) {
          deleteAnnotation(api, id);
        }
      } else {
        remove(id);
      }
      announce(`Layer "${name}" deleted`);
    },
    zoomTo: (id) => {
      const name = labelOf(id);
      const entry = entries.find((e) => e.id === id);
      const map = session.view.getState().map;

      if (entry?.kind === "data") {
        const fc = currentDocument().snapshot().featureCollections[id];
        // Read both at the click rather than subscribing: the panel does not
        // render differently because a map exists, and subscribing to every
        // FC would re-render all 25 cards on any import.
        if (fitMapToLayer(map, fc)) {
          announce(`Zoomed to "${name}"`);
        } else {
          announce(`"${name}" has no place to zoom to`);
        }
      } else if (entry?.kind === "raster") {
        if (map && entry.corners) {
          // Corners may not be axis-aligned in the future; compute real extents.
          let west = Infinity;
          let east = -Infinity;
          let south = Infinity;
          let north = -Infinity;
          for (const [lng, lat] of entry.corners) {
            if (lng < west) {
              west = lng;
            }
            if (lng > east) {
              east = lng;
            }
            if (lat < south) {
              south = lat;
            }
            if (lat > north) {
              north = lat;
            }
          }
          if (fitMapToBox(map, { west, south, east, north })) {
            announce(`Zoomed to "${name}"`);
          } else {
            announce(`"${name}" has no position the map can zoom to`);
          }
        } else {
          announce(`"${name}" has no place to zoom to`);
        }
      } else {
        // Annotation: fit the map to the element's geographic bounds.
        const element = scene()
          ?.getSceneElements()
          .find((el) => el.id === id);
        if (
          element &&
          fitMapToContent(map, [element], currentDocument().snapshot().world)
        ) {
          announce(`Zoomed to "${name}"`);
        } else {
          announce(`"${name}" has no place to zoom to`);
        }
      }
    },
  };

  const dataLayers = entries
    .filter((e): e is DataLayerEntry => e.kind === "data")
    .slice()
    .sort(topFirst);
  const rasters = entries
    .filter((e): e is RasterLayerEntry => e.kind === "raster")
    .slice()
    .sort(topFirst);
  const tiles = entries
    .filter((e): e is TileLayerEntry => e.kind === "tile")
    .slice()
    .sort(topFirst);

  // Unfiltered — reorder indices address the real stack, not the visible
  // subset (see SortableRow).
  const dataLayerIds = dataLayers.map((e) => e.id);
  const annotationIds = annotations.map((e) => e.id);
  const rasterIds = rasters.map((e) => e.id);

  const showFilter = dataLayers.length >= FILTER_THRESHOLD;
  const needle = filter.trim().toLowerCase();
  const visibleDataLayers =
    showFilter && needle
      ? dataLayers.filter((e) => e.label.toLowerCase().includes(needle))
      : dataLayers;

  return (
    <div data-testid="layer-panel-body" className={styles.body}>
      {readOnly && <p className={styles.empty}>{READ_ONLY_REASON}</p>}
      <section aria-label="Drawing" className={styles.section}>
        <h3 className={styles.heading}>Drawing</h3>
        {annotations.length === 0 ? (
          <p className={styles.empty}>
            Nothing drawn yet. Choose a tool, then draw on the map.
          </p>
        ) : (
          annotations.map((entry) => (
            <AnnotationLayerRow
              key={entry.id}
              entry={entry}
              mutators={annotationMutators}
              actions={actions}
              allIds={annotationIds}
              selected={!!selectedLayerIds[entry.id]}
              onSelect={() => selectLayer(entry.id)}
            />
          ))
        )}
      </section>
      <section aria-label="Data" className={styles.section}>
        <h3 className={styles.heading}>Data</h3>
        {showFilter && (
          <div className={styles.filterRow}>
            <label htmlFor="layer-filter" className={styles.srOnly}>
              Filter layers by name
            </label>
            <input
              id="layer-filter"
              type="search"
              className={styles.filterInput}
              placeholder={`Filter ${dataLayers.length} layers…`}
              data-testid="layer-filter"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
        )}
        {dataLayers.length === 0 ? (
          <p className={styles.empty}>
            No data yet. Import data… in the menu adds a file, such as a CSV of
            places.
          </p>
        ) : visibleDataLayers.length === 0 ? (
          <p className={styles.empty} data-testid="layer-filter-no-match">
            {`No layer matches “${filter.trim()}”`}
          </p>
        ) : (
          visibleDataLayers.map((entry) => (
            <DataLayerCard
              key={entry.id}
              entry={entry}
              mutators={mutators}
              actions={actions}
              allIds={dataLayerIds}
              expanded={expandedId === entry.id}
              onToggleExpanded={() =>
                setExpandedId((cur) => (cur === entry.id ? null : entry.id))
              }
              selected={!!selectedLayerIds[entry.id]}
              onSelect={() => selectLayer(entry.id)}
            />
          ))
        )}
      </section>
      {rasters.length > 0 && (
        <section aria-label="Images" className={styles.section}>
          <h3 className={styles.heading}>Images</h3>
          {rasters.map((entry) => (
            <RasterLayerRow
              key={entry.id}
              entry={entry}
              mutators={mutators}
              actions={actions}
              allIds={rasterIds}
              selected={!!selectedLayerIds[entry.id]}
              onSelect={() => selectLayer(entry.id)}
            />
          ))}
        </section>
      )}
      <TileLayersSection
        tiles={tiles}
        mutators={mutators}
        actions={actions}
        selectedLayerIds={selectedLayerIds}
        selectLayer={selectLayer}
      />
      <BasemapSection />
    </div>
  );
}
