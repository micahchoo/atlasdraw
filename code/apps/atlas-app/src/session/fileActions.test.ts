// SPDX-License-Identifier: AGPL-3.0-only
//
// Save and Open: the .atlasdraw file is the one way in and out of the
// editor. Real document IO; the file picker is the one thing faked.

import "fake-indexeddb/auto";
import { deleteDB } from "idb";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { read, write, type AtlasdrawDocument } from "@atlasdraw/data";

import { usePersistenceWiring } from "../hooks/usePersistenceWiring";
import {
  createDocument,
  currentDocument,
  openDocument,
  useDocumentStore,
} from "../state/document";
import { hasUnsavedWork, markSavedToFile } from "../state/documentIO";
import { admittedOf } from "../state/__tests__/fixtures/admitted";
import { createPersistenceStore } from "../state/persistence";
import { editorScene } from "../state/scene";
import {
  FakeCameraMap,
  geoRect,
  makeFakeExcalidraw,
  savedDocument,
} from "../state/__tests__/fixtures/documentWorld";

import { createSession, type EditorSession } from "./EditorSession";
import { openMap, openSceneFile, saveMap } from "./fileActions";

import type { PersistenceStore } from "../state/persistence";
import type * as maplibregl from "maplibre-gl";

/** The picker: what Save wrote, and what Open will hand back. */
function fakeDisk(session: EditorSession) {
  const disk = {
    written: [] as AtlasdrawDocument[],
    next: null as AtlasdrawDocument | null,
    fail: null as unknown,
    opened: 0,
  };
  const store = {
    saveToDisk: async (doc: AtlasdrawDocument) => {
      if (disk.fail) {
        throw disk.fail;
      }
      disk.written.push(doc);
    },
    openFromDisk: async () => {
      disk.opened += 1;
      if (disk.fail) {
        throw disk.fail;
      }
      return disk.next;
    },
    openedFromFile: () => {},
  } as unknown as PersistenceStore;
  session.persistence.setState({ persistenceStore: store });
  return disk;
}

function editorSession(): {
  session: EditorSession;
  map: FakeCameraMap;
} {
  const session = createSession({
    store: useDocumentStore,
    scene: editorScene,
    notify: { success: () => {}, error: () => {} },
  });
  const fx = makeFakeExcalidraw();
  const map = new FakeCameraMap({ center: [2.35, 48.85], zoom: 9 });
  session.view.getState().setApi(fx.api);
  session.view.getState().setMap(map as unknown as maplibregl.Map);
  return { session, map };
}

async function fileOnDisk(): Promise<AtlasdrawDocument> {
  return (await admittedOf(await write(savedDocument()))).doc;
}

/** A file on the user's disk: Save writes to it, or Open or a drop brings it. */
function onDisk(name: string, ...parts: Blob[]) {
  const writes: Blob[] = [];
  const handle = {
    name,
    createWritable: async () => ({
      write: async (blob: Blob) => void writes.push(blob),
      close: async () => {},
    }),
    getFile: async () => new File(parts, name),
  };
  return { writes, handle };
}

const notify = () => ({ success: vi.fn(), error: vi.fn() });

beforeEach(() => {
  openDocument(createDocument({ title: "Field notes" }));
});

describe("saveMap", () => {
  it("writes the open map, at the camera the user sees, and marks it saved", async () => {
    const { session } = editorSession();
    const disk = fakeDisk(session);
    const n = notify();

    await saveMap(session, n);

    expect(disk.written).toHaveLength(1);
    const [file] = disk.written;
    expect(file.manifest.title).toBe("Field notes");
    expect(file.manifest.camera.center).toEqual([2.35, 48.85]);
    expect(file.manifest.camera.zoom).toBe(9);
    expect(hasUnsavedWork(currentDocument())).toBe(false);
    expect(n.success).toHaveBeenCalledWith("Map saved as .atlasdraw");
  });

  it("a dismissed picker is a choice, not a failure: no message", async () => {
    const { session } = editorSession();
    const disk = fakeDisk(session);
    disk.fail = new DOMException("dismissed", "AbortError");
    const n = notify();

    await saveMap(session, n);

    expect(n.error).not.toHaveBeenCalled();
    expect(n.success).not.toHaveBeenCalled();
  });

  it("a failed write says so", async () => {
    const { session } = editorSession();
    const disk = fakeDisk(session);
    disk.fail = new Error("disk full");
    const n = notify();

    await saveMap(session, n);

    expect(n.error).toHaveBeenCalledWith("Couldn't save the map — disk full");
  });

  it("does nothing before the drawing mounts", async () => {
    const { session } = editorSession();
    const disk = fakeDisk(session);
    session.view.getState().setApi(null);

    await saveMap(session, notify());

    expect(disk.written).toHaveLength(0);
  });
});

