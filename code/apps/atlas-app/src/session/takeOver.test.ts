// SPDX-License-Identifier: AGPL-3.0-only
//
// A map taken over, with the real store on both sides. This tab is the
// editor's persistence wiring; the other tab is a store of its own over the
// same database and the same Web Locks.
//
// Per .claude/rules/test-fixtures.md: this file owns its own fakes.

import "fake-indexeddb/auto";
import { deleteDB } from "idb";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AtlasdrawDocument } from "@atlasdraw/data";

import { usePersistenceWiring } from "../hooks/usePersistenceWiring";
import {
  createDocument,
  currentDocument,
  openDocument,
} from "../state/document";
import {
  createPersistenceStore,
  type PersistenceStore,
} from "../state/persistence";
import {
  geoRect,
  makeFakeExcalidraw,
  SAVED_ULID as ID,
  savedDocument,
} from "../state/__tests__/fixtures/documentWorld";

import { testSession } from "./__tests__/sessionFixture";

import type { Locks } from "../state/documentStore";

/** Runs once, when the next save is about to make its bytes. */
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

/** Exclusive locks that both tabs share; a stolen holder's request rejects. */
function sharedLocks(): Locks {
  const held = new Map<string, (err: unknown) => void>();
  return {
    request: (name, options, callback) => {
      if (held.has(name) && !options.steal) {
        return Promise.resolve(callback(null));
      }
      held.get(name)?.(new DOMException("stolen", "AbortError"));
      return new Promise((resolve, reject) => {
        held.set(name, reject);
        void Promise.resolve(callback({ name })).then((value) => {
          if (held.get(name) === reject) {
            held.delete(name);
          }
          resolve(value);
        });
      });
    },
  };
}

/** The map with these shapes in it. */
const mapOf = (...shapes: string[]): AtlasdrawDocument =>
  savedDocument({
    scene: shapes.map((s) =>
      geoRect(s),
    ) as unknown as AtlasdrawDocument["scene"],
  });
const shapesOf = (doc: AtlasdrawDocument | null) =>
  doc?.scene.map((e) => (e as { id: string }).id);

let other: PersistenceStore;

/** The editor in this tab, with the map open. */
async function openTab() {
  const session = testSession();
  const drawing = makeFakeExcalidraw();
  session.view.getState().setApi(drawing.api);
  let answer!: (yes: boolean) => void;
  const ask = vi.fn(() => new Promise<boolean>((r) => (answer = r)));
  session.view.setState({ ask });
  const notify = { error: vi.fn(), success: vi.fn() };
  renderHook(() => usePersistenceWiring(session, drawing.api, notify));
  await waitFor(() =>
    expect(session.persistence.getState().settled).toBe(true),
  );
  return {
    session,
    ask,
    notify,
    answer: (yes: boolean) => answer(yes),
    readOnly: () => session.persistence.getState().readOnly,
    shapes: () => drawing.api.getSceneElements().map((e) => e.id),
    draw: (id: string) => {
      drawing.setElements([...drawing.all(), geoRect(id)]);
      session.history.record({ undo: () => {}, redo: () => {} });
    },
  };
}

beforeEach(async () => {
  vi.stubGlobal("navigator", { locks: sharedLocks() });
  sessionStorage.clear();
  beforeWrite = null;
  openDocument(createDocument());
  other = createPersistenceStore({ tabStorage: null });
  await other.save(mapOf("one"));
});

