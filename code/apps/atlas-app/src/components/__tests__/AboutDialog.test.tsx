// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";

import { AboutDialog } from "../AboutDialog";

afterEach(() => {
  cleanup();
  document.head.innerHTML = "";
});

describe("AboutDialog", () => {
  it("says the version, the licence, where the source is and what leaves the browser", () => {
    render(<AboutDialog onCloseRequest={() => {}} />);

    expect(screen.getByTestId("about-dialog-version")).toBeTruthy();
    expect(screen.getByText("AGPL-3.0")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Source code" }).getAttribute("href"),
    ).toMatch(/^https:\/\/github\.com\//);
    const text = screen.getByTestId("about-dialog-privacy").textContent;
    expect(text).toMatch(/Your maps stay in this browser/);
    expect(text).toMatch(/street search/i);
  });

  it("shows the build that the page names, or says that it is unknown", () => {
    const { unmount } = render(<AboutDialog onCloseRequest={() => {}} />);
    expect(screen.getByTestId("about-dialog-git-hash").textContent).toBe(
      "unknown",
    );
    unmount();

    document.head.innerHTML = '<meta name="build" content="abc1234">';
    render(<AboutDialog onCloseRequest={() => {}} />);
    expect(screen.getByTestId("about-dialog-git-hash").textContent).toBe(
      "abc1234",
    );
  });

  it("invokes onCloseRequest when the Close button is clicked", () => {
    const handleClose = vi.fn();
    render(<AboutDialog onCloseRequest={handleClose} />);
    fireEvent.click(screen.getByTestId("about-dialog-close"));
    expect(handleClose).toHaveBeenCalledTimes(1);
  });
});
