/**
 * The Share dialog, driven with real input.
 */

import { test, expect } from "@playwright/test";

import { drawRectangle, openEditor, setTool, shareLink } from "./helpers/atlas";

test("Share has the link at once, and Copy puts it on the clipboard", async ({
  page,
  context,
  browserName,
}) => {
  if (browserName === "chromium") {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  }
  await openEditor(page);
  await drawRectangle(page, { x0: 560, y0: 330, x1: 720, y1: 450 });
  await setTool(page, "selection");

  const url = await shareLink(page);
  expect(url).toContain("/m#v2:");

  // The one thing the dialog is for has the focus: Enter copies.
  await expect(page.getByRole("button", { name: "Copy link" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  if (browserName === "chromium") {
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
  }
});

test("a press on the backdrop closes the Share dialog", async ({ page }) => {
  await openEditor(page);
  await shareLink(page);

  await page.mouse.click(20, 20);

  await expect(page.getByTestId("share-dialog-panel")).toHaveCount(0);
});
