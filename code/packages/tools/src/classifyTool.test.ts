import { describe, it, expect } from "vitest";

import { classifyTool } from "./classifyTool.js";

describe("classifyTool", () => {
  describe("pass-through tools (isDrawingMode = false)", () => {
    it("hand → false (map pan/zoom should work)", () => {
      expect(classifyTool("hand")).toBe(false);
    });
  });

  describe("drawing tools (isDrawingMode = true)", () => {
    it("selection → true (clicks geo-elements; per atlasdraw-dd91)", () => {
      expect(classifyTool("selection")).toBe(true);
    });
  });
});
