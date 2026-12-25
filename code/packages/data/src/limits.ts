// SPDX-License-Identifier: MIT
//
// Every size cap in one table. The editor and the file reader read their
// numbers from here, so two checks of one thing cannot disagree.

const KiB = 1 << 10;
const MiB = 1 << 20;

export const LIMITS = {
  /** The largest map a link may hold, compressed. */
  link: 4 * MiB,
  /**
   * What a link's JSON text may unpack to. Less than an archive entry: its
   * elements are short, and each one becomes a whole element in memory.
   */
  linkText: 64 * MiB,
  /** The largest data file the editor imports as a layer. */
  import: 50 * MiB,
  /** The largest GeoTIFF; its image is resampled to at most 2048 px. */
  importRaster: 256 * MiB,
  /** One image file of the drawing (Excalidraw's file cap). */
  image: 4 * MiB,
  /** What one `.atlasdraw` archive may expand to when it is read. */
  archive: {
    /** Entries in the zip. */
    entries: 10_000,
    /** Bytes of one entry, inflated. */
    entryBytes: 256 * MiB,
    /** Bytes of all entries together, inflated. */
    totalBytes: 512 * MiB,
  },
} as const;

/** The archive caps, as the file reader takes them. */
export type ArchiveLimits = {
  readonly [K in keyof typeof LIMITS.archive]: number;
};

/** A byte count for a person: "812.0 KB", "16.0 MB". */
export function sizeText(bytes: number): string {
  return bytes < MiB
    ? `${(bytes / KiB).toFixed(1)} KB`
    : `${(bytes / MiB).toFixed(1)} MB`;
}
