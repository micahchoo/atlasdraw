// SPDX-License-Identifier: AGPL-3.0-only
//
// Who may write the open map. The DocumentStore (state/documentStore.ts)
// decides and never asks; this module asks the user when it says no:
//
//   answerConflict  the slot holds a newer copy than the one being saved
//                   (an older file of the same map was opened, or another
//                   tab saved). Replace the newer copy, or keep both: the
//                   open map becomes a new map. Or the slot is gone: keep
//                   the open map as a new map, or open a blank one.
//   holdOpenMaps    one tab per map. A map another tab holds opens
//                   read-only, or this tab takes it over; both show the
//                   newest saved copy. A tab whose map was taken over saves
//                   its last edit, then is read-only.

import type { AtlasdrawDocument } from "@atlasdraw/data";

import { currentDocument, followDocument } from "../state/document";
import { liveCamera, loadDocument, toFile } from "../state/documentIO";
import { copyOfSharedMap, openNewMap } from "../state/myMaps";
import { admit } from "../state/documentGate";

import type { Conflict, Lease, NotSaved } from "../state/documentStore";
import type { PersistenceStore } from "../state/persistence";
import type { EditorSession } from "./EditorSession";
import type { Question } from "./view";

type OwnershipSession = Pick<
  EditorSession,
  "view" | "persistence" | "history" | "notify"
>;
type OwnershipStore = Pick<
  PersistenceStore,
  "save" | "claim" | "movedOn" | "read"
>;

function when(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "later" : date.toLocaleString();
}

/** Asked when a save meets a newer copy of the same map. */
export function conflictQuestion(conflict: Conflict): Question {
  return {
    title: "A newer copy of this map is in this browser",
    body: `The copy saved in this browser changed on ${when(
      conflict.stored.updatedAt,
    )}, after the copy you have open. Keep both: the open map becomes a new map, and the newer copy stays in My maps. Or replace the newer copy with the open map.`,
    cancelLabel: "Keep both",
    confirmLabel: "Replace the newer copy",
    tone: "destructive",
  };
}

/**
 * Asked when a save finds that its map is gone. The other tab that deleted
 * it is a guess: a damaged map that was moved aside is gone too.
 */
export const DELETED_QUESTION: Question = {
  title: "This map is not saved in this browser now",
  body: "Another tab may have deleted it. Keep it: the open map becomes a new map in My maps. Or do not keep it: you lose this map, and a blank map opens.",
  cancelLabel: "Keep as a new map",
  confirmLabel: "Do not keep it",
  tone: "destructive",
};

/**
 * Answer a save of `file` that wrote nothing. "Keep both", and Escape, open
 * the map as a copy with a new id and save that; nothing is lost. A tab that
 * lost the map to another tab may not replace it, so it is not asked: its
 * version, with the last edit, becomes a new map.
 * `saved` hears that `file` replaced the newer copy: the history marks the
 * position the file was read at.
 */
export async function answerConflict(
  s: OwnershipSession,
  store: Pick<OwnershipStore, "save">,
  refused: NotSaved,
  file: AtlasdrawDocument,
  saved: () => void = () => {},
): Promise<void> {
  const { readOnly } = s.persistence.getState();
  const gone = refused.kind === "deleted";
  const confirmed =
    !readOnly &&
    (await s.view
      .getState()
      .ask(gone ? DELETED_QUESTION : conflictQuestion(refused)));
  if (confirmed && !gone) {
    const result = await store.save(file, { over: refused.stored.revision });
    if (result.kind === "deleted") {
      return answerConflict(s, store, result, file, saved);
    }
    if (result.kind === "conflict") {
      // Saved again in another tab while the user read the question.
      s.notify.error(
        "The map changed again in another tab. Nothing was replaced.",
      );
      return;
    }
    saved();
    return;
  }
  const { api, map } = s.view.getState();
  if (!api) {
    return;
  }
  if (confirmed) {
    await openNewMap({ ...s, api, map });
    return;
  }
  // `file` was read before its save ran: an edit made since is only on screen.
  const open = currentDocument();
  const mine =
    open.id === file.manifest.id
      ? toFile(open, undefined, liveCamera(map))
      : file;
  const copy = await admit(copyOfSharedMap(mine), "file");
  if (!copy.ok) {
    s.notify.error(`The map could not be kept as a copy: ${copy.reason}`);
    return;
  }
  const opened = await loadDocument(copy, api, { map, sameMap: true });
  if (!opened) {
    return;
  }
  await store.save(toFile(opened, undefined, liveCamera(map)), {
    insteadOf: file.manifest.id,
  });
  s.notify.success(
    `"${opened.snapshot().title}" is now a new map.${
      gone ? "" : " The newer copy is in My maps."
    }`,
  );
}

