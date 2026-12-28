// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { PRINT_PAPER_KEY, loadPrintPaper, savePrintPaper } from "../printPaper";

// jsdom's language is en-US, so the paper of the region is Letter.
const DEFAULTS = { pageSize: "letter", orientation: "landscape" };

describe("the printed paper kept in this browser", () => {
  it("is the one that was saved last", () => {
    savePrintPaper({ pageSize: "tabloid", orientation: "landscape" });
    savePrintPaper({ pageSize: "a4", orientation: "portrait" });
    expect(loadPrintPaper()).toEqual({
      pageSize: "a4",
      orientation: "portrait",
    });
  });

  it("is the default when nothing is kept, or the value is damaged", () => {
    localStorage.clear();
    expect(loadPrintPaper()).toEqual(DEFAULTS);
    for (const bad of ["{", "null", "7", '"a4"', "[]"]) {
      localStorage.setItem(PRINT_PAPER_KEY, bad);
      expect(loadPrintPaper(), bad).toEqual(DEFAULTS);
    }
  });

  it("replaces only the part that is not a known value", () => {
    localStorage.setItem(
      PRINT_PAPER_KEY,
      JSON.stringify({ pageSize: "a0", orientation: "portrait" }),
    );
    expect(loadPrintPaper()).toEqual({ ...DEFAULTS, orientation: "portrait" });
    localStorage.setItem(
      PRINT_PAPER_KEY,
      JSON.stringify({ pageSize: "a4", orientation: 90 }),
    );
    expect(loadPrintPaper()).toEqual({ ...DEFAULTS, pageSize: "a4" });
  });
});
