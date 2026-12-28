/**
 * ToolOptionsBar — the options bar for the active atlas drawing tool.
 *
 * Appears centered below Excalidraw's toolbar while an atlas tool (pin, …)
 * is active. Shows the tool label and a button that leaves the tool: a phone
 * has no Escape key.
 * The Measure tool and the selection readout (MeasureLayer) put their values
 * and controls in it as children.
 *
 * Design: drafting instrument panel — compact, precise, disappears when not
 * needed. Same surface temperature as the raised dialog level.
 */

import React from "react";

import styles from "../styles/ToolOptionsBar.module.css";

import { Button } from "./Button";

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface ToolOptionsBarProps {
  /** Display label for the active tool ("Pin", "Rectangle", …). */
  label: string;
  /** What to do next with the tool. */
  hint?: string;
  /** Leaves the tool, as Escape does. Without it the bar has no button. */
  onExit?: () => void;
  /** The button's word: "Cancel" unless the tool leaves something behind. */
  exitLabel?: string;
  /** Values and controls after the label. */
  children?: React.ReactNode;
  /** Keeps the bar off the Shape properties panel, which is open with it. */
  clearOfPanel?: boolean;
  /** Test id; the atlas tool bar keeps the default. */
  testId?: string;
}

// ---------------------------------------------------------------------------

export function ToolOptionsBar({
  label,
  hint,
  onExit,
  exitLabel = "Cancel",
  children,
  clearOfPanel = false,
  testId = "tool-options-bar",
}: ToolOptionsBarProps) {
  const bar = (
    <div
      className={styles.bar}
      role="toolbar"
      aria-label={`${label} options`}
      data-testid={testId}
    >
      {/* Tool identity */}
      <span className={styles.toolLabel}>{label}</span>

      {hint && <span className={styles.hint}>{hint}</span>}
      {children}
      {onExit && (
        <Button
          size="sm"
          onClick={onExit}
          title={`${exitLabel} — Esc`}
          data-testid="tool-exit"
        >
          {exitLabel}
        </Button>
      )}
    </div>
  );
  return clearOfPanel ? <div className={styles.clearOfPanel}>{bar}</div> : bar;
}
