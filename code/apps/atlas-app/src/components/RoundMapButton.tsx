// SPDX-License-Identifier: AGPL-3.0-only
//
// RoundMapButton — a round button over the map, the compass's twin: "Show
// where I am" in the editor and the shared view, and "Show the whole map" in
// the shared view. `className` places it.

import type { ButtonHTMLAttributes, ComponentType } from "react";

import styles from "../styles/RoundMapButton.module.css";

import type { IconProps } from "../lib/icons";

interface RoundMapButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  icon: ComponentType<IconProps>;
}

export function RoundMapButton({
  label,
  icon: Icon,
  className,
  ...rest
}: RoundMapButtonProps) {
  return (
    <button
      {...rest}
      type="button"
      className={[styles.button, className].filter(Boolean).join(" ")}
      aria-label={label}
      title={label}
    >
      <Icon className={styles.icon} />
    </button>
  );
}
