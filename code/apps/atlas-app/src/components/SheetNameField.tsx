// SPDX-License-Identifier: AGPL-3.0-only
//
// SheetNameField — the click-to-edit document name in the collar head bar.
//
// CollarShell is layout + frame only (see its file header), so the edit state
// lives here and the shell takes the field as a slot.
//
// Interaction contract:
//   click / Enter / Space on the label  → edit, with the text pre-selected
//   Enter or blur                       → commit
//   the page is hidden or left          → commit
//   Escape                              → cancel, restore the previous name
//   blank input                         → treated as a cancel, not a reset to
//                                         "Untitled map" — clearing the
//                                         box is how you retype, not how you
//                                         throw the name away
//   read-only tab                       → the name is text, not a field
//
// A committed rename is a `rename-document` command on the open document. It
// raises the document's revision, and that marks the document dirty.

import React, { useCallback, useState } from "react";

import { useCommitOnLeave } from "../hooks/useCommitOnLeave";
import { dispatch, useDocument } from "../state/document";
import { READ_ONLY_REASON } from "../state/persistenceState";

import styles from "../styles/CollarShell.module.css";

export function SheetNameField({ readOnly = false }: { readOnly?: boolean }) {
  const title = useDocument((s) => s.title);

  // `null` means "not editing" — distinct from "editing an empty string",
  // which is a state the user can legitimately be in mid-edit.
  const [draft, setDraft] = useState<string | null>(null);

  // Another tab took the map: the typed name must not come back on the next
  // map this tab opens. Set in render, so no frame shows the field.
  if (readOnly && draft !== null) {
    setDraft(null);
  }

  const commit = useCallback(() => {
    if (draft === null) {
      return;
    }
    const next = draft.trim();
    setDraft(null);
    // A blank box is a cancel. A rename to the same name is no command, so
    // blurring the field without typing does not mark the document dirty.
    if (next !== "" && next !== title) {
      dispatch({ type: "rename-document", title: next });
    }
  }, [draft, title]);
  useCommitOnLeave(commit);

  // select() focuses the element too, but the explicit focus() keeps the
  // behaviour independent of that browser detail.
  const focusAndSelect = useCallback((el: HTMLInputElement | null) => {
    el?.focus();
    el?.select();
  }, []);

  if (draft === null) {
    return (
      <button
        type="button"
        className={styles.sheetName}
        data-testid="collar-sheet-name"
        disabled={readOnly}
        title={readOnly ? READ_ONLY_REASON : "Rename this map"}
        onClick={() => setDraft(title)}
      >
        {title}
      </button>
    );
  }

  return (
    <input
      type="text"
      ref={focusAndSelect}
      className={styles.sheetNameInput}
      data-testid="collar-sheet-name-input"
      aria-label="Map name"
      // Grow with the text so a long name isn't edited through a peephole.
      // An input can't size to its content in CSS alone; `ch` is close enough
      // on the head bar's own font.
      style={{ width: `${Math.min(Math.max(draft.length + 2, 14), 48)}ch` }}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape") {
          // Don't let Escape reach the editor's window-level handler
          // (useCommandKeys): cancelling the rename is the whole event.
          e.stopPropagation();
          setDraft(null);
        }
      }}
    />
  );
}
