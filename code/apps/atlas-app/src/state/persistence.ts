// SPDX-License-Identifier: AGPL-3.0-only
// Atlas-app local-first persistence.
//
// Two surfaces:
//   - IndexedDB autosave (universal across all browsers — primary path)
//   - File System Access API for explicit "Save / Open" (Chromium opt-in
//     enhancement; Firefox/Safari fall through to a download anchor / file
//     input which is the *intended* path for those browsers, not a fallback)
//
// Autosave timing: a 1 s trailing-edge debounce with a 5 s ceiling (see
// `startAutoSave`). What needs a save is the editor's history's to say
// (session/history.ts#dirty); this module keeps no dirty flag of its own.
//
// Leaving the page: a save makes a zip first, and the page is gone before
// the zip is ready. So `keep` writes the plain document in the event handler
// itself, as `pending:<id>`, and the next load, open or list saves it
// (`settleKept`).

import { openDB, type IDBPDatabase } from "idb";
import { ulid } from "ulid";
import {
  AtlasdrawFormatError,
  AtlasdrawWriteCache,
  CURRENT_MANIFEST_VERSION,
  read,
  write,
  type AtlasdrawDocument,
  type Camera,
} from "@atlasdraw/data";

import { freshNames } from "../lib/freshNames";
import { safeFileName } from "../lib/safeFileName";

import { admit } from "./documentGate";
import { documentFromExcalidrawJson } from "./documentIO";
import {
  PENDING_PREFIX,
  STORE,
  createDocumentStore,
  docKey,
  pendingKey,
  storedToBlob,
  summaryKey,
  type DocumentStore,
  type HeldElsewhere,
  type Lease,
  type Locks,
  type NotSaved,
  type SaveResult,
  type StoredBlob,
  type StoredSummary,
} from "./documentStore";
import {
  fillFrom,
  leaveCopies,
  slotCanFill,
  slotParts,
  type KeptMap,
  type PartialMap,
  type SlotParts,
} from "./leaveCopy";

import type { History, HistoryPosition } from "../session/history";

// ---------------------------------------------------------------------------
// IndexedDB schema
// ---------------------------------------------------------------------------

const DB_NAME = "atlasdraw-autosave";
const DB_VERSION = 1;
const DOC_PREFIX = "doc:";
/**
 * The id of the document saved or opened last in this browser. A tab keeps
 * its own copy in sessionStorage (TAB_LAST_OPENED) and reloads into that;
 * this key is only what a fresh tab opens.
 */
const KEY_LAST_OPENED = "lastOpened";
const TAB_LAST_OPENED = "atlasdraw:lastOpened";
/** The one slot an older build wrote every document into. Read, then moved. */
const KEY_LEGACY_CURRENT = "current";
/** A document's File System Access handle: `fileHandle:<manifest id>`. */
const handleKey = (id: string): string => `fileHandle:${id}`;
/** Prefix for stored copies that could not be read. Never overwritten. */
const KEY_QUARANTINE_PREFIX = "quarantine:";

// File System Access API types are not in TS lib.dom for every TS target the
// monorepo touches; declare the *minimum* surface we use rather than depend on
// `@types/wicg-file-system-access` (not in package.json).
export interface FSAFileHandle {
  createWritable(): Promise<{
    write(blob: Blob): Promise<void>;
    close(): Promise<void>;
  }>;
  getFile(): Promise<File>;
  readonly name?: string;
}

interface ShowSaveFilePickerOptions {
  suggestedName?: string;
  types?: ReadonlyArray<{
    description?: string;
    accept: Record<string, string[]>;
  }>;
}

interface ShowOpenFilePickerOptions extends ShowSaveFilePickerOptions {
  multiple?: boolean;
}

type ShowSaveFilePicker = (
  options?: ShowSaveFilePickerOptions,
) => Promise<FSAFileHandle>;
type ShowOpenFilePicker = (
  options?: ShowOpenFilePickerOptions,
) => Promise<FSAFileHandle[]>;

interface FSAWindow extends Window {
  showSaveFilePicker?: ShowSaveFilePicker;
  showOpenFilePicker?: ShowOpenFilePicker;
}

// ---------------------------------------------------------------------------
// Public surface
// ---------------------------------------------------------------------------

/** One saved map, as My maps lists it. */
export interface DocumentSummary {
  readonly id: string;
  readonly title: string;
  /** ISO time of the last change to the map's content. */
  readonly updatedAt: string;
  /**
   * Written by a newer Atlasdraw, in a format this build cannot read. Kept
   * and listed, never moved aside: the newer build still opens it.
   */
  readonly needsNewerBuild?: boolean;
}

/** True when `err` says the bytes are from a newer build. */
export function isNewerBuildError(err: unknown): boolean {
  return (
    err instanceof AtlasdrawFormatError && err.code === "UNSUPPORTED_VERSION"
  );
}

