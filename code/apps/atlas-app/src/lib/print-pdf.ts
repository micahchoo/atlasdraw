// SPDX-License-Identifier: AGPL-3.0-only
// Print PDF export (pdf-lib).
//
// What the PDF is: an IMAGE of the map on a page, not vector shapes. The
// image is the same composite the PNG export makes (basemap, data layers and
// drawings), rendered for the page at PRINT_DPI. Around it the page carries a
// title block, the basemap's own credit, what the pins say, a legend, a scale
// bar measured from the view, and a north arrow.
//
// It never reaches into MapLibre, the document or React state: it takes the
// view's size and ground resolution, the words to print, and a function that
// renders the map. The page is laid out first, and the map is then rendered at
// the pixel ratio of the frame it lands in.
//
// Attribution: the credit is the active basemap's `attribution` string,
// written on the page and into the PDF Info dictionary. It is never
// hard-coded: a Protomaps page credited to OpenMapTiles is wrong in both
// directions. There is no flag to hide it.

import {
  PDFDocument,
  PDFName,
  PDFString,
  StandardFonts,
  rgb,
  type PDFImage,
  type PDFPage,
  type RGB,
} from "pdf-lib";

import { colorToHex } from "@atlasdraw/common";

import type { UnitSystem } from "@atlasdraw/tools";

import { creditText, groundResolution, type MapView } from "./mapView";
import { scaleBar, type ScaleBar } from "./scaleBar";

import type { PinNote } from "./pinNotes";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type PageSize = "letter" | "a4" | "tabloid";
export type Orientation = "portrait" | "landscape";

export interface LayerLegendEntry {
  id: string;
  name: string;
  /** The swatch's CSS colour; null when no one colour stands for the entry. */
  color: string | null;
  /** The entry says what the size of a dot means; a screen can draw the dots. */
  dots?: {
    title: string;
    min: number;
    max: number;
    minRadius: number;
    maxRadius: number;
  };
}

/** The exported view: its CSS-pixel size and its ground resolution. */
export interface PrintView {
  /** CSS px. */
  width: number;
  /** CSS px. */
  height: number;
  /**
   * Ground metres per CSS px at the centre of the view
   * (`groundResolution` in lib/mapView.ts). Mercator scale changes with
   * latitude, so the bar is true at the centre of the map.
   */
  metersPerPixel: number;
}

export interface PageSpec {
  pageSize: PageSize;
  orientation: Orientation;
}

export interface PrintOptions extends PageSpec {
  title: string;
  /**
   * Renders the composited view — basemap, data layers AND Excalidraw
   * annotations — at a pixel ratio, as a `data:image/jpeg;base64,…` (or PNG)
   * URL: `exportCompositeDataURL` in lib/export.ts, the single definition of
   * what an export contains. A ratio, not pixels, because both renderers
   * (MapLibre and Excalidraw) take a ratio over the CSS-pixel view.
   */
  renderMap: (pixelRatio: number) => Promise<string>;
  view: PrintView;
  layers: LayerLegendEntry[];
  /** What the pins say: paper cannot be tapped (lib/pinNotes.ts). */
  notes?: readonly PinNote[];
  /** The active basemap's credit line. Omitted only for a blank basemap. */
  attribution?: string;
  /** The units of the scale bar. Default "metric". */
  units?: UnitSystem;
  /**
   * Screen rotation of the exported view: the direction geographic east ran
   * on screen, in degrees, y-down (`-map.getBearing()`, the angle the drawing
   * layer is turned by). Read at export time so it describes the same
   * viewport the image does. The sign is checked against a real Mercator
   * projection in hooks/cameraRotationRoundTrip.test.ts.
   *
   * Omitted or 0 prints the arrow pointing up — correct for a north-up export.
   */
  cameraRotationDeg?: number;
}

/**
 * The parts of a print that come from the view: the frame's size, the scale
 * bar's ground resolution, the north arrow's turn and the credit. Read from
 * the same MapView the image is rendered for, so the page cannot describe
 * another moment than the picture shows.
 */