describe("openMap", () => {
  it("opens the file in place of the open map and moves the map to its camera", async () => {
    const { session, map } = editorSession();
    const disk = fakeDisk(session);
    disk.next = await fileOnDisk();
    const n = notify();

    await openMap(session, n, async () => true);

    expect(currentDocument().id).toBe(disk.next.manifest.id);
    expect(map.getCenter().lng).toBeCloseTo(
      disk.next.manifest.camera.center[0],
    );
    // A file just opened holds no work that is not in a file.
    expect(hasUnsavedWork(currentDocument())).toBe(false);
    expect(n.success).toHaveBeenCalledTimes(1);
  });

  it("asks before it replaces unsaved work, and opens nothing on No", async () => {
    const { session } = editorSession();
    const disk = fakeDisk(session);
    disk.next = await fileOnDisk();
    const before = currentDocument();
    before.dispatch({ type: "rename-document", title: "Changed" });
    const confirm = vi.fn(async () => false);
    // The open map holds a layer, so it is not blank.
    before.dispatch({
      type: "add-tile-layer",
      id: "tl:a",
      label: "A",
      url: "https://tiles.example/{z}/{x}/{y}.png",
    });

    await openMap(session, notify(), confirm);

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(disk.opened).toBe(0);
    expect(currentDocument()).toBe(before);
  });

  it("does not ask when the open map is in a file", async () => {
    const { session } = editorSession();
    const disk = fakeDisk(session);
    disk.next = await fileOnDisk();
    markSavedToFile(currentDocument());
    const confirm = vi.fn(async () => false);

    await openMap(session, notify(), confirm);

    expect(confirm).not.toHaveBeenCalled();
    expect(disk.opened).toBe(1);
  });

  it("a file that does not read says so", async () => {
    const { session } = editorSession();
    const disk = fakeDisk(session);
    disk.fail = new Error("not a zip");
    const n = notify();

    await openMap(session, n, async () => true);

    expect(n.error).toHaveBeenCalledTimes(1);
  });
});