function isSummary(v: unknown): v is DocumentSummary {
  const s = v as DocumentSummary | undefined;
  return (
    typeof s === "object" &&
    s !== null &&
    typeof s.id === "string" &&
    typeof s.title === "string" &&
    typeof s.updatedAt === "string"
  );
}

/** True for a `pending:<id>` record that this build can read. */
function isKeptMap(v: unknown): v is KeptMap | PartialMap {
  const k = v as Partial<KeptMap & PartialMap> | undefined;
  const manifest = (k?.doc ?? k?.partial)?.manifest;
  return (
    typeof k?.by === "string" &&
    (k.base === null || typeof k.base === "number") &&
    typeof manifest?.id === "string" &&
    typeof manifest.updatedAt === "string" &&
    typeof manifest.version === "number"
  );
}

const manifestOf = (kept: KeptMap | PartialMap) =>
  ("doc" in kept ? kept.doc : kept.partial).manifest;

export interface PersistenceStore {
  /**
   * Serialize doc into its own IndexedDB slot (by manifest id) and make it
   * the one a reload opens. A Conflict, and
   * no write, when the slot holds a newer copy (DocumentStore.save): the
   * caller asks the user, then saves with `over` the stored revision to
   * replace it, or saves a copy under a new id, with `insteadOf` the old one.
   * The copy takes the file that `openedFromFile` marked under the old id.
   * Deleted, and no write, when the slot this tab read is gone. `over: null`
   * is for a copy from a file: it is saved as a map this tab did not read.
   */
  save(
    doc: AtlasdrawDocument,
    options?: { over?: number | null; insteadOf?: string },
  ): Promise<SaveResult>;
  /**
   * The page is being left: write `doc` down before this call returns to the
   * browser, for the next load to save. Never throws. A page that lives on
   * saves as usual, and that save deletes what was kept.
   */
  keep(doc: AtlasdrawDocument): void;
  /** Hold the map for this tab (DocumentStore.claim). */
  claim(
    id: string,
    options?: { steal?: boolean },
  ): Promise<Lease | HeldElsewhere>;
  /**
   * Read the document this tab had open, or for a fresh tab the one saved
   * last in this browser; null on an empty DB.
   */
  load(): Promise<AtlasdrawDocument | null>;
  /** Every saved document, the last changed first. Unreadable ones are left out. */
  list(): Promise<DocumentSummary[]>;
  /**
   * Read one saved document and make it the one a reload opens; null when
   * there is none with that id. An unreadable copy is moved aside, as load().
   */
  open(id: string): Promise<AtlasdrawDocument | null>;
  /**
   * Read one saved document that does not go on screen; null when there is
   * none. It changes nothing: not which map a reload opens, not what the next
   * save is compared with, and an unreadable copy stays where it is. A backup
   * reads every map this way. With `setAside`, for a restore that replaces an
   * unreadable copy, that copy is moved aside, as open() does. With `toShow`,
   * for a newer copy of the map on screen, the next save is compared with it.
   */
  read(
    id: string,
    options?: { setAside?: boolean; toShow?: boolean },
  ): Promise<AtlasdrawDocument | null>;
  /**
   * True when the slot was saved again since this tab last read or saved it.
   * False for a map this tab did not get from its slot (a file, a link).
   */
  movedOn(id: string): Promise<boolean>;
  /** Delete a saved document, after any save of it that is in progress. */
  remove(id: string): Promise<void>;
  /** Open a save dialog (FSA) or trigger a download anchor. */
  saveToDisk(doc: AtlasdrawDocument): Promise<void>;
  /**
   * Open an open dialog (FSA) or a file input. Null on user cancel. A bare
   * `.excalidraw` drawing comes in at `camera`, where the user is looking.
   */
  openFromDisk(camera?: Camera | null): Promise<AtlasdrawDocument | null>;
  /**
   * The map on screen now came from a file, not from its slot: its next save
   * is compared by updatedAt, so an older file of a map cannot replace the
   * newer copy without a question. Call it when the file is on screen, after
   * the last save of the map before it: that can be the same map, and its
   * save sets the revision again.
   *
   * `handle` is the file it came from, for the next saveToDisk; null when the
   * browser gave none, and then saveToDisk asks. Either way the file this map
   * had before is forgotten, so Save cannot write over it. Leave it out after
   * openFromDisk, which keeps the picked file itself.
   */
  openedFromFile(id: string, handle?: FSAFileHandle | null): void;
  /** Internal: dispose IDB connection + clear listeners (test helper). */
  close(): Promise<void>;
}

export interface CreatePersistenceStoreOptions {
  /** Override the IDB name (tests may pass a per-test name). */
  dbName?: string;
  /** Where this tab keeps its own last-opened map; null for none. */
  tabStorage?: Pick<Storage, "getItem" | "setItem"> | null;
  /** Web Locks for one tab per map; the browser's by default. */
  locks?: Locks | null;
}

