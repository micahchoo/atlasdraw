// SPDX-License-Identifier: AGPL-3.0-only
//
// What the editor does when the DocumentStore says no: a newer copy is in
// the slot (Conflict), or another tab holds the map (HeldElsewhere). The
// store is faked at its interface; the session, the document and the
// drawing are real.

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createDocument,
  currentDocument,
  openDocument,
} from "../state/document";
import { admit } from "../state/documentGate";
import { loadDocument, toFile } from "../state/documentIO";
import { sceneOf } from "../state/scene";
import {
  geoRect,
  makeFakeExcalidraw,
  savedDocument,
} from "../state/__tests__/fixtures/documentWorld";

import { testSession } from "./__tests__/sessionFixture";
import { answerConflict, holdOpenMaps } from "./mapOwnership";

import type { AtlasdrawDocument } from "@atlasdraw/data";

import type { Conflict, HeldElsewhere, Lease } from "../state/documentStore";
import type { EditorSession } from "./EditorSession";
import type { PersistenceStore } from "../state/persistence";

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

const conflict: Conflict = {
  kind: "conflict",
  stored: { revision: 4, updatedAt: "2026-06-01T00:00:00.000Z" },
};

function lease(id: string) {
  let lose: () => void = () => {};
  const lost = new Promise<void>((r) => {
    lose = r;
  });
  const l: Lease = { kind: "lease", id, release: vi.fn(), lost };
  return { lease: l, lose };
}

function fakeStore(
  claim: (
    id: string,
    o?: { steal?: boolean },
  ) => Promise<Lease | HeldElsewhere>,
) {
  return {
    save: vi.fn(async () => ({ kind: "saved" as const, revision: 5 })),
    claim: vi.fn(claim),
    movedOn: vi.fn(async () => false),
  } as unknown as PersistenceStore & {
    save: ReturnType<typeof vi.fn>;
    claim: ReturnType<typeof vi.fn>;
  };
}

