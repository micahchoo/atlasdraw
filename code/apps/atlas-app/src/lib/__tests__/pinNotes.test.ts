// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from "vitest";

import { pinNotes } from "../pinNotes";

import type { ExcalidrawElement } from "@atlasdraw/element/types";

const pin = (id: string, details?: Record<string, unknown>) =>
  ({
    id,
    type: "ellipse",
    strokeColor: "#1971c2",
    backgroundColor: "#74c0fc",
    customData: { tool: "pin", ...(details ? { pin: details } : {}) },
  } as unknown as ExcalidrawElement);

describe("pinNotes", () => {
  it("lists each pin with something to say, in the order they were placed", () => {
    const box = { ...pin("box"), customData: {} } as ExcalidrawElement;
    expect(
      pinNotes([
        pin("a", { title: "1 Hotel", description: "Ask for Mrs Ito." }),
        box,
        pin("b", { title: "2 Tea house" }),
        pin("c"),
        pin("d", { link: "https://example.org/" }),
      ]).map(({ id, title, note, link }) => [id, title, note, link]),
    ).toEqual([
      ["a", "1 Hotel", "Ask for Mrs Ito.", undefined],
      ["b", "2 Tea house", undefined, undefined],
      ["d", "Pin", undefined, "https://example.org/"],
    ]);
  });

  it("is empty when no pin says more than its title: the map has the titles", () => {
    expect(pinNotes([pin("a", { title: "1 Hotel" }), pin("b")])).toEqual([]);
  });
});
