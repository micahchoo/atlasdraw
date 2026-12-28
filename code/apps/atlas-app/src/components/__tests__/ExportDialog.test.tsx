// SPDX-License-Identifier: AGPL-3.0-only
// ExportDialog tests. The PDF cases run the real pdf-lib generator and read
// the file the dialog hands to the download back out (page size, text,
// embedded image size), so they test what a user gets. The map image comes
// from a stand-in for the compositor that returns a JPEG of exactly the size
// the real one would draw at the requested pixel ratio.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import { documentFrame } from "@atlasdraw/geo";

import { ExportDialog } from "../ExportDialog";
import {
  DEFAULT_DOCUMENT_TITLE,
  createDocument,
  currentDocument,
  openDocument,
} from "../../state/document";

import { exportSize } from "../../lib/mapView";
import { jpegOfSize, readPdf } from "../../lib/__tests__/fixtures/print";

import type { LayerLegendEntry } from "../../lib/print-pdf";
import type { MapView } from "../../lib/mapView";

// The PDF title seeds from the document-name store, which is a module
// singleton — reset it so a rename in one test can't leak into the next.
beforeEach(() => {});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  // A PDF export keeps its paper in this browser.
  localStorage.clear();
});

/**
 * jsdom has no object URLs and no download. Capture the blob the dialog
 * offers for download instead; that blob is the export.
 */
function captureDownloads(): { blobs: Blob[]; names: string[] } {
  const blobs: Blob[] = [];
  const names: string[] = [];
  const url = URL as unknown as {
    createObjectURL?: (b: Blob) => string;
    revokeObjectURL?: (u: string) => void;
  };
  url.createObjectURL ??= () => "";
  url.revokeObjectURL ??= () => {};
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => {
    blobs.push(b as Blob);
    return "blob:export";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    names.push(this.download);
  });
  return { blobs, names };
}

const VIEW: MapView = {
  center: { lng: 10, lat: 50 },
  zoom: 14,
  bearing: 0,
  size: { width: 1440, height: 900 },
  frame: documentFrame(10, 50),
  credits: ["© Protomaps © OpenStreetMap"],
};

const LAYERS: LayerLegendEntry[] = [
  { id: "dl:a", name: "Trails", color: "#0aa" },
  { id: "rl:b", name: "1910 survey sheet", color: "#868e96" },
];

/** What the compositor returns: a JPEG of the view at `pixelRatio`. */
async function compositeAt(view: MapView, pixelRatio: number): Promise<string> {
  const { width, height } = exportSize(view.size, pixelRatio);
  return jpegOfSize(width, height);
}

type Overrides = Partial<React.ComponentProps<typeof ExportDialog>>;

function renderDialog(overrides: Overrides = {}) {
  const props = {
    onCloseRequest: vi.fn(),
    onExportPNG: vi.fn(),
    onExportGeoJSON: vi.fn(),
    onExportAtlasdraw: vi.fn(),
    captureView: (): MapView | null => VIEW,
    renderImage: compositeAt,
    getLegendEntries: () => LAYERS,
    getPinNotes: () => [],
    units: "metric" as const,
    ...overrides,
  };
  render(<ExportDialog {...props} />);
  return props;
}

describe("ExportDialog — PNG", () => {
  it("offers 1x, 2x and 3x with the pixel size of each", () => {
    renderDialog();
    const select = screen.getByTestId(
      "export-png-pixel-ratio",
    ) as HTMLSelectElement;
    expect(select.value).toBe("2");
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      "1× — 1440 × 900 px",
      "2× — 2880 × 1800 px",
      "3× — 4320 × 2700 px",
    ]);
  });

  it("exports at the chosen size and closes", () => {
    const props = renderDialog();
    fireEvent.change(screen.getByTestId("export-png-pixel-ratio"), {
      target: { value: "3" },
    });
    fireEvent.click(screen.getByTestId("export-dialog-export"));
    expect(props.onExportPNG).toHaveBeenCalledWith(3);
    expect(props.onCloseRequest).toHaveBeenCalledTimes(1);
  });
});