/** Asked when another tab holds the map this tab opens. */
export const HELD_QUESTION: Question = {
  title: "This map is open in another tab",
  body: "Two tabs that edit one map write over each other's changes. Take over to edit here; the other tab becomes read-only.",
  cancelLabel: "Open read-only",
  confirmLabel: "Take over",
};

/**
 * Hold each map the editor opens, for as long as it is open. Returns a
 * disposer that lets the held map go.
 */
export function holdOpenMaps(
  s: OwnershipSession,
  store: OwnershipStore,
): () => void {
  const persistence = () => s.persistence.getState();
  let stopped = false;
  let heldId: string | null = null;
  let lease: Lease | null = null;

  const isCurrent = (id: string) =>
    !stopped && heldId === id && currentDocument().id === id;

  const take = (next: Lease) => {
    lease = next;
    persistence().setReadOnly(false);
    void next.lost.then(async () => {
      if (lease !== next) {
        return;
      }
      lease = null;
      // The last edit may still wait for the autosave. The save reads the map
      // before read-only starts, and it cannot replace what the other tab
      // saved first (answerConflict).
      const saving = s.history.dirty ? persistence().forceSave() : null;
      persistence().setReadOnly(true);
      try {
        await saving;
      } catch (err) {
        console.warn("[atlasdraw] the last save of a lost map failed", err);
        s.notify.error(
          "This map was opened in another tab, and your last change was not saved. Save the map to a file to keep it.",
        );
        return;
      }
      if (isCurrent(next.id)) {
        s.notify.error(
          "This map was opened in another tab. This tab is read-only now; reload it to edit here.",
        );
      }
    });
  };

  /**
   * The question can wait for minutes while the other tab saves. Open the
   * slot again if it is newer than what this tab shows, unless there is an
   * edit here: then the next save asks. False when it could not be opened;
   * this tab is then read-only.
   */
  const showNewest = async (id: string): Promise<boolean> => {
    try {
      const moved = await store.movedOn(id);
      if (!isCurrent(id) || !moved || s.history.dirty) {
        return true;
      }
      // An edit made while the copy is read would be lost.
      persistence().setReadOnly(true);
      const newest = await store.read(id, { toShow: true });
      const { api, map } = s.view.getState();
      if (!newest || !api || !isCurrent(id)) {
        return true;
      }
      const admitted = await admit(newest, "file");
      if (!admitted.ok) {
        throw new Error(admitted.reason);
      }
      const opened = await loadDocument(admitted, api, {
        map,
        onDropped: (message) => s.notify.error(message),
      });
      if (!opened) {
        throw new Error("another open overtook it");
      }
      return true;
    } catch (err) {
      if (!isCurrent(id)) {
        return false;
      }
      console.warn("[atlasdraw] could not open the newest copy", err);
      persistence().setReadOnly(true);
      s.notify.error(
        "The newest copy of this map could not be opened. This tab shows an older copy, read-only. Reload it to try again.",
      );
      return false;
    }
  };

  const hold = async (id: string) => {
    const first = await store.claim(id, undefined);
    if (!isCurrent(id)) {
      if (first.kind === "lease") {
        first.release();
      }
      return;
    }
    if (first.kind === "lease") {
      take(first);
      return;
    }
    const takeOver = await s.view.getState().ask(HELD_QUESTION);
    if (!isCurrent(id)) {
      return;
    }
    if (!takeOver) {
      persistence().setReadOnly(true);
      await showNewest(id);
      return;
    }
    const stolen = await store.claim(id, { steal: true });
    const newest = stolen.kind === "lease" && (await showNewest(id));
    if (!isCurrent(id)) {
      if (stolen.kind === "lease") {
        stolen.release();
      }
      return;
    }
    if (stolen.kind === "lease" && newest) {
      take(stolen);
      return;
    }
    if (stolen.kind === "lease") {
      stolen.release();
    }
    persistence().setReadOnly(true);
  };

  const unfollow = followDocument((doc) => {
    // followDocument also fires on every edit of the open map.
    if (doc.id === heldId) {
      return;
    }
    lease?.release();
    lease = null;
    heldId = doc.id;
    persistence().setReadOnly(false);
    void hold(doc.id);
  });

  return () => {
    stopped = true;
    unfollow();
    lease?.release();
    lease = null;
  };
}
