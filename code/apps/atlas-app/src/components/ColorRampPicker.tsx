// SPDX-License-Identifier: AGPL-3.0-only
// ColorRampPicker.
//
// Renders a static row of preset color ramps as horizontal gradient swatches.
// Click selects; the active ramp is reported back via `onChange` as an array
// of hex colors of length `stops`.
//
// Conventions: .claude/skills/atlasdraw-ui-conventions/SKILL.md

import { RAMPS, pickEvenly } from "../lib/colorBy";

import styles from "../styles/StylePanel.module.css";

function gradientCss(colors: string[]): string {
  if (colors.length === 0) {
    return "transparent";
  }
  if (colors.length === 1) {
    return colors[0];
  }
  return `linear-gradient(to right, ${colors.join(", ")})`;
}

export type ColorRampPickerProps = {
  /** Currently selected ramp as a list of hex colors. May be empty. */
  value: string[];
  /** Called with the selected ramp's colors (length = `stops`). */
  onChange: (colors: string[]) => void;
  /** Number of color stops to emit. Default 5. */
  stops?: number;
};

export function ColorRampPicker({
  value,
  onChange,
  stops = 5,
}: ColorRampPickerProps) {
  // Compare by joined string — cheap enough at this scale.
  const valueKey = value.join("|");

  return (
    <div className={styles.rampRow} data-testid="color-ramp-picker">
      {Object.entries(RAMPS).map(([name, ramp]) => {
        const colors = pickEvenly(ramp, stops);
        const isActive = colors.join("|") === valueKey;
        return (
          <button
            key={name}
            type="button"
            aria-label={`Color ramp ${name}`}
            aria-pressed={isActive}
            title={name}
            data-testid={`ramp-${name}`}
            className={[
              styles.rampSwatch,
              isActive ? styles.rampSwatchActive : "",
            ]
              .filter(Boolean)
              .join(" ")}
            style={{ background: gradientCss(colors) }}
            onClick={() => onChange(colors)}
          />
        );
      })}
    </div>
  );
}