describe("ExportDialog — PDF", () => {
  it("says the map on the page is an image, not vector", () => {
    renderDialog();
    expect(screen.getByTestId("export-format-pdf").textContent).not.toMatch(
      /vector document/i,
    );
    fireEvent.click(screen.getByTestId("export-format-pdf"));
    expect(screen.getByTestId("export-pdf-note").textContent).toMatch(
      /image at 300 dpi.*not vector/i,
    );
  });

  it("pane renders form fields with correct defaults", () => {
    renderDialog({ initialFormat: "pdf" });
    expect(
      (screen.getByTestId("export-pdf-page-size") as HTMLSelectElement).value,
    ).toBe("letter");
    expect(
      (screen.getByTestId("export-pdf-orientation") as HTMLSelectElement).value,
    ).toBe("landscape");
    expect(
      (screen.getByTestId("export-pdf-title-input") as HTMLInputElement).value,
    ).toBe(DEFAULT_DOCUMENT_TITLE);
  });

  it("downloads a PDF with the chosen page, title, legend, credit and a 300 dpi map", async () => {
    const downloads = captureDownloads();
    const props = renderDialog({ initialFormat: "pdf" });
    fireEvent.change(screen.getByTestId("export-pdf-page-size"), {
      target: { value: "a4" },
    });
    fireEvent.change(screen.getByTestId("export-pdf-orientation"), {
      target: { value: "portrait" },
    });
    fireEvent.change(screen.getByTestId("export-pdf-title-input"), {
      target: { value: "Trail map" },
    });
    fireEvent.click(screen.getByTestId("export-dialog-export"));
    await waitFor(() => expect(props.onCloseRequest).toHaveBeenCalled());

    expect(downloads.names).toEqual(["Trail map.pdf"]);
    const pdf = await readPdf(downloads.blobs[0]);
    expect(pdf.pages).toHaveLength(1);
    const [page] = pdf.pages;
    expect(page.width).toBeCloseTo(595.28, 1);
    expect(page.height).toBeCloseTo(841.89, 1);
    expect(page.texts).toContain("Trail map");
    expect(page.texts).toContain("Trails");
    expect(page.texts).toContain("1910 survey sheet");
    expect(page.texts).toContain("© Protomaps © OpenStreetMap");
    const [image] = page.images;
    expect(image.pixelWidth / (image.width / 72)).toBeGreaterThan(299);
    // One unit system on the page.
    expect(page.texts.join(" ")).not.toMatch(/ mi\b| ft\b/);
  });

  it("prints the view's credits, and renders the image for that same view", async () => {
    const view: MapView = {
      ...VIEW,
      bearing: 30,
      credits: ["© Protomaps © OpenStreetMap", "© Example Aerials"],
    };
    const rendered: MapView[] = [];
    const downloads = captureDownloads();
    const props = renderDialog({
      initialFormat: "pdf",
      captureView: () => view,
      renderImage: (v, ratio) => {
        rendered.push(v);
        return compositeAt(v, ratio);
      },
    });
    fireEvent.click(screen.getByTestId("export-dialog-export"));
    await waitFor(() => expect(props.onCloseRequest).toHaveBeenCalled());

    expect(rendered).toEqual([view]);
    const pdf = await readPdf(downloads.blobs[0]);
    expect(pdf.pages[0].texts).toContain(
      "© Protomaps © OpenStreetMap · © Example Aerials",
    );
  });

  it("prints what the pins say, and does not name them twice", async () => {
    const downloads = captureDownloads();
    const props = renderDialog({
      initialFormat: "pdf",
      getLegendEntries: () => [
        ...LAYERS,
        { id: "p1", name: "2 Tea house", color: "#74c0fc" },
      ],
      getPinNotes: () => [
        {
          id: "p1",
          title: "2 Tea house",
          note: "Shoes off at the door",
          color: "#74c0fc",
        },
      ],
    });
    fireEvent.click(screen.getByTestId("export-dialog-export"));
    await waitFor(() => expect(props.onCloseRequest).toHaveBeenCalled());
    const [page] = (await readPdf(downloads.blobs[0])).pages;
    expect(page.texts).toContain("Shoes off at the door");
    expect(page.texts.filter((t) => t === "2 Tea house")).toHaveLength(1);
    expect(page.texts).toContain("Trails");
  });

  it("prints the scale in the editor's units, and only in those", async () => {
    const downloads = captureDownloads();
    const props = renderDialog({ initialFormat: "pdf", units: "imperial" });
    fireEvent.click(screen.getByTestId("export-dialog-export"));
    await waitFor(() => expect(props.onCloseRequest).toHaveBeenCalled());
    const pdf = await readPdf(downloads.blobs[0]);
    expect(pdf.pages[0].texts.join(" ")).toMatch(/ (mi|ft)\b/);
    expect(pdf.pages[0].texts.join(" ")).not.toMatch(/\d k?m\b/);
  });

  it("makes no PDF when the dialog closes while the PDF code loads", async () => {
    const downloads = captureDownloads();
    const props = renderDialog({ initialFormat: "pdf" });
    fireEvent.click(screen.getByTestId("export-dialog-export"));
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(downloads.names).toEqual([]);
    expect(props.onCloseRequest).not.toHaveBeenCalled();
  });

  it("surfaces an error and stays open when the map is not ready", async () => {
    const props = renderDialog({
      initialFormat: "pdf",
      captureView: () => null,
    });
    fireEvent.click(screen.getByTestId("export-dialog-export"));
    await waitFor(() =>
      expect(screen.getByTestId("export-pdf-error").textContent).toMatch(
        /not ready/i,
      ),
    );
    expect(props.onCloseRequest).not.toHaveBeenCalled();
  });

  it("surfaces the compositor's error and stays open", async () => {
    const props = renderDialog({
      initialFormat: "pdf",
      renderImage: async () => {
        throw new Error("The map was drawn at 4096 × 2304 px");
      },
    });
    fireEvent.click(screen.getByTestId("export-dialog-export"));
    await waitFor(() =>
      expect(screen.getByTestId("export-pdf-error").textContent).toMatch(
        /4096 × 2304 px/,
      ),
    );
    expect(props.onCloseRequest).not.toHaveBeenCalled();
  });

  it("falls back to the document name when the title is whitespace", async () => {
    currentDocument().dispatch({
      type: "rename-document",
      title: "Bidar ward survey",
    });
    const downloads = captureDownloads();
    const props = renderDialog({ initialFormat: "pdf" });
    fireEvent.change(screen.getByTestId("export-pdf-title-input"), {
      target: { value: "   " },
    });
    fireEvent.click(screen.getByTestId("export-dialog-export"));
    await waitFor(() => expect(props.onCloseRequest).toHaveBeenCalled());
    const pdf = await readPdf(downloads.blobs[0]);
    expect(pdf.pages[0].texts).toContain("Bidar ward survey");
  });

  it("PDF title seeds from the current document name", () => {
    currentDocument().dispatch({
      type: "rename-document",
      title: "Bidar ward survey",
    });
    renderDialog({ initialFormat: "pdf" });
    expect(
      (screen.getByTestId("export-pdf-title-input") as HTMLInputElement).value,
    ).toBe("Bidar ward survey");
  });
});

