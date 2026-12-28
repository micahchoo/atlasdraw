// SPDX-License-Identifier: AGPL-3.0-only
//
// The paper of the last PDF (its size and which way it is turned): a per-user
// preference, kept in this browser, so the next print starts with it. It is
// not part of a map. A throwing Storage only loses the memory.

import { defaultPageSize, type PageSize } from "../lib/printSettings";

// Type only: its code (pdf-lib) must stay out of the Export dialog's chunk.
import type { Orientation } from "../lib/print-pdf";

export const PRINT_PAPER_KEY = "atlasdraw:print-paper";

export interface PrintPaper {
  pageSize: PageSize;
  orientation: Orientation;
}

const PAGE_SIZES: PageSize[] = ["letter", "a4", "tabloid"];
const ORIENTATIONS: Orientation[] = ["landscape", "portrait"];

/** The kept paper; a part that is missing or bad gets its default. */
export function loadPrintPaper(): PrintPaper {
  let kept: Partial<Record<keyof PrintPaper, unknown>> | null = null;
  try {
    kept = JSON.parse(localStorage.getItem(PRINT_PAPER_KEY) ?? "null");
  } catch {
    // Storage unavailable, or not our JSON: use the defaults.
  }
  return {
    pageSize: PAGE_SIZES.find((s) => s === kept?.pageSize) ?? defaultPageSize(),
    orientation:
      ORIENTATIONS.find((o) => o === kept?.orientation) ?? "landscape",
  };
}

export function savePrintPaper(paper: PrintPaper): void {
  try {
    localStorage.setItem(PRINT_PAPER_KEY, JSON.stringify(paper));
  } catch {
    // Storage unavailable: the next print starts with the defaults.
  }
}
