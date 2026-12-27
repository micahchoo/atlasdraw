// SPDX-License-Identifier: AGPL-3.0-only
//
// My maps: open, start and delete a map in the editor. The real
// PersistenceStore on fake-indexeddb, the real Document and documentIO; only
// Excalidraw is a stand-in.

import "fake-indexeddb/auto";
import { openDB } from "idb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AtlasdrawDocument } from "@atlasdraw/data";

import { createDocument, currentDocument, openDocument } from "../document";
import { toFile } from "../documentIO";
import {
  copyOfSharedMap,
  distinctTitles,
  deleteSavedMap,
  openSavedMap,
  startNewMap,
} from "../myMaps";
import { createPersistenceStore, type PersistenceStore } from "../persistence";
import { sceneOf } from "../scene";
import {
  createPersistenceState,
  type PersistenceStateStore,
} from "../persistenceState";

import { createHistory, type EditorHistory } from "../../session/history";

import {
  makeFakeExcalidraw,
  type FakeExcalidraw,
} from "./fixtures/documentWorld";

const A = "01J0000000000000000000000A";
const B = "01J0000000000000000000000B";

const savedFile = (
  id: string,
  title: string,
  updatedAt: string,
  elementId = `el-${id}`,
): AtlasdrawDocument => ({
  manifest: {
    id,
    version: 2,
    title,
    createdAt: "2026-05-01T00:00:00.000Z",
    updatedAt,
    basemap: { type: "registry", id: "protomaps-light" },
    camera: { center: [0, 0], zoom: 4, bearing: 0, pitch: 0 },
    world: { z0: 22, origin: { x: 0, y: 0 } },
    layers: [],
    permissions: { publicView: false },
  },
  scene: [
    {
      id: elementId,
      type: "rectangle",
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      version: 1,
      versionNonce: 1,
      isDeleted: false,
    },
  ] as unknown as AtlasdrawDocument["scene"],
  layers: new Map(),
  styleRef: {},
  files: new Map(),
});

let n = 0;
let store: PersistenceStore;
let fx: FakeExcalidraw;
/** The editor's autosave state; a new one for every case. */
let persistence: PersistenceStateStore = createPersistenceState();
/** The editor's history; a new one for every case. */
let history: EditorHistory = createHistory();
const notify = { success: vi.fn(), error: vi.fn() };

/** The open map: a drawing with one element, edited since its last save. */
function openEditedMap(title = "Current"): string {
  fx = makeFakeExcalidraw([{ id: "drawn", type: "ellipse" }]);
  const doc = createDocument({ title }, sceneOf(fx.api));
  openDocument(doc);
  history.record({ undo: () => {}, redo: () => {} });
  return doc.id;
}

beforeEach(async () => {
  store = createPersistenceStore({ dbName: `my-maps-${++n}-${Date.now()}` });
  persistence = createPersistenceState();
  history = createHistory();
  persistence.getState().setPersistenceStore(store);
  persistence.getState().setForceSave(async () => {
    await store.save(toFile(currentDocument()));
  });
  notify.success.mockClear();
  notify.error.mockClear();
  const remote = await openDB("atlasdraw-autosave", 1, {
    upgrade: (d) => {
      d.createObjectStore("state");
    },
  });
  await remote.clear("state");
  remote.close();
});

afterEach(async () => {
  persistence.getState().setPersistenceStore(null);
  await store.close();
});

