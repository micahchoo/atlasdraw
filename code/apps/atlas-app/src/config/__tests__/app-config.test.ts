import { describe, expect, it } from "vitest";

import { loadAppConfig } from "../app-config";

describe("loadAppConfig", () => {
  it("has a working default for everything", () => {
    const cfg = loadAppConfig({});
    expect(cfg.embedEnabled).toBe(true);
    expect(cfg.pmtilesPath).toBe("/data/world-low-zoom.pmtiles");
    expect(cfg.basemapAssetsPath).toBe("/basemap");
    expect(cfg.geocoder?.endpoint).toMatch(/^https:/);
    expect(cfg.appVersion).toBe("unknown");
    expect(cfg.gitHash).toBe("unknown");
  });

  it("serves the basemap glyphs and sprites under the base path", () => {
    expect(loadAppConfig({ BASE_URL: "/atlasdraw/" }).basemapAssetsPath).toBe(
      "/atlasdraw/basemap",
    );
  });

  it("ignores env keys it does not know", () => {
    expect(() =>
      loadAppConfig({ MODE: "development", BASE_URL: "/", DEV: "true" }),
    ).not.toThrow();
  });

  describe("an invalid value names the variable that is wrong", () => {
    const flags = ["VITE_ALLOW_REMOTE_BASEMAPS", "VITE_EMBED_ENABLED"];
    it.each([
      ["VITE_ALLOW_REMOTE_BASEMAPS", "1"],
      ["VITE_EMBED_ENABLED", "off"],
    ])("%s=%s", (name, value) => {
      let message = "";
      try {
        loadAppConfig({ [name]: value });
      } catch (err) {
        message = (err as Error).message;
      }
      expect(message).toContain(name);
      expect(message).toContain(JSON.stringify(value));
      expect(message).toContain('"true"');
      expect(message).toContain('"false"');
      for (const other of flags.filter((f) => f !== name)) {
        expect(message).not.toContain(other);
      }
    });
  });

  it("an empty VITE_GEOCODER_ENDPOINT turns the street search off; another one replaces it", () => {
    expect(
      loadAppConfig({ VITE_GEOCODER_ENDPOINT: "   " }).geocoder,
    ).toBeUndefined();
    expect(
      loadAppConfig({ VITE_GEOCODER_ENDPOINT: "https://photon.example" })
        .geocoder,
    ).toEqual({ endpoint: "https://photon.example" });
  });

  it("allowRemoteBasemaps defaults to true; VITE_ALLOW_REMOTE_BASEMAPS=false turns it off", () => {
    expect(loadAppConfig({}).allowRemoteBasemaps).toBe(true);
    expect(
      loadAppConfig({ VITE_ALLOW_REMOTE_BASEMAPS: "false" })
        .allowRemoteBasemaps,
    ).toBe(false);
  });

  it("VITE_EMBED_ENABLED=false turns the embed route off", () => {
    expect(loadAppConfig({ VITE_EMBED_ENABLED: "false" }).embedEnabled).toBe(
      false,
    );
  });

  it("reads the pmtiles path, version and git hash", () => {
    const cfg = loadAppConfig({
      VITE_PMTILES_PATH: "/atlasdraw/data/world-low-zoom.pmtiles",
      VITE_APP_VERSION: "1.2.3",
      VITE_GIT_HASH: "abc1234",
    });
    expect(cfg.pmtilesPath).toBe("/atlasdraw/data/world-low-zoom.pmtiles");
    expect(cfg.appVersion).toBe("1.2.3");
    expect(cfg.gitHash).toBe("abc1234");
  });
});
