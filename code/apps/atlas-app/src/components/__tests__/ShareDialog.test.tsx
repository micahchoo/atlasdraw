// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import type { AtlasdrawDocument } from "@atlasdraw/data";

import {
  geoRect,
  savedDocument,
  savedManifest,
} from "../../state/__tests__/fixtures/documentWorld";
import { ShareDialog } from "../ShareDialog";

/** A document with `bytes` of image data that does not compress. */
function docOf(bytes: number): AtlasdrawDocument {
  const noise = new Uint8Array(bytes);
  let x = 1;
  for (let i = 0; i < bytes; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    noise[i] = x >>> 24;
  }
  return savedDocument({
    files: new Map([["img-1", new Blob([noise], { type: "image/png" })]]),
  } as never);
}

function openDialog(doc: AtlasdrawDocument = docOf(0)) {
  const onCloseRequest = vi.fn();
  const onSaveFile = vi.fn();
  render(
    <ShareDialog
      onCloseRequest={onCloseRequest}
      getDoc={() => doc}
      onSaveFile={onSaveFile}
    />,
  );
  return { onCloseRequest, onSaveFile };
}

const linkField = () =>
  screen.findByRole<HTMLInputElement>("textbox", { name: "Link to this map" });

beforeEach(() => {
  vi.stubGlobal("location", {
    ...window.location,
    origin: "https://test.example",
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ShareDialog", () => {
  it("has the link when it opens: there is nothing to choose first", async () => {
    openDialog();

    expect((await linkField()).value).toMatch(
      /^https:\/\/test\.example\/m#v3:[\w-]+$/,
    );
    expect(screen.queryByTestId("share-dialog-long")).toBeNull();
    expect(screen.queryByTestId("share-dialog-hidden")).toBeNull();
  });

  it("says how many hidden shapes and layers are in the link", async () => {
    const hiddenBox = {
      ...geoRect("box"),
      customData: { atlas: { hidden: true } },
    };
    const label = { ...geoRect("label"), type: "text", containerId: "box" };
    openDialog(
      savedDocument({
        scene: [geoRect("shown"), hiddenBox, label] as never,
        manifest: savedManifest({
          layers: [
            {
              kind: "data",
              id: "dl:a",
              label: "Wells",
              visible: false,
              featureCount: 0,
              geometryKind: "circle",
              style: {},
              source: "data/layer-dl:a.geojson",
            },
          ],
        }),
      }),
    );
    await linkField();

    expect(screen.getByTestId("share-dialog-hidden").textContent).toBe(
      "2 hidden items are also in this link. Delete them if the reader must not find them.",
    );
  });

  it("Copy link puts the link on the clipboard and says so", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    openDialog();
    const { value } = await linkField();

    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));

    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(value);
    vi.unstubAllGlobals();
  });

  it.each([
    [
      "Copy link",
      "share-dialog-url",
      "The browser did not allow the copy. The link is selected: copy it by hand.",
    ],
    [
      "Copy embed code",
      "embed-snippet",
      "The browser did not allow the copy. The code is selected: copy it by hand.",
    ],
  ])(
    "%s says when the browser refuses, and selects the text",
    async (name, testId, message) => {
      const writeText = vi.fn(async () => {});
      writeText.mockRejectedValueOnce(
        new DOMException("Write permission denied.", "NotAllowedError"),
      );
      vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
      openDialog();
      await linkField();
      // The embed code is in a closed <details>.
      const button = screen.getByRole("button", { name, hidden: true });

      fireEvent.click(button);

      const alert = await screen.findByRole("alert", { hidden: true });
      expect(alert.textContent).toBe(message);
      const field = screen.getByTestId<HTMLInputElement>(testId);
      expect(document.activeElement).toBe(field);
      expect([field.selectionStart, field.selectionEnd]).toEqual([
        0,
        field.value.length,
      ]);

      // The next press can work: then the message goes away.
      fireEvent.click(button);
      await waitFor(() => expect(button.textContent).toBe("Copied"));
      expect(screen.queryByRole("alert", { hidden: true })).toBeNull();
      vi.unstubAllGlobals();
    },
  );

  it("warns about a long link and offers the file", async () => {
    const { onSaveFile } = openDialog(docOf(20_000));
    await linkField();

    fireEvent.click(screen.getByRole("button", { name: "send the file" }));

    expect(onSaveFile).toHaveBeenCalledTimes(1);
  });

  it("offers the file when the map is too big for a link", async () => {
    const { onSaveFile } = openDialog(docOf(800 * 1024));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "too big for a link",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save the file" }));

    expect(onSaveFile).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("share-dialog-url")).toBeNull();
  });

  it("closes with Escape and with Close", async () => {
    const { onCloseRequest } = openDialog();
    await linkField();

    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(onCloseRequest).toHaveBeenCalledTimes(2);
  });

  it("offers a responsive embed, with a legend, a start view and a height to choose", async () => {
    openDialog();
    await linkField();
    const snippet = () =>
      screen.getByTestId<HTMLTextAreaElement>("embed-snippet").value;

    // Full width, a 16:10 box, fitted to the content.
    expect(snippet()).toMatch(/src="https:\/\/test\.example\/embed#v3:/);
    expect(snippet()).toContain("width:100%;aspect-ratio:16 / 10");

    fireEvent.click(screen.getByLabelText("Show a legend"));
    fireEvent.change(screen.getByLabelText("Start at"), {
      target: { value: "saved" },
    });
    expect(snippet()).toMatch(/\/embed\?legend=1&amp;view=saved#v3:/);

    fireEvent.change(screen.getByLabelText("Height (px)"), {
      target: { value: "420" },
    });
    expect(snippet()).toContain("width:100%;height:420px");
    // A height that is not a usable number keeps the aspect ratio.
    fireEvent.change(screen.getByLabelText("Height (px)"), {
      target: { value: "-3" },
    });
    expect(snippet()).toContain("aspect-ratio:16 / 10");
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });
});