describe("ExportDialog — the paper of the last PDF", () => {
  const list = (id: string) => screen.getByTestId(id) as HTMLSelectElement;
  const paper = () => [
    list("export-pdf-page-size").value,
    list("export-pdf-orientation").value,
  ];
  const choose = (pageSize: string, orientation: string) => {
    fireEvent.change(list("export-pdf-page-size"), {
      target: { value: pageSize },
    });
    fireEvent.change(list("export-pdf-orientation"), {
      target: { value: orientation },
    });
  };
  const pressExport = () =>
    fireEvent.click(screen.getByTestId("export-dialog-export"));
  /** Close the dialog and open it again, as the next print does. */
  const reopen = () => {
    cleanup();
    renderDialog({ initialFormat: "pdf" });
  };

  it("is there at the next opening; the title is the map's own", async () => {
    currentDocument().dispatch({ type: "rename-document", title: "Old name" });
    captureDownloads();
    const props = renderDialog({ initialFormat: "pdf" });
    choose("a4", "portrait");
    pressExport();
    await waitFor(() => expect(props.onCloseRequest).toHaveBeenCalled());

    currentDocument().dispatch({ type: "rename-document", title: "New name" });
    reopen();
    expect(paper()).toEqual(["a4", "portrait"]);
    expect(
      (screen.getByTestId("export-pdf-title-input") as HTMLInputElement).value,
    ).toBe("New name");
  });

  it("is not a paper that was chosen and cancelled, or whose PDF failed", async () => {
    captureDownloads();
    const first = renderDialog({ initialFormat: "pdf" });
    choose("tabloid", "portrait");
    pressExport();
    await waitFor(() => expect(first.onCloseRequest).toHaveBeenCalled());

    reopen();
    choose("a4", "landscape");
    reopen();
    expect(paper()).toEqual(["tabloid", "portrait"]);

    cleanup();
    renderDialog({ initialFormat: "pdf", captureView: () => null });
    choose("a4", "landscape");
    pressExport();
    await screen.findByTestId("export-pdf-error");
    reopen();
    expect(paper()).toEqual(["tabloid", "portrait"]);
  });

  it("still makes the PDF when the browser refuses to store", async () => {
    const downloads = captureDownloads();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const setItem = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    const props = renderDialog({ initialFormat: "pdf" });
    expect(paper()).toEqual(["letter", "landscape"]);
    pressExport();
    await waitFor(() => expect(props.onCloseRequest).toHaveBeenCalled());
    expect(downloads.names).toHaveLength(1);
    expect(setItem).toHaveBeenCalled();
    expect(screen.queryByTestId("export-pdf-error")).toBeNull();
  });
});

