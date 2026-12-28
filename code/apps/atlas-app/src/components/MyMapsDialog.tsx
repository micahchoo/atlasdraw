// SPDX-License-Identifier: AGPL-3.0-only
//
// My maps — every map saved in this browser, the last changed first. Open
// one, start a new one, or delete one. The actions are state/myMaps.ts; this
// shows the list and asks the questions.
//
// "Back up my maps" downloads one file with every map; "Restore a backup"
// adds such a file's maps to this browser (state/backup.ts).
//
// A modal, because no existing surface lists documents: the MainMenu holds
// actions, not lists, and the sidebar belongs to the open map's layers.
//
// Its two questions (delete, and open with unsaved changes lost) are Modals
// inside it: Escape answers the question, not the dialog. A question still
// open when the dialog goes is answered no, so the open waits for nothing.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw";

import styles from "../styles/MyMapsDialog.module.css";
import { downloadBlob } from "../lib/download";
import { relativeTime } from "../lib/relativeTime";
import { makeBackup, restoreBackupFile } from "../state/backup";
import { useDocumentStore } from "../state/document";
import {
  deleteSavedMap,
  distinctTitles,
  openSavedMap,
  startNewMap,
  type MapActionContext,
} from "../state/myMaps";

import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { Modal } from "./Modal";

import type { DocumentSummary } from "../state/persistence";

export interface MyMapsDialogProps {
  excalidrawAPI: ExcalidrawImperativeAPI;
  /** The editor's map; null while it loads. */
  map?: MapActionContext["map"];
  /** The editor's autosave, which holds the maps. */
  persistence: MapActionContext["persistence"];
  /** The editor's history: whether the open map has unsaved changes. */
  history: MapActionContext["history"];
  notify: MapActionContext["notify"];
  onClose: () => void;
  /** The clock the relative times are read against. */
  now?: () => number;
}

type Prompt =
  | { kind: "delete"; map: DocumentSummary }
  | { kind: "loss"; answer: (yes: boolean) => void };

const count = (n: number): string => `${n} ${n === 1 ? "map" : "maps"}`;

/** How many maps a message names, so that it stays short. */
const NAMED = 3;

/** The sentence that names the maps left out; empty when there are none. */
function leftOut(titles: readonly string[]): string {
  if (titles.length === 0) {
    return "";
  }
  const more = titles.length - NAMED;
  return ` ${titles.length} could not be read: ${titles
    .slice(0, NAMED)
    .join(", ")}${more > 0 ? `, and ${more} more` : ""}.`;
}

