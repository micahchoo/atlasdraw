// SPDX-License-Identifier: AGPL-3.0-only
// Boot shell — the markup index.html paints before any JavaScript runs.
//
// An empty <div id="root"> leaves the screen blank for the whole time the
// entry chunk spends downloading, parsing and mounting (ranks 6 and 38 of
// docs/performance/boot-payload-audit.md). The shell is a
// static silhouette of the page's frame — the editor's collar, or the
// viewer's head bar. Its one piece of content is the shared map's title, which
// the link itself holds (lib/warmBasemap.ts).
//
// It lives OUTSIDE #root on purpose. createRoot() replaces the children of
// #root on mount, which would wipe a shell placed inside it at the exact
// moment the lazy route chunk starts loading — trading a blank-before-mount
// for a blank-after-mount. Sitting outside, it stays painted underneath until
// something explicitly dismisses it.
//
// Two callers dismiss it, and both are needed:
//   - App.tsx, beside the route — the normal path. React commits nothing until
//     the route chunk has resolved and has something real to show.
//   - ErrorBoundary — the failure path. Without it a chunk that fails to load
//     leaves the shell covering the crash screen forever.
//
// Both arrive in the entry script. If that script itself does not load, an
// inline script in index.html puts a message and a Reload button on the shell.

const BOOT_SHELL_ID = "boot-shell";

export function dismissBootShell(): void {
  if (typeof document === "undefined") {
    return;
  }
  document.getElementById(BOOT_SHELL_ID)?.remove();
}
