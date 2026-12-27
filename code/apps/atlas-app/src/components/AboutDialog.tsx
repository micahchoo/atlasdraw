// SPDX-License-Identifier: AGPL-3.0-only
// AboutDialog — the version, the licence, and what leaves the browser.
//
// Inline styles, root-level mount and no @excalidraw/Dialog dependency, so
// it is testable in jsdom outside the Excalidraw provider tree.

import React from "react";

import { getAppConfig } from "../config/app-config";

import { Button } from "./Button";
import { Modal } from "./Modal";

export interface AboutDialogProps {
  onCloseRequest: () => void;
}

export const AboutDialog: React.FC<AboutDialogProps> = ({ onCloseRequest }) => {
  const cfg = getAppConfig();
  const version = cfg.appVersion;
  // vite.config.ts writes it in the page, so that a new commit renames no script.
  const gitHash =
    document.querySelector<HTMLMetaElement>('meta[name="build"]')?.content ||
    "unknown";

  return (
    <Modal
      labelledBy="about-dialog-title"
      onClose={onCloseRequest}
      scrimStyle={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.25)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 999,
      }}
      scrimTestId="about-dialog-overlay"
      style={{
        background: "var(--ad-surface-raised, #fff)",
        borderRadius: "0.5rem",
        padding: "1.25rem 1.5rem",
        maxWidth: "420px",
        width: "calc(100% - 2rem)",
        boxShadow: "0 4px 20px rgba(0,0,0,0.15)",
        color: "var(--ad-ink, #212529)",
        fontSize: "0.875rem",
        lineHeight: 1.5,
      }}
    >
      <h2
        id="about-dialog-title"
        style={{
          margin: "0 0 0.5rem 0",
          fontSize: "1.125rem",
          fontWeight: 600,
        }}
      >
        About Atlasdraw
      </h2>

      <dl
        data-testid="about-dialog-meta"
        style={{
          display: "grid",
          gridTemplateColumns: "auto 1fr",
          columnGap: "0.75rem",
          rowGap: "0.25rem",
          margin: "0 0 1rem 0",
          fontSize: "0.8125rem",
        }}
      >
        <dt style={{ color: "var(--ad-ink-tertiary, #868e96)" }}>Version</dt>
        <dd
          data-testid="about-dialog-version"
          style={{
            margin: 0,
            fontFamily: "var(--ad-font-mono, ui-monospace, monospace)",
          }}
        >
          {version}
        </dd>
        <dt style={{ color: "var(--ad-ink-tertiary, #868e96)" }}>Build</dt>
        <dd
          data-testid="about-dialog-git-hash"
          style={{
            margin: 0,
            fontFamily: "var(--ad-font-mono, ui-monospace, monospace)",
          }}
        >
          {gitHash}
        </dd>
        <dt style={{ color: "var(--ad-ink-tertiary, #868e96)" }}>License</dt>
        <dd style={{ margin: 0 }}>
          <span
            style={{
              display: "inline-block",
              padding: "1px 6px",
              borderRadius: "var(--ad-radius-sm, 3px)",
              background: "#dbeafe",
              color: "#1e3a8a",
              fontSize: "0.6875rem",
              fontWeight: 500,
            }}
          >
            AGPL-3.0
          </span>{" "}
          <a
            href="https://github.com/micahchoo/atlasdraw"
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: "var(--ad-accent, #1971c2)" }}
          >
            Source code
          </a>
        </dd>
      </dl>

      <section
        data-testid="about-dialog-privacy"
        style={{
          background: "#f8f9fa",
          border: "1px solid #e9ecef",
          borderRadius: "4px",
          padding: "0.625rem 0.75rem",
          margin: "0 0 1rem 0",
        }}
      >
        <strong style={{ fontSize: "0.8125rem" }}>
          What leaves your browser
        </strong>
        <p style={{ margin: "0.25rem 0 0 0", fontSize: "0.8125rem" }}>
          Your maps stay in this browser until you send a link or a file. The
          map background comes from a tile server, so that server sees which
          area you look at. The places you see while you type are a list in this
          page. A street search sends your words, and the middle of your map to
          about 10 km, to an outside search service, and only when you ask for
          it. There are no analytics.
        </p>
      </section>

      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <Button
          onClick={onCloseRequest}
          data-testid="about-dialog-close"
          autoFocus
        >
          Close
        </Button>
      </div>
    </Modal>
  );
};
