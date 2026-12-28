// SPDX-License-Identifier: AGPL-3.0-only
// Tests for usePersistenceWiring.
//
// createPersistenceStore/startAutoSave/loadDocument are mocked so this test
// verifies the WIRING (what usePersistenceWiring does with the store's
// lifecycle) rather than re-testing persistence.ts's own IDB round-trip,
// which persistence.test.ts already covers.
//
// Per .claude/rules/test-fixtures.md: this file owns its own mocks.

import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor, cleanup } from "@testing-library/react";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw";

import type { AtlasdrawDocument } from "@atlasdraw/data";

import { testSession } from "../session/__tests__/sessionFixture";

import * as persistenceModule from "../state/persistence";
import {
  createDocument,
  currentDocument,
  openDocument,
} from "../state/document";
import * as documentIO from "../state/documentIO";
import * as shareModule from "../state/loadShareDocument";
import {
  makeFakeExcalidraw,
  savedDocument,
} from "../state/__tests__/fixtures/documentWorld";
import { openMap } from "../session/fileActions";

import { usePersistenceWiring } from "./usePersistenceWiring";

import type { Admitted } from "../state/documentGate";

import type { DocumentSummary, PersistenceStore } from "../state/persistence";
import type * as maplibregl from "maplibre-gl";

const FAKE_DOC: AtlasdrawDocument = savedDocument();

/** loadDocument's first argument: FAKE_DOC, as the gate admitted it. */
const ADMITTED_FAKE_DOC = expect.objectContaining({
  ok: true,
  doc: expect.objectContaining({
    manifest: expect.objectContaining({ id: FAKE_DOC.manifest.id }),
  }),
});

function makeFakeStore(overrides: Partial<PersistenceStore> = {}) {
  const store: PersistenceStore = {
    save: vi.fn(async () => ({ kind: "saved" as const, revision: 1 })),
    keep: vi.fn(),
    movedOn: vi.fn(async () => false),
    claim: vi.fn(async (id: string) => ({
      kind: "lease" as const,
      id,
      release: () => {},
      lost: new Promise<void>(() => {}),
    })),
    load: vi.fn(async () => null),
    list: vi.fn(async () => []),
    open: vi.fn(async () => null),
    read: vi.fn(async () => null),
    remove: vi.fn(async () => {}),
    saveToDisk: vi.fn(async () => {}),
    openFromDisk: vi.fn(async () => null),
    openedFromFile: vi.fn(),
    close: vi.fn(async () => {}),
    ...overrides,
  };
  return store;
}

const fakeExcalidrawAPI = {} as ExcalidrawImperativeAPI;

/** What a mocked startAutoSave returns. */
const fakeAutoSave = () => ({ saveNow: vi.fn(() => null), stop: vi.fn() });

/** An edit: one more step in the session's history. */
const edit = () => session.history.record({ undo: () => {}, redo: () => {} });

/** The editor's session; a new one for every case. */
let session = testSession();

