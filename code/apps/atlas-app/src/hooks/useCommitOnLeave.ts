// SPDX-License-Identifier: AGPL-3.0-only
//
// Words that are typed but not saved yet live only in their form. When the
// page is hidden or left, `commit` puts them on the map, so the save on
// leave (usePersistenceWiring.ts) has them.

import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";

/**
 * Call `commit` when the page is hidden or left, before the save on leave.
 * A close or a reload calls it twice, so a second call must change nothing.
 */
export function useCommitOnLeave(commit: () => void): void {
  const latest = useRef(commit);
  latest.current = commit;

  useEffect(() => {
    // The drawing reports a step to the history when React commits, and the
    // save asks the history in this same event: do not wait for the commit.
    const run = () => flushSync(() => latest.current());
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        run();
      }
    };
    // On the window, in the capture phase: before the save's own listeners,
    // whichever was added first.
    window.addEventListener("pagehide", run, true);
    window.addEventListener("visibilitychange", onVisibility, true);
    return () => {
      window.removeEventListener("pagehide", run, true);
      window.removeEventListener("visibilitychange", onVisibility, true);
    };
  }, []);
}
