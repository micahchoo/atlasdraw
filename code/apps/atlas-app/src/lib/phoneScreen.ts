// SPDX-License-Identifier: AGPL-3.0-only

/**
 * True in a window of a phone's size, or in a frame as small. The same limits
 * as the phone layout in the CSS (styles/CollarShell.module.css says why).
 */
export const isPhoneScreen = (): boolean =>
  window.matchMedia?.(
    "(max-width: 688px), (max-width: 1088px) and (max-height: 594px)",
  ).matches ?? false;
