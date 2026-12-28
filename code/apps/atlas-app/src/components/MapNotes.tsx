// SPDX-License-Identifier: AGPL-3.0-only
//
// MapNotes — what the person must know about the map on the screen, as long
// as it is true: a part of it is missing. The editor, the viewer and the
// embed show it.

import styles from "../styles/MapNotes.module.css";

/** For the time that useBasemapStyle draws the bundled map in its place. */
export const NO_STREETS =
  "The street map did not load, so this map has no streets. Trying again.";

/**
 * For a basemap whose style file did not come. The browser keeps that failure
 * until the page loads again, so the page cannot try again by itself.
 */
export const NO_MAP =
  "The map did not load. Check your connection, then reload the page.";

export function MapNotes({ notes }: { notes: readonly (string | null)[] }) {
  return (
    // Always in the page: a screen reader often does not read a live region
    // that is added together with its text.
    <div className={styles.notes} role="status">
      {notes.map(
        (note) =>
          note && (
            <p key={note} className={styles.note}>
              {note}
            </p>
          ),
      )}
    </div>
  );
}
