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

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing #root element");
}

createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// The asset worker (public/sw.js) serves the next visit. It starts after the
// page has loaded, and the page works the same without it: a browser can
// refuse it, and a sandboxed embed throws when it is named.
if (import.meta.env.PROD) {
  window.addEventListener("load", async () => {
    try {
      await navigator.serviceWorker.register(
        `${import.meta.env.BASE_URL}sw.js`,
      );
    } catch {
      // No worker: the browser asks the server, as before.
    }
  });
}
