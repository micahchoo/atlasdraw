// SPDX-License-Identifier: AGPL-3.0-only
//
// A backup of this browser's maps, and its restore into another browser. The
// real PersistenceStore, on fake-indexeddb.

import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";

import type { AtlasdrawDocument } from "@atlasdraw/data";

import { makeBackup, restoreBackupFile } from "../backup";
import { createPersistenceStore, type PersistenceStore } from "../persistence";

const A = "01J0000000000000000000000A";
const B = "01J0000000000000000000000B";

const doc = (id: string, title: string): AtlasdrawDocument => ({
  manifest: {
    id,
    version: 2,
    title,
    createdAt: "2026-05-06T00:00:00.000Z",
    updatedAt: "2026-05-06T00:00:00.000Z",
    basemap: { type: "registry", id: "default" },
    camera: { center: [0, 0], zoom: 4, bearing: 0, pitch: 0 },
    world: { z0: 22, origin: { x: 0, y: 0 } },
    layers: [],
    permissions: { publicView: false },
  },
  scene: [],
  layers: new Map(),
  styleRef: {},
  files: new Map(),
});

/** A Blob's text. jsdom's Blob has no text(). */
const textOf = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });

let n = 0;
let stores: PersistenceStore[] = [];
const freshStore = () => {
  const store = createPersistenceStore({ dbName: `backup-${++n}` });
  stores.push(store);
  return store;
};

afterEach(async () => {
  await Promise.all(stores.map((s) => s.close()));
  stores = [];
});

describe("makeBackup", () => {
  it("holds every saved map", async () => {
    const store = freshStore();
    await store.save(doc(A, "Harbour"));
    await store.save(doc(B, "Ridge"));

    const backup = await makeBackup(store, new Date("2026-10-01T12:00:00Z"));
    const body = JSON.parse(await textOf(backup.blob));

    expect(backup.fileName).toBe("atlasdraw-backup-2026-10-01.json");
    expect(backup.maps).toBe(2);
    expect(body.format).toBe("atlasdraw-backup");
    expect(body.maps.map((m: { title: string }) => m.title).sort()).toEqual([
      "Harbour",
      "Ridge",
    ]);
  });

  it("does not change which map a reload opens", async () => {
    const store = freshStore();
    await store.save(doc(A, "Harbour"));
    await store.save(doc(B, "Ridge"));

    await makeBackup(store);

    expect((await store.load())?.manifest.id).toBe(B);
  });
});

describe("restoreBackupFile", () => {
  it("another browser gets the maps", async () => {
    const before = freshStore();
    await before.save(doc(A, "Harbour"));
    const backup = await makeBackup(before);
    const after = freshStore();

    const result = await restoreBackupFile(after, backup.blob);

    expect(result).toEqual({ added: 1, kept: 0 });
    expect((await after.list()).map((m) => m.title)).toEqual(["Harbour"]);
  });

  it("keeps a map this browser already holds", async () => {
    const store = freshStore();
    await store.save(doc(A, "Harbour"));
    const backup = await makeBackup(store);
    await store.save({ ...doc(A, "Harbour, edited here") });

    const result = await restoreBackupFile(store, backup.blob);

    expect(result).toEqual({ added: 0, kept: 1 });
    expect((await store.list())[0]?.title).toBe("Harbour, edited here");
  });

  it("reads a backup from before 2026-12, which also has a list of servers", async () => {
    const before = freshStore();
    await before.save(doc(A, "Harbour"));
    const body = JSON.parse(await textOf((await makeBackup(before)).blob));
    const old = new Blob([
      JSON.stringify({ ...body, servers: [{ documentId: A, writeKey: "k" }] }),
    ]);

    expect(await restoreBackupFile(freshStore(), old)).toEqual({
      added: 1,
      kept: 0,
    });
  });

  it("refuses a file that is not a backup, and changes nothing", async () => {
    const store = freshStore();

    await expect(
      restoreBackupFile(store, new Blob(['{"format":"other"}'])),
    ).rejects.toThrow(/not an Atlasdraw backup/);
    await expect(
      restoreBackupFile(store, new Blob(["not json"])),
    ).rejects.toThrow(/not an Atlasdraw backup/);
    expect(await store.list()).toEqual([]);
  });
});
