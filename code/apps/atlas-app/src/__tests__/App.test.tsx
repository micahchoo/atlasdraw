// SPDX-License-Identifier: AGPL-3.0-only
// App routing: which root mounts for a location. The roots are mocked down
// to sentinels; routes.test.ts covers the URL grammar itself.
//
// Every assertion is async because App.tsx loads the route roots through
// React.lazy (see the code-splitting comment there). `findByTestId` waits for
// the route's code; a synchronous `queryByTestId` would see an empty page and
// pass or fail for the wrong reason. Check the POSITIVE route
// first, then the negative — before the chunk resolves every sentinel is
// absent, so a bare negative assertion proves nothing.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

import { App } from "../App";

vi.mock("../components/MapEditor", () => ({
  MapEditor: () => <div data-testid="route-map-editor" />,
}));
vi.mock("../components/EmbedView", () => ({
  EmbedView: ({ chrome }: { chrome: string }) => (
    <div
      data-testid={chrome === "share" ? "route-share-view" : "route-embed"}
    />
  ),
}));
function setLocation(
  pathname: string,
  hash: string,
  search: string = "",
): void {
  Object.defineProperty(window, "location", {
    value: { ...window.location, pathname, hash, search },
    writable: true,
  });
}

describe("App before the route's code is there", () => {
  afterEach(() => {
    cleanup();
    document.getElementById("boot-shell")?.remove();
  });

  // React holds a page back for 300 ms after it shows a Suspense fallback,
  // an empty one too. This test stays first: the route's code loads once for
  // the whole file.
  it("shows nothing and keeps the boot shell, then swaps the two", async () => {
    const shell = document.createElement("div");
    shell.id = "boot-shell";
    document.body.append(shell);
    setLocation("/", "");

    const { container } = render(<App />);

    expect(container.innerHTML).toBe("");
    expect(shell.isConnected).toBe(true);
    expect(await screen.findByTestId("route-map-editor")).not.toBeNull();
    // An effect removes the shell, so it can go a moment after the page shows.
    await waitFor(() => expect(shell.isConnected).toBe(false));
  });
});

describe("App path routing", () => {
  beforeEach(() => {
    setLocation("/", "");
  });
  afterEach(() => {
    cleanup();
  });

  it("renders MapEditor on the root path", async () => {
    setLocation("/", "");
    render(<App />);
    expect(await screen.findByTestId("route-map-editor")).not.toBeNull();
    expect(screen.queryByTestId("route-share-view")).toBeNull();
  });

  it("renders the viewer with share chrome for /m#v1:<encoded>", async () => {
    setLocation("/m", "#v1:abc123");
    render(<App />);
    expect(await screen.findByTestId("route-share-view")).not.toBeNull();
    expect(screen.queryByTestId("route-map-editor")).toBeNull();
  });

  it("renders the viewer with share chrome for /m/<token>", async () => {
    setLocation("/m/abcdefghij1234567890K", "");
    render(<App />);
    expect(await screen.findByTestId("route-share-view")).not.toBeNull();
  });

  it("keeps a damaged /m link on the read-only view, which says so", async () => {
    setLocation("/m", "#something-else");
    render(<App />);
    expect(await screen.findByTestId("route-share-view")).not.toBeNull();
    expect(screen.queryByTestId("route-map-editor")).toBeNull();
  });

  it("renders the viewer with minimal chrome for /embed", async () => {
    setLocation("/embed", "#v2:abc123");
    render(<App />);
    expect(await screen.findByTestId("route-embed")).not.toBeNull();
  });

  it("renders MapEditor on /billing, which is not a route", async () => {
    setLocation("/billing", "", "?workspaceId=ws-alpha");
    render(<App />);
    expect(await screen.findByTestId("route-map-editor")).not.toBeNull();
  });
});
