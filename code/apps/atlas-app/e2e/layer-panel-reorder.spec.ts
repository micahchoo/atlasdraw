/**
 * LayerPanel smoke — sidebar tab rendering + LayerPanel body.
 *
 * Uses the same window.__atlasdraw__ pattern as
 * phase-1-geo-foundation.spec.ts for
 * direct access to the map + Excalidraw API. The sidebar tabs are
 * registered via excalidrawAPI.registerSidebarTab in MapEditor's
 * useEffect — we verify they appear in the DefaultSidebar.
 */

import { test, expect } from "@playwright/test";

import { openEditor } from "./helpers/atlas";

interface SceneElement {
  id: string;
  type: string;
  x: number;
  y: number;
  isDeleted?: boolean;
}

interface AtlasdrawWindow {
  __atlasdraw__?: {
    map: { isStyleLoaded: () => boolean };
    excalidrawAPI: {
      getSceneElements: () => ReadonlyArray<SceneElement>;
      setActiveTool: (tool: { type: string }) => void;
      toggleSidebar: (opts: { name: string; tab?: string }) => void;
    };
  };
}

test.describe("LayerPanel", () => {
  test("app loads and layer panel body renders when sidebar opens", async ({
    page,
  }) => {
    await openEditor(page);

    // Open the layers tab via the toggle-sidebar API.
    await page.evaluate(() => {
      const w = window as unknown as AtlasdrawWindow;
      w.__atlasdraw__?.excalidrawAPI.toggleSidebar({
        name: "default",
        tab: "layers",
      });
    });
    await page.waitForTimeout(500);

    // The layer panel body should be in the DOM.
    const panel = page.locator('[data-testid="layer-panel-body"]');
    await expect(panel).toBeAttached({ timeout: 5_000 });
  });

  test("layer panel shows empty state with no annotations", async ({
    page,
  }) => {
    await openEditor(page);

    await page.evaluate(() => {
      const w = window as unknown as AtlasdrawWindow;
      w.__atlasdraw__?.excalidrawAPI.toggleSidebar({
        name: "default",
        tab: "layers",
      });
    });
    await page.waitForTimeout(500);

    const panel = page.locator('[data-testid="layer-panel-body"]');
    await expect(panel).toContainText("Nothing drawn yet");
  });
});
