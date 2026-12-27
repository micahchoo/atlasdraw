// SPDX-License-Identifier: AGPL-3.0-only
//
// A second copy of the map that is kept on leave (persistence.ts#keep), in
// localStorage. An IndexedDB write that starts as the page goes away can be
// dropped with the page: on an overloaded computer Chromium dropped 1 in 5. A
// localStorage write is over when `setItem` returns.
//
// It is JSON of at most about 5 million characters, so a map with photos
// (Blobs) or with very large data layers has no copy here.

import type { AtlasdrawDocument } from "@atlasdraw/data";

/** A map as the page was left. */
export interface KeptMap {
  readonly doc: AtlasdrawDocument;
  /** The slot revision the map was read or last saved at; null for none. */
  readonly base: number | null;
  /** The store that wrote it (DocumentStore.session). */
  readonly by: string;
}

export interface LeaveCopies {
  /** Never throws: with no room, there is no copy. */
  put(id: string, kept: KeptMap): void;
  /** Null for none, and for one that this build cannot read. */
  get(id: string): KeptMap | null;
  remove(id: string): void;
  ids(): string[];
}

export function leaveCopies(dbName: string): LeaveCopies {
  const prefix = `${dbName}:pending:`;
  /** `run`, or `otherwise` when the browser refuses its storage. */
  const attempt = <T>(run: () => T, otherwise: T): T => {
    try {
      return run();
    } catch {
      return otherwise;
    }
  };
  const remove = (id: string): void =>
    attempt(() => localStorage.removeItem(prefix + id), undefined);

  return {
    put: (id, { doc, base, by }) => {
      // An older copy must not stand in for a map that has no room here.
      remove(id);
      if (doc.files.size > 0) {
        return;
      }
      attempt(() => {
        const plain = { ...doc, layers: [...doc.layers], files: [] };
        localStorage.setItem(
          prefix + id,
          JSON.stringify({ doc: plain, base, by }),
        );
      }, undefined);
    },
    get: (id) =>
      attempt(() => {
        const kept = JSON.parse(localStorage.getItem(prefix + id) ?? "null");
        return (
          kept && {
            ...kept,
            doc: {
              ...kept.doc,
              layers: new Map(kept.doc.layers),
              files: new Map(),
            },
          }
        );
      }, null),
    remove,
    ids: () =>
      attempt(
        () =>
          Object.keys(localStorage)
            .filter((key) => key.startsWith(prefix))
            .map((key) => key.slice(prefix.length)),
        [],
      ),
  };
}