function session(answer: boolean): EditorSession {
  const s = testSession();
  const fx = makeFakeExcalidraw();
  s.view.getState().setApi(fx.api);
  openDocument(createDocument({ title: "Plan" }, sceneOf(fx.api)));
  s.view.setState({ ask: vi.fn(async () => answer) });
  return s;
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("answerConflict", () => {
  it("replace: the open map is saved over the newer copy's revision", async () => {
    const s = session(true);
    const store = fakeStore(async (id) => lease(id).lease);
    const file = toFile(currentDocument());

    await answerConflict(s, store, conflict, file);

    expect(store.save).toHaveBeenCalledWith(file, { over: 4 });
    expect(currentDocument().id).toBe(file.manifest.id);
  });

  it("open as a copy (also Escape): the open map gets a new id and is saved as a new map", async () => {
    const s = session(false);
    const store = fakeStore(async (id) => lease(id).lease);
    const file = toFile(currentDocument());

    await answerConflict(s, store, conflict, file);

    const copy = currentDocument();
    expect(copy.id).not.toBe(file.manifest.id);
    expect(copy.snapshot().title).toBe("Plan");
    expect(store.save).toHaveBeenCalledTimes(1);
    expect(store.save.mock.calls[0][0].manifest.id).toBe(copy.id);
    // What the page kept of the map as it was left is in the copy now.
    expect(store.save.mock.calls[0][1]).toEqual({
      insteadOf: file.manifest.id,
    });
  });
});

describe("answerConflict, for a map that is not saved here now", () => {
  it("keep: the open map becomes a new map, with its last edit", async () => {
    const s = session(false);
    const store = fakeStore(async (id) => lease(id).lease);
    const file = toFile(currentDocument());

    await answerConflict(s, store, { kind: "deleted" }, file);

    const copy = currentDocument();
    expect(copy.id).not.toBe(file.manifest.id);
    expect(copy.snapshot().title).toBe("Plan");
    expect(store.save.mock.calls[0][0].manifest.id).toBe(copy.id);
  });

  it("do not keep: a blank map opens, and the deleted map is not saved", async () => {
    const s = session(true);
    const store = fakeStore(async (id) => lease(id).lease);
    const forceSave = vi.fn(async () => {});
    s.persistence.getState().setForceSave(forceSave);
    const file = toFile(currentDocument());

    await answerConflict(s, store, { kind: "deleted" }, file);

    expect(currentDocument().id).not.toBe(file.manifest.id);
    expect(currentDocument().snapshot().title).toBe("Untitled map");
    expect(store.save).not.toHaveBeenCalled();
    expect(forceSave).toHaveBeenCalledTimes(1);
  });

  it("deleted while the question about a newer copy waited: it asks again", async () => {
    const s = session(true);
    const ask = vi
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    s.view.setState({ ask });
    const store = fakeStore(async (id) => lease(id).lease);
    store.save.mockResolvedValueOnce({ kind: "deleted" });
    const file = toFile(currentDocument());
    const saved = vi.fn();

    await answerConflict(s, store, conflict, file, saved);

    expect(ask).toHaveBeenCalledTimes(2);
    expect(saved).not.toHaveBeenCalled();
    expect(currentDocument().id).not.toBe(file.manifest.id);
  });
});

describe("holdOpenMaps", () => {
  beforeEach(() => {
    openDocument(createDocument({ title: "First" }));
  });

  it("claims the open map, and lets it go when another map opens", async () => {
    const s = session(true);
    const held = new Map<string, ReturnType<typeof lease>>();
    const store = fakeStore(async (id) => {
      const l = lease(id);
      held.set(id, l);
      return l.lease;
    });
    const stop = holdOpenMaps(s, store);
    await flush();
    const first = currentDocument().id;
    expect(store.claim).toHaveBeenCalledWith(first, undefined);

    openDocument(createDocument({ title: "Second" }));
    await flush();

    expect(held.get(first)!.lease.release).toHaveBeenCalled();
    expect(store.claim).toHaveBeenLastCalledWith(
      currentDocument().id,
      undefined,
    );
    expect(s.persistence.getState().readOnly).toBe(false);
    stop();
  });

  it("held in another tab, the user takes over: the lock is stolen", async () => {
    const s = session(true);
    const store = fakeStore(async (id, o) =>
      o?.steal ? lease(id).lease : { kind: "held-elsewhere", id },
    );
    const stop = holdOpenMaps(s, store);
    await flush();
    await flush();

    expect(store.claim).toHaveBeenLastCalledWith(currentDocument().id, {
      steal: true,
    });
    expect(s.persistence.getState().readOnly).toBe(false);
    stop();
  });

  it("held in another tab, the user declines: this tab is read-only", async () => {
    const s = session(false);
    const store = fakeStore(async (id) => ({ kind: "held-elsewhere", id }));
    const stop = holdOpenMaps(s, store);
    await flush();
    await flush();

    expect(s.persistence.getState().readOnly).toBe(true);
    stop();
  });

  it("taken over by another tab: this tab becomes read-only and says so", async () => {
    const s = session(true);
    const notify = vi.spyOn(s.notify, "error");
    let l!: ReturnType<typeof lease>;
    const store = fakeStore(async (id) => {
      l = lease(id);
      return l.lease;
    });
    const stop = holdOpenMaps(s, store);
    await flush();

    l.lose();
    await flush();

    expect(s.persistence.getState().readOnly).toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);
    stop();
  });

  describe("the saved map changed while the user read the question", () => {
    /** Taken over; the newest copy is what `read` gives. */
    function takenOver(read: PersistenceStore["read"]) {
      const s = session(true);
      const notify = vi.spyOn(s.notify, "error");
      const store = fakeStore(async (id, o) =>
        o?.steal || id !== first
          ? lease(id).lease
          : { kind: "held-elsewhere", id },
      );
      const first = currentDocument().id;
      store.movedOn = async () => true;
      store.read = vi.fn(read);
      const stop = holdOpenMaps(s, store);
      return { s, notify, store, stop };
    }

    it("another map opened during a read that fails stays editable", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      let fail!: (err: Error) => void;
      const { s, notify, store, stop } = takenOver(
        () => new Promise((_, reject) => (fail = reject)),
      );
      await vi.waitFor(() => expect(store.read).toHaveBeenCalled());

      openDocument(createDocument({ title: "Second" }));
      await flush();
      fail(new Error("unreadable"));
      await flush();

      expect(s.persistence.getState().readOnly).toBe(false);
      expect(notify).not.toHaveBeenCalled();
      stop();
    });

    it("a newest copy that was read and not shown leaves the tab read-only", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      // The newest copy has a picture, and its load waits here.
      let showPicture!: () => void;
      const reading = vi
        .spyOn(FileReader.prototype, "readAsDataURL")
        .mockImplementation(function (this: FileReader) {
          showPicture = () => this.onload?.({} as ProgressEvent<FileReader>);
        });
      const { s, notify, stop } = takenOver(async (id) => {
        const doc = savedDocument({
          scene: [
            { ...geoRect("photo"), type: "image", fileId: "pic" },
          ] as unknown as AtlasdrawDocument["scene"],
          files: new Map([["pic", new Blob([PNG_BYTES])]]),
        });
        return { ...doc, manifest: { ...doc.manifest, id } };
      });
      await vi.waitFor(() => expect(reading).toHaveBeenCalled());

      // Another open starts, and is given up.
      const other = await admit(savedDocument(), "file");
      if (!other.ok) {
        throw new Error(other.reason);
      }
      await loadDocument(other, s.view.getState().api!, {
        signal: AbortSignal.abort(),
      });
      showPicture();
      await flush();
      reading.mockRestore();

      expect(s.persistence.getState().readOnly).toBe(true);
      expect(notify).toHaveBeenCalledTimes(1);
      stop();
    });
  });
});
