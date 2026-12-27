import React from "react";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { render } from "./test-utils";

// Atlasdraw addition (docs/architecture/adr/0010-own-the-fork.md). Frames,
// embeddables, the laser pointer, Mermaid / text-to-diagram and the AI magic
// frame mean nothing on a map, so the editor offers no way to start them. Their
// element types stay: a document that already holds a frame, a magic frame, an
// embeddable or an iframe must still load and render.

describe("map toolset", () => {
  it("a document with frame, magic frame, embeddable and iframe elements still loads, without the embeds", async () => {
    // Atlasdraw: `embeddable` and `iframe` are refused on load
    // (atlasClosedLoadDoors.test.tsx); the rest of the document opens.
    const elements = [
      API.createElement({ type: "frame", id: "frame" }),
      API.createElement({ type: "magicframe", id: "magicframe" }),
      {
        ...API.createElement({ type: "embeddable", id: "embeddable" }),
        link: "https://example.com",
      },
      API.createElement({ type: "iframe", id: "iframe" }),
    ];
    await render(<Excalidraw initialData={{ elements }} />);
    expect(
      window.h.elements.map((element) => [element.id, element.type]),
    ).toEqual([
      ["frame", "frame"],
      ["magicframe", "magicframe"],
    ]);
  });
});
