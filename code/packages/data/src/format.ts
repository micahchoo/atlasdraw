// SPDX-License-Identifier: MIT
//
// The parts of the `.atlasdraw` format that need no zip library: its error,
// the check of a manifest, and a Blob's bytes. They are apart from
// atlasdraw.ts so that opening a share link does not download jszip.

import {
  ManifestSchema,
  type Manifest,
  type SceneElement,
} from "./manifest-schema.js";
import { migrate, MigrationError, type StoredDocument } from "./migrations.js";

export type AtlasdrawFormatErrorCode =
  | "BAD_ZIP"
  | "MISSING_MANIFEST"
  | "INVALID_MANIFEST"
  | "MISSING_SCENE"
  | "UNSUPPORTED_VERSION"
  | "TOO_LARGE";

/**
 * Error type for `.atlasdraw` format violations. `code` is the machine-readable
 * failure mode; the message is human-readable detail.
 */
export class AtlasdrawFormatError extends Error {
  readonly code: AtlasdrawFormatErrorCode;
  /** For INVALID_MANIFEST: the path of the first field that failed. */
  readonly field: string | undefined;
  constructor(code: AtlasdrawFormatErrorCode, message: string, field?: string) {
    super(message);
    this.code = code;
    this.field = field;
    this.name = "AtlasdrawFormatError";
  }
}

/**
 * A stored manifest and scene, brought to the current version by the format
 * migrations and checked against the manifest schema. Every reader of a
 * stored document uses it: the zip reader (atlasdraw.ts), and the app's document gate
 * for a document that arrives already parsed (an old share link).
 */
export function parseManifest(
  manifestJson: unknown,
  scene: readonly unknown[],
): { manifest: Manifest; scene: ReadonlyArray<SceneElement> } {
  // An older file is brought to the current version first (migrations.ts),
  // so the schema below only ever sees the current shape.
  if (
    !manifestJson ||
    typeof manifestJson !== "object" ||
    Array.isArray(manifestJson)
  ) {
    throw new AtlasdrawFormatError(
      "INVALID_MANIFEST",
      "manifest.json is not a JSON object",
    );
  }
  let migrated: StoredDocument;
  try {
    migrated = migrate({
      manifest: manifestJson as Record<string, unknown>,
      scene: scene as ReadonlyArray<SceneElement>,
    });
  } catch (err) {
    if (err instanceof MigrationError) {
      throw new AtlasdrawFormatError("UNSUPPORTED_VERSION", err.message);
    }
    throw err;
  }
  const parsed = ManifestSchema.safeParse(migrated.manifest);
  if (!parsed.success) {
    throw new AtlasdrawFormatError(
      "INVALID_MANIFEST",
      `manifest.json failed schema validation: ${parsed.error.message}`,
      parsed.error.issues[0]?.path.join("."),
    );
  }
  return {
    manifest: parsed.data,
    scene: migrated.scene as ReadonlyArray<SceneElement>,
  };
}

/**
 * A Blob's bytes. `Blob.prototype.arrayBuffer` is in every browser and in
 * Node; jsdom's Blob lacks it, and there FileReader gives the same bytes.
 */
export function blobBytes(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") {
    return blob.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () =>
      reject(reader.error ?? new Error("FileReader failed"));
    reader.readAsArrayBuffer(blob);
  });
}
