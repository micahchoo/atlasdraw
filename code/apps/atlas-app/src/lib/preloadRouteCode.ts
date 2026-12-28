// SPDX-License-Identifier: AGPL-3.0-only
//
// Ask for the code of the route that the URL opens as soon as the page is
// here. Without it the browser finds that code only after the entry script has
// run, and a server that must first fetch each file makes it wait once more.
//
// Not tags in index.html: a host can serve the same page for every path, and a
// reader of a shared map must not download the editor.
//
// The build compiles this file to an inline script (preloadRouteCodeScript.ts).

import { parseRoute } from "../routes";

import type { AppConfig } from "../config/app-config";

/** The URLs of the scripts and style sheets of each route root in App.tsx. */
export interface RouteCode {
  editor: string[];
  viewer: string[];
}

export function preloadRouteCode({
  embedEnabled,
  editor,
  viewer,
}: Pick<AppConfig, "embedEnabled"> & RouteCode): void {
  // The same choice as pickView in App.tsx.
  const { kind } = parseRoute(window.location);
  const opensEditor = kind === "editor" || (kind === "embed" && !embedEnabled);
  for (const url of opensEditor ? editor : viewer) {
    const link = document.createElement("link");
    if (url.endsWith(".css")) {
      link.rel = "preload";
      link.as = "style";
    } else {
      link.rel = "modulepreload";
    }
    // As Vite's own tags have it, or the browser downloads the file twice.
    link.crossOrigin = "";
    link.href = url;
    document.head.append(link);
  }
}
