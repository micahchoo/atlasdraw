// SPDX-License-Identifier: AGPL-3.0-only
//
// Persistence wiring. When Excalidraw is ready: create the PersistenceStore,
// load the last autosaved document and open it (documentIO.loadDocument),
// and start the autosave.
//
// What needs a save is the session's history (session/history.ts): its
// position against the last save. Opening a map or loading a share is no step
// in it. A map that is new to this browser (a copy of a shared map) is saved
// at once.

import { useEffect, useLayoutEffect, useRef } from "react";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw";

import type { AtlasdrawDocument } from "@atlasdraw/data";

import {
  createPersistenceStore,
  isNewerBuildError,
  startAutoSave,
} from "../state/persistence";
import { currentDocument, followDocument } from "../state/document";
import {
  hasUnsavedWork,
  liveCamera,
  loadDocument,
  restoreCamera,
  toFile,
} from "../state/documentIO";
import { admit, type Admitted } from "../state/documentGate";
import { loadShareDocument } from "../state/loadShareDocument";
import { copyOfSharedMap, distinctTitles } from "../state/myMaps";
import { answerConflict, holdOpenMaps } from "../session/mapOwnership";
import { contentBox } from "../lib/embed";
import { showAllOf } from "../lib/fitMapToContent";
import { pinPlaces } from "../lib/pinPlaces";
import { buildRoute, type SharedMap } from "../routes";
import { trackSave } from "../state/lastSave";

import type { EditorSession } from "../session/EditorSession";
import type { NotSaved } from "../state/documentStore";
import type { HistoryPosition } from "../session/history";

export interface PersistenceWiringNotify {
  error: (msg: string) => void;
  success?: (msg: string) => void;
  /**
   * Say that this browser could not save the open map, and offer a file.
   * The message stays until the function it returns is called. `trying` is
   * false in a read-only tab: it saves nothing more by itself.
   */
  notSaved?: (trying: boolean) => () => void;
}

/** What the wiring needs of the editor's session. */
export type PersistenceSession = Pick<
  EditorSession,
  "view" | "persistence" | "history"
>;

/**
 * Wires the persistence lifecycle to `excalidrawAPI`: constructs the
 * PersistenceStore, loads and opens the last autosaved document, starts auto-save, and mirrors dirty/drain state
 * into the session's persistence state. A save reads the camera from the
 * session's map; a load moves it.
 */
