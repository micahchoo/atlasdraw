// SPDX-License-Identifier: AGPL-3.0-only
//
// warmBasemap.ts as the text of an inline script. vite.config.ts puts it in
// index.html, so a shared map asks for its streets, and shows its title in the
// boot shell, as soon as the page is here, not after the entry script. A build
// with remote basemaps off has no script, and so no early title.
//
// Runs in Node, at build time.

import { loadAppConfig } from "../config/app-config";

import { inlineScript } from "./inlineScript";

import type { InlineScriptOptions } from "./inlineScript";

export interface EarlyBasemapInputs extends InlineScriptOptions {
  /** The VITE_* variables of the build. */
  env: Readonly<Record<string, string | undefined>>;
  /** See warmBasemap. */
  lastCode?: string;
}

/** The script, or null when the build allows no remote basemap. */
export async function earlyBasemapScript({
  env,
  base,
  target,
  lastCode,
}: EarlyBasemapInputs): Promise<string | null> {
  const { allowRemoteBasemaps, embedEnabled } = loadAppConfig(env);
  if (!allowRemoteBasemaps) {
    return null;
  }
  return inlineScript(
    `import { warmBasemap } from "./warmBasemap";` +
      `void warmBasemap(${JSON.stringify({ embedEnabled, lastCode })});`,
    { base, target },
  );
}