function sessionStore(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    // A sandboxed frame may refuse the access itself.
    return null;
  }
}

/**
 * Build a `PersistenceStore` backed by a single IDB database.
 *
 * The store is the I/O surface. When to save (debounce, ceiling) is
 * `startAutoSave`'s; what is saved is the history's (a save marks the
 * position it read at, so an edit made during a save stays dirty).
 */
export function createPersistenceStore(
  options: CreatePersistenceStoreOptions = {},
): PersistenceStore {
  const dbName = options.dbName ?? DB_NAME;

  let dbPromise: Promise<IDBPDatabase> | null = null;
  // The open connection, for `keep`, which has no time to wait for one.
  let connection: IDBPDatabase | null = null;
  const db = (): Promise<IDBPDatabase> => {
    if (!dbPromise) {
      dbPromise = openDB(dbName, DB_VERSION, {
        upgrade(database) {
          if (!database.objectStoreNames.contains(STORE)) {
            database.createObjectStore(STORE);
          }
        },
      });
      void dbPromise.then(
        (database) => (connection = database),
        // The next call opens it again; a failed save is tried again.
        () => (dbPromise = null),
      );
    }
    return dbPromise;
  };

  const documents = createDocumentStore(
    db,
    options.locks === undefined ? undefined : options.locks,
  );
  const tab =
    options.tabStorage === undefined ? sessionStore() : options.tabStorage;
  const rememberInTab = (id: string): void => {
    try {
      tab?.setItem(TAB_LAST_OPENED, id);
    } catch {
      /* storage full or refused: the IDB key still holds it */
    }
  };
  const rememberOpen = async (
    database: IDBPDatabase,
    id: string,
  ): Promise<void> => {
    await database.put(STORE, id, KEY_LAST_OPENED);
    rememberInTab(id);
  };
  /**
   * The slot revision each map was read or last saved at, in this tab. A map
   * not here (opened from a file, a link, new) has no base: its save is
   * compared by updatedAt. `parts` is what the slot holds at that revision,
   * when this tab has read or written it.
   */
  const bases = new Map<string, { revision: number; parts?: SlotParts }>();
  /** The updatedAt of each map this store wrote with `keep`, until saved. */
  const kept = new Map<string, string>();
  /** The maps that came from a file and are not saved in a slot since. */
  const fromFile = new Set<string>();
  const copies = leaveCopies(dbName);

  // Incremental-write cache: text entries whose serialized JSON is unchanged
  // since the previous write are carried over from that archive without
  // re-DEFLATE (~5× faster autosave on layer-heavy documents; measured in
  // @atlasdraw/data). Unchanged detection is string comparison, so a stale
  // or cross-document cache can only cost time, never correctness. Shared by
  // save() and saveToDisk(), which is safe because enqueueWrite serializes
  // every write.
  const writeCache = new AtlasdrawWriteCache();

  // Single-flight write chain: disk save MUST wait for the in-flight auto-save
  // (no parallel writes to IDB+disk competing for the same doc).
  let writeChain: Promise<unknown> = Promise.resolve();
  const enqueueWrite = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = writeChain.then(fn, fn);
    // Swallow rejections in the chain itself so one failure doesn't poison
    // every subsequent write — the caller still sees the rejection on `next`.
    writeChain = next.catch(() => undefined);
    return next;
  };

  const save = (
    doc: AtlasdrawDocument,
    saveOptions: { over?: number | null; insteadOf?: string } = {},
  ): Promise<SaveResult> => {
    return enqueueWrite(async () => {
      const { id, updatedAt } = doc.manifest;
      const { insteadOf } = saveOptions;
      // The file goes with the map that came from it; the newer map in the
      // slot never had it. First, because a retry of this save has no
      // `insteadOf`.
      if (insteadOf !== undefined && fromFile.delete(insteadOf)) {
        const handle = await getStoredFileHandle(insteadOf);
        await setStoredFileHandle(id, handle ?? null);
        await setStoredFileHandle(insteadOf, null);
      }
      const blob = await write(doc, { cache: writeCache });
      // Only what this page kept, and only if this save is as new: a later
      // edit, or another tab's, is not in these bytes.
      const covered = () =>
        [id, insteadOf ?? id].filter((k) => {
          const at = kept.get(k);
          return at !== undefined && at <= updatedAt;
        });
      if (typeof saveOptions.over === "number") {
        // The user's answer about this revision holds if the write fails, so
        // the next try does not meet the same conflict.
        bases.set(id, { revision: saveOptions.over });
      }
      const result = await documents.save(
        id,
        blob,
        saveOptions.over === null ? null : bases.get(id)?.revision ?? null,
        {
          title: doc.manifest.title,
          updatedAt,
          version: doc.manifest.version,
        },
        () => covered().map(pendingKey),
      );
      if (result.kind !== "saved") {
        return result;
      }
      bases.set(id, { revision: result.revision, parts: slotParts(doc) });
      fromFile.delete(id);
      covered().forEach((k) => {
        kept.delete(k);
        copies.remove(k);
      });
      const database = await db();
      await rememberOpen(database, id);
      // The older single slot held this document or an earlier one; either
      // way its content now has a slot of its own.
      await database.delete(STORE, KEY_LEGACY_CURRENT);
      return result;
    });
  };

  const keep = (doc: AtlasdrawDocument): void => {
    const { id, updatedAt } = doc.manifest;
    const base = bases.get(id);
    const record: KeptMap = {
      doc,
      base: base?.revision ?? null,
      by: documents.session,
    };
    // First, and also before the database is open.
    copies.put(id, record, base?.parts);
    kept.set(id, updatedAt);
    rememberInTab(id);
    if (!connection) {
      return;
    }
    const failed = (err: unknown) =>
      console.warn("[persistence] could not keep the map on leave", err);
    try {
      const tx = connection.transaction(STORE, "readwrite");
      tx.done.catch(failed);
      tx.store.put(record, pendingKey(id)).catch(() => undefined);
      tx.store.put(id, KEY_LAST_OPENED).catch(() => undefined);
      // Do not wait for the requests' events: the page may not get them.
      tx.commit();
    } catch (err) {
      failed(err);
    }
  };

  /** The map of `kept` with the parts of its slot; null when it lacks one. */
  const filled = async (
    database: IDBPDatabase,
    kept: PartialMap,
  ): Promise<AtlasdrawDocument | null> => {
    const key = docKey(manifestOf(kept).id);
    const stored = (await database.get(STORE, key)) as StoredBlob | undefined;
    return stored ? fillFrom(await read(storedToBlob(stored)), kept) : null;
  };

  /**
   * Save one kept map to its slot. If the slot has moved on under another
   * page, the slot stays as it is and the kept map becomes a map of its own.
   */
  const settleOne = async (
    database: IDBPDatabase,
    key: string,
  ): Promise<void> => {
    const record: unknown = await database.get(STORE, key);
    if (record === undefined) {
      return; // Saved or deleted by another page since the keys were read.
    }
    if (!isKeptMap(record)) {
      throw new Error("not a map this build can read");
    }
    const { base, by } = record;
    const { id, updatedAt, version } = manifestOf(record);
    if (version > CURRENT_MANIFEST_VERSION) {
      throw new Error("written by a newer build");
    }
    if (by === documents.session) {
      return; // This page is alive; its own save covers it.
    }
    const revision = await documents.revision(id);
    const summary = (await database.get(STORE, summaryKey(id))) as
      | StoredSummary
      | undefined;
    // The times are compared only when the slot moved on from the base: a
    // clock that was moved back does not make the last edit an old one.
    if (
      revision === null
        ? base !== null && !summary // The map was deleted.
        : revision !== base && (summary?.updatedAt ?? "") >= updatedAt
    ) {
      await database.delete(STORE, key);
      return;
    }
    const doc =
      "doc" in record
        ? record.doc
        : slotCanFill(record, { revision, by: summary?.by })
        ? await filled(database, record)
        : null;
    if (!doc) {
      // The slot does not have a part, and never will again.
      await database.delete(STORE, key);
      return;
    }
    // `by`: a save that was under way when the page was left can still land,
    // and raises the revision above `base`. It is the same page's work.
    const follows =
      revision === null || revision === base || summary?.by === by;
    const map: AtlasdrawDocument = follows
      ? doc
      : {
          ...doc,
          manifest: {
            ...doc.manifest,
            id: ulid(),
            title: freshNames((await summaries()).map((m) => m.title))(
              doc.manifest.title,
            ),
          },
        };
    // The slot may be good, so the bytes are read back before they replace it.
    const bytes = await write(map);
    const checked = await admit(await read(bytes), "file");
    if (!checked.ok || Object.values(checked.dropped).some((n) => n > 0)) {
      throw new Error(checked.ok ? "a part is damaged" : checked.reason);
    }
    const result = await documents.save(
      map.manifest.id,
      bytes,
      follows ? revision : null,
      { title: map.manifest.title, updatedAt, version },
      () => [key],
      key,
    );
    if (result.kind !== "saved") {
      throw new Error("the map was saved or deleted meanwhile");
    }
  };

  /**
   * Put back each record that was dropped with its page. A record that is
   * there stays, unless the copy is of a later leave. A whole record also
   * stays when the slot cannot fill the copy: it is then the last whole edit.
   */
  const restoreDropped = async (database: IDBPDatabase): Promise<void> => {
    for (const id of copies.ids()) {
      try {
        const tx = database.transaction(STORE, "readwrite");
        const record: unknown = await tx.store.get(pendingKey(id));
        // Read here: another tab may have settled it since `ids`.
        const copy = copies.get(id);
        const slot = (await tx.store.get(summaryKey(id))) as
          | StoredSummary
          | undefined;
        // A record from a newer build is not this build's to replace.
        const usable =
          isKeptMap(copy) &&
          (record === undefined ||
            (isKeptMap(record) &&
              manifestOf(record).version <= CURRENT_MANIFEST_VERSION));
        if (
          usable &&
          (!record ||
            (manifestOf(record).updatedAt < manifestOf(copy).updatedAt &&
              ("doc" in copy ||
                "partial" in record ||
                slotCanFill(copy, {
                  revision: slot?.revision ?? 0,
                  by: slot?.by,
                }))))
        ) {
          await tx.store.put(copy, pendingKey(id));
          await tx.store.put(id, KEY_LAST_OPENED);
        }
        await tx.done;
        if (usable) {
          copies.remove(id);
        }
      } catch (err) {
        console.warn(`[persistence] could not put back ${id}`, err);
      }
    }
  };

  const keptKeys = async (): Promise<string[]> => {
    const database = await db();
    await restoreDropped(database);
    const keys = await database.getAllKeys(
      STORE,
      IDBKeyRange.bound(PENDING_PREFIX, `${PENDING_PREFIX}\uffff`),
    );
    return keys.map(String);
  };

  /**
   * Save what pages kept as they were left. A map that a live tab holds is
   * that tab's to save. A record that cannot be saved stays, and never stops
   * the caller. Tabs settle one at a time (DocumentStore.settle), so a load
   * reads its slot only after another tab has finished with it.
   */
  const settleAll = async (claim: DocumentStore["claim"]): Promise<void> => {
    const database = await db();
    for (const key of await keptKeys()) {
      const lease = await claim(key.slice(PENDING_PREFIX.length));
      if (lease.kind !== "lease") {
        continue;
      }
      try {
        await settleOne(database, key);
      } catch (err) {
        console.warn(`[persistence] ${key} is kept, not saved`, err);
      } finally {
        lease.release();
      }
    }
  };
  let settling: Promise<void> | null = null;
  const settleKept = (): Promise<void> => {
    // A record goes in the transaction that saves its map, so with no record
    // there is nothing to wait for. This also opens the connection before the
    // wait: `keep` needs it for what is drawn meanwhile.
    settling ??= keptKeys()
      .then((keys) => (keys.length ? documents.settle(settleAll) : undefined))
      .catch((err) => {
        console.warn("[persistence] could not look for kept maps", err);
      })
      .finally(() => {
        settling = null;
      });
    return settling;
  };

  /** Read one slot; an unreadable copy is moved aside, then the error thrown. */
  const readSlot = async (
    database: IDBPDatabase,
    key: string,
  ): Promise<AtlasdrawDocument | null> => {
    const stored = (await database.get(STORE, key)) as StoredBlob | undefined;
    if (!stored) {
      return null;
    }
    try {
      return await read(storedToBlob(stored));
    } catch (err) {
      if (isNewerBuildError(err)) {
        // Not damaged: a newer Atlasdraw wrote it. Leave it where it is.
        throw err;
      }
      // Move the unreadable copy aside before anything can save over it. A
      // later release, or a person, may still recover it.
      await database.put(
        STORE,
        stored,
        `${KEY_QUARANTINE_PREFIX}${Date.now()}`,
      );
      await database.delete(STORE, key);
      await database.delete(STORE, KEY_LAST_OPENED);
      throw err;
    }
  };

  /** Read a map's slot and note the revision it was read at. */
  const readMap = async (
    database: IDBPDatabase,
    id: string,
  ): Promise<AtlasdrawDocument | null> => {
    const revision = await documents.revision(id);
    const doc = await readSlot(database, docKey(id));
    if (doc && revision !== null) {
      bases.set(id, { revision, parts: slotParts(doc) });
    }
    return doc;
  };

  const load = async (): Promise<AtlasdrawDocument | null> => {
    await settleKept();
    const database = await db();
    let ownId: string | null = null;
    try {
      ownId = tab?.getItem(TAB_LAST_OPENED) ?? null;
    } catch {
      ownId = null;
    }
    if (ownId && (await database.getKey(STORE, docKey(ownId))) !== undefined) {
      return readMap(database, ownId);
    }
    const lastId = (await database.get(STORE, KEY_LAST_OPENED)) as
      | string
      | undefined;
    return lastId
      ? readMap(database, lastId)
      : readSlot(database, KEY_LEGACY_CURRENT);
  };

  const list = async (): Promise<DocumentSummary[]> => {
    await settleKept();
    return summaries();
  };

  const summaries = async (): Promise<DocumentSummary[]> => {
    const database = await db();
    const keys = (await database.getAllKeys(STORE))
      .map(String)
      .filter((k) => k.startsWith(DOC_PREFIX));
    const found: DocumentSummary[] = [];
    for (const key of keys) {
      const id = key.slice(DOC_PREFIX.length);
      const summary: unknown = await database.get(STORE, summaryKey(id));
      if (isSummary(summary)) {
        const version = (summary as Partial<StoredSummary>).version;
        found.push({
          id: summary.id,
          title: summary.title,
          updatedAt: summary.updatedAt,
          ...(typeof version === "number" && version > CURRENT_MANIFEST_VERSION
            ? { needsNewerBuild: true }
            : {}),
        });
        continue;
      }
      // Saved by a build that wrote no summary: read the bundle once. The
      // next save of the map writes the summary.
      const stored = (await database.get(STORE, key)) as StoredBlob;
      try {
        const { manifest } = await read(storedToBlob(stored));
        found.push({
          id: manifest.id,
          title: manifest.title,
          updatedAt: manifest.updatedAt,
        });
      } catch (err) {
        if (isNewerBuildError(err)) {
          found.push({
            id,
            title: id,
            updatedAt: "",
            needsNewerBuild: true,
          });
        }
        // Otherwise not listed. open() and load() are where a bad copy is
        // moved aside.
      }
    }
    return found.sort((a, b) =>
      a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0,
    );
  };

  const open = async (id: string): Promise<AtlasdrawDocument | null> => {
    await settleKept();
    const database = await db();
    const doc = await readMap(database, id);
    if (doc) {
      await rememberOpen(database, id);
    }
    return doc;
  };

  // readMap only `toShow`: the base is the revision on this tab's screen, and
  // another read shows nothing. With a base set here, the next save of an old map on
  // screen would replace a newer one without a question.
  const readById = async (
    id: string,
    {
      setAside = false,
      toShow = false,
    }: { setAside?: boolean; toShow?: boolean } = {},
  ): Promise<AtlasdrawDocument | null> => {
    if (toShow) {
      return readMap(await db(), id);
    }
    if (setAside) {
      // A map kept on leave can repair the slot.
      await settleKept();
      return readSlot(await db(), docKey(id));
    }
    const stored = (await (await db()).get(STORE, docKey(id))) as
      | StoredBlob
      | undefined;
    return stored ? read(storedToBlob(stored)) : null;
  };

  const movedOn = async (id: string): Promise<boolean> => {
    const base = bases.get(id)?.revision;
    return (
      base !== undefined && ((await documents.revision(id)) ?? base) > base
    );
  };

  const remove = (id: string): Promise<void> =>
    enqueueWrite(async () => {
      // One transaction: a tab that settles this map saves it before, and it
      // is deleted here, or finds no record and saves nothing.
      const tx = (await db()).transaction(STORE, "readwrite");
      for (const key of [docKey, summaryKey, handleKey, pendingKey]) {
        await tx.store.delete(key(id));
      }
      if ((await tx.store.get(KEY_LAST_OPENED)) === id) {
        await tx.store.delete(KEY_LAST_OPENED);
      }
      // Before the commit: another tab must not find the copy and no record.
      copies.remove(id);
      await tx.done;
      kept.delete(id);
      handles.delete(id);
      bases.delete(id);
    });

  // ----- File System Access API path -------------------------------------

  const fsaWindow = (): FSAWindow | null =>
    typeof window === "undefined" ? null : (window as FSAWindow);

  const hasFSA = (): boolean => {
    const w = fsaWindow();
    return !!w && typeof w.showSaveFilePicker === "function";
  };

  // A document's file handle, by manifest id. A handle belongs to one
  // document: a document opened from .excalidraw, or any other document,
  // never reuses another's file, so Save cannot write over it unasked.
  // Held in memory and, where the browser can store it, in IDB. Null: the
  // document has no file, whatever IDB still says.
  const handles = new Map<string, FSAFileHandle | null>();

  const getStoredFileHandle = async (
    documentId: string,
  ): Promise<FSAFileHandle | null | undefined> => {
    const held = handles.get(documentId);
    if (held !== undefined) {
      return held;
    }
    // Best-effort, as below: a browser that refuses its storage must still
    // let the user save to a file.
    try {
      const database = await db();
      return (await database.get(STORE, handleKey(documentId))) as
        | FSAFileHandle
        | undefined;
    } catch (err) {
      console.warn("[persistence] could not read the file handle", err);
      return undefined;
    }
  };

  const setStoredFileHandle = async (
    documentId: string,
    handle: FSAFileHandle | null,
  ): Promise<void> => {
    handles.set(documentId, handle);
    // Best-effort: keeping the handle only skips the next picker. If IDB
    // rejects it (private mode, quota), the save must still run.
    try {
      const database = await db();
      // The earlier file goes first: if the new one cannot be kept, a Save
      // after a reload asks, and does not write to the earlier file.
      await database.delete(STORE, handleKey(documentId));
      if (handle) {
        await database.put(STORE, handle, handleKey(documentId));
      }
    } catch (err) {
      console.warn("[persistence] could not retain file handle", err);
    }
  };

  const fallbackDownload = (blob: Blob, fileName: string): void => {
    if (typeof document === "undefined") {
      return;
    } // SSR/Node — no-op.
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const fallbackOpen = (): Promise<Blob | null> => {
    if (typeof document === "undefined") {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".atlasdraw,.excalidraw";
      input.style.display = "none";
      let settled = false;
      const settle = (val: Blob | null): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (input.parentNode) {
          input.parentNode.removeChild(input);
        }
        resolve(val);
      };
      input.addEventListener("change", () => {
        const file = input.files?.[0] ?? null;
        settle(file);
      });
      // Some browsers fire neither change nor cancel if the user dismisses;
      // we accept that case as "no file" once the user takes any other action.
      input.addEventListener("cancel", () => settle(null));
      document.body.appendChild(input);
      input.click();
    });
  };

  const saveToDisk = async (doc: AtlasdrawDocument): Promise<void> => {
    return enqueueWrite(async () => {
      const blob = await write(doc, { cache: writeCache });
      // The document names its own file: the title arrives on the doc, so
      // this module stays framework-free.
      const suggestedName = `${safeFileName(doc.manifest.title)}.atlasdraw`;
      const w = fsaWindow();
      if (hasFSA() && w && w.showSaveFilePicker) {
        let handle = await getStoredFileHandle(doc.manifest.id);
        if (!handle) {
          handle = await w.showSaveFilePicker({
            suggestedName,
            types: [
              {
                description: "Atlasdraw document",
                accept: { "application/vnd.atlasdraw+zip": [".atlasdraw"] },
              },
            ],
          });
          await setStoredFileHandle(doc.manifest.id, handle);
        }
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return;
      }
      // eslint-disable-next-line no-console
      console.info(
        "[persistence] File System Access API unavailable; using download/input path",
      );
      fallbackDownload(blob, suggestedName);
    });
  };

  const openFromDisk = async (
    camera: Camera | null = null,
  ): Promise<AtlasdrawDocument | null> => {
    const w = fsaWindow();
    let blob: Blob | null = null;
    let fileName = "";
    let openedHandle: FSAFileHandle | null = null;
    if (hasFSA() && w && w.showOpenFilePicker) {
      try {
        const [handle] = await w.showOpenFilePicker({
          multiple: false,
          types: [
            {
              description: "Atlasdraw document",
              accept: { "application/vnd.atlasdraw+zip": [".atlasdraw"] },
            },
            {
              description: "Excalidraw drawing (import)",
              accept: { "application/json": [".excalidraw"] },
            },
          ],
        });
        const file = await handle.getFile();
        blob = file;
        fileName = file.name;
        openedHandle = handle;
      } catch (err) {
        // AbortError (user cancel) → null. Anything else is a real failure.
        if (
          err instanceof DOMException &&
          (err.name === "AbortError" || err.name === "NotAllowedError")
        ) {
          return null;
        }
        throw err;
      }
    } else {
      // eslint-disable-next-line no-console
      console.info(
        "[persistence] File System Access API unavailable; using download/input path",
      );
      blob = await fallbackOpen();
      fileName = blob instanceof File ? blob.name : "";
    }
    if (!blob) {
      return null;
    }
    // An import from .excalidraw is a new document with a new id, so it has
    // no handle: Save asks for a .atlasdraw file and never writes zip bytes
    // over the source drawing.
    if (fileName.toLowerCase().endsWith(".excalidraw")) {
      return documentFromExcalidrawJson(await blob.text(), camera);
    }
    const doc = await read(blob);
    if (openedHandle) {
      await setStoredFileHandle(doc.manifest.id, openedHandle);
    }
    return doc;
  };

  const openedFromFile = (id: string, handle?: FSAFileHandle | null): void => {
    if (handle !== undefined) {
      void setStoredFileHandle(id, handle);
    }
    const forgetSlot = () => {
      bases.delete(id);
      fromFile.add(id);
    };
    // Now, for a `keep`; and again after a save that is under way, which
    // sets the base when it lands.
    forgetSlot();
    void enqueueWrite(async () => forgetSlot());
  };

  const close = async (): Promise<void> => {
    if (dbPromise) {
      const database = await dbPromise;
      database.close();
      dbPromise = null;
      connection = null;
    }
  };

  return {
    save,
    keep,
    claim: (id, claimOptions) => documents.claim(id, claimOptions),
    read: readById,
    movedOn,
    load,
    list,
    open,
    remove,
    saveToDisk,
    openFromDisk,
    openedFromFile,
    close,
  };
}

