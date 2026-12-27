import "./config/zodWithoutEval";

import React from "react";
import { createRoot } from "react-dom/client";

import "maplibre-gl/dist/maplibre-gl.css";

import "./styles/tokens.css";
import "./styles/excalidraw-theme.css";

// High-contrast theme overrides. Activates under
// prefers-contrast:more or [data-theme="high-contrast"] on <html>.
import "./styles/high-contrast.css";

import { App } from "./App";
import { parseRoute } from "./routes";

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing #root element");
}

// A link pasted into this tab, or Back to the one before it, changes only the
// hash, and the browser does not load the page for that. The app's own
// history.replaceState does not send this event.
window.addEventListener("hashchange", () => {
  const route = parseRoute(window.location);
  if (route.kind === "editor" ? route.open : route.map) {
    window.location.reload();
  }
});

createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
