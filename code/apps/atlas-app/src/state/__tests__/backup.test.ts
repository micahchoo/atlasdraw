// SPDX-License-Identifier: AGPL-3.0-only
//
// A backup of this browser's maps, and its restore into another browser. The
// real PersistenceStore, on fake-indexeddb.

import "fake-indexeddb/auto";
import { openDB } from "idb";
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

/** Every record of the store made last. */
const records = async (): Promise<Map<string, unknown>> => {
  const db = await openDB(`backup-${n}`);
  const keys = await db.getAllKeys("state");
  const values = await db.getAll("state");
  db.close();
  return new Map(keys.map((key, i) => [String(key), values[i]]));
};

/** Cut a saved map's bytes short, in the store made last. */
const damage = async (id: string) => {
  const db = await openDB(`backup-${n}`);
  const { bytes, type } = await db.get("state", `doc:${id}`);
  await db.put("state", { bytes: bytes.slice(0, 100), type }, `doc:${id}`);
  db.close();
};

/** The backup with the bytes of `id` cut short. */
const cut = async (backup: Blob, id: string): Promise<Blob> => {
  const body = JSON.parse(await textOf(backup));
  for (const map of body.maps) {
    if (map.id === id) {
      map.bytes = map.bytes.slice(0, 100);
    }
  }
  return new Blob([JSON.stringify(body)]);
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

  it("a map saved in another tab since is still newer than the one on screen", async () => {
    const tab = freshStore();
    await tab.save(doc(A, "Harbour"));
    const other = createPersistenceStore({ dbName: `backup-${n}` });
    stores.push(other);
    await other.load();
    await other.save(doc(A, "Harbour, newer"));

    await makeBackup(tab);

    expect((await tab.save(doc(A, "Harbour"))).kind).toBe("conflict");
    expect((await tab.list())[0]?.title).toBe("Harbour, newer");
  });

  it("names a damaged map, holds the others, and changes nothing stored", async () => {
    const store = freshStore();
    await store.save(doc(A, "Harbour"));
    await store.save(doc(B, "Ridge"));
    await damage(A);
    const before = await records();

    const backup = await makeBackup(store);

    expect(backup.maps).toBe(1);
    expect(backup.unreadable).toEqual(["Harbour"]);
    expect(JSON.parse(await textOf(backup.blob)).maps[0].title).toBe("Ridge");
    expect(await records()).toEqual(before);
  });

  it("names two damaged maps with one title as My maps does", async () => {
    const store = freshStore();
    await store.save(doc(A, "Untitled map"));
    await store.save(doc(B, "Untitled map"));
    await damage(A);
    await damage(B);

    expect((await makeBackup(store)).unreadable.sort()).toEqual([
      "Untitled map",
      "Untitled map 2",
    ]);
  });

  it("names a map that a newer Atlasdraw saved", async () => {
    const store = freshStore();
    const newer = doc(A, "Harbour");
    await store.save({
      ...newer,
      manifest: { ...newer.manifest, version: 99 },
    } as unknown as AtlasdrawDocument);

    expect((await makeBackup(store)).unreadable).toEqual(["Harbour"]);
  });
});

