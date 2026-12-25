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
import { warmBasemap } from "./lib/warmBasemap";

// Here, not in App: StrictMode renders a component twice.
void warmBasemap();

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing #root element");
}

createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