afterEach(async () => {
  cleanup();
  await other.close();
  // Waits until this tab's store has closed too.
  await deleteDB("atlasdraw-autosave");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("this tab asks, and the other tab saves before the answer", () => {
  async function asked() {
    await other.claim(ID);
    const tab = await openTab();
    await waitFor(() => expect(tab.ask).toHaveBeenCalledTimes(1));
    return tab;
  }

  it("take over: the newest copy is shown, and an edit of it saves with no question", async () => {
    const tab = await asked();
    await other.save(mapOf("one", "two", "three"));

    tab.answer(true);

    await waitFor(() => expect(tab.shapes()).toEqual(["one", "two", "three"]));
    await waitFor(() => expect(tab.readOnly()).toBe(false));
    tab.draw("four");
    await tab.session.persistence.getState().forceSave();
    expect(shapesOf(await other.read(ID))).toEqual([
      "one",
      "two",
      "three",
      "four",
    ]);
    expect(tab.ask).toHaveBeenCalledTimes(1);
  });

  it("open read-only: the newest copy is shown", async () => {
    const tab = await asked();
    await other.save(mapOf("one", "two"));

    tab.answer(false);

    await waitFor(() => expect(tab.shapes()).toEqual(["one", "two"]));
    expect(tab.readOnly()).toBe(true);
  });

  it("what is already drawn here stays; the save asks which copy to keep", async () => {
    const tab = await asked();
    tab.draw("mine");
    await other.save(mapOf("one", "two"));

    tab.answer(true);
    await vi.waitFor(async () =>
      expect((await other.claim(ID)).kind).toBe("held-elsewhere"),
    );
    void tab.session.persistence.getState().forceSave();

    await waitFor(() => expect(tab.ask).toHaveBeenCalledTimes(2));
    expect(tab.shapes()).toEqual(["one", "mine"]);
  });

  it("a newest copy that cannot be opened: this tab says so and stays read-only", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const tab = await asked();
    const newest = mapOf("one", "two");
    await other.save({
      ...newest,
      manifest: { ...newest.manifest, version: 99 } as never,
    });

    tab.answer(true);

    await waitFor(() => expect(tab.notify.error).toHaveBeenCalledTimes(1));
    expect(tab.readOnly()).toBe(true);
    expect(tab.shapes()).toEqual(["one"]);
  });
});

describe("the other tab takes the map while an edit here waits for its save", () => {
  it("the edit is saved, then this tab is read-only", async () => {
    const tab = await openTab();
    tab.draw("last");

    await other.claim(ID, { steal: true });

    await waitFor(async () =>
      expect(shapesOf(await other.read(ID))).toEqual(["one", "last"]),
    );
    await waitFor(() => expect(tab.notify.error).toHaveBeenCalledTimes(1));
    expect(tab.readOnly()).toBe(true);
    expect(tab.session.history.dirty).toBe(false);
  });

  it("the other tab saved first: the edit becomes a new map, with no question", async () => {
    const tab = await openTab();
    tab.draw("last");
    await other.load();
    beforeWrite = () => other.save(mapOf("one", "theirs"));

    await other.claim(ID, { steal: true });

    await waitFor(() => expect(currentDocument().id).not.toBe(ID));
    await waitFor(async () => expect(await other.list()).toHaveLength(2));
    expect(shapesOf(await other.read(ID))).toEqual(["one", "theirs"]);
    expect(shapesOf(await other.read(currentDocument().id))).toEqual([
      "one",
      "last",
    ]);
    expect(tab.ask).not.toHaveBeenCalled();
    await waitFor(() => expect(tab.notify.success).toHaveBeenCalledTimes(1));
    expect(tab.notify.error).not.toHaveBeenCalled();
  });

  it("a save that was under way does not take the place of the last edit", async () => {
    const tab = await openTab();
    tab.draw("early");
    await other.load();
    beforeWrite = async () => {
      tab.draw("last");
      await other.claim(ID, { steal: true });
      await other.save(mapOf("one", "theirs"));
    };

    void tab.session.persistence.getState().forceSave();

    await waitFor(async () => expect(await other.list()).toHaveLength(2));
    expect(shapesOf(await other.read(currentDocument().id))).toEqual([
      "one",
      "early",
      "last",
    ]);
    expect(tab.ask).not.toHaveBeenCalled();
  });

  it("a save that fails says so, and does not tell the user to reload", async () => {
    const tab = await openTab();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    tab.draw("last");
    beforeWrite = async () => {
      throw new Error("no space");
    };

    await other.claim(ID, { steal: true });

    await waitFor(() => expect(tab.notify.error).toHaveBeenCalledTimes(1));
    expect(tab.notify.error.mock.calls[0][0]).toMatch(/not saved/);
    expect(tab.notify.error.mock.calls[0][0]).not.toMatch(/reload/);
    expect(tab.readOnly()).toBe(true);
  });
});
