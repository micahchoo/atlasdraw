// SPDX-License-Identifier: AGPL-3.0-only
// LayerPanel tests.
//
// LayerPanel renders body-only — no Sidebar wrapper. The parent surface
// (DefaultSidebar via excalidrawAPI.registerSidebarTab) provides the dockable
// shell; LayerPanel just renders sections. So these tests do not mock
// @atlasdraw/excalidraw — the component imports nothing from there.
//
// Each test starts with a new, empty open document (test-setup.ts); layers
// are added with document commands and annotations with a seeded scene.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  act,
  cleanup,
  render,
  screen,
  fireEvent,
  within,
} from "@testing-library/react";

import { LayerPanel } from "../LayerPanel";
import {
  testSession,
  withSession,
} from "../../session/__tests__/sessionFixture";

import {
  createDocument,
  currentDocument,
  openDocument,
} from "../../state/document";

import {
  sceneAnnotationIds,
  sceneRow,
  seedScene,
  unbindPanelScene,
} from "./fixtures/panelScene";

import type { FeatureCollection } from "geojson";

const emptyFc = (count: number): FeatureCollection => ({
  type: "FeatureCollection",
  features: Array.from({ length: count }, () => ({
    type: "Feature",
    properties: {},
    geometry: { type: "Point", coordinates: [0, 0] },
  })),
});

beforeEach(() => {
  openDocument(createDocument());
});

// vitest config sets `globals: false`, so RTL's automatic cleanup hook
// doesn't fire. Without explicit cleanup, render() leaks DOM across tests
// and getByLabelText collides with stale rows.
afterEach(() => {
  cleanup();
  unbindPanelScene();
});

/** Seed two annotations so we can test reorder interactions. */
function seedTwo() {
  seedScene(["el-1", "First"], ["el-2", "Second"]);
}

