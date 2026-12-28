// SPDX-License-Identifier: AGPL-3.0-only
//
// The toasts as a screen reader meets them: two live regions that exist
// before the first toast (a region added with its text is often not read),
// errors in the assertive one, and a toast that stays while the pointer or
// the focus is on it, or while the tab is hidden.

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ToastProvider, useToast } from "../ToastProvider";

let toast: ReturnType<typeof useToast>;
function Grab() {
  toast = useToast();
  return null;
}

function renderToasts() {
  return render(
    <ToastProvider>
      <Grab />
    </ToastProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the live regions", () => {
  it("are in the page before the first toast", () => {
    renderToasts();
    expect(screen.getByTestId("toast-status").getAttribute("role")).toBe(
      "status",
    );
    expect(screen.getByTestId("toast-status").getAttribute("aria-live")).toBe(
      "polite",
    );
    expect(screen.getByTestId("toast-alert").getAttribute("role")).toBe(
      "alert",
    );
    expect(screen.getByTestId("toast-status").textContent).toBe("");
  });

  it("an error goes to the alert region; the rest to the polite one", () => {
    renderToasts();
    act(() => {
      toast.error("Couldn't save the map");
      toast.success("Map saved as .atlasdraw");
    });
    expect(screen.getByTestId("toast-alert").textContent).toContain(
      "Couldn't save the map",
    );
    expect(screen.getByTestId("toast-alert").textContent).not.toContain(
      "Map saved",
    );
    expect(screen.getByTestId("toast-status").textContent).toContain(
      "Map saved as .atlasdraw",
    );
  });
});

describe("how long a toast stays", () => {
  const shown = () => screen.queryAllByTestId("toast-success").length;

  it("goes after 4 seconds", () => {
    renderToasts();
    act(() => void toast.success("Saved"));
    act(() => void vi.advanceTimersByTime(4200));
    expect(shown()).toBe(0);
  });

  it("stays while the pointer is on it, and goes once the pointer leaves", () => {
    renderToasts();
    act(() => void toast.success("Saved"));
    act(() => void vi.advanceTimersByTime(3000));
    fireEvent.mouseEnter(screen.getByTestId("toast-container"));
    act(() => void vi.advanceTimersByTime(10_000));
    expect(shown()).toBe(1);

    fireEvent.mouseLeave(screen.getByTestId("toast-container"));
    act(() => void vi.advanceTimersByTime(500));
    expect(shown()).toBe(1);
    act(() => void vi.advanceTimersByTime(1000));
    expect(shown()).toBe(0);
  });

  it("a problem stays, also under newer messages, until it is closed", () => {
    const problems = () => screen.queryAllByTestId("toast-error").length;
    const onClick = vi.fn();
    let close: () => void = () => {};
    renderToasts();
    act(() => {
      close = toast.problem("Not saved", { label: "Save as a file", onClick });
    });
    for (let i = 0; i < 7; i++) {
      act(() => void toast.success(`Message ${i}`));
    }
    act(() => void vi.advanceTimersByTime(60_000));
    expect(problems()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Save as a file" }));
    expect(onClick).toHaveBeenCalledTimes(1);

    act(() => close());
    act(() => void vi.advanceTimersByTime(1000));
    expect(problems()).toBe(0);
  });

  it("stays while focus is on it (its Dismiss button)", () => {
    renderToasts();
    act(() => void toast.success("Saved"));
    fireEvent.focus(screen.getByRole("button", { name: "Dismiss" }));
    act(() => void vi.advanceTimersByTime(10_000));
    expect(shown()).toBe(1);
    fireEvent.blur(screen.getByRole("button", { name: "Dismiss" }));
    act(() => void vi.advanceTimersByTime(4200));
    expect(shown()).toBe(0);
  });

  const setHidden = (hidden: boolean) => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(
      hidden ? "hidden" : "visible",
    );
    fireEvent(document, new Event("visibilitychange"));
  };

  it("one that comes in a hidden tab gets its 4 seconds on return", () => {
    renderToasts();
    setHidden(true);
    act(() => void toast.success("Saved"));
    act(() => void vi.advanceTimersByTime(60_000));
    expect(shown()).toBe(1);

    setHidden(false);
    act(() => void vi.advanceTimersByTime(3500));
    expect(shown()).toBe(1);
    act(() => void vi.advanceTimersByTime(700));
    expect(shown()).toBe(0);
  });

  it("one that was on screen keeps the time it had left", () => {
    renderToasts();
    act(() => void toast.success("Saved"));
    act(() => void vi.advanceTimersByTime(3000));
    setHidden(true);
    act(() => void vi.advanceTimersByTime(60_000));
    expect(shown()).toBe(1);

    setHidden(false);
    act(() => void vi.advanceTimersByTime(500));
    expect(shown()).toBe(1);
    act(() => void vi.advanceTimersByTime(700));
    expect(shown()).toBe(0);
  });

  it("waits in a tab that was hidden from the start", () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    renderToasts();
    act(() => void toast.success("Saved"));
    act(() => void vi.advanceTimersByTime(60_000));
    expect(shown()).toBe(1);
  });
});

describe("more than five toasts", () => {
  const text = (region: "alert" | "status") =>
    screen.getByTestId(`toast-${region}`).textContent;

  it("good news does not push out an error", () => {
    renderToasts();
    act(() => void toast.error("broken.csv failed"));
    for (let i = 0; i < 6; i++) {
      act(() => void toast.success(`File ${i} imported`));
    }
    act(() => void vi.advanceTimersByTime(1000));
    expect(text("alert")).toContain("broken.csv failed");
    expect(text("status")).not.toContain("File 1 ");
    expect(text("status")).toContain("File 2 ");
    expect(text("status")).toContain("File 5 ");
  });

  it("the newest shows, also under five errors", () => {
    renderToasts();
    for (let i = 0; i < 5; i++) {
      act(() => void toast.error(`File ${i} failed`));
    }
    act(() => void toast.success("The last file imported"));
    act(() => void vi.advanceTimersByTime(1000));
    expect(text("status")).toContain("The last file imported");
    expect(text("alert")).not.toContain("File 0 ");
    expect(text("alert")).toContain("File 1 ");
  });
});
