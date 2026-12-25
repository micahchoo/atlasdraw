// SPDX-License-Identifier: AGPL-3.0-only
//
// pinNotes — what the pins say, for paper. On a screen a tap on a pin shows
// its note; a page has to print it. The PDF (print-pdf.ts) and the printed
// link (components/PrintPage.tsx) list the same notes.

import type { ExcalidrawElement } from "@atlasdraw/element/types";

import { isPin, pinName, readPinDetails } from "../state/pinDetails";

export interface PinNote {
  /** The pin's element id. */
  id: string;
  title: string;
  note?: string;
  link?: string;
  /** The dot's colour on the map, so a reader finds the pin. */
  color: string;
}

/**
 * The pins of `shown` with a title, a note or a link, in the order they were
 * placed. None when no pin says more than its title: the map has the titles.
 */
export function pinNotes(shown: readonly ExcalidrawElement[]): PinNote[] {
  const notes = shown.filter(isPin).flatMap((el): PinNote[] => {
    const { title, description, link } = readPinDetails(el.customData);
    return title || description || link
      ? [
          {
            id: el.id,
            title: pinName(el.customData),
            note: description,
            link,
            color:
              el.backgroundColor === "transparent"
                ? el.strokeColor
                : el.backgroundColor,
          },
        ]
      : [];
  });
  return notes.some((n) => n.note || n.link) ? notes : [];
}
