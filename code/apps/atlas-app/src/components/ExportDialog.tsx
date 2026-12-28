/**
 * ExportDialog — unified export surface for all formats.
 *
 * One dialog for every export format. Format selector cards at top,
 * format-specific settings below, export button in footer.
 *
 * The PDF pane owns the full PDF export (page size / orientation / title →
 * lib/print-pdf). Do not chain a second modal for it: one dialog asks for
 * each setting once.
 *
 * Design: drafting-room output panel — all formats visible at once, settings
 * appear for the selected format, single export action.
 *
 * Wording rule: say what the file contains. Every row here is a setting that
 * changes the file, or a plain statement of what the file is — never a label
 * the file contradicts ("vector" over a JPEG) or a row that cannot change.
 */

import { useEffect, useRef, useState } from "react";

import { PNG_PIXEL_RATIOS, type PngPixelRatio } from "../lib/export";
import { PRINT_DPI, type PageSize } from "../lib/printSettings";
import {
  MapIcon,
  PageIcon,
  PictureIcon,
  ShapesIcon,
  type IconProps,
} from "../lib/icons";
import pdfWriterUrl from "../lib/print-pdf.ts?url";
import { safeFileName } from "../lib/safeFileName";

import type { PinNote } from "../lib/pinNotes";
// Types only: its code (pdf-lib) loads when a PDF is made.
import type { LayerLegendEntry, Orientation } from "../lib/print-pdf";

import { useDocument } from "../state/document";
import { loadPrintPaper, savePrintPaper } from "../state/printPaper";

import styles from "../styles/ExportDialog.module.css";

import { Button } from "./Button";
import { Modal } from "./Modal";

import { exportSize, type MapView } from "../lib/mapView";

import type { ComponentType } from "react";
import type { UnitSystem } from "@atlasdraw/tools";
import type { GeoJsonExportOptions } from "../lib/dataLayerExport";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ExportFormat = "png" | "pdf" | "geojson" | "atlasdraw";

interface FormatDef {
  id: ExportFormat;
  label: string;
  Icon: ComponentType<IconProps>;
  hint: string;
}

const FORMATS: FormatDef[] = [
  {
    id: "png",
    label: "PNG",
    Icon: PictureIcon,
    hint: "Image of the map and drawings",
  },
  {
    id: "pdf",
    label: "PDF",
    Icon: PageIcon,
    hint: "Page to print: the map, its notes and a legend",
  },
  {
    id: "geojson",
    label: "GeoJSON",
    Icon: ShapesIcon,
    hint: "Your shapes and data, for other map programs",
  },
  {
    id: "atlasdraw",
    label: ".atlasdraw",
    Icon: MapIcon,
    hint: "The whole map, to open here again",
  },
];

const PAGE_SIZE_OPTIONS: { value: PageSize; label: string }[] = [
  { value: "letter", label: "Letter (8.5×11 in)" },
  { value: "a4", label: "A4 (210×297 mm)" },
  { value: "tabloid", label: "Tabloid (11×17 in)" },
];

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface ExportDialogProps {
  onCloseRequest: () => void;
  /** Export a PNG of the view at `pixelRatio` output px per CSS px. */
  onExportPNG: (pixelRatio: PngPixelRatio) => void;
  onExportGeoJSON: (opts: GeoJsonExportOptions) => void;
  onExportAtlasdraw: () => void;
  /**
   * The live map as one value (lib/mapView#captureView), or null when the
   * map is not ready. Sizes the PNG choices. The PDF captures it again at
   * export time, so the image, the scale bar, the north arrow and the credit
   * all describe the viewport of that moment.
   */
  captureView: () => MapView | null;
  /**
   * The composited view (map + drawings) for `view`, rendered at
   * `pixelRatio` and encoded as a `data:image/jpeg;base64,...` URL.
   */
  renderImage: (view: MapView, pixelRatio: number) => Promise<string>;
  /**
   * Document layers projected to legend shape, evaluated at export time so
   * the legend and the image answer the same viewport. A snapshot
   * taken when the dialog opened could disagree with the image if the camera
   * was still animating.
   */
  getLegendEntries: () => LayerLegendEntry[];
  /** What the pins in the view say, read at export time like the legend. */
  getPinNotes: () => PinNote[];
  /** The units of the PDF's scale bar: the ones the editor shows. */
  units: UnitSystem;
  /** Preselected format card (Print opens it at "pdf"). */
  initialFormat?: ExportFormat;
}

// ---------------------------------------------------------------------------

