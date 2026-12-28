// SPDX-License-Identifier: AGPL-3.0-only
//
// A second copy of the map that is kept on leave (persistence.ts#keep), in
// localStorage. An IndexedDB write that starts as the page goes away can be
// dropped with the page: WebKit does so nearly each time, and Chromium
// sometimes, more so when the map has a photo. A localStorage write is over when `setItem`
// returns.
//
// It is JSON of at most about 5 million characters, so it has no room for
// photos (Blobs) or for a very large data layer. The map's slot has those from
// the last save, so the copy only names them, and the save on the next load
// takes them from the slot (persistence.ts#settleOne). With a photo or a very
// large layer that the slot does not have yet, there is no copy.

import type { AtlasdrawDocument } from "@atlasdraw/data";

import type { FeatureCollection } from "geojson";

/** A map as the page was left. */
export interface KeptMap {
  readonly doc: AtlasdrawDocument;
  /** The slot revision the map was read or last saved at; null for none. */
  readonly base: number | null;
  /** The store that wrote it (DocumentStore.session). */
  readonly by: string;
}

/**
 * A kept map that names the parts its slot has. It has no `doc`: an earlier
 * build reads that, and would save the map without the parts.
 */
export interface PartialMap extends Omit<KeptMap, "doc"> {
  readonly partial: Omit<AtlasdrawDocument, "layers" | "files"> & {
    /** Null for a layer that is only named. */
    readonly layers: readonly (readonly [string, FeatureCollection | null])[];
    /** The ids of the photos and images. */
    readonly files: readonly string[];
  };
}

/** What one revision of a slot holds that a copy can name. */
export interface SlotParts {
  /** The ids of the photos and images. An id never gets other bytes. */
  readonly files: ReadonlySet<string>;
  /** The data layers, by identity: an edit makes a new object. */
  readonly layers: WeakSet<object>;
}

export const slotParts = (doc: AtlasdrawDocument): SlotParts => ({
  files: new Set(doc.files.keys()),
  layers: new WeakSet(doc.layers.values()),
});

/**
 * True when the slot, as it is now, can give the parts that `kept` names. A
 * layer comes only from the revision the page saw: in another one it can be an
 * older or a newer layer. A photo is the same in each revision, so a later
 * save of the same page is good too.
 */
export const slotCanFill = (
  { base, by, partial }: PartialMap,
  slot: { revision: number | null; by?: string },
): boolean =>
  slot.revision === base ||
  (slot.by === by && partial.layers.every(([, layer]) => layer));

/** The whole map, with the named parts from `slot`; null when one is not there. */
export function fillFrom(
  slot: AtlasdrawDocument,
  { partial }: PartialMap,
): AtlasdrawDocument | null {
  const layers = new Map<string, FeatureCollection>();
  for (const [id, own] of partial.layers) {
    const layer = own ?? slot.layers.get(id);
    if (!layer) {
      return null;
    }
    layers.set(id, layer);
  }
  const files = new Map<string, Blob>();
  for (const id of partial.files) {
    const file = slot.files.get(id);
    if (!file) {
      return null;
    }
    files.set(id, file);
  }
  return { ...partial, layers, files };
}

export interface LeaveCopies {
  /**
   * Never throws: with no room, there is no copy. `slot` is what the slot
   * holds at the revision `kept.base`, when that is known.
   */
  put(id: string, kept: KeptMap, slot?: SlotParts): void;
  /** Null for none, and for one that this build cannot read. */
  get(id: string): KeptMap | PartialMap | null;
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
    put: (id, { doc, base, by }, slot) => {
      // An older copy must not stand in for a map that has no room here.
      remove(id);
      const files = [...doc.files.keys()];
      if (!files.every((key) => slot?.files.has(key))) {
        return;
      }
      const write = (isNamed: (layer: object) => boolean): boolean => {
        const layers = [...doc.layers].map(
          ([key, layer]) => [key, isNamed(layer) ? null : layer] as const,
        );
        const written = { ...doc, layers, files };
        const whole = !files.length && layers.every(([, layer]) => layer);
        localStorage.setItem(
          prefix + id,
          JSON.stringify({ [whole ? "doc" : "partial"]: written, base, by }),
        );
        return true;
      };
      // A layer is named only when it does not fit: a copy with its layers in
      // it is good after another tab saved the slot, too.
      const isInSlot = (layer: object) => !!slot?.layers.has(layer);
      if (
        !attempt(() => write(() => false), false) &&
        [...doc.layers.values()].some(isInSlot)
      ) {
        attempt(() => write(isInSlot), false);
      }
    },
    get: (id) =>
      attempt(() => {
        const kept = JSON.parse(localStorage.getItem(prefix + id) ?? "null");
        return kept?.partial
          ? kept
          : kept && {
              ...kept,
              doc: {
                ...kept.doc,
                layers: new Map(kept.doc.layers),
                files: new Map(),
              },
            };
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
