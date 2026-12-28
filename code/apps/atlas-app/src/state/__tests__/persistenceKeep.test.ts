// SPDX-License-Identifier: AGPL-3.0-only
//
// Leaving the page before a save can finish: `keep` writes the map down, and
// the next load, open or list of any page saves it. Each "page" is a store
// of its own over one database and one set of Web Locks. A page that is gone
// is one that kept its map and never saved.
//
// Per .claude/rules/test-fixtures.md: this file owns its own fakes.

import "fake-indexeddb/auto";
import { openDB } from "idb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AtlasdrawDocument } from "@atlasdraw/data";

import { createPersistenceStore, type PersistenceStore } from "../persistence";

import type { Locks } from "../documentStore";

/**
 * Runs once, when the next save is about to make its bytes: the time in which
 * another tab can act on the same map.
 */
let beforeWrite: (() => Promise<unknown>) | null = null;
vi.mock("@atlasdraw/data", async (original) => {
  const data = await original<typeof import("@atlasdraw/data")>();
  return {
    ...data,
    write: async (...args: Parameters<typeof data.write>) => {
      const hook = beforeWrite;
      beforeWrite = null;
      await hook?.();
      return data.write(...args);
    },
  };
});

const ID = "01J0000000000000000000000A";
const day = (n: number) => `2026-05-0${n}T00:00:00.000Z`;

