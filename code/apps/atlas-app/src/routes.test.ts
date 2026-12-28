// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import {
  buildRoute,
  normalizeBase,
  parseRoute,
  toEmbedUrl,
  type Route,
} from "./routes";

function at(pathname: string, hash = "", base = "/"): Route {
  return parseRoute({ pathname, hash }, base);
}

describe("normalizeBase", () => {
  it("gives a base with one slash at each end", () => {
    expect(normalizeBase("")).toBe("/");
    expect(normalizeBase("/")).toBe("/");
    expect(normalizeBase("/atlasdraw")).toBe("/atlasdraw/");
    expect(normalizeBase("atlasdraw/")).toBe("/atlasdraw/");
    expect(normalizeBase("/atlasdraw/")).toBe("/atlasdraw/");
  });
});

describe.each([
  ["no base", "/"],
  ["the Pages base", "/atlasdraw/"],
])("parseRoute with %s", (_, base) => {
  const p = (rest: string) => `${base}${rest}`;

  it("opens the editor at the base", () => {
    expect(at(base, "", base)).toEqual({
      kind: "editor",
      open: null,
    });
  });

  it("opens the editor at the base without its last slash", () => {
    expect(at(base.replace(/\/$/, "") || "/", "", base).kind).toBe("editor");
  });

  it("reads a hash share on /m", () => {
    expect(at(p("m"), "#v2:AAAA", base)).toEqual({
      kind: "share",
      map: "v2:AAAA",
    });
    expect(at(p("m"), "#v1:BBBB", base)).toEqual({
      kind: "share",
      map: "v1:BBBB",
    });
  });

  it("keeps a bad /m link on the viewer, which says it is bad", () => {
    expect(at(p("m"), "#nonsense", base)).toEqual({ kind: "share", map: null });
    expect(at(p("m"), "", base)).toEqual({ kind: "share", map: null });
  });

  it("keeps a link in a form that this version does not know, to name it", () => {
    expect(at(p("m"), "#v4:AAAA", base)).toEqual({
      kind: "share",
      map: "v4:AAAA",
    });
    expect(at(base, "#open:v12:AAAA", base)).toEqual({
      kind: "editor",
      open: "v12:AAAA",
    });
  });

  it.each(["v0:AAAA", "v01:AAAA"])("%s is not a form number", (link) => {
    expect(at(p("m"), `#${link}`, base)).toEqual({ kind: "share", map: null });
  });

  it.each([
    ["%3A for the colon", "v3%3AAb-_9"],
    ["%3a for the colon", "v3%3aAb-_9"],
    ["a full stop at the end", "v3:Ab-_9."],
    ["a bracket at the end", "v3:Ab-_9)"],
    ["a tracking tag at the end", "v3:Ab-_9&fbclid=IwAR0x"],
    ["the next word at the end", "v3:Ab-_9%20look"],
    ["an ellipsis at the end", "v3:Ab-_9%E2%80%A6"],
  ])("reads a link that a chat gave %s", (_change, link) => {
    const map = "v3:Ab-_9";
    expect(at(p("m"), `#${link}`, base)).toEqual({ kind: "share", map });
    expect(at(p("embed"), `#${link}`, base)).toEqual({ kind: "embed", map });
    expect(at(base, `#open:${link}`, base)).toEqual({
      kind: "editor",
      open: map,
    });
  });

  it("keeps every character of a v1 link", () => {
    expect(at(p("m"), "#v1:N4Ig+/Zz09==", base)).toEqual({
      kind: "share",
      map: "v1:N4Ig+/Zz09==",
    });
  });

  it("reads /embed links", () => {
    expect(at(p("embed"), "#v2:AAAA", base)).toEqual({
      kind: "embed",
      map: "v2:AAAA",
    });
  });

  it("opens a copy of a shared map in the editor", () => {
    expect(at(base, "#open:v2:AAAA", base)).toEqual({
      kind: "editor",
      open: "v2:AAAA",
    });
  });

  it("opens the editor for any other path", () => {
    expect(at(p("billing"), "", base).kind).toBe("editor");
  });

  it("round-trips every route through buildRoute", () => {
    const routes: Route[] = [
      { kind: "editor", open: null },
      { kind: "editor", open: "v2:AAAA" },
      { kind: "share", map: "v2:AAAA" },
      { kind: "embed", map: "v1:CCCC" },
    ];
    for (const route of routes) {
      const href = buildRoute(route, base);
      expect(href.startsWith(base), href).toBe(true);
      const url = new URL(href, "https://maps.example");
      expect(at(url.pathname, url.hash, base)).toEqual(route);
    }
  });
});

describe("buildRoute", () => {
  it("puts every link under the base", () => {
    expect(buildRoute({ kind: "share", map: "v2:A" }, "/")).toBe("/m#v2:A");
    expect(buildRoute({ kind: "editor", open: "v2:A" }, "/atlasdraw/")).toBe(
      "/atlasdraw/#open:v2:A",
    );
  });
});

describe("toEmbedUrl", () => {
  it("repoints a share URL at /embed, under the base", () => {
    expect(toEmbedUrl("https://x.test/m#v2:AAA", "/")).toBe(
      "https://x.test/embed#v2:AAA",
    );
    expect(toEmbedUrl("https://x.test/atlasdraw/m#v2:AAA", "/atlasdraw/")).toBe(
      "https://x.test/atlasdraw/embed#v2:AAA",
    );
  });

  it("gives back a URL that is not a share unchanged", () => {
    expect(toEmbedUrl("https://x.test/", "/")).toBe("https://x.test/");
  });
});