export function ExportDialog({
  onCloseRequest,
  onExportPNG,
  onExportGeoJSON,
  onExportAtlasdraw,
  captureView,
  renderImage,
  getLegendEntries,
  getPinNotes,
  units,
  initialFormat = "png",
}: ExportDialogProps) {
  const [format, setFormat] = useState<ExportFormat>(initialFormat);

  // Read once on open: the dialog is modal, so the view cannot change under it.
  const [view] = useState(captureView);
  const [pixelRatio, setPixelRatio] = useState<PngPixelRatio>(2);

  // PDF pane state. The paper starts as that of the last PDF.
  const [lastPaper] = useState(loadPrintPaper);
  const [pageSize, setPageSize] = useState<PageSize>(lastPaper.pageSize);
  const [orientation, setOrientation] = useState<Orientation>(
    lastPaper.orientation,
  );
  // Seeded from the document name, then editable — a one-off PDF title
  // shouldn't rename the map, so this stays local state and never writes
  // back to the store. The dialog mounts fresh on each open (ExportDialog is
  // conditionally rendered), so the seed re-reads the current name.
  const documentTitle = useDocument((s) => s.title);
  const overlays = useDocument((s) => s.overlays);
  const [title, setTitle] = useState(documentTitle);
  // Off by default: the GeoJSON file keeps what it held before the option
  // existed until the user asks for more.
  const [includeDataLayers, setIncludeDataLayers] = useState(false);
  const hasDataLayers = overlays.some((e) => e.kind === "data");
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const openRef = useRef(true);
  useEffect(() => {
    openRef.current = true;
    return () => {
      openRef.current = false;
    };
  }, []);

  // The PDF writer is 211 KB, so its download starts while the person reads
  // the settings, not at the press. This only fills the HTTP cache. It is not
  // an import(): Chromium keeps a failed import until a reload, so a connection
  // lost here and back at the press would leave no PDF.
  useEffect(() => {
    if (format === "pdf") {
      fetch(pdfWriterUrl)
        .then((r) => r.arrayBuffer())
        .catch(() => undefined);
    }
  }, [format]);

  const handleExportPDF = async () => {
    if (exporting) {
      return;
    }
    setExporting(true);
    setError(null);
    try {
      const writer = await import("../lib/print-pdf").catch(() => null);
      if (!openRef.current) {
        // Closed during the wait: the map may have moved since the press.
        return;
      }
      if (!writer) {
        // Chromium keeps a failed import, so only a reload tries it again.
        setError(
          "The PDF writer did not load. Check your connection, save the map, then reload the page.",
        );
        return;
      }
      // After that wait: the view, legend, notes and image are all read now,
      // so they describe the same viewport.
      const mapView = captureView();
      if (!mapView) {
        setError("The map is not ready. Try again in a moment.");
        return;
      }
      const notes = getPinNotes();
      const noted = new Set(notes.map((n) => n.id));
      const blob = await writer.exportPDF({
        pageSize,
        orientation,
        ...writer.printViewOf(mapView),
        title: title.trim() || documentTitle,
        // Compositing is async and can fail (no 2D context, image too large),
        // so it runs inside the try with the export itself.
        renderMap: (pixelRatio) => renderImage(mapView, pixelRatio),
        notes,
        // The notes name their pins: not a second time in the legend.
        layers: getLegendEntries().filter((e) => !noted.has(e.id)),
        units,
      });
      if (!openRef.current) {
        // Cancelled: no file, and another dialog may be open now, so do not
        // close that one.
        return;
      }
      const safeName = `${safeFileName(title.trim() || documentTitle)}.pdf`;
      const url = URL.createObjectURL(blob);
      try {
        const a = document.createElement("a");
        a.href = url;
        a.download = safeName;
        a.click();
      } finally {
        URL.revokeObjectURL(url);
      }
      // Only now: a paper that was looked at and cancelled is not a choice.
      savePrintPaper({ pageSize, orientation });
      onCloseRequest();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  const handleExport = () => {
    switch (format) {
      case "png":
        onExportPNG(pixelRatio);
        onCloseRequest();
        break;
      case "pdf":
        // Async, owns its own close-on-success (stays open to show errors).
        void handleExportPDF();
        break;
      case "geojson":
        onExportGeoJSON({
          includeDataLayers: hasDataLayers && includeDataLayers,
        });
        onCloseRequest();
        break;
      case "atlasdraw":
        onExportAtlasdraw();
        onCloseRequest();
        break;
    }
  };

  return (
    // Escape, a press outside and the × button close it (Modal).
    <Modal
      label="Export"
      onClose={onCloseRequest}
      scrimClassName={styles.scrim}
      scrimTestId="export-dialog-scrim"
      className={styles.dialog}
      testId="export-dialog"
    >
      {/* Header */}
      <div className={styles.header}>
        <span className={styles.title}>Export</span>
        <Button
          variant="ghost-icon"
          size="sm"
          onClick={onCloseRequest}
          aria-label="Close"
          data-testid="export-dialog-close"
        >
          ×
        </Button>
      </div>

      {/* Format cards */}
      <div className={styles.formatRow}>
        {FORMATS.map((f) => (
          <div
            key={f.id}
            className={[
              styles.formatCard,
              format === f.id ? styles.formatCardActive : "",
            ]
              .filter(Boolean)
              .join(" ")}
            onClick={() => setFormat(f.id)}
            data-testid={`export-format-${f.id}`}
          >
            <f.Icon className={styles.formatIcon} />
            <span className={styles.formatLabel}>{f.label}</span>
            <span className={styles.formatHint}>{f.hint}</span>
          </div>
        ))}
      </div>

      {/* Format-specific settings */}
      <div className={styles.settings}>
        {format === "png" && (
          <>
            <div className={styles.settingRow}>
              <label
                className={styles.settingLabel}
                htmlFor="export-png-pixel-ratio"
              >
                Size
              </label>
              <select
                id="export-png-pixel-ratio"
                className={styles.settingControl}
                value={pixelRatio}
                onChange={(e) =>
                  setPixelRatio(Number(e.target.value) as PngPixelRatio)
                }
                data-testid="export-png-pixel-ratio"
              >
                {PNG_PIXEL_RATIOS.map((ratio) => {
                  const px = view && exportSize(view.size, ratio);
                  return (
                    <option key={ratio} value={ratio}>
                      {px
                        ? `${ratio}× — ${px.width} × ${px.height} px`
                        : `${ratio}×`}
                    </option>
                  );
                })}
              </select>
            </div>
            <div className={styles.settingRow}>
              <span className={styles.settingHint}>
                The map and the drawings are drawn again at this size. They are
                not enlarged from the screen.
              </span>
            </div>
          </>
        )}
        {format === "pdf" && (
          <>
            <div className={styles.settingRow}>
              <label
                className={styles.settingLabel}
                htmlFor="export-pdf-page-size"
              >
                Page size
              </label>
              <select
                id="export-pdf-page-size"
                className={styles.settingControl}
                value={pageSize}
                onChange={(e) => setPageSize(e.target.value as PageSize)}
                data-testid="export-pdf-page-size"
              >
                {PAGE_SIZE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.settingRow}>
              <label
                className={styles.settingLabel}
                htmlFor="export-pdf-orientation"
              >
                Orientation
              </label>
              <select
                id="export-pdf-orientation"
                className={styles.settingControl}
                value={orientation}
                onChange={(e) => setOrientation(e.target.value as Orientation)}
                data-testid="export-pdf-orientation"
              >
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </select>
            </div>
            <div className={styles.settingRow}>
              <label className={styles.settingLabel} htmlFor="export-pdf-title">
                Title
              </label>
              <input
                id="export-pdf-title"
                type="text"
                className={styles.settingInput}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                data-testid="export-pdf-title-input"
              />
            </div>
            <div className={styles.settingRow}>
              <span
                className={styles.settingHint}
                data-testid="export-pdf-note"
              >
                The map is an image at {PRINT_DPI} dpi, not vector shapes. The
                page also has the notes of the pins, a legend, a scale bar, a
                north arrow and the credit of the background map.
              </span>
            </div>
            {error && (
              <div
                role="alert"
                className={styles.errorText}
                data-testid="export-pdf-error"
              >
                {error}
              </div>
            )}
          </>
        )}
        {format === "geojson" && (
          <>
            <div className={styles.settingRow}>
              <span className={styles.settingLabel}>Content</span>
              <span className={styles.settingHint}>
                Drawn shapes that are fixed to the map
              </span>
            </div>
            {hasDataLayers && (
              <>
                <div className={styles.settingRow}>
                  <label
                    className={styles.settingLabel}
                    htmlFor="export-geojson-include-data"
                  >
                    Include imported data layers
                  </label>
                  <input
                    id="export-geojson-include-data"
                    type="checkbox"
                    checked={includeDataLayers}
                    onChange={(e) => setIncludeDataLayers(e.target.checked)}
                    data-testid="export-geojson-include-data"
                  />
                </div>
                <div className={styles.settingRow}>
                  <span className={styles.settingHint}>
                    Adds all features of all data layers, also hidden layers.
                    Each feature keeps its properties and gets a "layer"
                    property with the layer name. Images and map tiles are not
                    included.
                  </span>
                </div>
              </>
            )}
          </>
        )}
        {format === "atlasdraw" && (
          <>
            <div className={styles.settingRow}>
              <span className={styles.settingLabel}>Content</span>
              <span className={styles.settingHint}>
                The whole map in one file: the drawing, the data layers and the
                background map
              </span>
            </div>
          </>
        )}
      </div>

      {/* Footer */}
      <div className={styles.footer}>
        <Button onClick={onCloseRequest} data-testid="export-dialog-cancel">
          Cancel
        </Button>
        <Button
          variant="primary"
          onClick={handleExport}
          disabled={exporting}
          aria-disabled={exporting}
          data-testid="export-dialog-export"
        >
          {exporting
            ? "Exporting…"
            : `Export ${FORMATS.find((f) => f.id === format)?.label}`}
        </Button>
      </div>
    </Modal>
  );
}