export function usePersistenceWiring(
  session: PersistenceSession,
  excalidrawAPI: ExcalidrawImperativeAPI | null,
  documentNotify: PersistenceWiringNotify,
  /** A shared map to open as a copy in place of the autosave. */
  open: SharedMap | null = null,
): void {
  const { view, persistence, history } = session;
  // Read once: the link is consumed by the first open.
  const openRef = useRef(open);
  // Save what is unsaved, now. Set by the effect below; called when the
  // editor goes away (unmountSave).
  const flushRef = useRef<(() => Promise<unknown> | null) | null>(null);
  // That save, so the store closes only after it.
  const unmountSave = useRef<Promise<unknown> | null>(null);

  // The editor is going away: an error took it down, or the route changed.
  // A layout effect's cleanup runs before the children unmount, while
  // Excalidraw still holds the drawing; after that its scene is empty, and
  // the passive cleanup below would save an empty map.
  useLayoutEffect(
    () => () => {
      let save: Promise<unknown> | null;
      try {
        save = flushRef.current?.() ?? null;
      } catch (err) {
        // A cleanup must not throw: the crash screen says the save failed.
        console.error("[persistence] save on unmount failed", err);
        save = Promise.reject(err);
        save.catch(() => undefined);
      }
      unmountSave.current = save;
      if (save) {
        trackSave(save);
      }
    },
    [excalidrawAPI],
  );

  useEffect(() => {
    if (!excalidrawAPI) {
      return;
    }

    const store = createPersistenceStore();
    persistence.getState().setPersistenceStore(store);

    // `forceSave` saves now, past the autosave delay: My maps calls it before
    // the open map leaves the editor. A tab that does not hold the map
    // (session/mapOwnership.ts) writes nothing.
    const getDoc = () => {
      const doc = currentDocument();
      return persistence.getState().readOnly
        ? null
        : toFile(doc, undefined, liveCamera(view.getState().map));
    };
    // The map whose last save failed, and how to take its message away.
    // One message for each map: a retry that fails says nothing new, and a
    // message that the user dismissed does not come back, unless the tab
    // became read-only and the retries ended.
    let unsaved: { id: string; trying: boolean; close: () => void } | null =
      null;
    // While the work is only in this tab, a close asks first.
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (hasUnsavedWork(currentDocument())) {
        event.preventDefault();
      }
    };
    const clearUnsaved = () => {
      unsaved?.close();
      unsaved = null;
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
    const sayUnsaved = () => {
      const { id } = currentDocument();
      const trying = !persistence.getState().readOnly;
      if (unsaved?.id === id && unsaved.trying === trying) {
        return;
      }
      clearUnsaved();
      const close = documentNotify.notSaved?.(trying) ?? (() => {});
      unsaved = { id, trying, close };
      window.addEventListener("beforeunload", onBeforeUnload);
    };
    const unfollowReadOnly = persistence.subscribe(({ readOnly }) => {
      if (readOnly && unsaved) {
        sayUnsaved();
      }
    });
    // Another map is open: the message was about the one before.
    const unfollowUnsaved = followDocument((doc) => {
      if (unsaved && unsaved.id !== doc.id) {
        clearUnsaved();
      }
    });
    // A save that met a newer copy, or no copy, asks the user, once at a
    // time; the autosave's later saves of the same map wait for the answer.
    const ownership = {
      view,
      persistence,
      history,
      notify: {
        success: documentNotify.success ?? (() => {}),
        error: documentNotify.error,
      },
    };
    let answering: Promise<void> | null = null;
    const onConflict = (
      refused: NotSaved,
      doc: AtlasdrawDocument,
      at: HistoryPosition,
    ): Promise<void> => {
      answering ??= answerConflict(ownership, store, refused, doc, () =>
        history.markSaved(at),
      )
        .then(() => {
          // The answer saved the map, past the autosave.
          if (!history.dirty) {
            clearUnsaved();
          }
        })
        .catch(async (err) => {
          console.warn("[atlasdraw] could not settle a save conflict", err);
          // The answer's own save failed. A plain save says so and retries;
          // the store remembers the answer. A copy that is newer, or gone,
          // still asks.
          const again = await autosave.saveNow()?.catch(() => null);
          if (again && again.result.kind !== "saved") {
            const { result, doc: newest, at: readAt } = again;
            answering = null;
            await onConflict(result, newest, readAt);
          }
        })
        .finally(() => {
          answering = null;
        });
      return answering;
    };
    const unholdMaps = holdOpenMaps(ownership, store);
    // The maps live only in this site's storage, which a browser may evict when space is low (and
    // WebKit after seven days without a visit). Ask once, after the first
    // save, that it be kept: there is something to keep, and a browser
    // grants this more readily to a site the user works in. A refusal
    // changes nothing; "Back up my maps" is the other way to keep them.
    let askedToKeep = false;
    const askToKeepStorage = () => {
      if (askedToKeep) {
        return;
      }
      askedToKeep = true;
      const storage =
        typeof navigator === "undefined" ? undefined : navigator.storage;
      if (!storage?.persist) {
        return;
      }
      void (async () => {
        try {
          if (!(await storage.persisted?.())) {
            await storage.persist();
          }
        } catch (err) {
          console.warn("[atlasdraw] persistent storage request failed", err);
        }
      })();
    };
    // The link of a shared map that opened as a copy. It stays in the address
    // until the copy is stored, so a reload before that opens the map again.
    let linkToDrop: string | null = null;
    const autosave = startAutoSave(store, history, getDoc, {
      onSaved: () => {
        askToKeepStorage();
        persistence.getState().setLastSavedAt(Date.now());
      },
      onStored: () => {
        clearUnsaved();
        if (linkToDrop === window.location.href) {
          window.history.replaceState(
            window.history.state,
            "",
            buildRoute({ kind: "editor", open: null }),
          );
        }
        linkToDrop = null;
      },
      onSaveError: sayUnsaved,
      onConflict: (refused, doc, at) => void onConflict(refused, doc, at),
    });
    persistence.getState().setForceSave(async () => {
      const saving = autosave.saveNow();
      if (!saving) {
        return;
      }
      const { result, doc, at } = await saving;
      if (result.kind !== "saved") {
        await onConflict(result, doc, at);
      }
      persistence.getState().setLastSavedAt(Date.now());
    });
    // A map that is new to this browser: save it now. Opening it was no
    // edit, so the history does not ask for this save.
    const saveNewMap = () =>
      void persistence
        .getState()
        .forceSave()
        .catch((err) => {
          // The user hears it from onSaveError.
          console.error("[persistence] saving a new map failed", err);
        });

    // Before the load: a drawing made while it runs moves the history, and
    // stays a move after the autosave has stored it.
    const startedAt = history.position;
    let cancelled = false;
    const abort = new AbortController();
    let unsubCamera: () => void = () => {};
    let copiedFrom = "";
    // A copy of a shared map, or null when there is none or it did not load.
    const sharedCopy = async (): Promise<Admitted | null> => {
      const link = openRef.current;
      openRef.current = null;
      if (!link) {
        return null;
      }
      const shared = await loadShareDocument(link);
      if (shared.kind !== "ready") {
        documentNotify.error(shared.message);
        return null;
      }
      copiedFrom = shared.admitted.doc.manifest.title;
      // Without the list the copy still opens, under the name it came with.
      const mine = await store.list().catch(() => []);
      // A new id, a name of its own and new dates; the content is what the
      // gate admitted.
      return {
        ...shared.admitted,
        doc: copyOfSharedMap(
          shared.admitted.doc,
          undefined,
          distinctTitles(mine).values(),
        ),
      };
    };

    void (async () => {
      try {
        const copy = await sharedCopy();
        const stored = copy ? null : await store.load();
        const admitted = copy ?? (stored ? await admit(stored, "file") : null);
        if (cancelled) {
          return;
        }
        if (admitted && !admitted.ok) {
          documentNotify.error(
            `Couldn't open your saved map: ${admitted.reason}`,
          );
          return;
        }
        const loaded = admitted?.doc ?? null;
        // The user drew on the blank map while the saved one was read: keep
        // that work. Opening the saved map now would replace it (audit F20);
        // the saved map stays in My maps (a shared one in its link), and the
        // new work saves as a map of its own.
        if (admitted && loaded && history.position !== startedAt) {
          documentNotify.success?.(
            copy
              ? // Not stored: the link is still in the address.
                `You started drawing before the copy of "${copiedFrom}" opened. Reload the page to open it; your drawing stays in My maps.`
              : `You started drawing before "${loaded.manifest.title}" opened. It is in My maps.`,
          );
          return;
        }
        if (admitted && loaded) {
          const opened = await loadDocument(admitted, excalidrawAPI, {
            signal: abort.signal,
            map: view.getState().map,
            onDropped: (message) => documentNotify.error(message),
            // The blank map before it was only a wait for this one.
            sameMap: true,
          });
          if (!opened) {
            return;
          }
          // A copy opens on the area that the shared view showed. After that
          // it is this person's map, and the camera saved with it is theirs.
          const frameAndSave = () => {
            const map = view.getState().map;
            if (map) {
              const doc = opened.snapshot();
              const elements = excalidrawAPI.getSceneElements();
              const box = contentBox(doc, elements);
              if (box) {
                showAllOf(map, box, pinPlaces(elements, doc.world).features);
              }
            }
            saveNewMap();
          };
          if (copy) {
            // The copy is a new map: save it, and then drop the link, so a
            // reload opens the copy, not another one.
            linkToDrop = window.location.href;
            frameAndSave();
            documentNotify.success?.(`Opened a copy of "${copiedFrom}"`);
          }
          // loadDocument moved the map if there was one. The autosave can load
          // before the map exists; then the saved camera waits for the map,
          // for as long as this editor is mounted.
          if (!view.getState().map) {
            unsubCamera = view.subscribe((state) => {
              if (restoreCamera(state.map, loaded.manifest.camera)) {
                unsubCamera();
                if (copy) {
                  frameAndSave();
                }
              }
            });
          }
          // eslint-disable-next-line no-console
          console.info("[atlasdraw] autosaved document opened", {
            id: loaded.manifest.id,
            layerCount: loaded.manifest.layers.length,
            sceneLength: loaded.scene.length,
          });
        }
      } catch (err) {
        console.warn("[atlasdraw] persistence.load() failed", err);
        documentNotify.error(
          isNewerBuildError(err)
            ? "A newer version of Atlasdraw saved your last map. It is kept in My maps; update Atlasdraw to open it."
            : "Couldn't load your saved map — starting from a blank canvas",
        );
      } finally {
        // On every way out: the editor draws no basemap before this.
        if (!cancelled) {
          persistence.getState().setSettled();
        }
      }
    })();

    const flush = (leaving: boolean) => {
      const save = history.dirty ? autosave.saveNow({ leaving }) : null;
      save?.catch((err) => {
        console.error("[persistence] save on leave failed", err);
      });
      return save;
    };
    // The editor goes away and the page stays: a save can finish. Nobody is
    // left to ask when it is refused, so the map becomes a new one.
    flushRef.current = () =>
      flush(false)?.then(({ result, doc }) =>
        result.kind === "saved"
          ? result
          : store.save(copyOfSharedMap(doc), { insteadOf: doc.manifest.id }),
      ) ?? null;
    // Closing or leaving the tab: the page can end before a save does, so the
    // store keeps the map at once (PersistenceStore.keep). A close or reload
    // sends both 'pagehide' and 'visibilitychange', in an order that differs
    // by browser; the second has nothing to add at the same position.
    let leftAt: HistoryPosition | null = null;
    const flushOnLeave = () => {
      if (history.position === leftAt) {
        return;
      }
      const save = flush(true);
      if (save) {
        leftAt = history.position;
        const settled = () => {
          leftAt = null;
        };
        save.then(({ result, doc, at }) => {
          settled();
          // The page may live on, and this save took the autosave's place.
          if (result.kind !== "saved") {
            void onConflict(result, doc, at);
          }
        }, settled);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        flushOnLeave();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flushOnLeave);

    return () => {
      cancelled = true;
      abort.abort();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flushOnLeave);
      unsubCamera();
      unholdMaps();
      autosave.stop();
      unfollowUnsaved();
      unfollowReadOnly();
      clearUnsaved();
      flushRef.current = null;
      persistence.getState().setPersistenceStore(null);
      // The unmount's save (above) still writes through this connection.
      const pending = unmountSave.current ?? Promise.resolve();
      unmountSave.current = null;
      void pending.catch(() => undefined).then(() => store.close());
    };
  }, [excalidrawAPI, documentNotify, view, persistence, history]);
}
