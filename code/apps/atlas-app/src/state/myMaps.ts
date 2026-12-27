// SPDX-License-Identifier: AGPL-3.0-only
//
// My maps: what the editor does when the user opens, starts or deletes a
// map. The maps are the PersistenceStore's `doc:<id>` slots; the
// MyMapsDialog shows them and calls these.
//
// The open map is kept before another one replaces it: its pending changes
// (the history is dirty) are saved to its own slot first. The user is asked only when that save
// fails, or the tab is read-only and cannot save, and the map holds work that
// is not in a file (hasUnsavedWork), since only then does the switch lose
// anything.

import { ulid } from "ulid";

import { CURRENT_MANIFEST_VERSION } from "@atlasdraw/data";
import { documentFrame } from "@atlasdraw/geo";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw";

import type { AtlasdrawDocument } from "@atlasdraw/data";

import { freshNames } from "../lib/freshNames";

import {
  DEFAULT_CAMERA,
  DEFAULT_DOCUMENT_TITLE,
  currentDocument,
} from "./document";
import { admit } from "./documentGate";
import {
  hasUnsavedWork,
  liveCamera,
  loadDocument,
  type CameraSource,
} from "./documentIO";
import { isNewerBuildError } from "./persistence";

import type { PersistenceStore } from "./persistence";
import type { PersistenceStateStore } from "./persistenceState";
import type { History } from "../session/history";
import type * as maplibregl from "maplibre-gl";

export interface MapActionContext {
  api: ExcalidrawImperativeAPI;
  /** The editor's autosave: the maps saved in this browser. */
  persistence: PersistenceStateStore;
  /** The editor's history: whether the open map has unsaved changes. */
  history: Pick<History, "dirty">;
  /** The editor's map: a new map starts where it looks, an opened one moves it. */
  map?: (CameraSource & Pick<maplibregl.Map, "jumpTo">) | null;
  notify?: { success: (msg: string) => void; error: (msg: string) => void };
  /**
   * Asked when the open map's changes cannot be kept. True lets the action
   * go on and lose them. Without it, the action stops.
   */
  confirmLoss?: () => Promise<boolean>;
}

/**
 * Save the open map's pending changes to its slot. False when they could
 * not be saved and the user did not agree to lose them.
 */
async function keepOpenMap(ctx: MapActionContext): Promise<boolean> {
  const persistence = ctx.persistence.getState();
  if (!persistence.persistenceStore || !ctx.history.dirty) {
    return true;
  }
  // A read-only tab saves nothing, and forceSave does not fail there.
  if (!persistence.readOnly) {
    try {
      await persistence.forceSave();
      return true;
    } catch (err) {
      console.warn("[atlasdraw] could not keep the open map", err);
    }
  }
  if (!hasUnsavedWork(currentDocument())) {
    return true;
  }
  return (await ctx.confirmLoss?.()) ?? false;
}

/**
 * The title that My maps shows for each saved map, by id. Empty when the
 * maps cannot be listed: a name is no reason to stop an action.
 */
async function shownTitles(
  store: PersistenceStore | null,
): Promise<Map<string, string>> {
  return distinctTitles((await store?.list().catch(() => [])) ?? []);
}

/** Open a saved map in place of the open one. True when it opened. */
export async function openSavedMap(
  ctx: MapActionContext,
  id: string,
): Promise<boolean> {
  const store = ctx.persistence.getState().persistenceStore;
  if (!store || id === currentDocument().id) {
    return false;
  }
  if (!(await keepOpenMap(ctx))) {
    return false;
  }
  try {
    const stored = await store.open(id);
    if (!stored) {
      ctx.notify?.error("This map is not saved in this browser now.");
      return false;
    }
    const admitted = await admit(stored, "file");
    if (!admitted.ok) {
      ctx.notify?.error(`This map cannot open: ${admitted.reason}`);
      return false;
    }
    const file = admitted.doc;
    const opened = await loadDocument(admitted, ctx.api, {
      map: ctx.map,
      onDropped: (message) => ctx.notify?.error(message),
    });
    if (!opened) {
      return false;
    }
    const title = (await shownTitles(store)).get(id) ?? file.manifest.title;
    ctx.notify?.success(`Opened "${title}"`);
    return true;
  } catch (err) {
    console.warn("[atlasdraw] could not open a saved map", err);
    ctx.notify?.error(
      isNewerBuildError(err)
        ? "A newer version of Atlasdraw saved this map. Update Atlasdraw to open it; the map is kept."
        : "This map is damaged and cannot open.",
    );
    return false;
  }
}

/**
 * Save the blank map that was just opened: it is new to this browser. Opening is no edit, so the history does not ask
 * for this save.
 */
