// SPDX-License-Identifier: AGPL-3.0-only
//
// A file from the time of comment threads opens with a pin for each comment,
// so no words are lost.

import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import { write, type SceneElement } from "@atlasdraw/data";
import { shapeCenter, toLngLat, type SceneShape } from "@atlasdraw/geo";

import { admittedOf } from "./fixtures/admitted";
import {
  geoRect,
  savedDocument,
  savedManifest,
} from "./fixtures/documentWorld";

const comment = (id: string, anchor: object, more: object = {}) => ({
  id,
  authorId: "u1",
  authorName: "Ada",
  text: `words of ${id}`,
  createdAt: 1,
  resolved: false,
  anchor,
  schemaVersion: 2,
  ...more,
});

/** Open a saved file that holds these comments. */
async function open(comments: unknown[], scene = [geoRect("rect-1")]) {
  const file = await write(savedDocument({ scene } as never));
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
  const zip = await JSZip.loadAsync(bytes);
  zip.file("comments.json", JSON.stringify(comments));
  const old = await zip.generateAsync({ type: "blob" });
  const { doc } = await admittedOf(old);
  const pins = doc.scene.filter((el) => el.id.startsWith("comment-"));
  /** The middle of an element, on the ground. */
  const middle = (el: SceneElement) =>
    toLngLat(doc.manifest.world, shapeCenter(el as unknown as SceneShape));
  return { doc, pins, middle };
}

const detailsOf = (pin: SceneElement) =>
  (pin.customData as { pin: { title?: string; description?: string } }).pin;

describe("a file with comments", () => {
  it("opens with a pin at the comment's place, with the author and the words", async () => {
    const { pins, middle } = await open([
      comment("c1", { kind: "map", lng: 13.4, lat: 52.5 }),
    ]);

    expect(pins).toHaveLength(1);
    expect(middle(pins[0]).lng).toBeCloseTo(13.4, 4);
    expect(middle(pins[0]).lat).toBeCloseTo(52.5, 4);
    expect(detailsOf(pins[0])).toMatchObject({
      title: "Ada",
      description: "words of c1",
    });
  });

  it("puts a comment on a shape in the middle of that shape", async () => {
    const { doc, pins, middle } = await open([
      comment("c1", { kind: "element", elementId: "rect-1" }),
    ]);

    const shape = middle(doc.scene.find((el) => el.id === "rect-1")!);
    expect(middle(pins[0]).lng).toBeCloseTo(shape.lng, 6);
    expect(middle(pins[0]).lat).toBeCloseTo(shape.lat, 6);
  });

  it("keeps the words of a comment whose shape is gone, at the saved view", async () => {
    const { pins, middle } = await open([
      comment("c1", { kind: "element", elementId: "deleted" }),
    ]);

    const [lng, lat] = savedManifest().camera.center;
    expect(middle(pins[0]).lng).toBeCloseTo(lng, 4);
    expect(middle(pins[0]).lat).toBeCloseTo(lat, 4);
    expect(detailsOf(pins[0]).description).toBe("words of c1");
  });

  it("does not put one pin on top of another", async () => {
    const at = { kind: "map", lng: 13.4, lat: 52.5 };
    const { pins, middle } = await open([comment("c1", at), comment("c2", at)]);

    expect(middle(pins[1]).lng).toBeGreaterThan(middle(pins[0]).lng);
  });

  it("says which comments were resolved, and keeps a long one whole", async () => {
    const text = "x".repeat(9_000);
    const { pins } = await open([
      comment("c1", { kind: "map", lng: 0, lat: 0 }, { resolved: true, text }),
    ]);

    expect(detailsOf(pins[0])).toMatchObject({
      title: "Ada (resolved)",
      description: text,
    });
  });
});
