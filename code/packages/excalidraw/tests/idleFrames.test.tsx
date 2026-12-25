import { vi } from "vitest";

import { Excalidraw } from "../index";

import { Pointer } from "./helpers/ui";
import { act, render, waitFor } from "./test-utils";

const wait = (ms: number) =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

/** Frames asked for in a quarter of a second in which nobody does anything. */
const countIdleFrames = async () => {
  const spy = vi.spyOn(window, "requestAnimationFrame");
  await wait(250);
  const { length } = spy.mock.calls;
  spy.mockRestore();
  return length;
};

// A loop that never stops costs battery for as long as the map is on screen,
// also inside another site's page.
describe("animation frames while the editor is idle", () => {
  it("asks for none after it mounts", async () => {
    await render(<Excalidraw />);
    await wait(250);

    expect(await countIdleFrames()).toBe(0);
  });

  it("draws the eraser trail, then asks for none when it has faded", async () => {
    const { container } = await render(<Excalidraw />);
    const trail = () =>
      [...container.querySelectorAll(".SVGLayer path")]
        .map((path) => path.getAttribute("d") ?? "")
        .join("");

    act(() => window.h.app.setActiveTool({ type: "eraser" }));
    const mouse = new Pointer("mouse");
    mouse.downAt(100, 100);
    mouse.moveTo(150, 150);
    mouse.moveTo(200, 200);
    await waitFor(() => expect(trail()).not.toBe(""));

    mouse.upAt(200, 200);
    await waitFor(() => expect(trail()).toBe(""), { timeout: 3000 });
    await wait(100);

    expect(await countIdleFrames()).toBe(0);
  });
});
