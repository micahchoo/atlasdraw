// SPDX-License-Identifier: AGPL-3.0-only
//
// The My maps dialog over the real PersistenceStore (fake-indexeddb) and the
// real open Document. Excalidraw is the only stand-in.

import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

import type { AtlasdrawDocument } from "@atlasdraw/data";

import * as downloadModule from "../../lib/download";
import { MyMapsDialog } from "../MyMapsDialog";
import { makeBackup } from "../../state/backup";
import {
  createDocument,
  currentDocument,
  openDocument,
} from "../../state/document";
import { toFile } from "../../state/documentIO";
import {
  createPersistenceStore,
  type PersistenceStore,
} from "../../state/persistence";
import { sceneOf } from "../../state/scene";
import {
  createPersistenceState,
  type PersistenceStateStore,
} from "../../state/persistenceState";
import { createHistory, type EditorHistory } from "../../session/history";
import {
  makeFakeExcalidraw,
  type FakeExcalidraw,
} from "../../state/__tests__/fixtures/documentWorld";

const A = "01J0000000000000000000000A";
const B = "01J0000000000000000000000B";
const NOW = Date.parse("2026-10-01T12:00:00.000Z");

const savedFile = (
  id: string,
  title: string,
  updatedAt: string,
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
    { id: `el-${id}`, type: "rectangle", x: 0, y: 0, width: 1, height: 1 },
  ] as unknown as AtlasdrawDocument["scene"],
  layers: new Map(),
  styleRef: {},
  files: new Map(),
});

let n = 0;
let store: PersistenceStore;
let fx: FakeExcalidraw;
/** The editor's autosave state; a new one for every case. */
let persistence: PersistenceStateStore;
let history: EditorHistory;

beforeEach(() => {
  store = createPersistenceStore({ dbName: `my-maps-ui-${++n}` });
  persistence = createPersistenceState();
  history = createHistory();
  persistence.getState().setPersistenceStore(store);
  persistence.getState().setForceSave(async () => {
    await store.save(toFile(currentDocument()));
  });
  fx = makeFakeExcalidraw();
  openDocument(createDocument({ title: "Blank" }, sceneOf(fx.api)));
});

afterEach(async () => {
  cleanup();
  persistence.getState().setPersistenceStore(null);
  await store.close();
});

function renderDialog() {
  const onClose = vi.fn();
  const notify = { success: vi.fn(), error: vi.fn() };
  render(
    <MyMapsDialog
      excalidrawAPI={fx.api}
      persistence={persistence}
      history={history}
      notify={notify}
      onClose={onClose}
      now={() => NOW}
    />,
  );
  return { onClose, notify };
}

async function seedTwoMaps() {
  await store.save(savedFile(A, "Harbour walk", "2026-10-01T11:55:00.000Z"));
  await store.save(savedFile(B, "Field sites", "2026-09-28T12:00:00.000Z"));
}

