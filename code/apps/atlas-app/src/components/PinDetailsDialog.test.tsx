// SPDX-License-Identifier: AGPL-3.0-only
//
// The pin details dialog: it opens with the pin's details, saves what the
// user typed onto the pin, refuses a link that is not http or https, and
// Cancel changes nothing. Every assertion reads the pin or the DOM.

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";

import { LIMITS } from "@atlasdraw/data";

import { makeFakeExcalidraw } from "../state/__tests__/fixtures/documentWorld";
import { photoUrlOf, readPinDetails } from "../state/pinDetails";

import { PinDetailsDialog } from "./PinDetailsDialog";

afterEach(cleanup);

function setup(
  details: Record<string, unknown> = {},
  dropped = false,
  readOnly = false,
) {
  const fx = makeFakeExcalidraw([
    {
      id: "p",
      type: "ellipse",
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      version: 1,
      isDeleted: false,
      customData: { tool: "pin", pin: details },
    } as never,
  ]);
  let closed = 0;
  render(
    <PinDetailsDialog
      api={fx.api}
      pinId="p"
      dropped={dropped}
      readOnly={readOnly}
      onClose={() => {
        closed += 1;
      }}
    />,
  );
  const saved = () =>
    readPinDetails(
      (fx.all()[0] as unknown as { customData: unknown }).customData,
    );
  /** The photo the saved pin names, as a data URL. */
  const photo = () => photoUrlOf(saved(), fx.api.getFiles());
  return {
    saved,
    photo,
    closed: () => closed,
    pins: () => fx.api.getSceneElements().length,
    files: () => Object.keys(fx.api.getFiles()).length,
  };
}

// A GIF is stored as picked, so jsdom, which has no image decoder, can read
// it. The production e2e shrinks real photos.
const gif = (bytes: string | Uint8Array<ArrayBuffer>) =>
  new File([bytes], "photo.gif", { type: "image/gif" });
const gifUrl = (text: string) => `data:image/gif;base64,${btoa(text)}`;

const pick = (file: File) =>
  fireEvent.change(screen.getByTestId("pin-details-photo-input"), {
    target: { files: [file] },
  });

