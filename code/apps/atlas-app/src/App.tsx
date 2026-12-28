// SPDX-License-Identifier: AGPL-3.0-only
// App — top-level mount. routes.ts decides what the URL opens; the page reads
// the location once, at mount, and main.tsx loads it again for another link.

import { lazy, useEffect } from "react";

import { dismissBootShell } from "./bootShell";
import { getAppConfig } from "./config/app-config";
import { parseRoute } from "./routes";
import { AriaAnnouncer } from "./components/AriaAnnouncer";
import { ErrorBoundary, notLoaded } from "./components/ErrorBoundary";
import { ToastProvider } from "./components/ToastProvider";

// The two route roots load on demand, so a visitor downloads only the one
// that mounts: a share link or an /embed iframe does not pull the editor, and
// an editor visitor does not pull the viewer.
//
// `.then(m => ({ default: ... }))` because each module exports a NAMED
// component and React.lazy resolves `default` only. Keep the named exports —
// the test suite mocks these modules by name.
const MapEditor = lazy(() =>
  import("./components/MapEditor").then(
    (m) => ({ default: m.MapEditor }),
    notLoaded,
  ),
);
const EmbedView = lazy(() =>
  import("./components/EmbedView").then(
    (m) => ({ default: m.EmbedView }),
    notLoaded,
  ),
);

function pickView() {
  const route = parseRoute(window.location);
  switch (route.kind) {
    case "share":
      return <EmbedView chrome="share" map={route.map} />;
    case "embed":
      if (getAppConfig().embedEnabled) {
        return <EmbedView chrome="minimal" map={route.map} />;
      }
      return <MapEditor />;
    case "editor":
      return <MapEditor open={route.open} />;
  }
}

function BootShellDismiss(): null {
  useEffect(() => {
    dismissBootShell();
  }, []);
  return null;
}

export function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <div style={{ position: "relative", width: "100%", height: "100%" }}>
          {/* No <Suspense> here on purpose. After React shows a fallback, an
              empty one too, it holds the real content back for 300 ms.
              Without a boundary it commits nothing until the route's code is
              there, so BootShellDismiss runs only then, and index.html's
              boot shell stays on screen (see bootShell.ts). A component
              below that can suspend needs its own boundary. */}
          {pickView()}
          <BootShellDismiss />
          {/* Single hidden aria-live region for screen-reader
              announcements. See components/AriaAnnouncer.tsx. */}
          <AriaAnnouncer />
        </div>
      </ToastProvider>
    </ErrorBoundary>
  );
}