describe("an older file of the open map, opened before the autosave of an edit", () => {
  const shapesOf = (doc: AtlasdrawDocument | null) =>
    doc?.scene.map((e) => (e as { id: string }).id);
  const mapOf = (...shapes: string[]) =>
    savedDocument({
      scene: shapes.map((s) =>
        geoRect(s),
      ) as unknown as AtlasdrawDocument["scene"],
    });

  let disk: PersistenceStore;

  afterEach(async () => {
    cleanup();
    await disk.close();
    // Waits until the editor's store has closed too.
    await deleteDB("atlasdraw-autosave");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** The editor on the saved map, and an edit that autosave still holds. */
  async function editedMap() {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const older = await write(mapOf("one"));
    // The pickers: Open gives the older file, Save a new one.
    const opened = onDisk("opened.atlasdraw", older);
    const chosen = onDisk("chosen.atlasdraw");
    const picker = vi.fn(async () => chosen.handle);
    vi.stubGlobal("showSaveFilePicker", picker);
    vi.stubGlobal("showOpenFilePicker", async () => [opened.handle]);
    disk = createPersistenceStore({ tabStorage: null });
    await disk.save(mapOf("one"));

    // The editor, with the real store and the real autosave.
    const { session } = editorSession();
    const drawing = makeFakeExcalidraw();
    session.view.getState().setApi(drawing.api);
    const n = notify();
    renderHook(() => usePersistenceWiring(session, drawing.api, n));
    await waitFor(() =>
      expect(session.persistence.getState().settled).toBe(true),
    );
    const { id } = currentDocument();
    const draw = (shape: string) => {
      drawing.setElements([...drawing.all(), geoRect(shape)]);
      session.history.record({ undo: () => {}, redo: () => {} });
    };
    currentDocument().dispatch({ type: "rename-document", title: "Newer" });
    draw("two");
    return {
      session,
      id,
      draw,
      shown: () => drawing.all().map((e) => e.id),
      opened,
      chosen,
      picker,
      open: () => openMap(session, n, async () => true),
    };
  }

  async function keepBoth(session: EditorSession) {
    await waitFor(() =>
      expect(session.view.getState().dialog).toMatchObject({
        kind: "confirm",
        title: "A newer copy of this map is in this browser",
      }),
    );
    session.view.getState().closeDialog();
  }

  it("asks, and Keep both leaves two maps, each with its own content", async () => {
    const { session, id, open } = await editedMap();

    await open();

    await keepBoth(session);
    await waitFor(async () => expect(await disk.list()).toHaveLength(2));
    const copy = (await disk.list()).find((m) => m.id !== id)!;
    expect(shapesOf(await disk.read(id))).toEqual(["one", "two"]);
    expect(shapesOf(await disk.read(copy.id))).toEqual(["one"]);
  });

  it("Keep both: the file stays with the copy, and Save of the newer map asks for its own", async () => {
    const { session, id, open, opened, chosen, picker } = await editedMap();
    await open();
    await keepBoth(session);
    await waitFor(async () => expect(await disk.list()).toHaveLength(2));
    const store = session.persistence.getState().persistenceStore!;

    await store.saveToDisk((await store.read(id))!);

    expect(opened.writes).toHaveLength(0);
    expect(chosen.writes).toHaveLength(1);

    expect(currentDocument().id).not.toBe(id);
    await saveMap(session, notify());

    expect(opened.writes).toHaveLength(1);
    expect(picker).toHaveBeenCalledTimes(1);
  });

  it("Keep both after two tabs saved one map: the map keeps its own file", async () => {
    const { session, id, draw, chosen, picker } = await editedMap();
    await saveMap(session, notify()); // to the file `chosen`
    const theirs = mapOf("one", "other tab");
    theirs.manifest.updatedAt = new Date().toISOString();
    await disk.save(theirs);
    draw("three");
    const store = session.persistence.getState().persistenceStore!;
    void session.persistence.getState().forceSave();
    await keepBoth(session);
    await waitFor(async () => expect(await disk.list()).toHaveLength(2));

    await store.saveToDisk((await store.read(id))!);

    expect(chosen.writes).toHaveLength(2);
    expect(picker).toHaveBeenCalledTimes(1);
  });

  it("Replace makes the file the map's own: a later Keep both leaves it there", async () => {
    const { session, id, open, draw, opened, picker } = await editedMap();
    await open();
    await waitFor(() =>
      expect(session.view.getState().dialog?.kind).toBe("confirm"),
    );
    const dialog = session.view.getState().dialog;
    if (dialog?.kind === "confirm") {
      dialog.answer(true);
    }
    await waitFor(async () =>
      expect(shapesOf(await disk.read(id))).toEqual(["one"]),
    );
    const theirs = mapOf("one", "other tab");
    theirs.manifest.updatedAt = new Date().toISOString();
    // Null: this tab opens the map as it is now, after the Replace.
    await disk.save(theirs, { over: null });
    draw("three");
    void session.persistence.getState().forceSave();
    await keepBoth(session);
    await waitFor(async () => expect(await disk.list()).toHaveLength(2));
    const store = session.persistence.getState().persistenceStore!;

    await store.saveToDisk((await store.read(id))!);

    expect(opened.writes).toHaveLength(1);
    expect(picker).not.toHaveBeenCalled();
  });

  it("Keep both keeps a shape drawn while the refused save ran", async () => {
    const { session, id, open, draw, shown } = await editedMap();
    await open();
    draw("late");

    await keepBoth(session);

    await waitFor(async () => expect(await disk.list()).toHaveLength(2));
    const copy = (await disk.list()).find((m) => m.id !== id)!;
    expect(shown()).toEqual(["one", "late"]);
    expect(shapesOf(await disk.read(copy.id))).toEqual(["one", "late"]);
  });

  it("asks for the edit too when another tab saved the map meanwhile, and loses nothing", async () => {
    const { session, id, open } = await editedMap();
    const theirs = mapOf("one", "other tab");
    theirs.manifest.updatedAt = new Date().toISOString();
    await disk.save(theirs);

    const opening = open();

    await keepBoth(session); // the edit
    await opening;
    await keepBoth(session); // the older file
    await waitFor(async () => expect(await disk.list()).toHaveLength(3));
    expect(shapesOf(await disk.read(id))).toEqual(["one", "other tab"]);
    const copies = (await disk.list()).filter((m) => m.id !== id);
    const shapes = await Promise.all(
      copies.map(async (m) => shapesOf(await disk.read(m.id))),
    );
    expect(shapes).toHaveLength(2);
    expect(shapes).toEqual(expect.arrayContaining([["one"], ["one", "two"]]));
  });
});

describe("a saved map opens again as it was", () => {
  it("round trip through the file", async () => {
    const { session } = editorSession();
    const disk = fakeDisk(session);
    currentDocument().dispatch({ type: "set-basemap", id: "protomaps-dark" });
    await saveMap(session, notify());
    disk.next = await read(await write(disk.written[0]));
    openDocument(createDocument());

    await openMap(session, notify(), async () => true);

    expect(currentDocument().snapshot().title).toBe("Field notes");
    expect(currentDocument().snapshot().basemap).toBe("protomaps-dark");
  });
});

describe("openSceneFile: a scene file dropped on the canvas", () => {
  const excalidrawFile = () =>
    new File(
      [
        JSON.stringify({
          type: "excalidraw",
          version: 2,
          elements: [
            {
              id: "dropped",
              type: "rectangle",
              x: 0,
              y: 0,
              width: 100,
              height: 50,
              angle: 0,
              version: 1,
              versionNonce: 1,
              isDeleted: false,
            },
          ],
          appState: { zoom: { value: 1 }, viewBackgroundColor: "#ffffff" },
        }),
      ],
      "drawing.excalidraw",
      { type: "application/json" },
    );

  it("opens as a new map where the user looks, and leaves the open map alone", async () => {
    const { session, map } = editorSession();
    fakeDisk(session);
    const before = currentDocument();
    const n = notify();

    await openSceneFile(session, excalidrawFile(), null, n, async () => true);

    const opened = currentDocument();
    expect(opened).not.toBe(before);
    // A new id: the open map's saved copy is never written over.
    expect(opened.id).not.toBe(before.id);
    // The camera stays where it was: the new map starts at the user's view,
    // not at Excalidraw's zoom 1 (map zoom 22) in the mid-Atlantic.
    expect(opened.snapshot().camera.center).toEqual([2.35, 48.85]);
    expect(map.getZoom()).toBe(9);
    expect(n.success).toHaveBeenCalledTimes(1);
    expect(n.error).not.toHaveBeenCalled();
  });

  it("saves the open map's pending changes before the new map replaces it", async () => {
    const { session } = editorSession();
    fakeDisk(session);
    // An edit: the open map has changes the autosave has not written.
    session.history.record({ undo: () => {}, redo: () => {} });
    const kept: string[] = [];
    session.persistence.getState().setForceSave(async () => {
      kept.push(currentDocument().id);
    });
    const before = currentDocument();

    await openSceneFile(
      session,
      excalidrawFile(),
      null,
      notify(),
      async () => true,
    );

    // First the open map; then the new map, saved at once.
    expect(kept[0]).toBe(before.id);
    expect(currentDocument()).not.toBe(before);
  });

  it("asks before it replaces unsaved work, and opens nothing on No", async () => {
    const { session } = editorSession();
    fakeDisk(session);
    const before = currentDocument();
    before.dispatch({
      type: "add-tile-layer",
      id: "tl:a",
      label: "A",
      url: "https://tiles.example/{z}/{x}/{y}.png",
    });
    const confirm = vi.fn(async () => false);

    await openSceneFile(session, excalidrawFile(), null, notify(), confirm);

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(currentDocument()).toBe(before);
  });

  it("a file that does not read says so and changes nothing", async () => {
    const { session } = editorSession();
    fakeDisk(session);
    const before = currentDocument();
    const n = notify();

    await openSceneFile(
      session,
      new File(["{not json"], "bad.excalidraw"),
      null,
      n,
      async () => true,
    );

    expect(n.error).toHaveBeenCalledTimes(1);
    expect(currentDocument()).toBe(before);
  });
});

describe("openSceneFile: a map file (.atlasdraw) dropped on the canvas", () => {
  const mapFile = async (name = "field.atlasdraw") =>
    new File([await write(savedDocument())], name);

  let store: PersistenceStore;

  /** An editor with the real store; `pick` is what the save dialog gives. */
  function withRealStore(pick: () => unknown) {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const picker = vi.fn(async () => pick());
    vi.stubGlobal("showSaveFilePicker", picker);
    const { session } = editorSession();
    store = createPersistenceStore({
      dbName: "dropped-map",
      tabStorage: null,
    });
    session.persistence.setState({ persistenceStore: store });
    return { session, picker };
  }

  afterEach(async () => {
    await store?.close();
    await deleteDB("dropped-map");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("opens the map it holds, as Open does, with no file handle either", async () => {
    const { session } = editorSession();
    fakeDisk(session);
    const n = notify();
    const confirm = vi.fn(async () => true);

    await openSceneFile(
      session,
      await mapFile("A.ATLASDRAW"),
      null,
      n,
      confirm,
    );

    const { manifest } = savedDocument();
    expect(currentDocument().id).toBe(manifest.id);
    expect(currentDocument().snapshot().title).toBe(manifest.title);
    expect(n.success).toHaveBeenCalledTimes(1);
    expect(n.error).not.toHaveBeenCalled();
  });

  it("asks before it replaces unsaved work, and opens nothing on No", async () => {
    const { session } = editorSession();
    fakeDisk(session);
    const before = currentDocument();
    before.dispatch({
      type: "add-tile-layer",
      id: "tl:a",
      label: "A",
      url: "https://tiles.example/{z}/{x}/{y}.png",
    });
    const confirm = vi.fn(async () => false);

    await openSceneFile(session, await mapFile(), null, notify(), confirm);

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(currentDocument()).toBe(before);
  });

  it("a damaged file says so and changes nothing", async () => {
    const { session } = editorSession();
    fakeDisk(session);
    const before = currentDocument();
    const n = notify();

    await openSceneFile(
      session,
      new File(["not a zip"], "bad.atlasdraw"),
      null,
      n,
      async () => true,
    );

    expect(n.error).toHaveBeenCalledWith(
      expect.stringContaining("Couldn't open the file"),
    );
    expect(currentDocument()).toBe(before);
  });

  it("Save then writes to the dropped file, never to the file the map had before", async () => {
    const mine = onDisk("mine.atlasdraw");
    const theirs = onDisk("theirs.atlasdraw");
    const { session, picker } = withRealStore(() => mine.handle);
    const yes = async () => true;
    await openSceneFile(session, await mapFile(), null, notify(), yes);
    await saveMap(session, notify());
    expect(mine.writes).toHaveLength(1);

    // An edited copy of the same map comes back, from another file.
    await openSceneFile(session, await mapFile(), theirs.handle, notify(), yes);
    await saveMap(session, notify());

    expect(mine.writes).toHaveLength(1);
    expect(theirs.writes).toHaveLength(1);
    expect(picker).toHaveBeenCalledTimes(1);
  });

  it("Save asks where to write when the drop gave no handle", async () => {
    const mine = onDisk("mine.atlasdraw");
    const chosen = onDisk("chosen.atlasdraw");
    const picks = [mine.handle, chosen.handle];
    const { session } = withRealStore(() => picks.shift());
    const yes = async () => true;
    await openSceneFile(session, await mapFile(), null, notify(), yes);
    await saveMap(session, notify());

    await openSceneFile(session, await mapFile(), null, notify(), yes);
    await saveMap(session, notify());

    expect(mine.writes).toHaveLength(1);
    expect(chosen.writes).toHaveLength(1);
  });

  it("Save after a dropped .excalidraw asks, and never writes over the drawing", async () => {
    const drawing = onDisk("drawing.excalidraw");
    const chosen = onDisk("chosen.atlasdraw");
    const { session } = withRealStore(() => chosen.handle);

    await openSceneFile(
      session,
      new File(
        [JSON.stringify({ type: "excalidraw", elements: [] })],
        "drawing.excalidraw",
      ),
      drawing.handle,
      notify(),
      async () => true,
    );
    await saveMap(session, notify());

    expect(drawing.writes).toHaveLength(0);
    expect(chosen.writes).toHaveLength(1);
  });
});
