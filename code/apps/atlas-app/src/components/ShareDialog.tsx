// SPDX-License-Identifier: AGPL-3.0-only
// ShareDialog: the link to this map. The dialog makes it at once and offers
// one act, Copy. The link holds the whole map (lib/shareLink.ts), so a map
// that is too big for a link gets the other way to send it: the file.

import React, { useEffect, useRef, useState } from "react";

import type { AtlasdrawDocument } from "@atlasdraw/data";

import { useCopy } from "../hooks/useCopy";
import { embedSnippet, type EmbedChoices } from "../lib/embed";
import { makeShareLink, type ShareLink } from "../lib/shareLink";
import { annotationRows } from "../state/annotations";

import { Button } from "./Button";
import { Modal } from "./Modal";

export interface ShareDialogProps {
  onCloseRequest: () => void;
  getDoc: () => AtlasdrawDocument;
  /** Save the map to a file, for a map too big for a link. */
  onSaveFile: () => void;
}

type LinkState =
  | { kind: "making" }
  | ({ kind: "ready"; hidden: number } & ShareLink)
  | { kind: "too-big" }
  | { kind: "failed" };

/** How many rows of the Layers panel are hidden; all of them are in the link. */
function hiddenItems({ manifest, scene }: AtlasdrawDocument): number {
  return [
    ...annotationRows(scene),
    ...manifest.layers,
    ...(manifest.tileLayers ?? []),
  ].filter((item) => !item.visible).length;
}

const hint: React.CSSProperties = {
  margin: "0 0 0.75rem 0",
  fontSize: "0.8125rem",
  color: "var(--ad-ink-secondary, #495057)",
};

/**
 * Copy the text of a field. When the browser refuses, the field gets the
 * focus and its text is selected, and `refused` stays true until a copy works.
 */
function useCopyField<Field extends HTMLInputElement | HTMLTextAreaElement>() {
  const field = useRef<Field>(null);
  const [copied, copy] = useCopy();
  const [refused, setRefused] = useState(false);
  const copyField = async () => {
    const ok = await copy(field.current?.value ?? "");
    setRefused(!ok);
    if (!ok) {
      field.current?.focus();
      field.current?.select();
    }
  };
  return { field, copied, refused, copyField };
}

const CopyRefused: React.FC<{ what: "link" | "code" }> = ({ what }) => (
  <p role="alert" style={hint}>
    The browser did not allow the copy. The {what} is selected: copy it by hand.
  </p>
);

export const ShareDialog: React.FC<ShareDialogProps> = ({
  onCloseRequest,
  getDoc,
  onSaveFile,
}) => {
  const { field, copied, refused, copyField } =
    useCopyField<HTMLInputElement>();
  const [link, setLink] = useState<LinkState>({ kind: "making" });

  // The map as it is when the dialog opens; the dialog covers it after that.
  const getDocRef = useRef(getDoc);
  useEffect(() => {
    let gone = false;
    const doc = getDocRef.current();
    void makeShareLink(doc)
      .then(
        (made): LinkState =>
          made
            ? { kind: "ready", hidden: hiddenItems(doc), ...made }
            : { kind: "too-big" },
      )
      .catch((err): LinkState => {
        console.warn("[share] could not make the link", err);
        return { kind: "failed" };
      })
      .then((next) => {
        if (!gone) {
          setLink(next);
        }
      });
    return () => {
      gone = true;
    };
  }, []);

  return (
    <Modal
      labelledBy="share-dialog-title"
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
      scrimTestId="share-dialog-overlay"
      testId="share-dialog-panel"
      style={{
        background: "var(--ad-surface-raised, #fff)",
        borderRadius: "0.5rem",
        padding: "1.25rem 1.5rem",
        maxWidth: "480px",
        width: "calc(100% - 2rem)",
        maxHeight: "calc(100% - 2rem)",
        overflowY: "auto",
        boxShadow: "0 4px 20px rgba(0,0,0,0.15)",
        color: "var(--ad-ink, #212529)",
        fontSize: "0.875rem",
        lineHeight: 1.5,
      }}
    >
      <h2
        id="share-dialog-title"
        style={{
          margin: "0 0 0.5rem 0",
          fontSize: "1.125rem",
          fontWeight: 600,
        }}
      >
        Share this map
      </h2>

      {link.kind === "making" && (
        <p data-testid="share-dialog-loading" role="status" style={hint}>
          Making the link…
        </p>
      )}

      {(link.kind === "too-big" || link.kind === "failed") && (
        <div data-testid="share-dialog-error" role="alert">
          <p style={hint}>
            {link.kind === "too-big"
              ? "This map is too big for a link. Save it as a file and send the file. The other person opens it here with Open."
              : "The link could not be made. Save the map as a file and send the file."}
          </p>
          <Button
            variant="primary"
            onClick={onSaveFile}
            data-testid="share-dialog-save-file"
            style={{ margin: "0 0 0.75rem 0" }}
          >
            Save the file
          </Button>
        </div>
      )}

      {link.kind === "ready" && (
        <>
          <p style={hint}>
            Anyone with the link can see the map as it is now. If you change the
            map, send a new link.
          </p>
          {link.hidden > 0 && (
            <p data-testid="share-dialog-hidden" style={hint}>
              {link.hidden === 1
                ? "1 hidden item is also in this link. Delete it if the reader must not find it."
                : `${link.hidden} hidden items are also in this link. Delete them if the reader must not find them.`}
            </p>
          )}
          <div
            style={{ display: "flex", gap: "0.5rem", margin: "0 0 0.75rem 0" }}
          >
            <input
              ref={field}
              type="text"
              readOnly
              value={link.url}
              aria-label="Link to this map"
              data-testid="share-dialog-url"
              onFocus={(e) => e.currentTarget.select()}
              style={{
                flex: 1,
                minWidth: 0,
                padding: "6px 8px",
                border: "1px solid #ced4da",
                borderRadius: "4px",
                fontSize: "0.8125rem",
                fontFamily: "var(--ad-font-mono, ui-monospace, monospace)",
                background: "#f8f9fa",
                color: "var(--ad-ink, #212529)",
              }}
            />
            <Button
              variant="primary"
              autoFocus
              onClick={() => void copyField()}
              data-testid="share-dialog-copy"
            >
              {copied ? "Copied" : "Copy link"}
            </Button>
          </div>
          {refused && <CopyRefused what="link" />}
          {link.long && (
            <p data-testid="share-dialog-long" style={hint}>
              This is a long link ({link.url.length.toLocaleString()}{" "}
              characters). Some chat and mail apps cut long links. Send it to
              yourself first, or{" "}
              <button
                type="button"
                onClick={onSaveFile}
                data-testid="share-dialog-save-file"
                style={{
                  padding: 0,
                  border: 0,
                  background: "none",
                  font: "inherit",
                  color: "var(--ad-accent, #1971c2)",
                  textDecoration: "underline",
                  cursor: "pointer",
                }}
              >
                send the file
              </button>
              .
            </p>
          )}
          <details data-testid="embed-disclosure">
            <summary style={{ cursor: "pointer", fontSize: "0.8125rem" }}>
              Put it on a web page
            </summary>
            <EmbedSnippet shareUrl={link.url} />
          </details>
        </>
      )}

      <div
        style={{
          display: "flex",
          justifyContent: "flex-end",
          marginTop: "0.75rem",
        }}
      >
        <Button onClick={onCloseRequest} data-testid="share-dialog-close">
          Close
        </Button>
      </div>
    </Modal>
  );
};

