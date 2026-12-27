// SPDX-License-Identifier: AGPL-3.0-only
// Tests for usePersistenceWiring.
//
// createPersistenceStore/startAutoSave/loadDocument are mocked so this test
// verifies the WIRING (what usePersistenceWiring does with the store's
// lifecycle) rather than re-testing persistence.ts's own IDB round-trip,
// which persistence.test.ts already covers.
//
// Per .claude/rules/test-fixtures.md: this file owns its own mocks.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor, cleanup } from "@testing-library/react";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw";

import type { AtlasdrawDocument } from "@atlasdraw/data";

import { testSession } from "../session/__tests__/sessionFixture";

import * as persistenceModule from "../state/persistence";
import { createDocument } from "../state/document";
import * as documentIO from "../state/documentIO";
import * as shareModule from "../state/loadShareDocument";
import { savedDocument } from "../state/__tests__/fixtures/documentWorld";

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

  it("registers the created store into the session", () => {
    const store = makeFakeStore();
    vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
      store,
    );
    vi.spyOn(persistenceModule, "startAutoSave").mockReturnValue(
      fakeAutoSave(),
    );

    renderHook(() =>
      usePersistenceWiring(session, fakeExcalidrawAPI, { error: vi.fn() }),
    );

    expect(session.persistence.getState().persistenceStore).toBe(store);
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
      const autosave = fakeAutoSave();
      const saveNow = autosave.saveNow;
      vi.spyOn(persistenceModule, "startAutoSave").mockReturnValue(autosave);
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
      await waitFor(() => expect(saveNow).toHaveBeenCalled());
      expect(session.history.dirty).toBe(false);
      expect(window.location.hash).toBe("");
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

  it("calls documentNotify.error when auto-save reports a failure", () => {
    const store = makeFakeStore();
    vi.spyOn(persistenceModule, "createPersistenceStore").mockReturnValue(
      store,
    );
    let onSaveError: ((err: unknown) => void) | undefined;
    vi.spyOn(persistenceModule, "startAutoSave").mockImplementation(
      (_store, _history, _getDoc, options) => {
        onSaveError = options?.onSaveError;
        return fakeAutoSave();
      },
    );
    const notifyError = vi.fn();

    renderHook(() =>
      usePersistenceWiring(session, fakeExcalidrawAPI, { error: notifyError }),
    );

    onSaveError?.(new Error("boom"));
    expect(notifyError).toHaveBeenCalledWith(
      "Auto-save failed — recent changes may not be saved",
    );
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