describe("MyMapsDialog", () => {
  it("lists a map from a newer Atlasdraw as needing it, and does not offer to open it", async () => {
    await seedTwoMaps();
    // What a newer build writes beside its bytes.
    const { openDB } = await import("idb");
    const db = await openDB(`my-maps-ui-${n}`, 1);
    const summary = await db.get("state", `summary:${A}`);
    await db.put("state", { ...summary, version: 99 }, `summary:${A}`);
    db.close();
    renderDialog();

    const rows = await screen.findAllByTestId("my-maps-row");
    const newer = rows.find((r) => r.textContent?.includes("Harbour walk"))!;
    expect(newer.textContent).toContain("Needs a newer Atlasdraw");
    const open = within(newer).getByRole("button", {
      name: "Open Harbour walk",
    }) as HTMLButtonElement;
    expect(open.disabled).toBe(true);
  });

  it("is a labelled dialog that lists the maps, the last changed first", async () => {
    await seedTwoMaps();
    renderDialog();

    const dialog = screen.getByRole("dialog", { name: "My maps" });
    const list = await within(dialog).findByRole("list", { name: "My maps" });
    const rows = await within(list).findAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining("Harbour walk"),
      expect.stringContaining("Field sites"),
    ]);
    expect(rows[0].textContent).toContain("5 minutes ago");
    expect(rows[1].textContent).toContain("3 days ago");
  });

  it("numbers maps that share a title, so each row can be told apart", async () => {
    await store.save(savedFile(A, "Untitled map", "2026-10-01T11:55:00.000Z"));
    await store.save(savedFile(B, "Untitled map", "2026-10-01T11:50:00.000Z"));
    renderDialog();

    const rows = await screen.findAllByTestId("my-maps-row");
    expect(rows.map((r) => r.querySelector("span")?.textContent)).toEqual([
      "Untitled map",
      "Untitled map 2",
    ]);
    expect(
      within(rows[1]).getByRole("button", { name: "Open Untitled map 2" }),
    ).toBeTruthy();
  });

  it("says how to make a map when there are none", async () => {
    renderDialog();

    expect(
      await screen.findByText(
        "You have no saved maps. Draw on the map or import a file. Atlasdraw then saves your map here.",
      ),
    ).toBeTruthy();
  });

  it("makes one map when New map is pressed again before the first is saved", async () => {
    await seedTwoMaps();
    const { onClose } = renderDialog();
    await screen.findAllByTestId("my-maps-row");
    const button = screen.getByTestId("my-maps-new");
    let firstSaved = false;
    let pressedAgain = false;
    persistence.getState().setForceSave(async () => {
      const file = toFile(currentDocument());
      if (pressedAgain) {
        await store.save(file);
        return;
      }
      pressedAgain = true;
      fireEvent.click(button);
      // The second press has all the time it needs to make a map.
      await new Promise((r) => setTimeout(r, 50));
      await store.save(file);
      firstSaved = true;
    });

    fireEvent.click(button);

    await waitFor(() => expect(firstSaved).toBe(true));
    expect(await store.list()).toHaveLength(3);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("opens a map and closes", async () => {
    await seedTwoMaps();
    const { onClose } = renderDialog();

    fireEvent.click(
      await screen.findByRole("button", { name: "Open Field sites" }),
    );

    await waitFor(() => expect(currentDocument().id).toBe(B));
    // The map's name is read first, then the dialog closes.
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("shows which map is open and does not offer to open it again", async () => {
    await seedTwoMaps();
    openDocument(
      createDocument({ id: A, title: "Harbour walk" }, sceneOf(fx.api)),
    );
    renderDialog();

    const open = await screen.findByRole("button", {
      name: "Open Harbour walk",
    });
    expect(open.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("Open now")).toBeTruthy();
  });

  it("deletes a map after an in-page confirm", async () => {
    await seedTwoMaps();
    renderDialog();

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete Field sites" }),
    );
    const confirm = screen.getByRole("alertdialog", { name: "Delete map?" });
    fireEvent.click(
      within(confirm).getByRole("button", { name: "Delete map" }),
    );

    await waitFor(() => expect(screen.queryByText("Field sites")).toBeNull());
    expect((await store.list()).map((m) => m.id)).toEqual([A]);
  });

  it("asks in red before it deletes", async () => {
    await seedTwoMaps();
    renderDialog();

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete Field sites" }),
    );

    expect(
      screen.getByTestId("confirm-dialog-confirm").getAttribute("data-tone"),
    ).toBe("destructive");
  });

  it("keeps the map when the confirm is cancelled", async () => {
    await seedTwoMaps();
    renderDialog();

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete Field sites" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect((await store.list()).map((m) => m.id)).toEqual([A, B]);
  });

  it("starts a new map and closes", async () => {
    const before = currentDocument().id;
    const { onClose } = renderDialog();

    fireEvent.click(screen.getByRole("button", { name: "New map" }));

    await waitFor(() => expect(currentDocument().id).not.toBe(before));
    // The new map is saved first, then the dialog closes.
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("closes on Escape", async () => {
    const { onClose } = renderDialog();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Escape answers its question no and leaves the dialog open", async () => {
    await seedTwoMaps();
    fx.setElements([{ id: "drawn", type: "ellipse" }]);
    openDocument(createDocument({ title: "Fresh work" }, sceneOf(fx.api)));
    const fresh = currentDocument().id;
    history.record({ undo: () => {}, redo: () => {} });
    persistence.getState().setForceSave(async () => {
      throw new Error("quota");
    });
    const { onClose } = renderDialog();
    fireEvent.click(
      await screen.findByRole("button", { name: "Open Field sites" }),
    );
    const question = await screen.findByRole("alertdialog", {
      name: "Open another map?",
    });

    fireEvent.keyDown(within(question).getByTestId("confirm-dialog-cancel"), {
      key: "Escape",
    });

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "My maps" })).toBeTruthy();
    expect(currentDocument().id).toBe(fresh);
  });

  it("lists the open map's latest changes", async () => {
    fx.setElements([{ id: "drawn", type: "ellipse" }]);
    openDocument(createDocument({ title: "Fresh work" }, sceneOf(fx.api)));
    history.record({ undo: () => {}, redo: () => {} });
    renderDialog();

    expect(await screen.findByText("Fresh work")).toBeTruthy();
  });

  it("Back up my maps downloads one file with the maps", async () => {
    await seedTwoMaps();
    const download = vi
      .spyOn(downloadModule, "downloadBlob")
      .mockImplementation(() => {});
    const { notify } = renderDialog();
    await screen.findAllByTestId("my-maps-row");

    fireEvent.click(screen.getByTestId("my-maps-backup"));

    await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    expect(download.mock.calls[0]![1]).toMatch(/^atlasdraw-backup-.*\.json$/);
    expect(notify.success).toHaveBeenCalledWith(
      expect.stringMatching(/2 maps/i),
    );
  });

  it("Back up my maps pressed twice makes one file, and the button says it is at work", async () => {
    await seedTwoMaps();
    const download = vi
      .spyOn(downloadModule, "downloadBlob")
      .mockImplementation(() => {});
    download.mockClear();
    const { notify } = renderDialog();
    await screen.findAllByTestId("my-maps-row");
    const backup = screen.getByTestId<HTMLButtonElement>("my-maps-backup");
    const restore = screen.getByTestId<HTMLButtonElement>("my-maps-restore");
    backup.focus();

    fireEvent.click(backup);
    const during = {
      text: backup.textContent,
      ariaDisabled: backup.getAttribute("aria-disabled"),
      // A disabled button would lose the focus.
      focused: document.activeElement === backup && !backup.disabled,
      restoreOff: restore.disabled,
    };
    fireEvent.click(backup);

    await waitFor(() => expect(notify.success).toHaveBeenCalled());
    // A second backup would end after the first; give it the time to.
    await makeBackup(store);
    await makeBackup(store);
    expect(download).toHaveBeenCalledTimes(1);
    expect(during).toEqual({
      text: "Backing up…",
      ariaDisabled: "true",
      focused: true,
      restoreOff: true,
    });

    expect(backup.textContent).toBe("Back up my maps");
    expect(restore.disabled).toBe(false);
    fireEvent.click(backup);
    await waitFor(() => expect(download).toHaveBeenCalledTimes(2));
  });

  it("a backup that failed can be tried again", async () => {
    await seedTwoMaps();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { notify } = renderDialog();
    await screen.findAllByTestId("my-maps-row");
    const backup = screen.getByTestId("my-maps-backup");
    persistence.getState().setPersistenceStore({
      ...store,
      list: () => Promise.reject(new Error("no database")),
    });

    fireEvent.click(backup);
    expect(backup.textContent).toBe("Backing up…");

    await waitFor(() => expect(notify.error).toHaveBeenCalled());
    await waitFor(() => expect(backup.textContent).toBe("Back up my maps"));
  });

  it("Restore a backup says it is at work, and no backup starts meanwhile", async () => {
    await seedTwoMaps();
    const file = await makeBackup(store);
    const { notify } = renderDialog();
    await screen.findAllByTestId("my-maps-row");
    const backup = screen.getByTestId<HTMLButtonElement>("my-maps-backup");
    const restore = screen.getByTestId<HTMLButtonElement>("my-maps-restore");

    fireEvent.change(screen.getByTestId("my-maps-restore-input"), {
      target: { files: [new File([file.blob], "backup.json")] },
    });
    expect(restore.textContent).toBe("Restoring…");
    expect(restore.getAttribute("aria-disabled")).toBe("true");
    expect(backup.disabled).toBe(true);

    await waitFor(() => expect(notify.success).toHaveBeenCalled());
    await waitFor(() => expect(restore.textContent).toBe("Restore a backup"));
    expect(backup.disabled).toBe(false);
  });

  it("Restore a backup adds the maps it holds to the list", async () => {
    await seedTwoMaps();
    const backup = await makeBackup(store);
    await store.remove(B);
    const { notify } = renderDialog();
    await screen.findAllByTestId("my-maps-row");

    fireEvent.change(screen.getByTestId("my-maps-restore-input"), {
      target: {
        files: [
          new File([backup.blob], "backup.json", { type: "application/json" }),
        ],
      },
    });

    await waitFor(() =>
      expect(screen.getAllByTestId("my-maps-row")).toHaveLength(2),
    );
    expect(notify.success).toHaveBeenCalledWith(
      expect.stringMatching(/added 1 map/i),
    );
  });

  /** Cut a saved map's bytes short. */
  async function damage(id: string) {
    const { openDB } = await import("idb");
    const db = await openDB(`my-maps-ui-${n}`, 1);
    const { bytes, type } = await db.get("state", `doc:${id}`);
    await db.put("state", { bytes: bytes.slice(0, 100), type }, `doc:${id}`);
    db.close();
  }

  it("Back up my maps names a map that is not in the file", async () => {
    await seedTwoMaps();
    await damage(A);
    const download = vi
      .spyOn(downloadModule, "downloadBlob")
      .mockImplementation(() => {});
    download.mockClear();
    const { notify } = renderDialog();
    await screen.findAllByTestId("my-maps-row");

    fireEvent.click(screen.getByTestId("my-maps-backup"));

    await waitFor(() =>
      expect(notify.error).toHaveBeenCalledWith(
        "Downloaded a backup of 1 map. 1 could not be read: Harbour walk.",
      ),
    );
    expect(download).toHaveBeenCalledTimes(1);
    expect(notify.success).not.toHaveBeenCalled();
  });

  it("Back up my maps downloads no file when it can read no map", async () => {
    await seedTwoMaps();
    await damage(A);
    await damage(B);
    const download = vi
      .spyOn(downloadModule, "downloadBlob")
      .mockImplementation(() => {});
    download.mockClear();
    const { notify } = renderDialog();
    await screen.findAllByTestId("my-maps-row");

    fireEvent.click(screen.getByTestId("my-maps-backup"));

    await waitFor(() =>
      expect(notify.error).toHaveBeenCalledWith(
        "No backup was made. 2 could not be read: Harbour walk, Field sites.",
      ),
    );
    expect(download).not.toHaveBeenCalled();
  });

  it("Restore a backup names the maps it could not read, the first three", async () => {
    const names = ["Gate plan", "Site visit", "Ridge", "Creek"];
    const { notify } = renderDialog();
    await screen.findByTestId("my-maps-empty");

    fireEvent.change(screen.getByTestId("my-maps-restore-input"), {
      target: {
        files: [
          new File(
            [
              JSON.stringify({
                format: "atlasdraw-backup",
                version: 1,
                maps: names.map((title, i) => ({ id: `${A}${i}`, title })),
              }),
            ],
            "backup.json",
          ),
        ],
      },
    });

    await waitFor(() =>
      expect(notify.error).toHaveBeenCalledWith(
        "Added 0 maps. 4 could not be read: Gate plan, Site visit, Ridge, and 1 more.",
      ),
    );
    expect(notify.success).not.toHaveBeenCalled();
  });

  it("says so when the file is not a backup", async () => {
    const { notify } = renderDialog();
    await screen.findByTestId("my-maps-empty");

    fireEvent.change(screen.getByTestId("my-maps-restore-input"), {
      target: { files: [new File(["{}"], "other.json")] },
    });

    await waitFor(() =>
      expect(notify.error).toHaveBeenCalledWith(
        expect.stringMatching(/not an Atlasdraw backup/),
      ),
    );
  });
});
