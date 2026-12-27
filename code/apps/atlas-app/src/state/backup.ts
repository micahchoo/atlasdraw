// SPDX-License-Identifier: AGPL-3.0-only
//
// A backup of this browser's maps: one JSON file with each map as the
// `.atlasdraw` bytes a save writes. The maps live only in this browser's
// IndexedDB, so a cleared or evicted browser loses them.
//
// A restore adds; it never replaces. A map this browser already holds is
// kept as it is, because it may be newer than the backup. A backup from
// before 2026-12 also has a `servers` list; there is no server now, so it is
// not read.

import {
  base64UrlToUint8Array,
  uint8ArrayToBase64Url,
  write,
} from "@atlasdraw/data";

import { DEFAULT_DOCUMENT_TITLE } from "./document";
import { admit } from "./documentGate";
import { distinctTitles } from "./myMaps";
import { isNewerBuildError } from "./persistence";

import type { PersistenceStore } from "./persistence";

const FORMAT = "atlasdraw-backup";
const VERSION = 1;

interface BackupBody {
  format: typeof FORMAT;
  version: typeof VERSION;
  createdAt: string;
  maps: Array<{ id: string; title: string; bytes: string }>;
}

/** What a restore did. */
export interface RestoreResult {
  /** Maps added to this browser. */
  added: number;
  /** Maps this browser already had, kept as they are. */
  kept: number;
  /** The titles of the maps in the file that could not be read. */
  unreadable: string[];
}

/** A Blob's bytes. jsdom's Blob has no arrayBuffer(). */
function bytesOf(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") {
    return blob.arrayBuffer().then((b) => new Uint8Array(b));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsArrayBuffer(blob);
  });
}

/**
 * Every saved map, as one file to download. `unreadable` has the titles, as
 * My maps shows them, of the maps that are not in it: damaged, or saved by a
 * newer Atlasdraw.
 */
export async function makeBackup(
  store: PersistenceStore,
  now: Date = new Date(),
): Promise<{
  blob: Blob;
  fileName: string;
  maps: number;
  unreadable: string[];
}> {
  const maps: BackupBody["maps"] = [];
  const unreadable: string[] = [];
  const summaries = await store.list();
  const titles = distinctTitles(summaries);
  for (const summary of summaries) {
    try {
      const doc = await store.read(summary.id);
      if (doc) {
        maps.push({
          id: doc.manifest.id,
          title: doc.manifest.title,
          bytes: uint8ArrayToBase64Url(await bytesOf(await write(doc))),
        });
      }
    } catch (err) {
      console.warn("[atlasdraw] a map is not in the backup", err);
      unreadable.push(titles.get(summary.id) ?? summary.title);
    }
  }
  const body: BackupBody = {
    format: FORMAT,
    version: VERSION,
    createdAt: now.toISOString(),
    maps,
  };
  return {
    blob: new Blob([JSON.stringify(body)], { type: "application/json" }),
    fileName: `atlasdraw-backup-${now.toISOString().slice(0, 10)}.json`,
    maps: maps.length,
    unreadable,
  };
}

const NOT_A_BACKUP = "This file is not an Atlasdraw backup.";

function parse(text: string): BackupBody {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(NOT_A_BACKUP);
  }
  const b = body as Partial<BackupBody> | null;
  if (
    !b ||
    b.format !== FORMAT ||
    b.version !== VERSION ||
    !Array.isArray(b.maps)
  ) {
    throw new Error(NOT_A_BACKUP);
  }
  return b as BackupBody;
}

/** The map in one entry of a backup; null when the gate refuses it. */
async function readEntry(map: BackupBody["maps"][number]) {
  let bytes: Uint8Array;
  try {
    bytes = base64UrlToUint8Array(map.bytes);
  } catch {
    return null;
  }
  const admitted = await admit(new Blob([bytes as BlobPart]), "file");
  return admitted.ok && admitted.doc.manifest.id === map.id
    ? admitted.doc
    : null;
}

/** What this browser has of a map. */
async function heldHere(
  store: PersistenceStore,
  id: string,
): Promise<"none" | "good" | "damaged"> {
  try {
    return (await store.read(id)) ? "good" : "none";
  } catch (err) {
    // A newer Atlasdraw can still open it.
    return isNewerBuildError(err) ? "good" : "damaged";
  }
}

/**
 * Add a backup's maps to this browser. Every map goes through the document
 * gate; one that the gate refuses is left out and named in the result. A map
 * that is damaged in this browser is moved aside, then added.
 */
export async function restoreBackupFile(
  store: PersistenceStore,
  file: Blob,
): Promise<RestoreResult> {
  const body = parse(new TextDecoder().decode(await bytesOf(file)));
  const result: RestoreResult = { added: 0, kept: 0, unreadable: [] };
  for (const entry of body.maps) {
    // From a file: an entry can be anything.
    const map = { ...entry };
    const held = await heldHere(store, map.id);
    if (held === "good") {
      result.kept += 1;
      continue;
    }
    const doc = await readEntry(map);
    if (!doc) {
      result.unreadable.push(String(map.title || DEFAULT_DOCUMENT_TITLE));
      continue;
    }
    // This moves a damaged copy aside, then throws. If the map can be read
    // after all (a page that closed saved it again), that copy stays.
    if (
      held === "damaged" &&
      (await store.read(map.id, { setAside: true }).catch(() => null)) !== null
    ) {
      result.kept += 1;
      continue;
    }
    // Not on this tab's screen: a map deleted while it was open is added too.
    const saved = await store.save(doc, { over: null });
    // A conflict: another tab saved the map meanwhile, and it stays.
    result[saved.kind === "saved" ? "added" : "kept"] += 1;
  }
  return result;
}
