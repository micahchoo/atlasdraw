// SPDX-License-Identifier: AGPL-3.0-only
//
// What the Export dialog says and asks about a printed page before there is
// one. Its own module: print-pdf.ts carries pdf-lib, which must stay out of
// the dialog's chunk, so a PNG does not wait for the PDF writer.

export const PAGE_SIZES = ["letter", "a4", "tabloid"] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

/**
 * Resolution of the map image on paper. 300 dpi is the usual print target;
 * the image is rendered for it, not upscaled to it.
 */
export const PRINT_DPI = 300;

/** The regions that print on Letter (Unicode CLDR, paper size "US-Letter"). */
const LETTER_REGIONS = new Set(
  "BZ CA CL CO CR GT MX NI PA PH PR SV US VE".split(" "),
);

/** The paper of the reader's region: Letter where it is sold, else A4. */
export function defaultPageSize(
  locale: string = typeof navigator === "undefined" ? "en" : navigator.language,
): PageSize {
  try {
    const { region } = new Intl.Locale(locale);
    return region && LETTER_REGIONS.has(region) ? "letter" : "a4";
  } catch {
    return "a4";
  }
}