/** A map whose title says which version it is. */
const map = (title: string, updatedAt: string, id = ID): AtlasdrawDocument => ({
  manifest: {
    id,
    version: 2,
    title,
    createdAt: day(1),
    updatedAt,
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

/**
 * Exclusive locks that two pages share. A request waits unless `ifAvailable`.
 * As in a browser, a signal ends a request that waits, and only that.
 */
function sharedLocks(): Locks {
  const held = new Map<string, Promise<unknown>>();
  return {
    request: async (name, options, callback) => {
      const { signal } = options as { signal?: AbortSignal };
      const aborted = new Promise<void>((resolve) =>
        signal?.addEventListener("abort", () => resolve()),
      );
      while (held.has(name)) {
        if (options.ifAvailable) {
          return callback(null);
        }
        await Promise.race([held.get(name), aborted]);
        if (signal?.aborted) {
          throw signal.reason;
        }
      }
      const run = (async () => callback({ name }))();
      const done = run.catch(() => undefined).finally(() => held.delete(name));
      held.set(name, done);
      return run;
    },
  };
}

let n = 0;
let dbName: string;
let locks: Locks;
let pages: PersistenceStore[];

/** A new tab; `load` opens its connection, as the editor does at the start. */
async function openPage() {
  const store = createPersistenceStore({ dbName, locks, tabStorage: null });
  pages.push(store);
  return { store, doc: await store.load() };
}

async function raw<T>(
  run: (db: Awaited<ReturnType<typeof openDB>>) => Promise<T>,
): Promise<T> {
  const db = await openDB(dbName);
  try {
    return await run(db);
  } finally {
    db.close();
  }
}
const record = (id = ID) => raw((db) => db.get("state", `pending:${id}`));
const slot = () => raw((db) => db.get("state", `doc:${ID}`));
const titles = async (store: PersistenceStore) =>
  (await store.list()).map((m) => m.title).sort();

beforeEach(() => {
  dbName = `atlasdraw-keep-${++n}-${Date.now()}`;
  locks = sharedLocks();
  pages = [];
  beforeWrite = null;
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(pages.map((p) => p.close()));
  vi.restoreAllMocks();
});

describe("a page that is left before its save finishes", () => {
  it("the next load opens the last edit; nothing is left over and no map is added", async () => {
    const a = await openPage();
    await a.store.save(map("saved", day(2)));
    a.store.keep(map("last edit", day(3)));

    const b = await openPage();

    expect(b.doc?.manifest.title).toBe("last edit");
    expect(b.doc?.manifest.id).toBe(ID);
    expect(await titles(b.store)).toEqual(["last edit"]);
    expect(await record()).toBeUndefined();
  });

  it("an older file of the map, left before its first save, does not replace the newer copy", async () => {
    const a = await openPage();
    await a.store.save(map("newer", day(3)));
    a.store.openedFromFile(ID);
    a.store.keep(map("older file", day(2)));

    const b = await openPage();

    expect(b.doc?.manifest.title).toBe("newer");
  });

  it("a map whose photo was already missing is saved too", async () => {
    const a = await openPage();
    a.store.keep({
      ...map("no photo", day(2)),
      scene: [
        {
          id: "img",
          type: "image",
          x: 0,
          y: 0,
          width: 10,
          height: 10,
          version: 1,
          versionNonce: 1,
          isDeleted: false,
          fileId: "gone",
        },
      ] as unknown as AtlasdrawDocument["scene"],
    });

    const b = await openPage();

    expect(b.doc?.scene).toHaveLength(1);
    expect(await record()).toBeUndefined();
  });

  it("a first visit: the map was never saved, and is there", async () => {
    const a = await openPage();
    a.store.keep(map("first map", day(2)));

    const b = await openPage();

    expect(b.doc?.manifest.title).toBe("first map");
    expect(await record()).toBeUndefined();
  });

  it("My maps shows it without a load", async () => {
    const a = await openPage();
    const b = await openPage();
    a.store.keep(map("first map", day(2)));

    expect(await titles(b.store)).toEqual(["first map"]);
  });

  it("two tabs load together: both open the last edit, and the map stays free to save", async () => {
    const a = await openPage();
    await a.store.save(map("saved", day(2)));
    a.store.keep(map("last edit", day(3)));

    const both = await Promise.all([openPage(), openPage()]);

    expect(both.map((p) => p.doc?.manifest.title)).toEqual([
      "last edit",
      "last edit",
    ]);
    for (const [i, p] of both.entries()) {
      const next = map("next edit", day(4 + i));
      expect((await p.store.save(next)).kind).toBe(i ? "conflict" : "saved");
    }
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("a tab that takes its map while another tab settles gets it", async () => {
    const a = await openPage();
    a.store.keep(map("last edit", day(2)));
    const b = await openPage();
    a.store.keep(map("later edit", day(3)));

    const listed = b.store.list();
    const claims: string[] = [];
    let settling = true;
    void listed.then(() => (settling = false));
    while (settling) {
      const lease = await a.store.claim(ID);
      claims.push(lease.kind);
      if (lease.kind === "lease") {
        lease.release();
      }
      await new Promise((r) => setTimeout(r, 0));
    }

    expect(claims).not.toContain("held-elsewhere");
  });

  it("a save under way when the page was left lands too: still one map", async () => {
    const a = await openPage();
    await a.store.save(map("saved", day(2)));
    const underWay = a.store.save(map("one edit", day(3)));
    a.store.keep(map("two edits", day(4)));
    await underWay;

    const b = await openPage();

    expect(b.doc?.manifest.title).toBe("two edits");
    expect(await titles(b.store)).toEqual(["two edits"]);
  });

  it("the page lives on: its own save covers what it kept", async () => {
    const a = await openPage();
    const doc = map("edit", day(2));
    a.store.keep(doc);
    await a.store.save(doc);

    expect(await record()).toBeUndefined();
  });

  it("the browser's storage is not open yet: the drawing is there on the next load", async () => {
    const store = createPersistenceStore({ dbName, locks, tabStorage: null });
    store.keep(map("x", day(2)));

    expect((await openPage()).doc?.manifest.title).toBe("x");
  });
});

describe("the database write of a page that is left is dropped with it", () => {
  /** The browser aborted the write: the record is not there. */
  const dropWrite = () =>
    raw((db) => db.delete("state", `pending:${ID}`)).then(() =>
      raw((db) => db.delete("state", "lastOpened")),
    );

  it("a first map with a data layer is there on the next load, whole, and once", async () => {
    const a = await openPage();
    const layer = { type: "FeatureCollection" as const, features: [] };
    const entry: AtlasdrawDocument["manifest"]["layers"][number] = {
      kind: "data",
      id: "dl:wells",
      label: "Wells",
      visible: true,
      featureCount: 0,
      style: {},
      source: "data/layer-dl:wells.geojson",
    };
    const first = map("first map", day(2));
    a.store.keep({
      ...first,
      manifest: { ...first.manifest, layers: [entry] },
      layers: new Map([[entry.id, layer]]),
    });
    await dropWrite();

    const b = await openPage();

    expect(b.doc?.manifest.title).toBe("first map");
    expect(b.doc?.layers.get(entry.id)).toEqual(layer);
    await b.store.remove(ID);
    expect((await openPage()).doc).toBeNull();
  });

  it("an earlier leave was written: the later one opens", async () => {
    const a = await openPage();
    a.store.keep(map("one edit", day(2)));
    const earlier = await record();
    a.store.keep(map("two edits", day(3)));
    await raw((db) => db.put("state", earlier, `pending:${ID}`));

    expect((await openPage()).doc?.manifest.title).toBe("two edits");
  });

  it("the page lived on and saved, or the map was deleted: the old edit does not come back", async () => {
    const a = await openPage();
    a.store.keep(map("edit", day(2)));
    await a.store.save(map("saved", day(3)));
    expect((await openPage()).doc?.manifest.title).toBe("saved");

    a.store.keep(map("edit", day(4)));
    await a.store.remove(ID);
    expect((await openPage()).doc).toBeNull();
  });

  it("another tab saved since: its map stays, and the edit becomes a map of its own", async () => {
    const a = await openPage();
    await a.store.save(map("Plan", day(2)));
    const b = await openPage();
    await b.store.save(map("Plan", day(3)));
    a.store.keep(map("Plan", day(4)));
    await dropWrite();

    const c = await openPage();

    expect(await titles(c.store)).toEqual(["Plan", "Plan 2"]);
    expect((await c.store.read(ID))?.manifest.updatedAt).toBe(day(3));
  });
});

describe("a kept map never replaces newer work", () => {
  it("another tab saved since: its map stays as it is, and the edit becomes a map of its own, once", async () => {
    const a = await openPage();
    await a.store.save(map("Plan", day(2)));
    const b = await openPage();
    await b.store.save(map("Plan", day(3)));
    const newer = await slot();
    // The stale tab's edit is later than the newer save.
    a.store.keep(map("Plan", day(4)));

    const c = await openPage();

    expect(c.doc?.manifest.updatedAt).toBe(day(3));
    expect(await slot()).toEqual(newer);
    expect(await titles(c.store)).toEqual(["Plan", "Plan 2"]);
    const copy = (await c.store.list()).find((m) => m.title === "Plan 2")!;
    expect(copy.updatedAt).toBe(day(4));
    expect((await c.store.read(copy.id))?.manifest.id).toBe(copy.id);
    expect(await record()).toBeUndefined();
    expect(await titles((await openPage()).store)).toHaveLength(2);
  });

  it("a later save in another tab does not delete the stale tab's edit", async () => {
    const a = await openPage();
    await a.store.save(map("Plan", day(2)));
    const b = await openPage();
    // The other tab was hidden once, and saved what it kept.
    b.store.keep(map("Plan", day(2)));
    await b.store.save(map("Plan", day(2)));
    a.store.keep(map("Plan", day(3)));
    await b.store.save(map("Plan", day(4)));

    expect(await record()).toBeDefined();
  });

  it("keep both: the copy that answers a conflict covers what was kept", async () => {
    const a = await openPage();
    const edit = map("Plan", day(3));
    a.store.keep(edit);
    await a.store.save(map("Plan copy", day(3), `${ID.slice(0, -1)}B`), {
      insteadOf: ID,
    });

    expect(await record()).toBeUndefined();
  });

  it.each([
    ["older than", day(2)],
    ["as old as", day(3)],
  ])(
    "a record %s what another tab saved since is dropped and changes nothing",
    async (_age, at) => {
      const a = await openPage();
      await a.store.save(map("first", day(1)));
      const other = await openPage();
      await other.store.save(map("saved", day(3)));
      const before = await slot();
      a.store.keep(map("old", at));

      const b = await openPage();

      expect(b.doc?.manifest.title).toBe("saved");
      expect(await slot()).toEqual(before);
      expect(await titles(b.store)).toEqual(["saved"]);
      expect(await record()).toBeUndefined();
    },
  );

  it("the clock was moved back: the last edit still follows the saved map", async () => {
    const a = await openPage();
    await a.store.save(map("saved", day(3)));
    a.store.keep(map("last edit", day(2)));

    const b = await openPage();

    expect(b.doc?.manifest.title).toBe("last edit");
    expect(await titles(b.store)).toEqual(["last edit"]);
    expect(await record()).toBeUndefined();
  });

  it("another tab saves while a kept map is settled: its work stays, whatever its clock says", async () => {
    const a = await openPage();
    await a.store.save(map("Plan", day(2)));
    const other = await openPage();
    const b = await openPage();
    a.store.keep(map("Plan", day(4)));
    beforeWrite = () => other.store.save(map("Plan", day(3)));

    await b.store.list();

    expect((await b.store.read(ID))?.manifest.updatedAt).toBe(day(3));
    expect(await titles(b.store)).toEqual(["Plan", "Plan 2"]);
  });

  it("a page does not settle what it kept itself: its next save is no conflict", async () => {
    const a = await openPage();
    await a.store.save(map("saved", day(2)));
    a.store.keep(map("edit", day(3)));
    const kept = await record();

    expect(await titles(a.store)).toEqual(["saved"]);

    expect(await record()).toEqual(kept);
    expect((await a.store.save(map("next", day(4)))).kind).toBe("saved");
  });

  it("a map that a live tab holds is left to that tab", async () => {
    const a = await openPage();
    await a.store.save(map("saved", day(2)));
    const lease = await a.store.claim(ID);
    a.store.keep(map("edit", day(3)));
    const kept = await record();

    const b = await openPage();

    expect(b.doc?.manifest.title).toBe("saved");
    expect(await record()).toEqual(kept);

    // That tab goes: now the edit is anyone's to save, and the lock is free.
    if (lease.kind === "lease") {
      lease.release();
    }
    expect((await openPage()).doc?.manifest.title).toBe("edit");
    expect((await b.store.claim(ID)).kind).toBe("lease");
  });

  it.each<[string, (doc: AtlasdrawDocument) => unknown]>([
    ["is not a map", () => ({ doc: "gone" })],
    ["has lost its layers", (doc) => ({ ...doc, layers: undefined })],
    ["has a drawing that is damaged", (doc) => ({ ...doc, scene: [7] })],
    [
      "has a frame that is damaged",
      (doc) => ({ ...doc, manifest: { ...doc.manifest, world: null } }),
    ],
    [
      "is from a newer Atlasdraw",
      (doc) => ({ ...doc, manifest: { ...doc.manifest, version: 99 } }),
    ],
    [
      "is from a newer Atlasdraw, and older than the saved map",
      (doc) => ({
        ...doc,
        manifest: { ...doc.manifest, version: 99, updatedAt: day(1) },
      }),
    ],
  ])(
    "a record that %s stays, and the saved map opens",
    async (_what, damage) => {
      const a = await openPage();
      await a.store.save(map("saved", day(2)));
      const before = await slot();
      a.store.keep(map("edit", day(3)));
      const damaged = await raw(async (db) => {
        const kept = await db.get("state", `pending:${ID}`);
        const bad = { ...kept, doc: damage(kept.doc) };
        await db.put("state", bad, `pending:${ID}`);
        return bad;
      });

      const b = await openPage();

      expect(b.doc?.manifest.title).toBe("saved");
      expect(await slot()).toEqual(before);
      expect(await titles(b.store)).toEqual(["saved"]);
      expect(await record()).toEqual(damaged);
    },
  );
});

describe("a tab that is stuck while it saves kept maps", () => {
  const OTHER = `${ID.slice(0, -1)}B`;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  /** The settle lock, taken by a tab that never gives it back. */
  const stuckTab = () =>
    void locks.request("atlasdraw:settle", {}, () => new Promise(() => {}));

  /** What `run` gives, and the seconds of waiting it took. Fails after 30. */
  async function timed<T>(run: Promise<T>): Promise<[T, number]> {
    let done = false;
    const end = () => (done = true);
    run.then(end, end);
    let ms = 0;
    for (; ; ms += 100) {
      for (let i = 0; i < 20 && !done; i++) {
        await new Promise((r) => setImmediate(r));
      }
      if (done) {
        return [await run, ms / 1000];
      }
      if (ms > 30_000) {
        throw new Error("still waiting after 30 s");
      }
      vi.advanceTimersByTime(100);
    }
  }

  it("load opens the last map after the limit, and list, open and claim go on", async () => {
    const a = await openPage();
    await a.store.save(map("saved", day(2)));
    a.store.keep(map("edit", day(3)));
    const kept = await record();
    stuckTab();

    const [b, waited] = await timed(openPage());

    expect(b.doc?.manifest.title).toBe("saved");
    expect(waited).toBeGreaterThan(5);
    expect(waited).toBeLessThan(10);
    // It has waited once. It does not make the person wait again.
    expect(await timed(titles(b.store))).toEqual([["saved"], 0]);
    const [opened, openWait] = await timed(b.store.open(ID));
    expect([opened?.manifest.title, openWait]).toEqual(["saved", 0]);
    const [lease, claimWait] = await timed(b.store.claim(ID));
    expect([lease.kind, claimWait]).toEqual(["lease", 0]);
    expect((await timed(b.store.claim(ID)))[0].kind).toBe("held-elsewhere");
    // The edit waits for a later load.
    expect(await record()).toEqual(kept);
  });

  it.each<[string, (s: PersistenceStore) => Promise<unknown>, unknown]>([
    ["list", titles, ["saved"]],
    ["open", async (s) => (await s.open(ID))?.manifest.title, "saved"],
    ["claim", async (s) => (await s.claim(ID)).kind, "held-elsewhere"],
  ])("%s as the first to wait goes on too", async (_name, run, expected) => {
    const a = await openPage();
    await a.store.save(map("saved", day(2)));
    await a.store.claim(ID);
    const b = await openPage();
    a.store.keep(map("edit", day(3)));
    stuckTab();

    const [result, waited] = await timed(run(b.store));

    expect(result).toEqual(expected);
    expect(waited).toBeLessThan(10);
  });

  it("nothing is kept: nobody waits", async () => {
    const a = await openPage();
    await a.store.save(map("saved", day(2)));
    stuckTab();

    const [b, waited] = await timed(openPage());

    expect([b.doc?.manifest.title, waited]).toEqual(["saved", 0]);
    expect(await timed(titles(b.store))).toEqual([["saved"], 0]);
    const [lease, claimWait] = await timed(b.store.claim(ID));
    expect([lease.kind, claimWait]).toEqual(["lease", 0]);
  });

  it("a drawing made during the wait and left at once is kept", async () => {
    const a = await openPage();
    a.store.keep(map("edit", day(3)));
    stuckTab();

    const waiting = openPage();
    const store = pages[1];
    for (let i = 0; i < 50; i++) {
      await new Promise((r) => setImmediate(r));
    }
    store.keep(map("drawn while waiting", day(4), OTHER));

    expect((await record(OTHER))?.doc.manifest.title).toBe(
      "drawn while waiting",
    );
    await timed(waiting);
  });

  it("a slow save of kept maps is not cut off, and does not replace what was saved meanwhile", async () => {
    const a = await openPage();
    await a.store.save(map("Plan", day(2)));
    a.store.keep(map("Plan", day(5)));
    let goOn = () => {};
    beforeWrite = () => new Promise<void>((r) => (goOn = r));
    const slow = openPage();

    // Another tab waits, gives up, opens the saved map and saves an edit.
    const [c] = await timed(openPage());
    expect(c.doc?.manifest.updatedAt).toBe(day(2));
    await c.store.save(map("Plan", day(4)));
    const newer = await slot();
    goOn();
    await timed(slow);

    expect(await slot()).toEqual(newer);
    // The kept edit is not lost: the next load gives it a map of its own.
    const d = await openPage();
    expect(await titles(d.store)).toEqual(["Plan", "Plan 2"]);
    expect(await slot()).toEqual(newer);
  });

  it("a slow save of kept maps lands when nothing else was saved", async () => {
    const a = await openPage();
    await a.store.save(map("saved", day(2)));
    a.store.keep(map("edit", day(3)));
    let goOn = () => {};
    beforeWrite = () => new Promise<void>((r) => (goOn = r));
    const slow = openPage();
    await timed(openPage());
    goOn();

    expect((await timed(slow))[0].doc?.manifest.title).toBe("edit");
    expect(await record()).toBeUndefined();
  });
});

describe("a deleted map does not come back", () => {
  it.each([
    ["a saved map", true],
    ["a map that never had a slot", false],
  ])("%s, deleted while another tab settles it", async (_what, hadSlot) => {
    const a = await openPage();
    const b = await openPage();
    const other = await openPage();
    if (hadSlot) {
      await a.store.save(map("saved", day(2)));
    }
    a.store.keep(map("edit", day(3)));
    beforeWrite = () => other.store.remove(ID);

    await b.store.list();

    expect(await titles(b.store)).toEqual([]);
    expect(await record()).toBeUndefined();
    const c = await openPage();
    expect(c.doc).toBeNull();
  });

  it("deleted at any moment of another tab's settle", async () => {
    // No locks and no hook: each round starts the delete a little later.
    locks = null as unknown as Locks;
    for (let ticks = 0; ticks < 60; ticks++) {
      dbName = `atlasdraw-delete-${++n}-${Date.now()}`;
      const a = await openPage();
      const b = await openPage();
      const other = await openPage();
      await a.store.save(map("saved", day(2)));
      a.store.keep(map("edit", day(3)));

      const listed = b.store.list();
      for (let i = 0; i < ticks; i++) {
        await new Promise((r) => setImmediate(r));
      }
      await other.store.remove(ID);
      await listed;

      expect([ticks, await titles(b.store)]).toEqual([ticks, []]);
    }
  });

  it("deleting a map deletes what was kept of it", async () => {
    const a = await openPage();
    const b = await openPage();
    a.store.keep(map("never saved", day(2)));
    await b.store.remove(ID);

    const c = await openPage();

    expect(c.doc).toBeNull();
    expect(await titles(c.store)).toEqual([]);
  });

  it("a tab that still had it open leaves after the delete", async () => {
    const a = await openPage();
    await a.store.save(map("saved", day(2)));
    await (await openPage()).store.remove(ID);
    a.store.keep(map("edit", day(3)));

    const c = await openPage();

    expect(c.doc).toBeNull();
    expect(await titles(c.store)).toEqual([]);
    expect(await record()).toBeUndefined();
  });
});