describe("LayerPanel", () => {
  it("names its sections in plain words", () => {
    render(withSession(<LayerPanel />));
    const headings = screen
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent);
    expect(headings).toEqual(["Drawing", "Data", "Web maps", "Background map"]);
  });

  it("says what to do in plain words when it is empty", () => {
    render(withSession(<LayerPanel />));
    const words = screen.getByTestId("layer-panel-body").textContent;
    expect(words).toContain("draw on the map");
    expect(words).not.toMatch(/excalidraw|geojson|local|remote/i);
  });

  it("lists a data layer under Data", () => {
    currentDocument().dispatch({
      type: "add-data-layer",
      id: "dl:test-1",
      fc: emptyFc(3),
      label: "Roads",
      style: { fillColor: "#ff0000", strokeColor: "#000000", opacity: 1 },
    });

    render(withSession(<LayerPanel />));

    const data = within(screen.getByRole("region", { name: "Data" }));
    expect(data.getByText("Roads")).toBeTruthy();
  });

  it("lists a shape under Drawing, and its eye button names it", () => {
    seedScene(["el-1", "MyShape"]);

    render(withSession(<LayerPanel />));

    const drawing = within(screen.getByRole("region", { name: "Drawing" }));
    expect(drawing.getByText("MyShape")).toBeTruthy();
    expect(drawing.getByRole("button", { name: "Hide MyShape" })).toBeTruthy();
  });

  it("clicking the eye toggle on a data row flips visible in the store", () => {
    currentDocument().dispatch({
      type: "add-data-layer",
      id: "dl:test-2",
      fc: emptyFc(1),
      label: "Buildings",
      style: { opacity: 1 },
    });

    render(withSession(<LayerPanel />));

    // Pre: visible=true → button label is "Hide <label>". The label carries the
    // layer name now: at 25 layers, 25 buttons all called "Hide layer" is not
    // an accessible name, it's a coin flip.
    const hideBtn = screen.getByLabelText("Hide Buildings");
    fireEvent.click(hideBtn);

    const entry = currentDocument()
      .snapshot()
      .overlays.find((e) => e.id === "dl:test-2");
    expect(entry?.visible).toBe(false);
  });

  it("a new color lands in entry.style", () => {
    currentDocument().dispatch({
      type: "add-data-layer",
      id: "dl:test-3",
      fc: emptyFc(0),
      label: "Parks",
      style: { fillColor: "#000000", opacity: 1 },
    });

    render(withSession(<LayerPanel />));

    // The style lives in the card body, so it has to be opened first.
    fireEvent.click(screen.getByTestId("layer-disclosure-dl:test-3"));

    const fillInput = screen.getByLabelText("Color") as HTMLInputElement;
    fireEvent.change(fillInput, { target: { value: "#ff8800" } });

    const entry = currentDocument()
      .snapshot()
      .overlays.find((e) => e.id === "dl:test-3");
    expect(entry?.kind).toBe("data");
    if (entry?.kind === "data") {
      expect(entry.style.fillColor).toBe("#ff8800");
    }
  });

  describe("drag-and-drop reorder", () => {
    it("renders a drag handle per annotation row with accessible label", () => {
      seedTwo();
      render(withSession(<LayerPanel />));

      const handle = screen.getByTestId("layer-drag-el-1");
      expect(handle).toBeTruthy();
      expect(handle.getAttribute("aria-label")).toContain("Drag to reorder");
    });

    it("renders up/down chevron buttons with disabled state at bounds", () => {
      seedTwo();
      render(withSession(<LayerPanel />));

      // First entry: up should be disabled, down enabled.
      const upBtn = screen.getByTestId("layer-up-el-1") as HTMLButtonElement;
      expect(upBtn.disabled).toBe(true);
      const downBtn = screen.getByTestId(
        "layer-down-el-1",
      ) as HTMLButtonElement;
      expect(downBtn.disabled).toBe(false);

      // Last entry: up enabled, down disabled.
      const lastDownBtn = screen.getByTestId(
        "layer-down-el-2",
      ) as HTMLButtonElement;
      expect(lastDownBtn.disabled).toBe(true);
    });

    it("clicking the down button on the first entry reorders via splice", () => {
      seedTwo();
      render(withSession(<LayerPanel />));

      const downBtn = screen.getByTestId("layer-down-el-1");
      fireEvent.click(downBtn);

      expect(sceneAnnotationIds()).toEqual(["el-2", "el-1"]);
      expect(sceneRow("el-2")?.order).toBe(0);
      expect(sceneRow("el-1")?.order).toBe(1);
    });

    // The grip is the only drag source. `draggable` on the row makes every
    // control inside an expanded card a drag source too, because the browser
    // looks UP the tree for a draggable ancestor: reaching for the colour input
    // reorders the layer instead. Assert both halves — the grip has it, the
    // row does not — or a future revert only fails one of them.
    it("puts draggable on the grip and not on the row", () => {
      seedTwo();
      render(withSession(<LayerPanel />));

      expect(
        screen.getByTestId("layer-drag-el-1").getAttribute("draggable"),
      ).toBe("true");
      expect(
        screen.getByTestId("layer-row-el-1").hasAttribute("draggable"),
      ).toBe(false);
    });

    // The drop target stays the row: you aim a drop at a row, not at its grip.
    it("still reorders when a drop lands on the row body", () => {
      seedTwo();
      render(withSession(<LayerPanel />));

      const target = screen.getByTestId("layer-row-el-2");
      const data = new Map<string, string>();
      const dataTransfer = {
        effectAllowed: "",
        dropEffect: "",
        setData: (k: string, v: string) => data.set(k, v),
        getData: (k: string) => data.get(k) ?? "",
        setDragImage: () => {},
      };

      fireEvent.dragStart(screen.getByTestId("layer-drag-el-1"), {
        dataTransfer,
      });
      fireEvent.dragOver(target, { dataTransfer, clientY: 1000 });
      fireEvent.drop(target, { dataTransfer });

      expect(sceneAnnotationIds()).toEqual(["el-2", "el-1"]);
    });
  });

  // -------------------------------------------------------------------------
  // Reorder with BOTH layer kinds present.
  // -------------------------------------------------------------------------
  describe("reorder with mixed layer kinds", () => {
    /** 2 data layers + 3 annotations, registered data-first. */
    function seedMixed() {
      currentDocument().dispatch({
        type: "add-data-layer",
        id: "dl:d1",
        fc: emptyFc(1),
        label: "D1",
        style: {},
      });
      currentDocument().dispatch({
        type: "add-data-layer",
        id: "dl:d2",
        fc: emptyFc(1),
        label: "D2",
        style: {},
      });
      seedScene(["a1", "A1"], ["a2", "A2"], ["a3", "A3"]);
    }

    const ids = () =>
      currentDocument()
        .snapshot()
        .overlays.map((e) => e.id);
    const annotationIds = sceneAnnotationIds;

    /**
     * jsdom implements no DragEvent, so RTL falls back to a bare Event and
     * drops `clientY` — which the above/below midpoint test needs. Dispatch a
     * MouseEvent under the drag event's name instead (React dispatches on the
     * name) and hang a dataTransfer stub off it by hand.
     */
    function fireDragEvent(
      el: HTMLElement,
      type: string,
      dataTransfer: Record<string, unknown>,
      clientY = 0,
    ) {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientY,
      });
      Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
      fireEvent(el, event);
    }

    /** HTML5 drag/drop of `draggedId` onto `targetId`, above or below its midpoint. */
    function dragOnto(
      draggedId: string,
      targetId: string,
      where: "above" | "below",
    ) {
      const row = screen.getByTestId(`layer-row-${targetId}`);
      // jsdom reports a zero-size rect; give the row a real box so the
      // midpoint comparison means something.
      row.getBoundingClientRect = () =>
        ({ top: 0, height: 20, bottom: 20 } as DOMRect);
      fireDragEvent(screen.getByTestId(`layer-row-${draggedId}`), "dragstart", {
        setData: () => {},
        setDragImage: () => {},
      });
      fireDragEvent(row, "dragover", {}, where === "above" ? 2 : 18);
      fireDragEvent(row, "drop", { getData: () => draggedId });
    }

    const dataIds = () =>
      currentDocument()
        .snapshot()
        .overlays.filter((e) => e.kind === "data")
        .slice()
        .sort((a, b) => a.order - b.order)
        .map((e) => e.id);

    it("clamps arrow buttons to each section's own bounds", () => {
      seedMixed();
      render(withSession(<LayerPanel />));

      // Top of the annotation section — even though it is not the first
      // entry of the panel, it cannot move above the section.
      expect(
        (screen.getByTestId("layer-up-a1") as HTMLButtonElement).disabled,
      ).toBe(true);
      expect(
        (screen.getByTestId("layer-down-a1") as HTMLButtonElement).disabled,
      ).toBe(false);
      // Bottom of the annotation section.
      expect(
        (screen.getByTestId("layer-down-a3") as HTMLButtonElement).disabled,
      ).toBe(true);
      // Data section has its own first/last. It lists the top of the map's
      // stack first, so the last layer added (dl:d2) is the first row.
      expect(
        (screen.getByTestId("layer-up-dl:d2") as HTMLButtonElement).disabled,
      ).toBe(true);
      expect(
        (screen.getByTestId("layer-down-dl:d1") as HTMLButtonElement).disabled,
      ).toBe(true);
    });

    it("arrow 'down' moves an annotation past its neighbour and nothing else", () => {
      seedMixed();
      render(withSession(<LayerPanel />));

      fireEvent.click(screen.getByTestId("layer-down-a1"));

      expect(annotationIds()).toEqual(["a2", "a1", "a3"]);
      expect(dataIds()).toEqual(["dl:d1", "dl:d2"]);
    });

    it("dragging the first annotation below the last one moves it to the bottom", () => {
      seedMixed();
      render(withSession(<LayerPanel />));

      dragOnto("a1", "a3", "below");

      expect(annotationIds()).toEqual(["a2", "a3", "a1"]);
      expect(dataIds()).toEqual(["dl:d1", "dl:d2"]);
    });

    it("dragging the last annotation above the middle one lands it between", () => {
      seedMixed();
      render(withSession(<LayerPanel />));

      dragOnto("a3", "a2", "above");

      expect(annotationIds()).toEqual(["a1", "a3", "a2"]);
    });

    it("dragging a data layer never touches the annotation stack", () => {
      seedMixed();
      render(withSession(<LayerPanel />));

      // The list is [d2, d1], top first. Dropping d2 below d1 puts d2 at the
      // bottom of the stack.
      dragOnto("dl:d2", "dl:d1", "below");

      expect(dataIds()).toEqual(["dl:d2", "dl:d1"]);
      expect(annotationIds()).toEqual(["a1", "a2", "a3"]);
    });

    it("a drop from the other section is ignored", () => {
      seedMixed();
      render(withSession(<LayerPanel />));

      // dl:d1 is not in the annotation section's id list.
      dragOnto("dl:d1", "a2", "above");

      expect(dataIds()).toEqual(["dl:d1", "dl:d2"]);
      expect(annotationIds()).toEqual(["a1", "a2", "a3"]);
    });

    it("arrow 'down' and the equivalent drag agree", () => {
      seedMixed();
      render(withSession(<LayerPanel />));
      dragOnto("a2", "a3", "below");
      const viaDrag = annotationIds();

      cleanup();
      openDocument(createDocument());
      seedMixed();
      render(withSession(<LayerPanel />));
      fireEvent.click(screen.getByTestId("layer-down-a2"));

      expect(viaDrag).toEqual(annotationIds());
      expect(viaDrag).toEqual(["a1", "a3", "a2"]);
    });

    it("works on a data-only registry", () => {
      currentDocument().dispatch({
        type: "add-data-layer",
        id: "dl:only-1",
        fc: emptyFc(1),
        label: "One",
        style: {},
      });
      currentDocument().dispatch({
        type: "add-data-layer",
        id: "dl:only-2",
        fc: emptyFc(1),
        label: "Two",
        style: {},
      });
      render(withSession(<LayerPanel />));

      // The list is [Two, One], top first. One above Two puts One on top.
      dragOnto("dl:only-1", "dl:only-2", "above");
      expect(dataIds()).toEqual(["dl:only-2", "dl:only-1"]);
      expect(ids()).toEqual(["dl:only-2", "dl:only-1"]);
    });

    it("works on an annotation-only document", () => {
      seedScene(["s1", "S1"], ["s2", "S2"], ["s3", "S3"]);
      render(withSession(<LayerPanel />));

      dragOnto("s1", "s3", "below");
      expect(annotationIds()).toEqual(["s2", "s3", "s1"]);

      fireEvent.click(screen.getByTestId("layer-up-s1"));
      expect(annotationIds()).toEqual(["s2", "s1", "s3"]);
    });

    it("a single-row section has both arrows disabled", () => {
      seedScene(["solo", "Solo"]);
      render(withSession(<LayerPanel />));

      expect(
        (screen.getByTestId("layer-up-solo") as HTMLButtonElement).disabled,
      ).toBe(true);
      expect(
        (screen.getByTestId("layer-down-solo") as HTMLButtonElement).disabled,
      ).toBe(true);
    });
  });
});