describe("PinDetailsDialog", () => {
  it("opens with the pin's details", () => {
    setup({ title: "Well", description: "Dug 1902." });
    expect(
      (screen.getByTestId("pin-details-title") as HTMLInputElement).value,
    ).toBe("Well");
    expect(
      (screen.getByTestId("pin-details-description") as HTMLTextAreaElement)
        .value,
    ).toBe("Dug 1902.");
  });

  it("saves what was typed onto the pin, and closes", () => {
    const { saved, closed } = setup();
    fireEvent.change(screen.getByTestId("pin-details-title"), {
      target: { value: "Well" },
    });
    fireEvent.change(screen.getByTestId("pin-details-link"), {
      target: { value: "https://example.org/well" },
    });
    fireEvent.click(screen.getByTestId("pin-details-save"));

    expect(saved()).toEqual({
      title: "Well",
      link: "https://example.org/well",
    });
    expect(closed()).toBe(1);
  });

  it("refuses a link that is not http or https, says why, and saves nothing", () => {
    const { saved, closed } = setup({ title: "Well" });
    fireEvent.change(screen.getByTestId("pin-details-link"), {
      target: { value: "javascript:alert(1)" },
    });
    fireEvent.click(screen.getByTestId("pin-details-save"));

    expect(screen.getByTestId("pin-details-error").textContent).toMatch(
      /https/,
    );
    expect(saved()).toEqual({ title: "Well" });
    expect(closed()).toBe(0);
  });

  it("Cancel changes nothing", () => {
    const { saved, closed } = setup({ title: "Well" });
    fireEvent.change(screen.getByTestId("pin-details-title"), {
      target: { value: "Changed" },
    });
    fireEvent.click(screen.getByTestId("pin-details-cancel"));
    expect(saved()).toEqual({ title: "Well" });
    expect(closed()).toBe(1);
  });

  it("Cancel and Escape take a pin that was just dropped off the map", () => {
    const { pins, closed } = setup({}, true);
    fireEvent.click(screen.getByTestId("pin-details-cancel"));
    expect([pins(), closed()]).toEqual([0, 1]);
    cleanup();

    const second = setup({}, true);
    fireEvent.keyDown(screen.getByTestId("pin-details-title"), {
      key: "Escape",
    });
    expect([second.pins(), second.closed()]).toEqual([0, 1]);
  });

  it("a press beside the dialog saves what was typed, and else is Cancel", () => {
    const typed = setup({}, true);
    fireEvent.change(screen.getByTestId("pin-details-title"), {
      target: { value: "Gate 3" },
    });
    fireEvent.mouseDown(screen.getByTestId("pin-details-dialog"));
    expect(typed.saved().title).toBe("Gate 3");
    expect(typed.closed()).toBe(1);
    cleanup();

    const empty = setup({}, true);
    fireEvent.mouseDown(screen.getByTestId("pin-details-dialog"));
    expect(empty.pins()).toBe(0);
  });

  it("Save with no title keeps a dropped pin, and Cancel keeps an old one", () => {
    const { pins } = setup({}, true);
    fireEvent.click(screen.getByTestId("pin-details-save"));
    expect(pins()).toBe(1);
    cleanup();

    const old = setup({ title: "Well" });
    fireEvent.click(screen.getByTestId("pin-details-cancel"));
    expect(old.pins()).toBe(1);
    expect(old.saved()).toEqual({ title: "Well" });
  });

  const saves: Record<string, () => void> = {
    Save: () => fireEvent.click(screen.getByTestId("pin-details-save")),
    "a press beside the dialog": () =>
      fireEvent.mouseDown(screen.getByTestId("pin-details-dialog")),
  };
  for (const [name, save] of Object.entries(saves)) {
    it(`${name} right after a photo was picked keeps the photo`, async () => {
      const { photo, closed } = setup({}, true);
      pick(gif("GIF89a gate"));
      save();

      await waitFor(() => expect(closed()).toBe(1));
      expect(photo()).toBe(gifUrl("GIF89a gate"));
    });
  }

  it("an animated WebP is stored as picked, so it still moves", async () => {
    // jsdom's Blob has no arrayBuffer(); every browser's has.
    Object.defineProperty(Blob.prototype, "arrayBuffer", {
      configurable: true,
      value(this: Blob) {
        return new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.readAsArrayBuffer(this);
        });
      },
    });
    onTestFinished(() => {
      Reflect.deleteProperty(Blob.prototype, "arrayBuffer");
    });
    const { photo, closed } = setup();
    // The start of an extended WebP; 0x02 in the flags says "animated".
    const webp = "RIFF\x1a\0\0\0WEBPVP8X\x0a\0\0\0\x02\0\0\0\0\0\0\0\0\0";
    pick(new File([webp], "photo.webp", { type: "image/webp" }));
    fireEvent.click(screen.getByTestId("pin-details-save"));

    await waitFor(() => expect(closed()).toBe(1));
    expect(photo()).toBe(`data:image/webp;base64,${btoa(webp)}`);
  });

  it("a photo that is refused after Save keeps the dialog open and says why", async () => {
    const { saved, closed } = setup({ title: "Well" });
    pick(gif(new Uint8Array(LIMITS.image + 1)));
    fireEvent.click(screen.getByTestId("pin-details-save"));

    expect((await screen.findByTestId("pin-details-error")).textContent).toBe(
      "The photo is too large. The limit is 4 MB.",
    );
    expect(closed()).toBe(0);
    expect(saved()).toEqual({ title: "Well" });

    // The next Save goes on without the refused photo.
    fireEvent.click(screen.getByTestId("pin-details-save"));
    expect(closed()).toBe(1);
  });

  it("a second pick ends the read of the first: its refusal does not stop the save", async () => {
    const { photo, closed } = setup();
    pick(gif(new Uint8Array(LIMITS.image + 1)));
    pick(gif("GIF89a second"));
    fireEvent.click(screen.getByTestId("pin-details-save"));

    await waitFor(() => expect(closed()).toBe(1));
    expect(photo()).toBe(gifUrl("GIF89a second"));
  });

  describe("when the page is left with words in the form", () => {
    const leave = () => fireEvent(window, new Event("pagehide"));
    const type = (field: string, value: string) =>
      fireEvent.change(screen.getByTestId(`pin-details-${field}`), {
        target: { value },
      });

    it("the pin has the words, and the form stays open", () => {
      const { saved, closed } = setup({}, true);
      type("title", "Gate 3");
      leave();
      expect(saved()).toEqual({ title: "Gate 3" });
      expect(closed()).toBe(0);
    });

    it("a link that Save refuses and a photo still being read do not block them", () => {
      const { saved } = setup({ link: "https://example.org/" });
      pick(gif("GIF89a gate"));
      type("title", "Gate 3");
      type("link", "example");
      leave();
      expect(saved()).toEqual({
        title: "Gate 3",
        link: "https://example.org/",
      });
    });

    it("a dropped pin with nothing typed is left alone", () => {
      const { saved, pins } = setup({}, true);
      leave();
      expect(saved()).toEqual({});
      fireEvent.click(screen.getByTestId("pin-details-cancel"));
      expect(pins()).toBe(0);
    });

    it("after the return, a press beside the dialog keeps the pin", () => {
      const { saved, pins } = setup({}, true);
      type("title", "Gate 3");
      leave();
      fireEvent.mouseDown(screen.getByTestId("pin-details-dialog"));
      expect([pins(), saved().title]).toEqual([1, "Gate 3"]);
    });

    it("after the return, Cancel takes a dropped pin away and gives an old one its words back", () => {
      const dropped = setup({}, true);
      type("title", "Gate 3");
      leave();
      fireEvent.click(screen.getByTestId("pin-details-cancel"));
      expect(dropped.pins()).toBe(0);
      cleanup();

      const old = setup({ title: "Well", description: "Dug 1902." });
      type("title", "Changed");
      leave();
      fireEvent.click(screen.getByTestId("pin-details-cancel"));
      expect(old.saved()).toEqual({ title: "Well", description: "Dug 1902." });
    });

    it("a photo is stored once when Save follows", async () => {
      const { photo, files } = setup();
      pick(gif("GIF89a gate"));
      await screen.findByTestId("pin-details-photo");
      leave();
      expect(photo()).toBe(gifUrl("GIF89a gate"));
      fireEvent.click(screen.getByTestId("pin-details-save"));
      expect(photo()).toBe(gifUrl("GIF89a gate"));
      expect(files()).toBe(1);
    });
  });
});

describe("when another tab took the map while the dialog was open", () => {
  it("Save changes nothing, says so, and keeps the words on the screen", () => {
    const { saved, closed } = setup({ title: "Old" }, false, true);
    fireEvent.change(screen.getByTestId("pin-details-title"), {
      target: { value: "New" },
    });
    fireEvent.click(screen.getByTestId("pin-details-save"));

    expect(saved().title).toBe("Old");
    expect(closed()).toBe(0);
    expect(screen.getByTestId("pin-details-error").textContent).toBe(
      "Not saved. This tab is read-only. Reload it to edit here.",
    );
  });
});