// ---------------------------------------------------------------------------
// Embed snippet — a read-only share URL doubles as a map embed. The embed
// route (`/embed…`) mounts the same document without the title bar, for an
// <iframe> on another site. The choices become URL parameters
// (lib/embed.ts); the frame is full width with a 16:10 box, or a fixed
// height the author types.
// ---------------------------------------------------------------------------

const embedLabel: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.5rem",
  fontSize: "0.75rem",
  color: "var(--ad-ink-secondary, #495057)",
};

/** A height the author typed, or null for the aspect-ratio box. */
function heightOf(text: string): number | null {
  const n = Math.round(Number(text));
  return text.trim() !== "" && Number.isFinite(n) && n >= 100 && n <= 4000
    ? n
    : null;
}

const EmbedSnippet: React.FC<{ shareUrl: string }> = ({ shareUrl }) => {
  const { field, copied, refused, copyField } =
    useCopyField<HTMLTextAreaElement>();
  const [legend, setLegend] = useState(false);
  const [view, setView] = useState<EmbedChoices["view"]>("fit");
  const [height, setHeight] = useState("");
  const snippet = embedSnippet(shareUrl, {
    legend,
    view,
    height: heightOf(height),
  });

  return (
    <div data-testid="embed-snippet-section" style={{ marginTop: "0.5rem" }}>
      <label
        htmlFor="embed-snippet"
        style={{
          display: "block",
          margin: "0 0 0.25rem 0",
          fontSize: "0.75rem",
          fontWeight: 600,
          color: "var(--ad-ink-secondary, #495057)",
        }}
      >
        Embed this map
      </label>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.375rem 1rem",
          margin: "0 0 0.375rem 0",
        }}
      >
        <label style={embedLabel}>
          Start at
          <select
            value={view}
            onChange={(e) => setView(e.target.value as EmbedChoices["view"])}
            data-testid="embed-view"
            style={{ fontSize: "0.75rem" }}
          >
            <option value="fit">All of the map content</option>
            <option value="saved">The view you see now</option>
          </select>
        </label>
        <label style={embedLabel}>
          <input
            type="checkbox"
            checked={legend}
            onChange={(e) => setLegend(e.target.checked)}
            data-testid="embed-legend-toggle"
          />
          Show a legend
        </label>
        <label style={embedLabel}>
          Height (px)
          <input
            type="number"
            min={100}
            max={4000}
            step={10}
            value={height}
            placeholder="Auto"
            onChange={(e) => setHeight(e.target.value)}
            data-testid="embed-height"
            style={{ width: "5rem", fontSize: "0.75rem" }}
          />
        </label>
      </div>
      <textarea
        ref={field}
        id="embed-snippet"
        readOnly
        value={snippet}
        data-testid="embed-snippet"
        onFocus={(e) => e.currentTarget.select()}
        rows={3}
        style={{
          width: "100%",
          boxSizing: "border-box",
          padding: "6px 8px",
          border: "1px solid #ced4da",
          borderRadius: "4px",
          fontSize: "0.75rem",
          fontFamily: "var(--ad-font-mono, ui-monospace, monospace)",
          background: "#f8f9fa",
          color: "var(--ad-ink, #212529)",
          resize: "vertical",
        }}
      />
      <p
        data-testid="embed-snippet-hint"
        style={{
          margin: "0.25rem 0 0 0",
          fontSize: "0.75rem",
          color: "var(--ad-ink-secondary, #495057)",
        }}
      >
        The map fills the width of the page. Readers zoom with Ctrl or ⌘ and the
        scroll wheel, and move it with two fingers on a touch screen.
      </p>
      {refused && <CopyRefused what="code" />}
      <Button
        size="sm"
        onClick={() => void copyField()}
        data-testid="embed-snippet-copy"
        style={{ marginTop: "0.375rem" }}
      >
        {copied ? "Copied" : "Copy embed code"}
      </Button>
    </div>
  );
};
