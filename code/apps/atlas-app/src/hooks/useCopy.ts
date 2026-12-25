// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from "react";

/** Copy text, and say for a moment that it is copied. */
export function useCopy(): [boolean, (text: string) => Promise<boolean>] {
  const [copied, setCopied] = useState(false);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
      return true;
    } catch {
      // The browser refused: the caller shows the text, to copy by hand.
      return false;
    }
  };
  return [copied, copy];
}