// ---------------------------------------------------------------------------
// Auto-save pump
// ---------------------------------------------------------------------------

/** A save the autosave made: what it wrote, and the history position read. */
export interface AutoSaved {
  readonly result: SaveResult;
  readonly doc: AtlasdrawDocument;
  readonly at: HistoryPosition;
}

export interface AutoSave {
  /**
   * Save the document now, dirty or not, past the delay. On success the
   * history is saved at the position read before the document was. Null
   * when there is nothing to save here (`getDoc` gave null). `leaving`: the
   * page may end before the save does, so keep the document first. A save
   * that fails is tried again (`retryMs`), and `onSaveError` hears it.
   */
  saveNow(options?: { leaving?: boolean }): Promise<AutoSaved> | null;
  /** Clear the timers and stop following the history. */
  stop(): void;
}

export interface AutoSaveOptions {
  /**
   * Trailing-edge debounce after the last edit. Short, because a crash of
   * the browser loses what is not yet written.
   */
  intervalMs?: number;
  /** The longest an edit waits while edits keep coming. */
  maxFlushMs?: number;
  /** The wait before a failed save is tried again. */
  retryMs?: number;
  /** An autosave wrote the document. */
  onSaved?: () => void;
  /** Any save wrote the document, one that `saveNow` asked for too. */
  onStored?: () => void;
  /** Any save failed. */
  onSaveError?: (err: unknown) => void;
  /** The slot held a newer copy, or was gone; nothing was written. */
  onConflict?: (
    refused: NotSaved,
    doc: AtlasdrawDocument,
    at: HistoryPosition,
  ) => void;
}

