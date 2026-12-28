// SPDX-License-Identifier: AGPL-3.0-only
//
// The app's routes: what a URL opens, and the URL for each thing the app
// links to. Every link the app makes comes from buildRoute, so every link
// works under the build's base path (`/atlasdraw/` on GitHub Pages).
//
//   <base>                    the editor
//   <base>#open:<shared>      the editor, with a copy of a shared map
//   <base>m#v3:<bytes>        the read-only viewer, map in the link
//   <base>embed#v3:<bytes>    the same, without the viewer's chrome
//
// Any other path opens the editor.

/** A shared map: its bytes as the link holds them (`v3:…`, or an older form). */
export type SharedMap = string;

export type Route =
  | { kind: "editor"; open: SharedMap | null }
  /** The read-only viewer. `map` is null when the link is damaged. */
  | { kind: "share"; map: SharedMap | null }
  | { kind: "embed"; map: SharedMap | null };

const OPEN = "open:";
const PAGES = { m: "share", embed: "embed" } as const;

/** The base with one slash at each end: "" and "/" → "/". */
export function normalizeBase(base: string): string {
  const trimmed = base.replace(/^\/+|\/+$/g, "");
  return trimmed === "" ? "/" : `/${trimmed}/`;
}

/** The base this build serves under. */
export function appBase(): string {
  return normalizeBase(import.meta.env.BASE_URL ?? "/");
}

/**
 * The map at the start of a fragment. A chat can write the colon as `%3A`, or
 * take the text after a link into it, so the map ends at the first character
 * that no form holds. Any form number: loadShareDocument.ts says when a form
 * is too new.
 */
function sharedMap(fragment: string): SharedMap | null {
  const link = /^(v[1-9]\d*)(?::|%3[Aa])([\w+/=-]*)/.exec(fragment);
  return link && `${link[1]}:${link[2]}`;
}

/** What a location opens. `base` is the build's base path. */
export function parseRoute(
  location: { pathname: string; hash: string },
  base: string = appBase(),
): Route {
  const root = normalizeBase(base);
  const hash = location.hash.replace(/^#/, "");
  const page = location.pathname.startsWith(root)
    ? location.pathname.slice(root.length).split("/")[0]
    : "";
  if (page === "m" || page === "embed") {
    return { kind: PAGES[page], map: sharedMap(hash) };
  }
  return {
    kind: "editor",
    open: hash.startsWith(OPEN) ? sharedMap(hash.slice(OPEN.length)) : null,
  };
}

/** The path and fragment of a route, under `base`. */
export function buildRoute(route: Route, base: string = appBase()): string {
  const root = normalizeBase(base);
  if (route.kind === "editor") {
    return route.open ? `${root}#${OPEN}${route.open}` : root;
  }
  const page = route.kind === "share" ? "m" : "embed";
  return `${root}${page}${route.map ? `#${route.map}` : ""}`;
}

/** A route as a full URL on this page's origin. */
export function routeUrl(route: Route, base: string = appBase()): string {
  return `${window.location.origin}${buildRoute(route, base)}`;
}

/**
 * The embed URL for a share URL: the same map, on `/embed`. A URL that is
 * not a share comes back unchanged.
 */
export function toEmbedUrl(shareUrl: string, base: string = appBase()): string {
  const url = new URL(shareUrl);
  const route = parseRoute(url, base);
  if (route.kind !== "share" || !route.map) {
    return shareUrl;
  }
  return `${url.origin}${buildRoute({ kind: "embed", map: route.map }, base)}`;
}