beforeEach(() => {
  session = testSession();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("usePersistenceWiring — closing the tab", () => {
  function hide() {
    Object.defineProperty(document, "visibilityState", {
      value: "hidden",
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }

  afterEach(() => {
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
  });

  it("saves at once when the page is hidden with unsaved changes", () => {
    const store = makeFakeStore();
    vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
      store,
    );
    renderHook(() =>
      usePersistenceWiring(session, fakeExcalidrawAPI, { error: vi.fn() }),
    );
    edit();

    hide();

    expect(store.save).toHaveBeenCalledTimes(1);
  });

  it("saves at once on pagehide with unsaved changes", () => {
    const store = makeFakeStore();
    vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
      store,
    );
    renderHook(() =>
      usePersistenceWiring(session, fakeExcalidrawAPI, { error: vi.fn() }),
    );
    edit();

    window.dispatchEvent(new Event("pagehide"));

    expect(store.save).toHaveBeenCalledTimes(1);
  });

  it("a close sends both events: the map is kept once, before its save starts", () => {
    const store = makeFakeStore();
    vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
      store,
    );
    renderHook(() =>
      usePersistenceWiring(session, fakeExcalidrawAPI, { error: vi.fn() }),
    );
    edit();

    window.dispatchEvent(new Event("pagehide"));
    hide();

    expect(store.keep).toHaveBeenCalledTimes(1);
    expect(store.save).toHaveBeenCalledTimes(1);
    expect(store.keep).toHaveBeenCalledBefore(store.save as never);
  });

  it("a save on leave that failed is tried again on the next leave", async () => {
    const store = makeFakeStore({
      save: vi.fn(async () => {
        throw new Error("no space");
      }),
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
      store,
    );
    renderHook(() =>
      usePersistenceWiring(session, fakeExcalidrawAPI, { error: vi.fn() }),
    );
    edit();

    hide();
    await new Promise((r) => setTimeout(r, 0));
    hide();

    expect(store.keep).toHaveBeenCalledTimes(2);
  });

  it("saves unsaved changes when the editor unmounts (a crash), before the store closes", async () => {
    const store = makeFakeStore();
    vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
      store,
    );
    const { unmount } = renderHook(() =>
      usePersistenceWiring(session, fakeExcalidrawAPI, { error: vi.fn() }),
    );
    edit();

    unmount();

    expect(store.save).toHaveBeenCalledTimes(1);
    // The connection closes only after the last save is written.
    await waitFor(() => expect(store.close).toHaveBeenCalled());
    const saved = (store.save as ReturnType<typeof vi.fn>).mock
      .invocationCallOrder[0]!;
    const closed = (store.close as ReturnType<typeof vi.fn>).mock
      .invocationCallOrder[0]!;
    expect(saved).toBeLessThan(closed);
  });

  describe("the map was deleted in another tab", () => {
    function start() {
      const save = vi
        .fn<PersistenceStore["save"]>()
        .mockResolvedValueOnce({ kind: "deleted" })
        .mockResolvedValue({ kind: "saved", revision: 1 });
      const store = makeFakeStore({ save });
      vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
        store,
      );
      const hook = renderHook(() =>
        usePersistenceWiring(session, fakeExcalidrawAPI, { error: vi.fn() }),
      );
      edit();
      return { save, store, ...hook };
    }

    it("a page that is hidden before the autosave asks, as the autosave does", async () => {
      start();

      hide();

      await waitFor(() =>
        expect(session.view.getState().dialog).toMatchObject({
          kind: "confirm",
          title: "This map is not saved in this browser now",
        }),
      );
    });

    it("an editor that goes away cannot ask: its map is kept as a new map", async () => {
      const { save, store, unmount } = start();

      unmount();

      await waitFor(() => expect(store.close).toHaveBeenCalled());
      expect(save).toHaveBeenCalledTimes(2);
      const [refused, kept] = save.mock.calls.map(([doc]) => doc);
      expect(kept.manifest.id).not.toBe(refused.manifest.id);
      expect(kept.scene).toEqual(refused.scene);
      // What the page kept of the old map goes, or the next load makes one more
      // map from it.
      expect(save.mock.calls[1][1]).toEqual({ insteadOf: refused.manifest.id });
    });
  });

  it("writes nothing when nothing changed", () => {
    const store = makeFakeStore();
    vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
      store,
    );
    renderHook(() =>
      usePersistenceWiring(session, fakeExcalidrawAPI, { error: vi.fn() }),
    );

    hide();

    expect(store.save).not.toHaveBeenCalled();
    expect(store.keep).not.toHaveBeenCalled();
  });
});