async function saveOpened(ctx: MapActionContext): Promise<void> {
  try {
    await ctx.persistence.getState().forceSave();
  } catch (err) {
    // The user hears it from the save itself (usePersistenceWiring).
    console.warn("[atlasdraw] could not save the opened map", err);
  }
}

/**
 * Open a new, blank map in place of the open one, which is not kept, and
 * save it. False when another open overtook it.
 */
export async function openNewMap(ctx: MapActionContext): Promise<boolean> {
  // Its name is stored with it, so the head bar and My maps show the same.
  const taken = await shownTitles(ctx.persistence.getState().persistenceStore);
  const title = freshNames(taken.values())(DEFAULT_DOCUMENT_TITLE);
  const blank = await admit(blankFile(ctx, title), "file");
  if (!blank.ok) {
    throw new Error(`a blank map was refused: ${blank.reason}`);
  }
  if (!(await loadDocument(blank, ctx.api, { map: ctx.map }))) {
    return false;
  }
  await saveOpened(ctx);
  return true;
}

function blankFile(ctx: MapActionContext, title: string): AtlasdrawDocument {
  const now = new Date().toISOString();
  // A new map starts where the user is looking.
  const camera = liveCamera(ctx.map ?? null) ?? DEFAULT_CAMERA;
  return {
    manifest: {
      id: ulid(),
      version: CURRENT_MANIFEST_VERSION,
      title,
      createdAt: now,
      updatedAt: now,
      basemap: { type: "registry", id: currentDocument().snapshot().basemap },
      camera,
      // The world frame starts where the user is looking
      // (docs/architecture/adr/0015-world-coordinates-gate.md).
      world: documentFrame(camera.center[0], camera.center[1]),
      layers: [],
      permissions: { publicView: false },
    },
    scene: [],
    layers: new Map(),
    styleRef: {},
    files: new Map(),
  };
}

/**
 * A title for each map that no other map in the list shows. Maps with the
 * same title are numbered in the order they were made (a ulid sorts by
 * time): "Untitled map", "Untitled map 2". A number that another map already
 * has as its own title is skipped.
 */
export function distinctTitles(
  maps: readonly { id: string; title: string }[],
): Map<string, string> {
  const fresh = freshNames(maps.map((m) => m.title));
  const byTitle = new Map<string, string[]>();
  for (const m of maps) {
    byTitle.set(m.title, [...(byTitle.get(m.title) ?? []), m.id]);
  }
  const out = new Map<string, string>();
  for (const [title, ids] of byTitle) {
    const [first, ...rest] = [...ids].sort();
    out.set(first!, title);
    for (const id of rest) {
      out.set(id, fresh(title));
    }
  }
  return out;
}

/**
 * A shared map as a map of the user's own: a new id, so its saves never
 * reach the owner's copy, and new dates. `taken` holds the names of the maps
 * already here: a second copy from one link is "Our day in Kyoto 2" in the
 * head bar too, so the user knows which one holds their changes.
 */
export function copyOfSharedMap(
  shared: AtlasdrawDocument,
  now: Date = new Date(),
  taken: Iterable<string> = [],
): AtlasdrawDocument {
  const at = now.toISOString();
  return {
    ...shared,
    manifest: {
      ...shared.manifest,
      id: ulid(),
      title: freshNames(taken)(shared.manifest.title),
      createdAt: at,
      updatedAt: at,
    },
  };
}

/**
 * Open a new, blank map. It is saved at once, so it is in My maps and a
 * reload opens it. True when it opened.
 */
export async function startNewMap(ctx: MapActionContext): Promise<boolean> {
  if (!(await keepOpenMap(ctx))) {
    return false;
  }
  return openNewMap(ctx);
}

/**
 * Delete a saved map from this browser. Links made from it still work: a
 * link holds its own copy. Deleting the open map first opens a new one, so the deleted map cannot be
 * saved again.
 */
export async function deleteSavedMap(
  ctx: MapActionContext,
  id: string,
): Promise<void> {
  const store = ctx.persistence.getState().persistenceStore;
  if (!store) {
    return;
  }
  const title = (await shownTitles(store)).get(id);
  if (id === currentDocument().id) {
    // Its changes go with it: nothing to keep, nothing to ask.
    if (!(await openNewMap(ctx))) {
      return;
    }
  }
  try {
    await store.remove(id);
  } catch (err) {
    console.warn("[atlasdraw] could not delete a saved map", err);
    ctx.notify?.error("The map could not be deleted.");
    return;
  }
  ctx.notify?.success(title ? `Deleted "${title}"` : "Map deleted");
}
