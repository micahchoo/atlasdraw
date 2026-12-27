// SPDX-License-Identifier: AGPL-3.0-only
//
// EditorDialogs shows the session's one open dialog. The palette and the
// shortcuts panel render from the command list.

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { paletteCommands } from "../../commands/commands";
import {
  testSession,
  withSession,
} from "../../session/__tests__/sessionFixture";
import { EditorDialogs } from "../EditorDialogs";
import { ToastProvider } from "../ToastProvider";

import type { EditorSession } from "../../session/EditorSession";

let session: EditorSession;

function renderDialogs() {
  return render(
    <ToastProvider>{withSession(<EditorDialogs />, session)}</ToastProvider>,
  );
}

beforeEach(() => {
  session = testSession();
});
afterEach(cleanup);

describe("a dialog whose code loads after the boot", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // The code loads once for the whole file: no other test opens Export.
  it("is there at once when it is opened after the idle load", async () => {
    vi.stubGlobal("requestIdleCallback", (load: () => void) => {
      load();
      return 1;
    });
    vi.stubGlobal("cancelIdleCallback", () => {});
    renderDialogs();
    await act(() => vi.dynamicImportSettled());

    act(() =>
      session.view.getState().openDialog({ kind: "export", format: "png" }),
    );

    expect(screen.getByTestId("export-dialog")).toBeTruthy();
  });
});

describe("the palette", () => {
  it("lists every command the palette offers now, and only those", () => {
    act(() => session.view.getState().openDialog({ kind: "palette" }));
    renderDialogs();

    const shown = screen
      .getAllByTestId(/^quick-action-/)
      .map((el) =>
        el.getAttribute("data-testid")!.slice("quick-action-".length),
      );

    expect(shown.sort()).toEqual(
      paletteCommands(session)
        .map((c) => c.id)
        .sort(),
    );
  });

  it("a picked command closes the palette and runs", async () => {
    act(() => session.view.getState().openDialog({ kind: "palette" }));
    renderDialogs();

    fireEvent.click(screen.getByTestId("quick-action-help.about"));

    expect(session.view.getState().dialog).toEqual({ kind: "about" });
    expect(await screen.findByTestId("about-dialog-overlay")).toBeTruthy();
    expect(screen.queryByTestId("quick-actions-panel")).toBeNull();
  });
});

describe("the shortcuts panel", () => {
  it("opens with a row for the Measure tool's key", () => {
    act(() => session.view.getState().openDialog({ kind: "shortcuts" }));
    renderDialogs();

    expect(
      screen.getByTestId("shortcut-row-Measure distance").textContent,
    ).toContain("M");
  });
});

describe("a question", () => {
  it("shows the question and answers with the button the user presses", async () => {
    renderDialogs();
    let answer: Promise<boolean> = Promise.resolve(false);
    act(() => {
      answer = session.view.getState().ask({
        title: "Clear the drawing?",
        body: "Every shape is deleted.",
        confirmLabel: "Clear the drawing",
      });
    });

    expect(screen.getByTestId("confirm-dialog").textContent).toContain(
      "Clear the drawing?",
    );
    fireEvent.click(screen.getByTestId("confirm-dialog-confirm"));

    await expect(answer).resolves.toBe(true);
    expect(screen.queryByTestId("confirm-dialog")).toBeNull();
  });
});

describe("the palette for a screen reader", () => {
  it("is a combobox that names the active option, and the arrows move it", () => {
    act(() => session.view.getState().openDialog({ kind: "palette" }));
    renderDialogs();

    const box = screen.getByRole("combobox", { name: "Search commands" });
    const listbox = screen.getByRole("listbox", { name: "Commands" });
    expect(box.getAttribute("aria-controls")).toBe(listbox.id);
    const first = box.getAttribute("aria-activedescendant");
    expect(document.getElementById(first!)?.getAttribute("aria-selected")).toBe(
      "true",
    );

    fireEvent.keyDown(box, { key: "ArrowDown" });

    const second = box.getAttribute("aria-activedescendant");
    expect(second).not.toBe(first);
    expect(
      document.getElementById(second!)?.getAttribute("aria-selected"),
    ).toBe("true");
    expect(document.getElementById(first!)?.getAttribute("aria-selected")).toBe(
      "false",
    );
  });
});
