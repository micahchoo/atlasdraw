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

import { admit } from "./documentGate";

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

/** Every saved map, as one file to download. */
export async function makeBackup(
  store: PersistenceStore,
  now: Date = new Date(),
): Promise<{ blob: Blob; fileName: string; maps: number }> {
  const maps: BackupBody["maps"] = [];
  for (const summary of await store.list()) {
    if (summary.needsNewerBuild) {
      continue;
    }
    const doc = await store.read(summary.id);
    if (doc) {
      maps.push({
        id: doc.manifest.id,
        title: doc.manifest.title,
        bytes: uint8ArrayToBase64Url(await bytesOf(await write(doc))),
      });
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

/**
 * Add a backup's maps to this browser. Every map goes through the
 * document gate; a map the gate refuses is left out and counted as kept
 * by nobody, so the result says less than the file holds.
 */
export async function restoreBackupFile(
  store: PersistenceStore,
  file: Blob,
): Promise<RestoreResult> {
  const body = parse(new TextDecoder().decode(await bytesOf(file)));
  const result: RestoreResult = { added: 0, kept: 0 };
  for (const map of body.maps) {
    if (await store.read(map.id)) {
      result.kept += 1;
      continue;
    }
    const admitted = await admit(
      new Blob([base64UrlToUint8Array(map.bytes) as BlobPart]),
      "file",
    );
    if (admitted.ok && admitted.doc.manifest.id === map.id) {
      const saved = await store.save(admitted.doc);
      if (saved.kind === "saved") {
        result.added += 1;
      }
    }
  }
  return result;
}
