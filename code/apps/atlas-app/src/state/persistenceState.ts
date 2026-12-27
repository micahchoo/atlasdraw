// SPDX-License-Identifier: AGPL-3.0-only
// The autosave's state, for the editor's views: one store per editor
// session (session/EditorSession.ts#persistence).
//
// The imperative `PersistenceStore` (state/persistence.ts: IndexedDB, file
// pickers, the autosave timer) is the source of truth for I/O and stays
// framework-free. This store holds what the views read: the last save time
// and the handle usePersistenceWiring makes. Whether the map has unsaved changes is not here: it is the
// history's (session/history.ts#dirty), the one source.

import { immer } from "zustand/middleware/immer";
import { createStore, type StoreApi } from "zustand/vanilla";

import type { PersistenceStore } from "./persistence";

export type PersistenceState = {
  persistenceStore: PersistenceStore | null;
  /** ms since the epoch of the last successful local save. */
  lastSavedAt: number | null;
  /**
   * True when this tab must not write the open map: another tab holds it
   * (session/mapOwnership.ts). The autosave saves nothing, the drawing is
   * in view mode, and every control that edits the map is off.
   */
  readOnly: boolean;
  /**
   * True once the editor shows the map it starts with: the saved one, a
   * copy of a shared one, or a blank one when neither opens. Until then the
   * open document is a placeholder, and its basemap must not be drawn: a
   * remote one would get the place that the saved map shows.
   */
  settled: boolean;
  /**
   * Save the open map now, dirty or not, past the autosave delay. Set by
   * usePersistenceWiring when it makes the persistence store. Resolves
   * when the IDB write completes. A map
   * that was just made or opened from outside the browser (a new map, a
   * file, a copy of a shared map) is saved with it: opening is not an
   * edit, so the history does not ask for that save.
   */
  forceSave: () => Promise<void>;
  setPersistenceStore: (store: PersistenceStore | null) => void;
  setLastSavedAt: (ts: number | null) => void;
  setForceSave: (fn: () => Promise<void>) => void;
  setReadOnly: (v: boolean) => void;
  setSettled: () => void;
};

/** Said where an edit is refused, or its controls are off. */
export const READ_ONLY_REASON =
  "This tab is read-only. Reload it to edit here.";

export type PersistenceStateStore = StoreApi<PersistenceState>;

export function createPersistenceState(): PersistenceStateStore {
  return createStore<PersistenceState>()(
    immer((set) => ({
      persistenceStore: null,
      lastSavedAt: null,
      readOnly: false,
      settled: false,
      // A no-op until usePersistenceWiring sets it, so an early call is safe.
      forceSave: () => Promise.resolve(),

      setPersistenceStore: (store) =>
        set((s) => {
          s.persistenceStore = store;
        }),

      setLastSavedAt: (ts) =>
        set((s) => {
          s.lastSavedAt = ts;
        }),

      setForceSave: (fn) =>
        set((s) => {
          s.forceSave = fn;
        }),

      setReadOnly: (v) =>
        set((s) => {
          s.readOnly = v;
        }),

      setSettled: () =>
        set((s) => {
          s.settled = true;
        }),
    })),
  );
}