describe("restoreBackupFile", () => {
  it("another browser gets the maps", async () => {
    const before = freshStore();
    await before.save(doc(A, "Harbour"));
    const backup = await makeBackup(before);
    const after = freshStore();

    const result = await restoreBackupFile(after, backup.blob);

    expect(result).toEqual({ added: 1, kept: 0, unreadable: [] });
    expect((await after.list()).map((m) => m.title)).toEqual(["Harbour"]);
  });

  it("keeps a map this browser already holds", async () => {
    const store = freshStore();
    await store.save(doc(A, "Harbour"));
    const backup = await makeBackup(store);
    await store.save({ ...doc(A, "Harbour, edited here") });

    const result = await restoreBackupFile(store, backup.blob);

    expect(result).toEqual({ added: 0, kept: 1, unreadable: [] });
    expect((await store.list())[0]?.title).toBe("Harbour, edited here");
  });

  it("adds a map that another tab deleted while this tab had it open", async () => {
    const tab = freshStore();
    await tab.save(doc(A, "Harbour"));
    const backup = await makeBackup(tab);
    const other = createPersistenceStore({ dbName: `backup-${n}` });
    stores.push(other);
    await other.remove(A);
    expect((await tab.save(doc(A, "Harbour, edited"))).kind).toBe("deleted");

    expect(await restoreBackupFile(tab, backup.blob)).toEqual({
      added: 1,
      kept: 0,
      unreadable: [],
    });
    expect((await tab.list()).map((m) => m.title)).toEqual(["Harbour"]);
  });

  it("names a map it cannot read, and adds the others", async () => {
    const before = freshStore();
    await before.save(doc(A, "Harbour"));
    await before.save(doc(B, "Ridge"));
    const backup = await cut((await makeBackup(before)).blob, A);
    const after = freshStore();

    expect(await restoreBackupFile(after, backup)).toEqual({
      added: 1,
      kept: 0,
      unreadable: ["Harbour"],
    });
    expect((await after.list()).map((m) => m.title)).toEqual(["Ridge"]);
  });

  it("goes on after an entry that is not a map", async () => {
    const before = freshStore();
    await before.save(doc(A, "Harbour"));
    const body = JSON.parse(await textOf((await makeBackup(before)).blob));
    body.maps.unshift(null, { id: B, title: "Ridge" });

    expect(
      await restoreBackupFile(freshStore(), new Blob([JSON.stringify(body)])),
    ).toEqual({
      added: 1,
      kept: 0,
      unreadable: ["Untitled map", "Ridge"],
    });
  });

  it("replaces a damaged map from the backup, and keeps the damaged bytes", async () => {
    const store = freshStore();
    await store.save(doc(A, "Harbour"));
    await store.save(doc(B, "Ridge"));
    const backup = await makeBackup(store);
    await damage(A);
    const damaged = (await records()).get(`doc:${A}`);

    expect(await restoreBackupFile(store, backup.blob)).toEqual({
      added: 1,
      kept: 1,
      unreadable: [],
    });

    expect((await store.read(A))?.manifest.title).toBe("Harbour");
    const aside = [...(await records())].filter(([key]) =>
      key.startsWith("quarantine:"),
    );
    expect(aside.map(([, value]) => value)).toEqual([damaged]);
  });

  it("leaves a damaged map alone when the backup's copy is damaged too", async () => {
    const store = freshStore();
    await store.save(doc(A, "Harbour"));
    const backup = await cut((await makeBackup(store)).blob, A);
    await damage(A);
    const before = await records();

    expect(await restoreBackupFile(store, backup)).toEqual({
      added: 0,
      kept: 0,
      unreadable: ["Harbour"],
    });
    expect(await records()).toEqual(before);
  });

  it("does not make a tab's old copy count as the newest", async () => {
    const tab = freshStore();
    await tab.save(doc(A, "Harbour"));
    const backup = await makeBackup(tab);
    const other = createPersistenceStore({ dbName: `backup-${n}` });
    stores.push(other);
    await other.load();
    await other.save(doc(A, "Harbour, newer"));

    await restoreBackupFile(tab, backup.blob);

    expect((await tab.save(doc(A, "Harbour"))).kind).toBe("conflict");
  });

  it("a map that a closed page repairs meanwhile is kept, and still newer than the one on screen", async () => {
    const tab = freshStore();
    await tab.save(doc(A, "Harbour"));
    const backup = await makeBackup(tab);
    const other = createPersistenceStore({ dbName: `backup-${n}` });
    stores.push(other);
    await other.load();
    await other.save(doc(A, "Harbour, newer"));
    other.keep(doc(A, "Harbour, last edit"));
    await damage(A);

    expect(await restoreBackupFile(tab, backup.blob)).toEqual({
      added: 0,
      kept: 1,
      unreadable: [],
    });
    expect((await tab.save(doc(A, "Harbour"))).kind).toBe("conflict");
    expect((await tab.list())[0]?.title).toBe("Harbour, last edit");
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
      unreadable: [],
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
