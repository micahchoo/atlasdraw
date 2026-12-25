import React from "react";
import { vi } from "vitest";

import { Excalidraw } from "../index";
import { API } from "../tests/helpers/api";
import { act, render, waitFor } from "../tests/test-utils";

const { h } = window;

// Atlasdraw (docs/architecture/adr/0015-world-coordinates-gate.md): flowchart
// creation steps new nodes by a fixed 100 scene units, under a pixel at map
// zoom, so the editor does not offer it. A selected container hints at text
// only.
describe("hints on a touch device", () => {
  afterEach(() => vi.restoreAllMocks());

  it("say tap, not click", async () => {
    const { container } = await render(<Excalidraw />);
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({
          matches: query === "(pointer: coarse)",
        } as unknown as MediaQueryList),
    );
    const words = () => container.querySelector(".HintViewer")?.textContent;

    act(() => h.app.setActiveTool({ type: "line" }));
    expect(words()).toMatch(/^Tap to start/);

    act(() => h.app.setActiveTool({ type: "text" }));
    expect(words()).toMatch(/double-tap/);
    expect(words()).not.toMatch(/click/i);
  });
});

describe("hints for a selected shape", () => {
  it("offer text, not a flowchart", async () => {
    const { container } = await render(<Excalidraw />);
    const rect = API.createElement({ type: "rectangle", x: 0, y: 0 });
    act(() => {
      API.setElements([rect]);
      API.setAppState({ selectedElementIds: { [rect.id]: true } });
    });
    await waitFor(() =>
      expect(container.querySelector(".HintViewer")?.textContent).toContain(
        "to add text",
      ),
    );
    expect(container.querySelector(".HintViewer")?.textContent).not.toMatch(
      /flowchart/i,
    );
  });
});
