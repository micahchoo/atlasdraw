// @vitest-environment node
// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from "vitest";

import { preloadRouteCodeScript } from "./preloadRouteCodeScript";

const code = { editor: ["/maps/e.css", "/maps/e.js"], viewer: ["/maps/v.js"] };

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The files that the script names on a page. */
function named(script: string, pathname: string) {
  const links: Array<{ href?: string }> = [];
  vi.stubGlobal("window", { location: { pathname, hash: "" } });
  vi.stubGlobal("document", {
    createElement: () => ({}),
    head: { append: (link: { href?: string }) => links.push(link) },
  });
  new Function(script)();
  return links.map(({ href }) => href);
}

describe("preloadRouteCodeScript", () => {
  it("names the code of the route under the build's base path", async () => {
    const script = await preloadRouteCodeScript({
      env: {},
      base: "/maps/",
      code,
    });

    expect(named(script, "/maps/")).toEqual(code.editor);
    expect(named(script, "/maps/m")).toEqual(code.viewer);
    expect(named(script, "/maps/embed")).toEqual(code.viewer);
    expect(named(script, "/maps/other")).toEqual(code.editor);
    expect(named(script, "/m")).toEqual(code.editor);
  });

  it("names the editor on /embed when the build has no embed", async () => {
    const script = await preloadRouteCodeScript({
      env: { VITE_EMBED_ENABLED: "false" },
      base: "/maps/",
      code,
    });

    expect(named(script, "/maps/embed")).toEqual(code.editor);
    expect(named(script, "/maps/m")).toEqual(code.viewer);
  });
});