export function MyMapsDialog({
  excalidrawAPI,
  map = null,
  persistence,
  history,
  notify,
  onClose,
  now = Date.now,
}: MyMapsDialogProps) {
  const [maps, setMaps] = useState<DocumentSummary[] | null>(null);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const openId = useDocumentStore((s) => s.doc.id);

  const refresh = useCallback(async () => {
    const state = persistence.getState();
    const store = state.persistenceStore;
    if (!store) {
      setMaps([]);
      return;
    }
    // The open map's latest changes belong in the list.
    if (history.dirty) {
      await state.forceSave().catch(() => undefined);
    }
    setMaps(await store.list());
  }, [persistence, history]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // The dialog going (the slot closes or changes) answers an open question.
  const promptRef = useRef(prompt);
  promptRef.current = prompt;
  useEffect(
    () => () => {
      const open = promptRef.current;
      if (open?.kind === "loss") {
        open.answer(false);
      }
    },
    [],
  );

  const titles = useMemo(() => distinctTitles(maps ?? []), [maps]);

  const ctx: MapActionContext = {
    api: excalidrawAPI,
    map,
    persistence,
    history,
    notify,
    confirmLoss: () =>
      new Promise<boolean>((resolve) =>
        setPrompt({
          kind: "loss",
          answer: (yes) => {
            setPrompt(null);
            resolve(yes);
          },
        }),
      ),
  };

  const restoreInput = useRef<HTMLInputElement>(null);
  // Many maps with photos take seconds. The button at work says so and is only
  // aria-disabled, because `disabled` would drop the focus that is on it.
  const [busy, setBusy] = useState<"backup" | "restore" | null>(null);

  const backUp = async () => {
    const store = persistence.getState().persistenceStore;
    if (!store) {
      return;
    }
    setBusy("backup");
    try {
      const backup = await makeBackup(store);
      const missing = leftOut(backup.unreadable);
      if (missing && backup.maps === 0) {
        notify?.error(`No backup was made.${missing}`);
        return;
      }
      downloadBlob(backup.blob, backup.fileName);
      if (missing) {
        notify?.error(
          `Downloaded a backup of ${count(backup.maps)}.${missing}`,
        );
      } else {
        notify?.success(`Downloaded a backup of ${count(backup.maps)}`);
      }
    } catch (err) {
      console.warn("[atlasdraw] backup failed", err);
      notify?.error("Could not make the backup. Your maps did not change.");
    } finally {
      setBusy(null);
    }
  };

  const restore = async (file: File) => {
    const store = persistence.getState().persistenceStore;
    if (!store) {
      return;
    }
    setBusy("restore");
    try {
      const result = await restoreBackupFile(store, file);
      const missing = leftOut(result.unreadable);
      notify?.[missing ? "error" : "success"](
        `Added ${count(result.added)}.${missing}${
          result.kept > 0
            ? " What this browser already had is kept as it is."
            : ""
        }`,
      );
    } catch (err) {
      notify?.error(
        err instanceof Error ? err.message : "Could not read the backup.",
      );
    } finally {
      setBusy(null);
    }
    await refresh();
  };

  const open = async (id: string) => {
    if (await openSavedMap(ctx, id)) {
      onClose();
    }
  };

  // A second press, before the first new map is saved, makes no other map.
  const starting = useRef(false);
  const startNew = async () => {
    if (starting.current) {
      return;
    }
    starting.current = true;
    try {
      if (await startNewMap(ctx)) {
        onClose();
      }
    } finally {
      starting.current = false;
    }
  };

  const remove = async (map: DocumentSummary) => {
    setPrompt(null);
    await deleteSavedMap(ctx, map.id);
    await refresh();
  };

  return (
    <Modal
      labelledBy="my-maps-title"
      onClose={onClose}
      scrimClassName={styles.scrim}
      scrimTestId="my-maps-scrim"
      className={styles.dialog}
      testId="my-maps-dialog"
    >
      <div className={styles.header}>
        <h2 id="my-maps-title" className={styles.title}>
          My maps
        </h2>
        <Button
          variant="ghost-icon"
          size="sm"
          onClick={onClose}
          aria-label="Close"
          data-testid="my-maps-close"
        >
          ×
        </Button>
      </div>

      <div className={styles.body}>
        {maps && maps.length === 0 && (
          <p className={styles.empty} data-testid="my-maps-empty">
            You have no saved maps. Draw on the map or import a file. Atlasdraw
            then saves your map here.
          </p>
        )}
        {maps && maps.length > 0 && (
          <ul
            className={styles.list}
            aria-label="My maps"
            data-testid="my-maps-list"
          >
            {maps.map((map) => {
              const isOpen = map.id === openId;
              // Written by a newer Atlasdraw: kept, not openable here.
              const newer = map.needsNewerBuild === true;
              const title = titles.get(map.id) ?? map.title;
              return (
                <li
                  key={map.id}
                  className={styles.row}
                  data-testid="my-maps-row"
                  data-map-id={map.id}
                >
                  <div className={styles.meta}>
                    <span className={styles.mapTitle}>{title}</span>
                    <span className={styles.detail}>
                      <time dateTime={map.updatedAt}>
                        {relativeTime(map.updatedAt, now())}
                      </time>
                      {isOpen && (
                        <span className={styles.openBadge}>Open now</span>
                      )}
                      {newer && (
                        <span className={styles.openBadge}>
                          Needs a newer Atlasdraw
                        </span>
                      )}
                    </span>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => void open(map.id)}
                    disabled={isOpen || newer}
                    aria-disabled={isOpen || newer ? "true" : undefined}
                    title={
                      isOpen
                        ? "This map is open"
                        : newer
                        ? "A newer version of Atlasdraw saved this map. Update Atlasdraw to open it."
                        : undefined
                    }
                    aria-label={`Open ${title}`}
                    data-testid="my-maps-open"
                  >
                    Open
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => setPrompt({ kind: "delete", map })}
                    aria-label={`Delete ${title}`}
                    data-testid="my-maps-delete"
                  >
                    Delete
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className={styles.footer}>
        <Button
          onClick={() => {
            if (!busy) {
              void backUp();
            }
          }}
          disabled={busy === "restore"}
          aria-disabled={busy !== null}
          data-testid="my-maps-backup"
        >
          {busy === "backup" ? "Backing up…" : "Back up my maps"}
        </Button>
        <Button
          onClick={() => {
            if (!busy) {
              restoreInput.current?.click();
            }
          }}
          disabled={busy === "backup"}
          aria-disabled={busy !== null}
          data-testid="my-maps-restore"
        >
          {busy === "restore" ? "Restoring…" : "Restore a backup"}
        </Button>
        <input
          ref={restoreInput}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) {
              void restore(file);
            }
          }}
          data-testid="my-maps-restore-input"
        />
        <Button
          variant="primary"
          onClick={() => void startNew()}
          data-testid="my-maps-new"
        >
          New map
        </Button>
      </div>

      {prompt?.kind === "delete" && (
        <ConfirmDialog
          title="Delete map?"
          body={`"${
            titles.get(prompt.map.id) ?? prompt.map.title
          }" is deleted from this browser. You cannot undo this.`}
          confirmLabel="Delete map"
          tone="destructive"
          onConfirm={() => void remove(prompt.map)}
          onCancel={() => setPrompt(null)}
        />
      )}
      {prompt?.kind === "loss" && (
        <ConfirmDialog
          title="Open another map?"
          body="The changes to this map could not be saved in this browser. If you continue, you lose them."
          confirmLabel="Continue"
          onConfirm={() => prompt.answer(true)}
          onCancel={() => prompt.answer(false)}
        />
      )}
    </Modal>
  );
}