// ---------------------------------------------------------------------------
// Renaming a layer via the ⋯ overflow menu
// ---------------------------------------------------------------------------
//
// The layer name is a read-only label — a row click is the select gesture,
// so the name must not fight it. Rename is behind the ⋯ menu's "Rename…" item
// for every layer kind; these cases pin the menu path for annotations and for
// a data layer (the expanded card's Rename button is covered in
// LayerPanel.card.test.tsx).

describe("LayerPanel — rename via the ⋯ menu", () => {
  it("opens the rename editor from an annotation's ⋯ menu and commits on Enter", () => {
    seedScene(["el-1"]);
    render(withSession(<LayerPanel />));

    fireEvent.click(screen.getByTestId("layer-menu-el-1"));
    fireEvent.click(screen.getByTestId("layer-rename-el-1"));
    const input = screen.getByTestId("layer-rename-input-el-1");
    fireEvent.change(input, { target: { value: "Ward 3" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(sceneRow("el-1")).toMatchObject({
      label: "Ward 3",
      named: true,
    });
    expect(screen.getByText("Ward 3")).toBeTruthy();
  });

  it("commits an annotation rename on blur", () => {
    seedScene(["el-1"]);
    render(withSession(<LayerPanel />));

    fireEvent.click(screen.getByTestId("layer-menu-el-1"));
    fireEvent.click(screen.getByTestId("layer-rename-el-1"));
    const input = screen.getByTestId("layer-rename-input-el-1");
    fireEvent.change(input, { target: { value: "Ward 3" } });
    fireEvent.blur(input);

    expect(sceneRow("el-1")?.label).toBe("Ward 3");
  });

  it("Escape abandons an annotation rename and leaves no flag behind", () => {
    seedScene(["el-1"]);
    render(withSession(<LayerPanel />));

    fireEvent.click(screen.getByTestId("layer-menu-el-1"));
    fireEvent.click(screen.getByTestId("layer-rename-el-1"));
    const input = screen.getByTestId("layer-rename-input-el-1");
    fireEvent.change(input, { target: { value: "oops" } });
    fireEvent.keyDown(input, { key: "Escape" });

    const entry = sceneRow("el-1");
    expect(entry?.label).toBe("Rectangle");
    // An abandoned rename must not retire automatic naming for the shape.
    expect(entry).not.toHaveProperty("named", true);
    expect(screen.getByTestId("layer-name-el-1")).toBeTruthy();
  });

  it("treats a cleared box as a cancel, not as a blank name", () => {
    seedScene(["el-1"]);
    render(withSession(<LayerPanel />));

    fireEvent.click(screen.getByTestId("layer-menu-el-1"));
    fireEvent.click(screen.getByTestId("layer-rename-el-1"));
    const input = screen.getByTestId("layer-rename-input-el-1");
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(sceneRow("el-1")?.label).toBe("Rectangle");
  });

  it("opens the same editor from a data layer's ⋯ menu", () => {
    currentDocument().dispatch({
      type: "add-data-layer",
      id: "dl:test-1",
      fc: emptyFc(1),
      label: "parcels.geojson",
      style: { fillColor: "#ff0000", opacity: 1 },
    });
    render(withSession(<LayerPanel />));

    fireEvent.click(screen.getByTestId("layer-menu-dl:test-1"));
    fireEvent.click(screen.getByTestId("layer-rename-dl:test-1"));
    const input = screen.getByTestId("layer-rename-input-dl:test-1");
    fireEvent.change(input, { target: { value: "Parcels" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(
      currentDocument()
        .snapshot()
        .overlays.find((e) => e.id === "dl:test-1")?.label,
    ).toBe("Parcels");
  });

  it("leaves the open rename box with no draggable ancestor", () => {
    seedScene(["el-1"]);
    render(withSession(<LayerPanel />));

    // A draggable ancestor turns a press-and-sweep over the input's text into a
    // row drag, so the name you meant to replace can't be selected. Only the
    // grip is draggable, so there is no draggable ancestor here. Walk the real
    // chain rather than asserting the absence of one prop.
    fireEvent.click(screen.getByTestId("layer-menu-el-1"));
    fireEvent.click(screen.getByTestId("layer-rename-el-1"));
    let node: HTMLElement | null = screen.getByTestId(
      "layer-rename-input-el-1",
    ) as HTMLElement;
    while (node) {
      expect(node.getAttribute("draggable")).not.toBe("true");
      node = node.parentElement;
    }
  });
});

// ---------------------------------------------------------------------------
// The Images section.
// ---------------------------------------------------------------------------

describe("LayerPanel — raster layers", () => {
  const CORNERS = [
    [0, 1],
    [1, 1],
    [1, 0],
    [0, 0],
  ] as never;

  function seedRaster(id = "rl:plate-1", label = "survey-sheet.tif") {
    currentDocument().dispatch({
      type: "add-raster-layer",
      id,
      label,
      corners: CORNERS,
      imageKey: `${id}.png`,
      image: new Blob(["png"]),
    });
    return id;
  }

  it("hides the section entirely when there is no imagery", () => {
    seedScene(["el-1"]);
    render(withSession(<LayerPanel />));

    // Most documents have no raster. An empty section in a 294px column is a
    // row of nothing, and the panel already carries three headings.
    expect(screen.queryByRole("region", { name: "Images" })).toBeNull();
  });

  it("lists a raster with a visibility toggle and a name", () => {
    const id = seedRaster();
    render(withSession(<LayerPanel />));

    expect(screen.getByRole("region", { name: "Images" })).toBeTruthy();
    expect(screen.getByTestId(`layer-name-${id}`).textContent).toBe(
      "survey-sheet.tif",
    );
    const eye = screen.getByTestId(`layer-visibility-${id}`);
    expect(eye.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(eye);
    expect(
      currentDocument()
        .snapshot()
        .overlays.find((e) => e.id === id)?.visible,
    ).toBe(false);
  });

  it("removes a raster from the registry via the ⋯ menu", () => {
    const id = seedRaster();
    render(withSession(<LayerPanel />));

    fireEvent.click(screen.getByTestId(`layer-menu-${id}`));
    fireEvent.click(screen.getByTestId(`layer-delete-${id}`));
    fireEvent.click(screen.getByTestId(`layer-delete-confirm-${id}`));

    expect(currentDocument().snapshot().overlays).toHaveLength(0);
  });

  it("renders layers in map stacking order: Drawing above Data above Images", () => {
    // The panel mirrors the map's Z-order top-to-bottom:
    // Drawing (topmost) → Data (vectors) → Images (rasters)
    // → Background map (foundation).
    seedRaster();
    seedScene(["el-1", "Note"]);
    currentDocument().dispatch({
      type: "add-data-layer",
      id: "dl:parcels",
      fc: { type: "FeatureCollection", features: [] },
      label: "parcels",
      style: {},
    });
    render(withSession(<LayerPanel />));

    const headings = screen
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent);
    expect(headings.indexOf("Drawing")).toBeLessThan(headings.indexOf("Data"));
    expect(headings.indexOf("Images")).toBeGreaterThan(
      headings.indexOf("Data"),
    );
  });

  it("gives each raster its own reorder bounds, not the annotations'", () => {
    // Reorder numbers per kind, so the first raster is "first" even with
    // annotations above it. If the two shared a counter this up button would
    // be enabled and moving it would address the wrong stack.
    seedScene(["el-1"]);
    const id = seedRaster();
    render(withSession(<LayerPanel />));

    expect(
      (screen.getByTestId(`layer-up-${id}`) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Selection — the panel reads and writes the session view's selection
// ---------------------------------------------------------------------------
//
// A row click is the single-select gesture: it replaces the selection set with
// exactly that layer's id. The row's own controls (eye, disclosure, ⋯ trigger,
// reorder arrows, drag handle) must NOT select — they are nested actions, and
// the highlight must not move while you toggle a layer.

describe("LayerPanel — row selection", () => {
  let session = testSession();
  beforeEach(() => {
    session = testSession();
  });

  function seedData(id: string, label: string) {
    currentDocument().dispatch({
      type: "add-data-layer",
      id,
      fc: emptyFc(1),
      label,
      style: { fillColor: "#ff0000", opacity: 1 },
    });
  }

  it("selects the clicked row (single-select replace)", () => {
    seedData("dl:sel-1", "parcels.geojson");
    render(withSession(<LayerPanel />, session));

    fireEvent.click(screen.getByTestId("layer-row-header-dl:sel-1"));

    expect(session.view.getState().selection).toEqual({
      "dl:sel-1": true,
    });
  });

  it("switches selection to the newly clicked row", () => {
    seedData("dl:sel-1", "parcels.geojson");
    seedData("dl:sel-2", "roads.geojson");
    render(withSession(<LayerPanel />, session));

    fireEvent.click(screen.getByTestId("layer-row-header-dl:sel-1"));
    fireEvent.click(screen.getByTestId("layer-row-header-dl:sel-2"));

    expect(session.view.getState().selection).toEqual({
      "dl:sel-2": true,
    });
  });

  it("a row's controls do not select that row", () => {
    seedData("dl:sel-1", "parcels.geojson");
    seedData("dl:sel-2", "roads.geojson");
    render(withSession(<LayerPanel />, session));
    fireEvent.click(screen.getByTestId("layer-row-header-dl:sel-1"));

    for (const control of ["visibility", "disclosure", "menu"]) {
      fireEvent.click(screen.getByTestId(`layer-${control}-dl:sel-2`));
      expect(session.view.getState().selection, control).toEqual({
        "dl:sel-1": true,
      });
    }
  });

  it("marks the selected row's header with the rowSelected class", () => {
    seedData("dl:sel-1", "parcels.geojson");
    render(withSession(<LayerPanel />, session));

    const header = screen.getByTestId("layer-row-header-dl:sel-1");
    expect(header.className).not.toContain("rowSelected");
    fireEvent.click(header);
    expect(screen.getByTestId("layer-row-header-dl:sel-1").className).toContain(
      "rowSelected",
    );
  });

  it("selects an annotation row by clicking its name label", () => {
    seedScene(["el-1"]);
    render(withSession(<LayerPanel />, session));

    fireEvent.click(screen.getByTestId("layer-name-el-1"));

    expect(session.view.getState().selection).toEqual({
      "el-1": true,
    });
  });
});

describe("LayerPanel — a style the map cannot draw", () => {
  it("keeps the layer's width when the width box gets -5, and says why", () => {
    currentDocument().dispatch({
      type: "add-data-layer",
      id: "dl:roads",
      fc: emptyFc(2),
      label: "Roads",
      style: { strokeColor: "#000000", strokeWidth: 2 },
    });
    render(withSession(<LayerPanel />));
    fireEvent.click(screen.getByTestId("layer-disclosure-dl:roads"));

    fireEvent.change(screen.getByTestId("layer-width-dl:roads"), {
      target: { value: "-5" },
    });

    const entry = currentDocument()
      .snapshot()
      .overlays.find((e) => e.id === "dl:roads");
    expect(entry?.kind === "data" && entry.style.strokeWidth).toBe(2);
    expect(screen.getByTestId("style-rejected").textContent).toMatch(/width/i);
  });
});

describe("LayerPanel in a read-only tab", () => {
  it("only looks: every control that is on leaves the map as it is", () => {
    seedTwo();
    for (const id of ["dl:a", "dl:b"]) {
      currentDocument().dispatch({
        type: "add-data-layer",
        id,
        fc: emptyFc(1),
        label: id,
        style: { opacity: 1 },
      });
    }
    currentDocument().dispatch({
      type: "add-tile-layer",
      id: "tl:a",
      label: "Aerial",
      url: "https://tiles.test/{z}/{x}/{y}.png",
      attribution: "Test",
    });
    const session = testSession();
    session.persistence.getState().setReadOnly(true);
    render(withSession(<LayerPanel />, session));
    fireEvent.click(screen.getByTestId("layer-disclosure-dl:a"));

    const on = Array.from(
      screen
        .getByTestId("layer-panel-body")
        .querySelectorAll("button, input, select"),
    )
      .filter((el) => !el.matches(":disabled"))
      .map((el) => el.getAttribute("aria-label") ?? el.textContent);
    expect(
      on.filter((name) => !/^(Actions for|Expand|Collapse)/.test(name!)),
    ).toEqual(["Zoom to layer"]);
    expect(on).not.toContain("Actions for Aerial");
    expect(screen.getByTestId("layer-drag-dl:a").draggable).toBe(false);
    expect(screen.getByTestId("layer-panel-body").textContent).toContain(
      "This tab is read-only. Reload it to edit here.",
    );
  });

  it("a row dropped after the tab lost the map stays where it was", () => {
    seedTwo();
    const session = testSession();
    render(withSession(<LayerPanel />, session));
    const target = screen.getByTestId("layer-row-el-2");
    const dataTransfer = {
      setData: () => {},
      getData: () => "el-1",
      setDragImage: () => {},
    };
    fireEvent.dragStart(screen.getByTestId("layer-drag-el-1"), {
      dataTransfer,
    });
    fireEvent.dragOver(target, { dataTransfer, clientY: 1000 });
    act(() => session.persistence.getState().setReadOnly(true));
    fireEvent.drop(target, { dataTransfer });

    expect(sceneAnnotationIds()).toEqual(["el-1", "el-2"]);
  });

  it("the row menu keeps what only looks or exports", () => {
    currentDocument().dispatch({
      type: "add-data-layer",
      id: "dl:a",
      fc: emptyFc(1),
      label: "Roads",
      style: { opacity: 1 },
    });
    const session = testSession();
    session.persistence.getState().setReadOnly(true);
    render(withSession(<LayerPanel />, session));
    fireEvent.click(screen.getByTestId("layer-menu-dl:a"));

    expect(screen.getByTestId("layer-zoom-dl:a")).toBeTruthy();
    expect(screen.getByTestId("layer-table-dl:a")).toBeTruthy();
    expect(screen.queryByTestId("layer-rename-dl:a")).toBeNull();
    expect(screen.queryByTestId("layer-delete-dl:a")).toBeNull();
  });
});