describe("openSavedMap", () => {
  it("opens the chosen map in the editor", async () => {
    await store.save(savedFile(A, "Harbour walk", "2026-05-02T00:00:00.000Z"));
    openEditedMap();

    const opened = await openSavedMap(
      { api: fx.api, persistence, history, notify },
      A,
    );

    expect(opened).toBe(true);
    expect(currentDocument().id).toBe(A);
    expect(currentDocument().snapshot().title).toBe("Harbour walk");
    expect(fx.all().map((e) => e.id)).toEqual([`el-${A}`]);
    expect(notify.success).toHaveBeenCalledWith('Opened "Harbour walk"');
  });

  it("keeps the changes to the open map in My maps before it opens another", async () => {
    await store.save(savedFile(A, "Harbour walk", "2026-05-02T00:00:00.000Z"));
    const current = openEditedMap("Field sites");

    await openSavedMap({ api: fx.api, persistence, history, notify }, A);

    const listed = await store.list();
    expect(listed.map((m) => m.id).sort()).toEqual([A, current].sort());
    expect(listed.find((m) => m.id === current)?.title).toBe("Field sites");
  });

  it("asks first when the changes to the open map cannot be kept, and a no opens nothing", async () => {
    await store.save(savedFile(A, "Harbour walk", "2026-05-02T00:00:00.000Z"));
    const current = openEditedMap();
    persistence
      .getState()
      .setForceSave(() => Promise.reject(new Error("quota")));
    const confirmLoss = vi.fn(async () => false);

    const opened = await openSavedMap(
      { api: fx.api, persistence, history, notify, confirmLoss },
      A,
    );

    expect(confirmLoss).toHaveBeenCalledTimes(1);
    expect(opened).toBe(false);
    expect(currentDocument().id).toBe(current);
  });

  it("does not ask when the open map is kept", async () => {
    await store.save(savedFile(A, "Harbour walk", "2026-05-02T00:00:00.000Z"));
    openEditedMap();
    const confirmLoss = vi.fn(async () => false);

    await openSavedMap(
      { api: fx.api, persistence, history, notify, confirmLoss },
      A,
    );

    expect(confirmLoss).not.toHaveBeenCalled();
    expect(currentDocument().id).toBe(A);
  });

  it("tells the user when the map is no longer saved", async () => {
    const current = openEditedMap();

    const opened = await openSavedMap(
      { api: fx.api, persistence, history, notify },
      B,
    );

    expect(opened).toBe(false);
    expect(currentDocument().id).toBe(current);
    expect(notify.error).toHaveBeenCalledWith(
      "This map is not saved in this browser now.",
    );
  });
});

describe("distinctTitles", () => {
  const C = "01J0000000000000000000000C";

  it("numbers repeated titles in the order the maps were made", () => {
    const titles = distinctTitles([
      { id: C, title: "Untitled map" },
      { id: A, title: "Untitled map" },
      { id: B, title: "Field sites" },
    ]);
    expect(titles.get(A)).toBe("Untitled map");
    expect(titles.get(C)).toBe("Untitled map 2");
    expect(titles.get(B)).toBe("Field sites");
  });

  it("skips a number another map already has as its title", () => {
    const titles = distinctTitles([
      { id: A, title: "Untitled map" },
      { id: B, title: "Untitled map 2" },
      { id: C, title: "Untitled map" },
    ]);
    expect(titles.get(C)).toBe("Untitled map 3");
    expect(titles.get(B)).toBe("Untitled map 2");
  });
});

describe("copyOfSharedMap", () => {
  it("is the same map under a new id and new dates", () => {
    const shared = savedFile(A, "Wells", "2026-05-02T00:00:00.000Z");
    const copy = copyOfSharedMap(shared, new Date("2026-10-01T00:00:00Z"));
    expect(copy.manifest.id).not.toBe(A);
    expect(copy.manifest.title).toBe("Wells");
    expect(copy.manifest.createdAt).toBe("2026-10-01T00:00:00.000Z");
    expect(copy.manifest.updatedAt).toBe("2026-10-01T00:00:00.000Z");
    expect(copy.manifest.camera).toEqual(shared.manifest.camera);
    expect(copy.scene).toBe(shared.scene);
    expect(shared.manifest.id).toBe(A);
  });

  it("takes a number when a map here already has the name", () => {
    const shared = savedFile(A, "Wells", "2026-05-02T00:00:00.000Z");
    const named = (...taken: string[]) =>
      copyOfSharedMap(shared, undefined, taken).manifest.title;
    expect(named("Dams")).toBe("Wells");
    expect(named("Wells")).toBe("Wells 2");
    expect(named("Wells", "Wells 2")).toBe("Wells 3");
  });
});