describe("ExportDialog — closing", () => {
  it("Escape closes the dialog", () => {
    const props = renderDialog();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(props.onCloseRequest).toHaveBeenCalledTimes(1);
  });

  it("Cancel while the PDF is made gives no file, and closes nothing else", async () => {
    const downloads = captureDownloads();
    let finishDrawing = () => {};
    const drawing = new Promise<void>((resolve) => (finishDrawing = resolve));
    const renderImage = vi.fn(async (view: MapView, ratio: number) => {
      await drawing;
      return compositeAt(view, ratio);
    });
    const cancelled = renderDialog({ initialFormat: "pdf", renderImage });
    fireEvent.click(screen.getByTestId("export-dialog-export"));
    await waitFor(() => expect(renderImage).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId("export-dialog-cancel"));
    cleanup();
    finishDrawing();

    // A second PDF, started later: when it is here, the first one is made.
    const next = renderDialog({ initialFormat: "pdf" });
    fireEvent.change(screen.getByTestId("export-pdf-title-input"), {
      target: { value: "Second" },
    });
    fireEvent.click(screen.getByTestId("export-dialog-export"));
    await waitFor(() => expect(next.onCloseRequest).toHaveBeenCalled());
    expect(downloads.names).toEqual(["Second.pdf"]);
    expect(cancelled.onCloseRequest).toHaveBeenCalledTimes(1);
  });

  it("Cancel button closes the dialog", () => {
    const props = renderDialog();
    fireEvent.click(screen.getByTestId("export-dialog-cancel"));
    expect(props.onCloseRequest).toHaveBeenCalledTimes(1);
  });
});

describe("ExportDialog — GeoJSON", () => {
  beforeEach(() => {
    openDocument(createDocument());
  });

  it("offers no data-layer option when the map has no data layers", () => {
    const props = renderDialog({ initialFormat: "geojson" });
    expect(screen.queryByTestId("export-geojson-include-data")).toBeNull();
    fireEvent.click(screen.getByTestId("export-dialog-export"));
    expect(props.onExportGeoJSON).toHaveBeenCalledWith({
      includeDataLayers: false,
    });
  });

  it("includes the data layers when the user ticks the option", () => {
    currentDocument().dispatch({
      type: "add-data-layer",
      id: "dl:trails",
      fc: { type: "FeatureCollection", features: [] },
      label: "Trails",
      style: {},
    });
    const props = renderDialog({ initialFormat: "geojson" });
    const box = screen.getByLabelText(
      "Include imported data layers",
    ) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    fireEvent.click(screen.getByTestId("export-dialog-export"));
    expect(props.onExportGeoJSON).toHaveBeenCalledWith({
      includeDataLayers: true,
    });
  });
});
