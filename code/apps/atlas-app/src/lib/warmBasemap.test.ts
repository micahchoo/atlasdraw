// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveStyle } from "@atlasdraw/basemap";

import { __resetAppConfigForTests } from "../config/app-config";
import {
  savedDocument,
  savedManifest,
} from "../state/__tests__/fixtures/documentWorld";

import { makeShareLink } from "./shareLink";
import { warmBasemap } from "./warmBasemap";

const fetchMock = vi.fn(async (_url: string) => new Response("{}"));

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  __resetAppConfigForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  __resetAppConfigForTests();
});

/** The fragment of a link that the Share dialog makes. */
async function linkHash(
  basemap: string,
  title = "A map",
  files = new Map<string, Blob>(),
): Promise<string> {
  const link = await makeShareLink(
    savedDocument({
      files,
      manifest: {
        ...savedManifest(),
        title,
        basemap: { type: "registry", id: basemap },
      },
    }),
  );
  return new URL(link!.url).hash;
}

/** A photo of a phone's size, for a pin. It does not compress. */
function photo(): Map<string, Blob> {
  let n = 1;
  const noise = Uint8Array.from({ length: 200_000 }, () => {
    n = (n * 48271) % 2147483647;
    return n % 256;
  });
  return new Map([["img-1", new Blob([noise], { type: "image/jpeg" })]]);
}

async function asked(pathname: string, hash: string): Promise<string[]> {
  await warmBasemap({ pathname, hash });
  return fetchMock.mock.calls.map(([url]) => url);
}

describe("warmBasemap", () => {
  it.each(["/m", "/embed"])(
    "asks for the tile index of the default basemap on %s",
    async (path) => {
      const style = await resolveStyle("openfreemap-bright", {
        allowRemote: true,
        pmtilesPath: "",
        assetsPath: "",
      });
      const indexes = Object.values(style.sources).flatMap((s) =>
        "url" in s ? [s.url] : [],
      );

      expect(await asked(path, await linkHash("openfreemap-bright"))).toEqual(
        indexes,
      );
    },
  );

  it("asks for the tile index when the link holds a photo", async () => {
    const hash = await linkHash("openfreemap-bright", "A map", photo());

    expect(hash.length).toBeGreaterThan(200_000);
    expect(await asked("/m", hash)).toHaveLength(1);
  });

  it("asks for nothing when a link with a photo shows another basemap", async () => {
    const hash = await linkHash("osm", "A map", photo());

    expect(await asked("/m", hash)).toEqual([]);
  });

  it.each(["protomaps-light", "osm"])(
    "asks for nothing when the map shows %s",
    async (basemap) => {
      expect(await asked("/m", await linkHash(basemap))).toEqual([]);
    },
  );

  it("asks for nothing in the editor", async () => {
    const hash = await linkHash("openfreemap-bright");

    expect(await asked("/", `#open:${hash.slice(1)}`)).toEqual([]);
  });

  it("asks for nothing when the build allows no remote basemap", async () => {
    vi.stubEnv("VITE_ALLOW_REMOTE_BASEMAPS", "false");

    expect(await asked("/m", await linkHash("openfreemap-bright"))).toEqual([]);
  });

  it("asks for nothing on /embed when the build has no embed", async () => {
    vi.stubEnv("VITE_EMBED_ENABLED", "false");

    expect(await asked("/embed", await linkHash("openfreemap-bright"))).toEqual(
      [],
    );
  });

  it("asks for nothing when the title hides the basemap's name", async () => {
    const noise = Array.from({ length: 3000 }, (_, i) =>
      Math.imul(i + 1, 2654435761).toString(36),
    ).join("");
    const hash = await linkHash("openfreemap-bright", noise);

    expect(hash.length).toBeGreaterThan(8_000);
    expect(await asked("/m", hash)).toEqual([]);
  });

  it.each(["", "#v3:", "#v3:AAAA", "#v3:%%%", "#v1:AAAA"])(
    "is quiet on a link it cannot read: %j",
    async (hash) => {
      expect(await asked("/m", hash)).toEqual([]);
    },
  );

  it("is quiet when the tile host does not answer", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    expect(
      await asked("/m", await linkHash("openfreemap-bright")),
    ).toHaveLength(1);
  });
});