/**
 * Save the document when the history says it changed.
 *
 *   - Trailing-edge debounce: every move of the history's position resets
 *     a timer; the save runs `intervalMs` after the last one.
 *   - Ceiling: the first move since the last save starts a second timer
 *     that edits do not reset, so a burst of edits cannot hold a save off
 *     for longer than `maxFlushMs`.
 *   - A move back to the saved position (undo to it) cancels both: there is
 *     nothing to save.
 *   - A failed save, one that was asked for too, is tried again every
 *     `retryMs` until a save works or another document is open. The history
 *     can be clean then: a file that was opened and not stored is no edit.
 *
 * The history position is read before the document, and a save marks the
 * history saved at that position, so an edit made while a save is written
 * stays dirty. A document `getDoc` does not give (another tab holds the
 * map) is not saved, and the history stays dirty.
 */
export function startAutoSave(
  store: PersistenceStore,
  history: History,
  /** The document to save; null when there is nothing to save here. */
  getDoc: () => AtlasdrawDocument | null,
  options: AutoSaveOptions = {},
): AutoSave {
  const {
    intervalMs = 1000,
    maxFlushMs = 5000,
    retryMs = 15_000,
    onSaved,
    onStored,
    onSaveError,
    onConflict,
  } = options;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let ceilingTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let lastPosition = history.position;

  const clearRetry = (): void => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const clearTimers = (): void => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (ceilingTimer !== null) {
      clearTimeout(ceilingTimer);
      ceilingTimer = null;
    }
  };

  /** `only`: save nothing when another document is open. */
  const save = ({
    leaving = false,
    only,
  }: { leaving?: boolean; only?: string } = {}): Promise<AutoSaved> | null => {
    clearTimers();
    const at = history.position;
    const doc = getDoc();
    if (!doc || (only !== undefined && doc.manifest.id !== only)) {
      return null;
    }
    if (leaving) {
      store.keep(doc);
    }
    // The store's write chain serializes writes. The history is marked only
    // after the IDB write commits: "saved" before durability is dishonest.
    return store.save(doc).then(
      (result) => {
        clearRetry();
        if (result.kind === "saved") {
          history.markSaved(at);
          onStored?.();
        }
        return { result, doc, at };
      },
      (err) => {
        clearRetry();
        if (!stopped) {
          retryTimer = setTimeout(() => autoSave(doc.manifest.id), retryMs);
          onSaveError?.(err);
        }
        throw err;
      },
    );
  };

  const autoSave = (only?: string): void => {
    void save({ only })
      ?.then(({ result, doc, at }) =>
        result.kind === "saved" ? onSaved?.() : onConflict?.(result, doc, at),
      )
      .catch((err) => {
        console.error("[persistence] auto-save failed", err);
      });
  };

  const flush = (): void => {
    if (!history.dirty) {
      clearTimers();
      return;
    }
    autoSave();
  };

  const unsubscribe = history.subscribe(() => {
    const position = history.position;
    if (position === lastPosition) {
      // A save, or a step that changed nothing (a selection).
      return;
    }
    lastPosition = position;
    if (!history.dirty) {
      clearTimers();
      return;
    }
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(flush, intervalMs);
    if (ceilingTimer === null) {
      ceilingTimer = setTimeout(flush, maxFlushMs);
    }
  });

  return {
    saveNow: (saveOptions) => save({ leaving: saveOptions?.leaving }),
    stop: () => {
      stopped = true;
      clearTimers();
      clearRetry();
      unsubscribe();
    },
  };
}