describe("usePersistenceWiring", () => {
  it("does nothing when excalidrawAPI is null", () => {
    const createSpy = vi.spyOn(persistenceModule, "createPersistenceStore");
    renderHook(() => usePersistenceWiring(session, null, { error: vi.fn() }));
    expect(createSpy).not.toHaveBeenCalled();
  });

  it("opens the loaded document when load() resolves one", async () => {
    const store = makeFakeStore({ load: vi.fn(async () => FAKE_DOC) });
    vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
      store,
    );
    vi.spyOn(persistenceModule, "startAutoSave").mockReturnValue(
      fakeAutoSave(),
    );
    const hydrateSpy = vi
      .spyOn(documentIO, "loadDocument")
      .mockResolvedValue(undefined as never);

    renderHook(() =>
      usePersistenceWiring(session, fakeExcalidrawAPI, { error: vi.fn() }),
    );

    await waitFor(() => {
      expect(hydrateSpy).toHaveBeenCalledWith(
        ADMITTED_FAKE_DOC,
        fakeExcalidrawAPI,
        expect.anything(),
      );
    });
  });

  describe("a link that opens a copy of a shared map", () => {
    afterEach(() => {
      window.history.replaceState(null, "", "/");
    });

    it("opens a copy with its own id instead of the autosave, saves it, and clears the link", async () => {
      window.history.replaceState(null, "", "/#open:v2:AAAA");
      const store = makeFakeStore({
        load: vi.fn(async () => FAKE_DOC),
        // The first copy from this link, with the user's own changes.
        list: vi.fn(async () => [
          { id: "copy-1", title: "Wells" } as DocumentSummary,
        ]),
      });
      vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
        store,
      );
      const shared = {
        ...FAKE_DOC,
        manifest: { ...FAKE_DOC.manifest, id: "shared-1", title: "Wells" },
      } as AtlasdrawDocument;
      const loadShared = vi
        .spyOn(shareModule, "loadShareDocument")
        .mockResolvedValue({
          kind: "ready",
          admitted: {
            ok: true,
            doc: shared,
            dropped: { elements: 0, layers: 0, files: 0 },
            repaired: { styles: 0 },
          } as unknown as Admitted,
        });
      const open = vi
        .spyOn(documentIO, "loadDocument")
        .mockResolvedValue({} as never);
      const notify = { error: vi.fn(), success: vi.fn() };

      renderHook(() =>
        usePersistenceWiring(session, fakeExcalidrawAPI, notify, "v2:AAAA"),
      );

      await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
      expect(loadShared).toHaveBeenCalledWith("v2:AAAA");
      expect(store.load).not.toHaveBeenCalled();
      const opened = open.mock.calls[0][0].doc;
      // Its own name, so the head bar and My maps tell the two apart.
      expect(opened.manifest.title).toBe("Wells 2");
      expect(opened.manifest.id).not.toBe("shared-1");
      // The copy is new to this browser: saved at once, though opening it
      // was no edit.
      await waitFor(() => expect(store.save).toHaveBeenCalled());
      expect(session.history.dirty).toBe(false);
      await waitFor(() => expect(window.location.hash).toBe(""));
      expect(notify.success).toHaveBeenCalledWith('Opened a copy of "Wells"');
    });

    it.each([
      ["the map is ready", true],
      ["the map comes after the drawing", false],
    ])(
      "opens the copy on all of its content, as the shared view did (%s)",
      async (_when, ready) => {
        const store = makeFakeStore();
        vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
          store,
        );
        const autosave = fakeAutoSave();
        vi.spyOn(persistenceModule, "startAutoSave").mockReturnValue(autosave);
        vi.spyOn(shareModule, "loadShareDocument").mockResolvedValue({
          kind: "ready",
          admitted: {
            ok: true,
            doc: FAKE_DOC,
            dropped: { elements: 0, layers: 0, files: 0 },
            repaired: { styles: 0 },
          } as unknown as Admitted,
        });
        // One layer, wider than the author's view shows on this screen.
        const doc = createDocument();
        doc.dispatch({
          type: "add-data-layer",
          id: "dl:walk",
          label: "Walk",
          style: {},
          fc: {
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                properties: {},
                geometry: {
                  type: "LineString",
                  coordinates: [
                    [-9, 38],
                    [-8, 39],
                  ],
                },
              },
            ],
          },
        });
        vi.spyOn(documentIO, "loadDocument").mockResolvedValue(doc);
        const fitBounds = vi.fn();
        const map = {
          jumpTo: vi.fn(),
          fitBounds,
          getZoom: () => 12,
          getBounds: () => ({
            getWest: () => -8.6,
            getEast: () => -8.4,
            getSouth: () => 38.4,
            getNorth: () => 38.6,
          }),
        } as unknown as maplibregl.Map;
        if (ready) {
          session.view.setState({ map });
        }

        renderHook(() =>
          usePersistenceWiring(
            session,
            {
              getSceneElements: () => [],
            } as unknown as ExcalidrawImperativeAPI,
            { error: vi.fn(), success: vi.fn() },
            "v2:AAAA",
          ),
        );
        await waitFor(() => expect(autosave.saveNow).toHaveBeenCalled());
        if (!ready) {
          autosave.saveNow.mockClear();
          session.view.setState({ map });
        }

        expect(fitBounds).toHaveBeenCalledTimes(1);
        expect(fitBounds.mock.calls[0][0]).toEqual([
          [-9, 38],
          [-8, 39],
        ]);
        // Saved after the fit, so a reload opens on the same area.
        expect(
          autosave.saveNow.mock.invocationCallOrder.at(-1),
        ).toBeGreaterThan(fitBounds.mock.invocationCallOrder[0]);
      },
    );

    it("says so and opens the autosave when the shared map cannot load", async () => {
      const store = makeFakeStore({ load: vi.fn(async () => FAKE_DOC) });
      vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
        store,
      );
      vi.spyOn(persistenceModule, "startAutoSave").mockReturnValue(
        fakeAutoSave(),
      );
      vi.spyOn(shareModule, "loadShareDocument").mockResolvedValue({
        kind: "error",
        message: "This link is damaged.",
      });
      const open = vi
        .spyOn(documentIO, "loadDocument")
        .mockResolvedValue({} as never);
      const notify = { error: vi.fn(), success: vi.fn() };

      renderHook(() =>
        usePersistenceWiring(session, fakeExcalidrawAPI, notify, "v2:AAAA"),
      );

      await waitFor(() =>
        expect(open).toHaveBeenCalledWith(
          ADMITTED_FAKE_DOC,
          fakeExcalidrawAPI,
          expect.anything(),
        ),
      );
      expect(notify.error).toHaveBeenCalledWith("This link is damaged.");
    });
  });

  it("opening the autosaved map is not an edit", async () => {
    const store = makeFakeStore({ load: vi.fn(async () => FAKE_DOC) });
    vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
      store,
    );
    const open = vi
      .spyOn(documentIO, "loadDocument")
      .mockResolvedValue({} as never);

    renderHook(() =>
      usePersistenceWiring(session, fakeExcalidrawAPI, { error: vi.fn() }),
    );

    await waitFor(() => expect(open).toHaveBeenCalled());
    expect(session.history.dirty).toBe(false);
    expect(store.save).not.toHaveBeenCalled();
  });

  it("keeps what the user drew before the saved map loaded, and leaves that map in My maps", async () => {
    let finishLoad: (doc: AtlasdrawDocument) => void = () => {};
    const store = makeFakeStore({
      load: vi.fn(
        () => new Promise<AtlasdrawDocument>((r) => (finishLoad = r)),
      ),
    });
    vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
      store,
    );
    vi.spyOn(persistenceModule, "startAutoSave").mockReturnValue(
      fakeAutoSave(),
    );
    const open = vi
      .spyOn(documentIO, "loadDocument")
      .mockResolvedValue({} as never);
    const notify = { error: vi.fn(), success: vi.fn() };
    renderHook(() => usePersistenceWiring(session, fakeExcalidrawAPI, notify));

    // A stroke on the blank map while the saved one is still read.
    await waitFor(() => expect(store.load).toHaveBeenCalled());
    edit();
    finishLoad(FAKE_DOC);

    await waitFor(() =>
      expect(notify.success).toHaveBeenCalledWith(
        expect.stringMatching(/My maps/),
      ),
    );
    expect(open).not.toHaveBeenCalled();
  });

  it("keeps a drawing that the autosave stored before the saved map loaded", async () => {
    let finishLoad: (doc: AtlasdrawDocument) => void = () => {};
    const load = vi.fn(
      () => new Promise<AtlasdrawDocument>((r) => (finishLoad = r)),
    );
    vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
      makeFakeStore({ load }),
    );
    const open = vi
      .spyOn(documentIO, "loadDocument")
      .mockResolvedValue({} as never);
    const notify = { error: vi.fn(), success: vi.fn() };
    renderHook(() => usePersistenceWiring(session, fakeExcalidrawAPI, notify));

    await waitFor(() => expect(load).toHaveBeenCalled());
    edit();
    await waitFor(() => expect(session.history.dirty).toBe(false), {
      timeout: 5000,
    });
    finishLoad(FAKE_DOC);

    await waitFor(() =>
      expect(session.persistence.getState().settled).toBe(true),
    );
    expect(open).not.toHaveBeenCalled();
    expect(notify.success).toHaveBeenCalledWith(
      expect.stringMatching(/My maps/),
    );
  });

  // The editor draws no basemap until then, so a way out of the load that
  // does not settle leaves the map blank.
  describe("settled: the editor shows the map it starts with", () => {
    const settled = () => session.persistence.getState().settled;
    const start = (overrides: Partial<PersistenceStore>, open?: string) => {
      vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
        makeFakeStore(overrides),
      );
      vi.spyOn(persistenceModule, "startAutoSave").mockReturnValue(
        fakeAutoSave(),
      );
      const notify = { error: vi.fn(), success: vi.fn() };
      return renderHook(() =>
        usePersistenceWiring(session, fakeExcalidrawAPI, notify, open),
      );
    };

    it("waits until the saved map is open", async () => {
      let finishOpen: (doc: null) => void = () => {};
      const open = vi
        .spyOn(documentIO, "loadDocument")
        .mockReturnValue(new Promise((r) => (finishOpen = r)));
      start({ load: vi.fn(async () => FAKE_DOC) });

      await waitFor(() => expect(open).toHaveBeenCalled());
      expect(settled()).toBe(false);

      finishOpen(null);
      await waitFor(() => expect(settled()).toBe(true));
    });

    it("settles when there is no saved map", async () => {
      start({});
      expect(settled()).toBe(false);
      await waitFor(() => expect(settled()).toBe(true));
    });

    it("settles when the saved map cannot be read", async () => {
      start({ load: vi.fn(() => Promise.reject(new Error("no IndexedDB"))) });
      await waitFor(() => expect(settled()).toBe(true));
    });

    it("settles when the saved map is refused", async () => {
      const open = vi.spyOn(documentIO, "loadDocument");
      start({ load: vi.fn(async () => ({} as AtlasdrawDocument)) });
      await waitFor(() => expect(settled()).toBe(true));
      expect(open).not.toHaveBeenCalled();
    });

    it("settles when the user drew before the saved map loaded", async () => {
      const open = vi.spyOn(documentIO, "loadDocument");
      start({ load: vi.fn(async () => FAKE_DOC) });
      edit();
      await waitFor(() => expect(settled()).toBe(true));
      expect(open).not.toHaveBeenCalled();
    });

    it("settles when a shared map does not load and none is saved", async () => {
      vi.spyOn(shareModule, "loadShareDocument").mockResolvedValue({
        kind: "error",
        message: "This link is damaged.",
      });
      start({}, "v2:AAAA");
      await waitFor(() => expect(settled()).toBe(true));
    });

    it("an editor that went away settles nothing", async () => {
      let finishLoad: (doc: null) => void = () => {};
      const load = vi.fn(() => new Promise<null>((r) => (finishLoad = r)));
      const { unmount } = start({ load });
      await waitFor(() => expect(load).toHaveBeenCalled());

      unmount();
      finishLoad(null);
      await new Promise((r) => setTimeout(r, 0));

      expect(settled()).toBe(false);
    });
  });

  describe("a map that could not be stored", () => {
    /** Storage that is full until `full` is false, and what the user sees. */
    function start(overrides: Partial<PersistenceStore> = {}, open?: string) {
      const disk = { full: true };
      const store = makeFakeStore({
        save: vi.fn(async () => {
          if (disk.full) {
            throw new Error("no space");
          }
          return { kind: "saved" as const, revision: 1 };
        }),
        ...overrides,
      });
      vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
        store,
      );
      vi.spyOn(console, "error").mockImplementation(() => {});
      const close = vi.fn();
      const notify = {
        error: vi.fn(),
        success: vi.fn(),
        notSaved: vi.fn(() => close),
      };
      const api = makeFakeExcalidraw().api;
      session.view.getState().setApi(api);
      const hook = renderHook(() =>
        usePersistenceWiring(session, api, notify, open),
      );
      return { disk, store, notify, close, ...hook };
    }
    const settled = () =>
      vi.waitFor(() =>
        expect(session.persistence.getState().settled).toBe(true),
      );
    /** True when a close of the tab would ask first. */
    const closeAsks = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const drawSomething = () => {
      currentDocument().dispatch({
        type: "add-tile-layer",
        id: "tl:a",
        label: "A",
        url: "https://tiles.example/{z}/{x}/{y}.png",
      });
      edit();
    };

    beforeEach(() => {
      openDocument(createDocument());
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
      window.history.replaceState(null, "", "/");
    });

    it("says so once, until a save works; only then a close asks nothing", async () => {
      const { disk, notify, close } = start();
      await settled();
      expect(closeAsks()).toBe(false);

      drawSomething();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(notify.notSaved).toHaveBeenCalledTimes(1);
      expect(close).not.toHaveBeenCalled();
      expect(closeAsks()).toBe(true);

      disk.full = false;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(close).toHaveBeenCalledTimes(1);
      expect(session.history.dirty).toBe(false);
      expect(closeAsks()).toBe(false);
    });

    it("a close asks nothing once the work is in a file", async () => {
      start();
      await settled();
      drawSomething();
      await vi.advanceTimersByTimeAsync(5000);
      expect(closeAsks()).toBe(true);

      documentIO.markSavedToFile(currentDocument());

      expect(closeAsks()).toBe(false);
    });

    it("the message goes when another map opens, and when the editor goes", async () => {
      const { close, notify, unmount } = start();
      await settled();
      drawSomething();
      await vi.advanceTimersByTimeAsync(5000);

      openDocument(createDocument());
      expect(close).toHaveBeenCalledTimes(1);
      expect(closeAsks()).toBe(false);

      drawSomething();
      await vi.advanceTimersByTimeAsync(5000);
      expect(notify.notSaved).toHaveBeenCalledTimes(2);
      unmount();
      expect(close).toHaveBeenCalledTimes(2);
      expect(closeAsks()).toBe(false);
    });

    it("an opened file that is not stored says so, and is stored later without an edit", async () => {
      const { disk, store, notify, close } = start({
        openFromDisk: vi.fn(async () => FAKE_DOC),
      });
      await settled();

      await openMap(session, notify, async () => true);
      await vi.advanceTimersByTimeAsync(0);
      expect(currentDocument().id).toBe(FAKE_DOC.manifest.id);
      expect(notify.notSaved).toHaveBeenCalledTimes(1);

      disk.full = false;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(store.save).toHaveBeenCalledTimes(2);
      expect(close).toHaveBeenCalledTimes(1);
    });

    it("a new copy from a save conflict that is not stored says so", async () => {
      const { notify } = start({
        save: vi
          .fn()
          .mockResolvedValueOnce({
            kind: "conflict",
            stored: { revision: 3, updatedAt: "2026-06-01T00:00:00.000Z" },
          })
          .mockRejectedValue(new Error("no space")),
      });
      vi.spyOn(console, "warn").mockImplementation(() => {});
      await settled();
      const before = currentDocument().id;
      drawSomething();
      await vi.advanceTimersByTimeAsync(1000);

      // "Keep both".
      const { dialog } = session.view.getState();
      expect(dialog?.kind).toBe("confirm");
      session.view.getState().closeDialog();
      await vi.waitFor(() => expect(currentDocument().id).not.toBe(before));
      await vi.advanceTimersByTimeAsync(100);

      expect(notify.notSaved).toHaveBeenCalledTimes(1);
    });

    it("a newer copy that could not be replaced says so, and is replaced later without a second question", async () => {
      // Real setImmediate: fake-indexeddb runs on it.
      vi.useRealTimers();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const dbName = "replace-fails";
      const doc = currentDocument();
      const newer = documentIO.toFile(doc);
      newer.manifest.updatedAt = "2099-01-01T00:00:00.000Z";
      const other = persistenceModule.createPersistenceStore({ dbName });
      await other.save(newer);
      await other.close();
      const real = persistenceModule.createPersistenceStore({ dbName });
      const { notify, close } = start({ save: real.save });
      vi.spyOn(console, "warn").mockImplementation(() => {});
      await settled();
      drawSomething();
      await vi.advanceTimersByTimeAsync(1000);
      await vi.waitFor(() =>
        expect(session.view.getState().dialog?.kind).toBe("confirm"),
      );

      const put = vi
        .spyOn(IDBObjectStore.prototype, "put")
        .mockImplementation(() => {
          throw new DOMException("no space", "QuotaExceededError");
        });
      const { dialog } = session.view.getState();
      if (dialog?.kind === "confirm") {
        dialog.answer(true);
      }
      await vi.waitFor(() => expect(notify.notSaved).toHaveBeenCalledTimes(1));
      expect(closeAsks()).toBe(true);

      put.mockRestore();
      await vi.advanceTimersByTimeAsync(15_000);
      await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
      expect(session.view.getState().dialog).toBeNull();
      expect(session.history.dirty).toBe(false);
      await real.close();
    });

    it("a tab that became read-only does not say that it keeps trying, and still asks on close", async () => {
      const { notify, close } = start();
      await settled();
      drawSomething();
      await vi.advanceTimersByTimeAsync(5000);
      expect(notify.notSaved).toHaveBeenLastCalledWith(true);

      session.persistence.getState().setReadOnly(true);

      expect(close).toHaveBeenCalledTimes(1);
      expect(notify.notSaved).toHaveBeenCalledTimes(2);
      expect(notify.notSaved).toHaveBeenLastCalledWith(false);
      expect(closeAsks()).toBe(true);
    });

    it("a drawing made before a shared map opens stays, and the message sends the user to the link", async () => {
      window.history.replaceState(null, "", "/#open:v2:AAAA");
      let finishLoad: () => void = () => {};
      vi.spyOn(shareModule, "loadShareDocument").mockReturnValue(
        new Promise((resolve) => {
          finishLoad = () =>
            resolve({
              kind: "ready",
              admitted: {
                ok: true,
                doc: FAKE_DOC,
                dropped: { elements: 0, layers: 0, files: 0 },
                repaired: { styles: 0 },
              } as unknown as Admitted,
            });
        }),
      );
      const { disk, notify } = start({}, "v2:AAAA");
      disk.full = false;
      const before = currentDocument().id;
      drawSomething();
      await vi.advanceTimersByTimeAsync(5000);
      expect(session.history.dirty).toBe(false);
      finishLoad();
      await settled();

      expect(currentDocument().id).toBe(before);
      expect(notify.success).toHaveBeenCalledTimes(1);
      expect(notify.success).toHaveBeenCalledWith(
        expect.stringContaining("Reload the page to open it"),
      );
      expect(window.location.hash).toBe("#open:v2:AAAA");
    });

    it("a copy of a shared map keeps its link in the address until it is stored", async () => {
      window.history.replaceState(null, "", "/#open:v2:AAAA");
      vi.spyOn(shareModule, "loadShareDocument").mockResolvedValue({
        kind: "ready",
        admitted: {
          ok: true,
          doc: FAKE_DOC,
          dropped: { elements: 0, layers: 0, files: 0 },
          repaired: { styles: 0 },
        } as unknown as Admitted,
      });
      const { disk, notify } = start({}, "v2:AAAA");
      await settled();
      await vi.advanceTimersByTimeAsync(5000);
      expect(notify.notSaved).toHaveBeenCalledTimes(1);
      expect(window.location.hash).toBe("#open:v2:AAAA");

      disk.full = false;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(window.location.hash).toBe("");
    });
  });

  it("calls documentNotify.error when the initial load() rejects", async () => {
    const store = makeFakeStore({
      load: vi.fn(async () => {
        throw new Error("IDB unavailable");
      }),
    });
    vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
      store,
    );
    vi.spyOn(persistenceModule, "startAutoSave").mockReturnValue(
      fakeAutoSave(),
    );
    const notifyError = vi.fn();

    renderHook(() =>
      usePersistenceWiring(session, fakeExcalidrawAPI, { error: notifyError }),
    );

    await waitFor(() => {
      expect(notifyError).toHaveBeenCalledWith(
        "Couldn't load your saved map — starting from a blank canvas",
      );
    });
  });

  it("asks the browser to keep this site's storage once, after the first save", async () => {
    const persist = vi.fn(async () => true);
    vi.stubGlobal("navigator", {
      ...navigator,
      storage: { persist, persisted: vi.fn(async () => false) },
    });
    vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
      makeFakeStore(),
    );
    let onSaved: (() => void) | undefined;
    vi.spyOn(persistenceModule, "startAutoSave").mockImplementation(
      (_store, _history, _getDoc, opts) => {
        onSaved = opts?.onSaved as () => void;
        return fakeAutoSave();
      },
    );
    renderHook(() =>
      usePersistenceWiring(session, fakeExcalidrawAPI, { error: vi.fn() }),
    );

    onSaved!();
    onSaved!();

    await waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
    vi.unstubAllGlobals();
  });

  it("disposes the store and clears it from the session on unmount", async () => {
    const store = makeFakeStore();
    const autosave = fakeAutoSave();
    vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
      store,
    );
    vi.spyOn(persistenceModule, "startAutoSave").mockReturnValue(autosave);

    const { unmount } = renderHook(() =>
      usePersistenceWiring(session, fakeExcalidrawAPI, { error: vi.fn() }),
    );
    expect(session.persistence.getState().persistenceStore).toBe(store);

    unmount();

    expect(autosave.stop).toHaveBeenCalled();
    expect(session.persistence.getState().persistenceStore).toBeNull();
    // Closed after any save the unmount made.
    await waitFor(() => expect(store.close).toHaveBeenCalled());
  });
});