export function printViewOf(
  view: MapView,
): Pick<PrintOptions, "view" | "cameraRotationDeg" | "attribution"> {
  return {
    view: {
      width: view.size.width,
      height: view.size.height,
      metersPerPixel: groundResolution(view),
    },
    cameraRotationDeg: -view.bearing,
    attribution: creditText(view.credits),
  };
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/**
 * Resolution of the map image on paper. 300 dpi is the usual print target;
 * the image is rendered for it, not upscaled to it.
 */
export const PRINT_DPI = 300;

/**
 * Page sizes in points (PDF user-space units). 1pt = 1/72 inch.
 * - A4: 210×297 mm  → 595.28×841.89 pt
 * - Letter: 8.5×11 in → 612×792 pt
 * - Tabloid: 11×17 in → 792×1224 pt
 */
const PAGE_SIZES_PORTRAIT: Record<PageSize, [number, number]> = {
  a4: [595.28, 841.89],
  letter: [612, 792],
  tabloid: [792, 1224],
};

/** Inset between the page edge and the content area. */
const MARGIN = 36; // 0.5 inch

/** Space the title, date and credit take at the top of the first page. */
const TITLE_BLOCK_H = 56;
/** Gap between the map and the band below it. */
const GAP = 10;

/** Width of the scale block at the right of the band below the map. */
const SCALE_BLOCK_W = 180;
/** The longest a scale bar may run. 100 pt is about 3.5 cm. */
const SCALE_BAR_MAX_PT = 100;
const SCALE_ROW_H = 16;

const LEGEND_HEADER_H = 16;
const LEGEND_ROW_H = 12;
/** A legend column, unless a name in it is longer. */
const LEGEND_COL_MIN_W = 150;
/** The swatch, and the space on either side of a name. */
const LEGEND_NAME_INSET = 21;
const LEGEND_SWATCH = 9;
const LEGEND_TEXT_SIZE = 9;
/** The legend may take at most this share of the first page's height. */
const LEGEND_MAX_SHARE = 0.3;

const NOTES_HEADER_H = 18;
const NOTE_LINE_H = 12;
const NOTE_TEXT_SIZE = 9;
/** The swatch, before the text of a note. */
const NOTE_INDENT = 14;
const NOTE_COL_GAP = 16;
/** Columns of notes are at least this wide: about 40 letters. */
const NOTE_COL_MIN_W = 200;
/** Beside the map, the notes take this share of the page's width. */
const NOTES_BESIDE_SHARE = 0.32;
/** The notes and the legend together leave the map the rest of the height. */
const UNDER_MAP_MAX_SHARE = 0.42;
/** Fewer lines than this under the map are better on a page of their own. */
const NOTES_MIN_LINES = 3;

const INK = rgb(0.13, 0.13, 0.13);
const MUTED = rgb(0.3, 0.3, 0.3);

/** One point of paper, in metres. */
const METERS_PER_POINT_OF_PAPER = 0.0254 / 72;

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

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

export function pageDimensions(
  size: PageSize,
  orientation: Orientation,
): { width: number; height: number } {
  const [w, h] = PAGE_SIZES_PORTRAIT[size];
  return orientation === "portrait"
    ? { width: w, height: h }
    : { width: h, height: w };
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where legend entries go on one page: a grid filled down each column first. */
interface LegendGrid {
  /** Top-left of the first row, PDF y-up. */
  x: number;
  top: number;
  cols: number;
  colW: number;
  rows: number;
}

/** Where notes go on one page: columns of text lines, filled one by one. */
interface NotesArea {
  /** Top-left of the header, PDF y-up. */
  x: number;
  top: number;
  cols: number;
  colW: number;
  /** Text lines in each column, under the header. */
  lines: number;
}

interface PrintLayout {
  page: { width: number; height: number };
  /** Where the map image is drawn, in points. */
  frame: Rect;
  /** The scale block, right of the legend in the band below the map. */
  scaleBlock: Rect;
  /** Legend on the map page; `count` entries fit in it. */
  legend: LegendGrid & { count: number };
  /** Legend grid on each continuation page. */
  continuation: LegendGrid;
  /** Number of continuation pages the legend needs. */
  continuationPages: number;
  /** The notes on the map page; null when none go there. */
  notes: NotesArea | null;
  /** The notes on each page of their own. */
  notesPage: NotesArea;
}

/** One line of a note, wrapped to its column. */
interface NoteLine {
  text: string;
  bold?: boolean;
  muted?: boolean;
  /** The pin's colour, on the first line of its note. */
  swatch?: string;
}

/** A note as lines, for a column of this width. */
type NoteWrapper = (colW: number) => NoteLine[][];

/** Columns of notes across the page, of this width or as wide as they fit. */
function noteColumns(
  contentW: number,
  colW?: number,
): { cols: number; colW: number } {
  const cols = Math.max(
    1,
    Math.floor(
      (contentW + NOTE_COL_GAP) / ((colW ?? NOTE_COL_MIN_W) + NOTE_COL_GAP) +
        // Three thirds of a page are three columns.
        1e-6,
    ),
  );
  return {
    cols,
    colW: colW ?? (contentW - NOTE_COL_GAP * (cols - 1)) / cols,
  };
}

/**
 * Put notes into columns of `lines` lines, with an empty line between two. A
 * note that fits in one column is not cut; a longer one is, but never after
 * its first line. `rest` is what did not fit.
 */
function flowNotes(
  notes: readonly NoteLine[][],
  { cols, lines }: Pick<NotesArea, "cols" | "lines">,
): { columns: NoteLine[][]; rest: NoteLine[][] } {
  const columns: NoteLine[][] = [[]];
  const rest = [...notes];
  while (rest.length > 0) {
    const column = columns[columns.length - 1];
    const gap = column.length > 0 ? 1 : 0;
    const room = lines - column.length - gap;
    const [note] = rest;
    const cut =
      note.length <= room
        ? note.length
        : note.length > lines && room >= 2
        ? room
        : 0;
    if (cut > 0) {
      column.push(...(gap ? [{ text: "" }] : []), ...note.slice(0, cut));
      rest.shift();
      if (cut < note.length) {
        rest.unshift(note.slice(cut));
      }
    } else if (columns.length < cols) {
      columns.push([]);
    } else {
      break;
    }
  }
  return { columns, rest };
}

/**
 * The page layout. The band under the map grows with the legend's rows, the
 * notes go under the map or beside it, and the map takes what is left.
 */
function printLayout(
  spec: PageSpec,
  view: Pick<PrintView, "width" | "height">,
  legendSize: { count: number; nameW: number },
  wrapNotes: NoteWrapper,
): PrintLayout {
  const page = pageDimensions(spec.pageSize, spec.orientation);
  const contentW = page.width - MARGIN * 2;
  const contentH = page.height - MARGIN * 2;

  const legendW = contentW - SCALE_BLOCK_W - GAP;
  // A column is as wide as the longest name, so no name is cut without need.
  const colW = Math.min(
    legendW,
    Math.max(LEGEND_COL_MIN_W, legendSize.nameW + LEGEND_NAME_INSET),
  );
  const cols = Math.max(1, Math.floor(legendW / colW));
  const maxRows = Math.max(
    1,
    Math.floor((contentH * LEGEND_MAX_SHARE - LEGEND_HEADER_H) / LEGEND_ROW_H),
  );
  const firstCapacity = cols * maxRows;
  const count = Math.min(legendSize.count, firstCapacity);
  const rows = count === 0 ? 0 : Math.min(maxRows, Math.ceil(count / cols));
  const legendH = count === 0 ? 0 : LEGEND_HEADER_H + rows * LEGEND_ROW_H;
  const scaleH = SCALE_ROW_H * 2;
  const bandH = Math.max(legendH, scaleH);

  const areaTop = page.height - MARGIN - TITLE_BLOCK_H;
  const areaBottom = MARGIN + bandH + GAP;
  const areaH = Math.max(40, areaTop - areaBottom);
  /** The map's size in a box of this size. */
  const fitMap = (width: number, height: number) => {
    const fit = Math.min(width / view.width, height / view.height);
    return { width: view.width * fit, height: view.height * fit };
  };
  const placed = placeNotes();
  const frame: Rect = placed?.frame ?? {
    ...centred(fitMap(contentW, areaH), contentW),
    y: areaBottom + (areaH - fitMap(contentW, areaH).height) / 2,
  };

  const contCols = Math.max(1, Math.floor(contentW / colW));
  const contRows = Math.max(
    1,
    Math.floor((contentH - LEGEND_HEADER_H) / LEGEND_ROW_H),
  );
  const rest = legendSize.count - count;

  return {
    page,
    frame,
    scaleBlock: {
      x: page.width - MARGIN - SCALE_BLOCK_W,
      y: MARGIN,
      width: SCALE_BLOCK_W,
      height: bandH,
    },
    legend: {
      x: MARGIN,
      top: MARGIN + bandH - LEGEND_HEADER_H,
      cols,
      colW,
      rows,
      count,
    },
    continuation: {
      x: MARGIN,
      top: page.height - MARGIN - LEGEND_HEADER_H,
      cols: contCols,
      colW,
      rows: contRows,
    },
    continuationPages: rest > 0 ? Math.ceil(rest / (contCols * contRows)) : 0,
    notes: placed?.notes ?? null,
    notesPage: {
      // The width of the first page's columns, so a note goes on unchanged.
      ...noteColumns(contentW, placed?.notes.colW),
      x: MARGIN,
      top: page.height - MARGIN,
      lines: Math.floor((contentH - NOTES_HEADER_H) / NOTE_LINE_H),
    },
  };

  /** A map of this size at the top of the area, centred in `width`. */
  function centred(
    size: { width: number; height: number },
    width: number,
  ): Rect {
    return {
      ...size,
      x: MARGIN + (width - size.width) / 2,
      y: areaTop - size.height,
    };
  }

  /**
   * The notes under the map, or beside it: the place that holds all of them,
   * and of two such places the one that leaves the larger map. Null when no
   * pin says anything.
   */
  function placeNotes(): { frame: Rect; notes: NotesArea } | null {
    const places: { frame: Rect; notes: NotesArea; all: boolean }[] = [];

    const under = noteColumns(contentW);
    const lines = wrapNotes(under.colW);
    if (lines.length === 0) {
      return null;
    }
    // A wide view leaves height that the map cannot use: take all of that.
    const spare = areaH - fitMap(contentW, areaH).height;
    const most = Math.floor(
      (Math.max(spare, contentH * UNDER_MAP_MAX_SHARE - bandH) -
        NOTES_HEADER_H -
        GAP) /
        NOTE_LINE_H,
    );
    // The fewest lines that hold all the notes keep the columns even.
    let need = 1;
    while (
      need < most &&
      flowNotes(lines, { cols: under.cols, lines: need }).rest.length > 0
    ) {
      need++;
    }
    if (need <= most && (need < most || most >= NOTES_MIN_LINES)) {
      const height = NOTES_HEADER_H + need * NOTE_LINE_H + GAP;
      const map = centred(fitMap(contentW, areaH - height), contentW);
      places.push({
        frame: map,
        notes: { ...under, x: MARGIN, top: map.y - GAP, lines: need },
        all:
          flowNotes(lines, { cols: under.cols, lines: need }).rest.length === 0,
      });
    }

    const besideW = contentW * NOTES_BESIDE_SHARE;
    const mapW = contentW - besideW - NOTE_COL_GAP;
    const beside: NotesArea = {
      x: MARGIN + mapW + NOTE_COL_GAP,
      top: areaTop,
      cols: 1,
      colW: besideW,
      lines: Math.floor((areaH - NOTES_HEADER_H) / NOTE_LINE_H),
    };
    places.push({
      frame: centred(fitMap(mapW, areaH), mapW),
      notes: beside,
      all: flowNotes(wrapNotes(besideW), beside).rest.length === 0,
    });

    return places.reduce((best, p) =>
      p.all !== best.all
        ? p.all
          ? p
          : best
        : p.frame.width > best.frame.width
        ? p
        : best,
    );
  }
}

// ---------------------------------------------------------------------------
// Scale
// ---------------------------------------------------------------------------

/**
 * The representative fraction ("1:39,400") of a page where one point is
 * `metersPerPoint` of ground, to three significant figures. True only when
 * the page is printed at 100%, which is why the page says so.
 */
export function scaleRatioLabel(metersPerPoint: number): string {
  const denominator = Number(
    (metersPerPoint / METERS_PER_POINT_OF_PAPER).toPrecision(3),
  );
  return `1:${denominator.toLocaleString("en-US")}`;
}

// ---------------------------------------------------------------------------
// Drawing helpers
// ---------------------------------------------------------------------------

/** A CSS colour as pdf-lib rgb(), without its alpha. Mid-grey when unreadable. */
function pageColor(color: string): ReturnType<typeof rgb> {
  const hex = colorToHex(color);
  if (!hex) {
    return rgb(0.5, 0.5, 0.5);
  }
  const channel = (at: number) => parseInt(hex.slice(at, at + 2), 16) / 255;
  return rgb(channel(1), channel(3), channel(5));
}

/**
 * Writes text in one weight. Helvetica, the standard font, holds the letters
 * of Western Europe only, and a font for every script would be megabytes. A
 * line with any other letter ("京都", "Łódź") is drawn by the browser, which has
 * the fonts, and goes on the page as a picture at PRINT_DPI. Without a canvas
 * to draw on, such a letter prints as "?" rather than lose the whole export.
 */
interface Pen {
  width(text: string, size: number): number;
  draw(
    page: PDFPage,
    text: string,
    at: { x: number; y: number; size: number; color?: RGB },
  ): Promise<void>;
}

async function createPen(pdfDoc: PDFDocument, bold: boolean): Promise<Pen> {
  const font = await pdfDoc.embedFont(
    bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica,
  );
  const letters = new Set(font.getCharacterSet());
  const has = (ch: string) => letters.has(ch.codePointAt(0) ?? 0);
  const css = (px: number) =>
    `${bold ? "bold " : ""}${px}px Helvetica, Arial, sans-serif`;
  const canvas = (width: number, height: number) =>
    typeof OffscreenCanvas === "undefined"
      ? null
      : new OffscreenCanvas(width, height).getContext("2d");
  const ruler = canvas(1, 1);
  const isPicture = (text: string) =>
    ruler !== null && !Array.from(text).every(has);
  const printable = (text: string) =>
    Array.from(text, (ch) => (has(ch) ? ch : "?")).join("");

  const width = (text: string, size: number): number => {
    if (ruler && isPicture(text)) {
      ruler.font = css(size);
      return ruler.measureText(text).width;
    }
    return font.widthOfTextAtSize(printable(text), size);
  };
  return {
    width,
    async draw(page, text, { x, y, size, color = INK }) {
      if (!isPicture(text)) {
        page.drawText(printable(text), { x, y, size, font, color });
        return;
      }
      const dots = PRINT_DPI / 72;
      // Room for a letter's tail and for marks above it.
      const box = { width: width(text, size) + 2, height: size * 1.8 };
      const base = size * 1.3;
      const ink = canvas(
        Math.ceil(box.width * dots),
        Math.ceil(box.height * dots),
      )!;
      ink.scale(dots, dots);
      ink.font = css(size);
      ink.fillStyle = `rgb(${[color.red, color.green, color.blue]
        .map((c) => Math.round(c * 255))
        .join(",")})`;
      ink.fillText(text, 0, base);
      const png = await ink.canvas.convertToBlob({ type: "image/png" });
      page.drawImage(await pdfDoc.embedPng(await png.arrayBuffer()), {
        ...box,
        x,
        y: y - (box.height - base),
      });
    },
  };
}

/** The longest start of `text` that `fits`, at least `min` characters. */
function longestStart(
  text: string,
  min: number,
  fits: (start: string) => boolean,
): string {
  const chars = Array.from(text);
  let lo = min;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(chars.slice(0, mid).join(""))) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return chars.slice(0, lo).join("");
}

/** Shorten `text` to `maxWidth` at `size`, ending in "…" when cut. */
function fitText(
  pen: Pen,
  text: string,
  size: number,
  maxWidth: number,
): string {
  if (pen.width(text, size) <= maxWidth) {
    return text;
  }
  const cut = (start: string) => `${start.trimEnd()}…`;
  return cut(
    longestStart(text, 0, (start) => pen.width(cut(start), size) <= maxWidth),
  );
}

/**
 * Break `text` into lines of at most `maxWidth`: at the user's own line
 * breaks, then between words, and inside a word that is longer than a line (a
 * web address, a script without spaces).
 */
function wrapText(
  pen: Pen,
  text: string,
  size: number,
  maxWidth: number,
): string[] {
  const fits = (line: string) => pen.width(line, size) <= maxWidth;
  const lines: string[] = [];
  for (const paragraph of text.trim().split(/\r?\n/)) {
    let line = "";
    for (let word of paragraph.trim().split(/\s+/)) {
      const longer = line ? `${line} ${word}` : word;
      if (fits(longer)) {
        line = longer;
        continue;
      }
      if (line) {
        lines.push(line);
      }
      while (!fits(word)) {
        const start = longestStart(word, 1, fits);
        if (start === word) {
          break;
        }
        lines.push(start);
        word = word.slice(start.length);
      }
      line = word;
    }
    lines.push(line);
  }
  return lines;
}

/** What each pin says, as lines: its title, its note, its link. */
function noteLines(
  notes: readonly PinNote[],
  pen: Pen,
  bold: Pen,
): NoteWrapper {
  return (colW) => {
    const wrap = (p: Pen, text: string) =>
      wrapText(p, text, NOTE_TEXT_SIZE, colW - NOTE_INDENT);
    return notes.map(({ title, note, link, color }) => [
      ...wrap(bold, title).map((text, i) => ({
        text,
        bold: true,
        ...(i === 0 ? { swatch: color } : {}),
      })),
      ...(note ? wrap(pen, note).map((text) => ({ text })) : []),
      ...(link ? wrap(pen, link).map((text) => ({ text, muted: true })) : []),
    ]);
  };
}

/**
 * Decode a `data:image/…;base64,…` URL. Throws on anything else: a PDF
 * without its map is a failed export, not a smaller success.
 */
function dataUrlToBytes(dataUrl: string): Uint8Array {
  const idx = dataUrl.indexOf("base64,");
  if (idx === -1 || idx + "base64,".length === dataUrl.length) {
    throw new Error("print-pdf: the map image is empty");
  }
  const bin = atob(dataUrl.slice(idx + "base64,".length));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function embedMapImage(
  pdfDoc: PDFDocument,
  dataUrl: string,
): Promise<PDFImage> {
  const bytes = dataUrlToBytes(dataUrl);
  return dataUrl.startsWith("data:image/png")
    ? pdfDoc.embedPng(bytes)
    : pdfDoc.embedJpg(bytes);
}

/** A point in PDF user space (y-up, origin bottom-left). */
export interface PagePoint {
  x: number;
  y: number;
}

/** Where the parts of the north arrow land once the camera rotation is applied. */
export interface NorthArrowGeometry {
  /** Base of the shaft — the end opposite the arrowhead. */
  tail: PagePoint;
  /** Point of the arrowhead; the direction north runs on the page. */
  tip: PagePoint;
  /** The two arrowhead diagonals, each running back from the tip. */
  barbs: [PagePoint, PagePoint];
  /** Anchor for the "N" glyph, just past the tip. */
  label: PagePoint;
}

/** Overall height of the arrow in points, tail to tip. */
const NORTH_ARROW_SIZE = 18;

/**
 * Where a north arrow's points land for a given camera rotation.
 *
 * Split out from the drawing so the geometry — the part that can be silently,
 * plausibly wrong by a sign — is testable without a `PDFPage`.
 *
 * The arrow turns with the camera, because the exported raster already shows
 * a turned map: north on the page is wherever the camera left it, not up. An
 * arrow that always points up is wrong on every rotated export, about the one
 * thing a north arrow is for.
 *
 * **The sign, derived rather than guessed.** Let `r` be the screen rotation of
 * geographic east, y-down — what `cameraRotationDeg` carries. East on screen is `(cos r, sin r)`, so north,
 * east turned a quarter-turn in that same y-down frame, is `(sin r, -cos r)`;
 * at `r = 0` that is `(0, -1)`, straight up the screen, as it should be. The
 * raster lands on the page unflipped, so converting y-down to PDF's y-up makes
 * north on the page `(sin r, cos r)`. The rotation below is y-up
 * counter-clockwise by `theta`, which sends page-up `(0, 1)` to
 * `(-sin θ, cos θ)`. Matching the two gives `θ = -r`, hence the negation.
 *
 * @param cx - Arrow centre, page x.
 * @param cy - Arrow centre, page y.
 * @param cameraRotationDeg - Screen rotation of geographic east, degrees, y-down.
 */
export function northArrowGeometry(
  cx: number,
  cy: number,
  cameraRotationDeg = 0,
): NorthArrowGeometry {
  const half = NORTH_ARROW_SIZE / 2;
  const theta = (-cameraRotationDeg * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  /** Offset from the arrow's centre, turned into page coordinates. */
  const at = (dx: number, dy: number): PagePoint => ({
    x: cx + dx * cos - dy * sin,
    y: cy + dx * sin + dy * cos,
  });
  return {
    tail: at(0, -half),
    tip: at(0, half),
    barbs: [at(-4, half - 5), at(4, half - 5)],
    label: at(0, half + 4),
  };
}

/**
 * Compose a north arrow as a tiny three-line path. pdf-lib's `drawSvgPath`
 * applies a single-stroke render so we keep this minimal: a vertical arrow
 * with crossbar and an "N" label drawn separately.
 *
 * The "N" rides to the rotated tip but stays upright: a turned glyph is harder
 * to read and the arrow already carries the direction.
 */
async function drawNorthArrow(
  page: PDFPage,
  pen: Pen,
  cx: number,
  cy: number,
  cameraRotationDeg = 0,
): Promise<void> {
  const { tail, tip, barbs, label } = northArrowGeometry(
    cx,
    cy,
    cameraRotationDeg,
  );
  const stroke = { thickness: 1.2, color: rgb(0.13, 0.13, 0.13) };
  // Shaft + arrowhead via two diagonals.
  page.drawLine({ start: tail, end: tip, ...stroke });
  page.drawLine({ start: tip, end: barbs[0], ...stroke });
  page.drawLine({ start: tip, end: barbs[1], ...stroke });
  await pen.draw(page, "N", { x: label.x - 3, y: label.y, size: 9 });
}

/** Draw one scale bar, two segments filled and hollow, with its label at the end. */
async function drawScaleBar(
  page: PDFPage,
  pen: Pen,
  x: number,
  y: number,
  bar: ScaleBar,
): Promise<void> {
  const h = 4;
  const half = bar.length / 2;
  page.drawRectangle({ x, y, width: half, height: h, color: INK });
  page.drawRectangle({
    x: x + half,
    y,
    width: half,
    height: h,
    borderColor: INK,
    borderWidth: 0.75,
  });
  await pen.draw(page, bar.label, {
    x: x + bar.length + 4,
    y: y - 1,
    size: 7,
    color: MUTED,
  });
}

/** The scale bar and the 1:n fraction, top-down in the scale block. */
async function drawScaleBlock(
  page: PDFPage,
  pen: Pen,
  layout: PrintLayout,
  view: PrintView,
  units: UnitSystem,
): Promise<void> {
  const metersPerPoint =
    (view.metersPerPixel * view.width) / layout.frame.width;
  if (!(metersPerPoint > 0) || !Number.isFinite(metersPerPoint)) {
    return;
  }
  const { x, y, height } = layout.scaleBlock;
  let row = y + height - SCALE_ROW_H + 6;
  await drawScaleBar(
    page,
    pen,
    x,
    row,
    scaleBar(metersPerPoint, SCALE_BAR_MAX_PT, units),
  );
  row -= SCALE_ROW_H;
  await pen.draw(
    page,
    `${scaleRatioLabel(metersPerPoint)} at 100% print size`,
    { x, y: row, size: 7, color: MUTED },
  );
}

function drawSwatch(page: PDFPage, x: number, y: number, color: string): void {
  page.drawRectangle({
    x,
    y: y - 1,
    width: LEGEND_SWATCH,
    height: LEGEND_SWATCH,
    color: pageColor(color),
    borderColor: MUTED,
    borderWidth: 0.5,
  });
}

/** Draw `entries` into `grid`, filling each column top to bottom. */
async function drawLegendGrid(
  page: PDFPage,
  pen: Pen,
  grid: LegendGrid,
  entries: readonly LayerLegendEntry[],
): Promise<void> {
  const size = LEGEND_TEXT_SIZE;
  for (const [i, entry] of entries.entries()) {
    const col = Math.floor(i / grid.rows);
    const row = i % grid.rows;
    const x = grid.x + col * grid.colW;
    const y = grid.top - (row + 1) * LEGEND_ROW_H;
    if (entry.color) {
      drawSwatch(page, x, y, entry.color);
    }
    await pen.draw(
      page,
      fitText(pen, entry.name, size, grid.colW - LEGEND_NAME_INSET),
      { x: x + LEGEND_SWATCH + 5, y, size },
    );
  }
}

/** Draw the header and as many notes as the area holds; give back the rest. */
async function drawNotes(
  page: PDFPage,
  pens: { pen: Pen; bold: Pen },
  area: NotesArea,
  notes: readonly NoteLine[][],
  header: (more: boolean) => string,
): Promise<NoteLine[][]> {
  const { columns, rest } = flowNotes(notes, area);
  const top = area.top - NOTES_HEADER_H;
  await pens.bold.draw(page, header(rest.length > 0), {
    x: area.x,
    y: top + 8,
    size: 10,
  });
  for (const [c, column] of columns.entries()) {
    const x = area.x + c * (area.colW + NOTE_COL_GAP);
    for (const [i, line] of column.entries()) {
      const y = top - i * NOTE_LINE_H - NOTE_TEXT_SIZE;
      if (line.swatch) {
        drawSwatch(page, x, y, line.swatch);
      }
      if (line.text) {
        await (line.bold ? pens.bold : pens.pen).draw(page, line.text, {
          x: x + NOTE_INDENT,
          y,
          size: NOTE_TEXT_SIZE,
          color: line.muted ? MUTED : INK,
        });
      }
    }
  }
  return rest;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Render the page: title block, map image, north arrow, notes, legend,
 * scale. A legend too long for the band under the map, and notes too long for
 * their place, continue on further pages of the same size; nothing is dropped.
 */
export async function exportPDF(opts: PrintOptions): Promise<Blob> {
  const pdfDoc = await PDFDocument.create();
  const pen = await createPen(pdfDoc, false);
  const bold = await createPen(pdfDoc, true);
  const wrapNotes = noteLines(opts.notes ?? [], pen, bold);
  const layout = printLayout(
    opts,
    opts.view,
    {
      count: opts.layers.length,
      nameW: opts.layers.reduce(
        (w, { name }) => Math.max(w, pen.width(name, LEGEND_TEXT_SIZE)),
        0,
      ),
    },
    wrapNotes,
  );
  const { width, height } = layout.page;
  const mapImage = await embedMapImage(
    pdfDoc,
    await opts.renderMap(
      ((layout.frame.width / 72) * PRINT_DPI) / opts.view.width,
    ),
  );
  const attribution = opts.attribution?.trim() ?? "";
  const title = opts.title || "Untitled map";

  pdfDoc.setTitle(title);
  pdfDoc.setProducer("atlasdraw print-pdf");
  pdfDoc.setCreator("atlasdraw");
  if (attribution) {
    pdfDoc.setSubject(attribution);
    // setSubject writes UTF-16 hex once the "©" is in the string, so the
    // credit's ASCII words are not a plain byte substring of the file. Keywords
    // is written as a literal string so a byte scan still finds them.
    // `getInfoDict` is `private` in pdf-lib's d.ts; there is no public method
    // that writes a literal string.
    const info = (
      pdfDoc as unknown as {
        getInfoDict(): {
          set: (
            k: typeof PDFName.prototype,
            v: typeof PDFString.prototype,
          ) => void;
        };
      }
    ).getInfoDict();
    info.set(
      PDFName.of("Keywords"),
      PDFString.of(attribution.replace(/[^\x20-\x7e]/g, "").trim()),
    );
  }

  const page = pdfDoc.addPage([width, height]);

  // ----- Title block -----------------------------------------------------
  const titleY = height - MARGIN - 16;
  const contentW = width - MARGIN * 2;
  await bold.draw(page, fitText(bold, title, 18, contentW), {
    x: MARGIN,
    y: titleY,
    size: 18,
  });
  await pen.draw(page, new Date().toISOString().slice(0, 10), {
    x: MARGIN,
    y: titleY - 16,
    size: 9,
    color: MUTED,
  });
  if (attribution) {
    await pen.draw(page, fitText(pen, attribution, 7, contentW), {
      x: MARGIN,
      y: titleY - 30,
      size: 7,
      color: MUTED,
    });
  }

  // ----- Map image -------------------------------------------------------
  page.drawImage(mapImage, layout.frame);

  // ----- North arrow (top-right corner of the map) -----------------------
  const arrowX = layout.frame.x + layout.frame.width - 16;
  const arrowY = layout.frame.y + layout.frame.height - 20;
  page.drawCircle({
    x: arrowX,
    y: arrowY + 2,
    size: 15,
    color: rgb(1, 1, 1),
    opacity: 0.85,
  });
  await drawNorthArrow(page, pen, arrowX, arrowY, opts.cameraRotationDeg ?? 0);

  // ----- Legend ----------------------------------------------------------
  const { legend, continuation } = layout;
  const legendHeader = (on: PDFPage, grid: LegendGrid, text: string) =>
    bold.draw(on, text, { x: grid.x, y: grid.top + 4, size: 10 });
  if (legend.count > 0) {
    await legendHeader(
      page,
      legend,
      layout.continuationPages > 0 ? "Legend (continues on page 2)" : "Legend",
    );
    await drawLegendGrid(page, pen, legend, opts.layers.slice(0, legend.count));
  }
  const perPage = continuation.cols * continuation.rows;
  for (let p = 0; p < layout.continuationPages; p++) {
    const more = pdfDoc.addPage([width, height]);
    const start = legend.count + p * perPage;
    await legendHeader(more, continuation, "Legend (continued)");
    await drawLegendGrid(
      more,
      pen,
      continuation,
      opts.layers.slice(start, start + perPage),
    );
  }

  // ----- Notes, after the legend's pages ---------------------------------
  const pens = { pen, bold };
  let left = wrapNotes(layout.notesPage.colW);
  if (layout.notes) {
    left = await drawNotes(page, pens, layout.notes, left, (more) =>
      more ? `Notes (continue on page ${pdfDoc.getPageCount() + 1})` : "Notes",
    );
  }
  while (left.length > 0) {
    left = await drawNotes(
      pdfDoc.addPage([width, height]),
      pens,
      layout.notesPage,
      left,
      () => (layout.notes ? "Notes (continued)" : "Notes"),
    );
  }

  // ----- Scale -----------------------------------------------------------
  await drawScaleBlock(page, pen, layout, opts.view, opts.units ?? "metric");

  // useObjectStreams: false — keep the Info dictionary out of a compressed
  // object stream, so its literal strings stay readable in the file bytes.
  const bytes = await pdfDoc.save({ useObjectStreams: false });
  const ab = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  return new Blob([ab], { type: "application/pdf" });
}