describe("startNewMap", () => {
  it("asks before it drops changes that a read-only tab cannot save, and a no keeps the map", async () => {
    const before = openEditedMap();
    // As usePersistenceWiring: a read-only tab saves nothing, without an error.
    persistence.getState().setForceSave(async () => {});
    persistence.getState().setReadOnly(true);
    const confirmLoss = vi.fn(async () => false);

    const opened = await startNewMap({
      api: fx.api,
      persistence,
      history,
      notify,
      confirmLoss,
    });

    expect(confirmLoss).toHaveBeenCalledTimes(1);
    expect(opened).toBe(false);
    expect(currentDocument().id).toBe(before);
  });

  it("opens from a read-only tab with no changes, without a question", async () => {
    const before = openEditedMap();
    history.markSaved(history.position);
    persistence.getState().setReadOnly(true);
    const confirmLoss = vi.fn(async () => false);

    await startNewMap({
      api: fx.api,
      persistence,
      history,
      notify,
      confirmLoss,
    });

    expect(confirmLoss).not.toHaveBeenCalled();
    expect(currentDocument().id).not.toBe(before);
  });

  it("opens a blank map and saves it in My maps", async () => {
    const before = openEditedMap();

    await startNewMap({ api: fx.api, persistence, history, notify });

    const doc = currentDocument();
    expect(doc.id).not.toBe(before);
    expect(fx.all()).toEqual([]);
    expect((await store.list()).map((m) => m.id)).toContain(doc.id);
  });

  it("gives each new map a name of its own, which it keeps when another is deleted", async () => {
    openEditedMap();
    const ctx = { api: fx.api, persistence, history, notify };
    await startNewMap(ctx);
    const first = currentDocument().id;
    await startNewMap(ctx);
    const second = currentDocument();

    expect(second.snapshot().title).toBe("Untitled map 2");
    await deleteSavedMap(ctx, first);
    expect((await store.list()).find((m) => m.id === second.id)?.title).toBe(
      "Untitled map 2",
    );
  });

  it("still opens a new map when the saved maps cannot be listed", async () => {
    const before = openEditedMap();
    persistence.getState().setPersistenceStore({
      ...store,
      list: () => Promise.reject(new Error("no list")),
    });

    await startNewMap({ api: fx.api, persistence, history, notify });

    expect(currentDocument().id).not.toBe(before);
    expect(currentDocument().snapshot().title).toBe("Untitled map");
  });
});

describe("deleteSavedMap", () => {
  it("deletes another map and leaves the open map open", async () => {
    await store.save(savedFile(A, "Harbour walk", "2026-05-02T00:00:00.000Z"));
    const current = openEditedMap();

    await deleteSavedMap({ api: fx.api, persistence, history, notify }, A);

    expect(currentDocument().id).toBe(current);
    expect((await store.list()).map((m) => m.id)).not.toContain(A);
    expect(notify.success).toHaveBeenCalledWith('Deleted "Harbour walk"');
  });

  it("names maps with one title as My maps does, when it opens or deletes one", async () => {
    await store.save(savedFile(A, "Untitled map", "2026-05-02T00:00:00.000Z"));
    await store.save(savedFile(B, "Untitled map", "2026-05-03T00:00:00.000Z"));
    openEditedMap();
    const ctx = { api: fx.api, persistence, history, notify };

    await openSavedMap(ctx, B);
    expect(notify.success).toHaveBeenLastCalledWith('Opened "Untitled map 2"');

    await openSavedMap(ctx, A);
    await deleteSavedMap(ctx, B);
    expect(notify.success).toHaveBeenLastCalledWith('Deleted "Untitled map 2"');
  });

  it("starts a new map when it deletes the open map", async () => {
    const current = openEditedMap("Field sites");
    await persistence.getState().forceSave();

    await deleteSavedMap(
      { api: fx.api, persistence, history, notify },
      current,
    );

    expect(currentDocument().id).not.toBe(current);
    expect(fx.all()).toEqual([]);
    expect((await store.list()).map((m) => m.id)).not.toContain(current);
  });
});
